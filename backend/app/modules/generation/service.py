"""Business rules of the `generation` module (REQ-41 – 50, PERF-2). Owner: Anissa.

Generate Teams runs in the background (Back-End tab, step 4; decision D35):

1. POST /projects/{id}/generation-runs -> start_generation(): with the project row locked,
   check the state (GENERATION_NOT_ALLOWED), the team sizes (TEAM_SIZE_NOT_POSSIBLE with
   suggestions, D4), a running run (GENERATION_RUNNING) and an existing draft
   (DRAFT_EXISTS unless confirmReplace). Save the importance, insert the run as
   "running", then hand it to the JobStarter, which commits and starts the job. 202.
2. The job (execute_job) loads the snapshots (load_generation_input), calls the engine
   and saves the result as the new draft, then marks the run succeeded. Any failure marks
   it failed (SOLVER_ERROR, TEAM_SIZE_NOT_POSSIBLE or INTERNAL_ERROR) and keeps the old
   draft (REQ-48): the draft is written inside a savepoint that is rolled back.
3. GET /generation-runs/{runId} -> get_run(): the page polls it. Runs still "running"
   after 10 minutes are marked failed first (the job died).
4. GET /projects/{id}/teams -> current_teams(): the current configuration with each
   team's evaluation and the summary (Liwa's evaluator, recomputed every time, REQ-46,
   REQ-47), "profile incomplete" members (REQ-45) and unplaced entries.
5. Compare Alternatives (REQ-51 - 54): Liwa's POST /projects/{id}/alternative-runs
   calls start_alternatives(), which starts a run of kind "alternatives" on the same
   thread. Its job (_execute_alternatives) saves up to two alternatives of the current
   draft and never touches the draft. It saves them only if, with the project locked again
   after the solve, the same unpublished draft is still at the same revision; otherwise
   nothing is saved and the run fails (Liwa's review of #86). GET /generation-runs/{runId}
   reports it too.

Why a thread and not a process (D35): CP-SAT solves in C++ without holding Python's GIL,
so the API keeps answering during a run; one worker means one run at a time on our
0.5-CPU server, and tests can run the job inline.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError, not_found
from app.db.models import GenerationRun, Project, TeamConfiguration
from app.db.repositories import catalog
from app.db.repositories import configurations as config_repo
from app.db.repositories import generation_runs as run_repo
from app.db.repositories import projects as project_repo
from app.db.repositories.generation_input import load_generation_input
from app.db.session import get_sessionmaker
from app.domain.types import LEVEL_NAMES, StudentInput, TeamEvaluation
from app.modules.evaluation.service import evaluate_team, summarize
from app.modules.generation import engine
from app.modules.generation.schemas import (
    ConfigurationOut,
    ConfigurationSummaryOut,
    GenerationRunOut,
    GenerationRunRequest,
    TeamEvaluationOut,
    TeamMemberOut,
    TeamOut,
)
from app.modules.projects.locking import lock_if_due

log = logging.getLogger(__name__)

TIME_LIMIT_S = 50  # solver limit inside PERF-2's 60 s
ENGINE_WORKERS = 8  # D24; may be lowered for the 0.5-CPU server after a run there
STALE_AFTER = timedelta(minutes=10)  # Back-End tab step 4: a run older than this has died
ALTERNATIVES = 2  # REQ-51; each alternative gets an equal share of the time limit


# ------------------------------------------------------------------ job start
class JobStarter:
    """Commits the request's transaction, then runs the job in the background thread.

    The commit must come first: the job uses its own session and must see the run row.
    (FastAPI runs BackgroundTasks before get_db commits, so they cannot be used here.)
    Tests replace this with an inline starter through the get_job_starter dependency.
    """

    _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="generation")

    def start(self, session: Session, run_id: uuid.UUID) -> None:
        session.commit()
        self._executor.submit(run_job_in_new_session, run_id)


def run_job_in_new_session(run_id: uuid.UUID) -> None:
    """The background job: its own session and its own transaction."""
    session = get_sessionmaker()()
    try:
        execute_job(session, run_id)
        session.commit()
    except Exception:  # the run stays "running" and becomes failed after STALE_AFTER
        log.exception("generation run %s could not be saved", run_id)
        session.rollback()
    finally:
        session.close()


# ------------------------------------------------------------------ commands
def start_generation(
    session: Session, project: Project, request: GenerationRunRequest, starter: JobStarter
) -> uuid.UUID:
    """POST /projects/{id}/generation-runs (REQ-41 – 43, REQ-49, D4). Returns the run id."""
    project = run_repo.get_project_for_update(session, project.id)
    now = clock.now()
    # The lock date may have passed before the lock job's next minute: lock now, so the
    # run uses the snapshots and pending requests expire first (REQ-12, REQ-26). If this
    # request locked it and then answers an error below, the router keeps the lock
    # (keep_lock_on_error, Sara's review of #50).
    lock_if_due(session, project)
    if project.published_at is not None or (project.locked_at is None and now < project.lock_at):
        raise AppError("GENERATION_NOT_ALLOWED", 409)

    n_students = len(config_repo.entry_infos(session, project.id))
    lo, hi = project.min_team_size, project.max_team_size
    if not engine.can_split(n_students, lo, hi):
        raise AppError(
            "TEAM_SIZE_NOT_POSSIBLE",
            409,
            details={
                "students": n_students,
                "min": lo,
                "max": hi,
                "suggestions": [
                    {"min": a, "max": b} for a, b in engine.suggest_ranges(n_students, lo, hi)
                ],
            },
        )

    run_repo.fail_stale(session, now, older_than=STALE_AFTER)  # a dead run must not block
    facts = project_repo.state_facts(session, [project.id])[project.id]
    if facts.run_active:
        raise AppError("GENERATION_RUNNING", 409)
    if facts.has_draft and not request.confirm_replace:
        raise AppError("DRAFT_EXISTS", 409)

    importance = request.importance.model_dump(by_alias=True)
    run = run_repo.start(session, project, kind="generate", now=now, importance=importance)
    if run is None:  # another request started one a moment ago
        raise AppError("GENERATION_RUNNING", 409)
    starter.start(session, run.id)
    return run.id


def start_alternatives(session: Session, project: Project, starter: JobStarter) -> uuid.UUID:
    """POST /projects/{id}/alternative-runs (REQ-51, Compare Alternatives steps 2-3).

    Called by Liwa's alternatives router; returns the run id for 202 {runId}. With the
    project row locked it checks: published (2b, PROJECT_PUBLISHED), a draft exists
    (2a, NO_DRAFT), the class list still splits (3a, TEAM_SIZE_NOT_POSSIBLE with
    suggestions, D4) and no run is active (1a, GENERATION_RUNNING). No importance is
    passed: the run keeps the one of the last generation (REQ-51).
    """
    project = run_repo.get_project_for_update(session, project.id)
    if project.published_at is not None:
        raise AppError("PROJECT_PUBLISHED", 409)
    now = clock.now()
    run_repo.fail_stale(session, now, older_than=STALE_AFTER)  # a dead run must not block
    facts = project_repo.state_facts(session, [project.id])[project.id]
    if not facts.has_draft:
        raise AppError("NO_DRAFT", 409)
    n_students = len(config_repo.entry_infos(session, project.id))
    lo, hi = project.min_team_size, project.max_team_size
    if not engine.can_split(n_students, lo, hi):
        raise AppError(
            "TEAM_SIZE_NOT_POSSIBLE",
            409,
            details={
                "students": n_students,
                "min": lo,
                "max": hi,
                "suggestions": [
                    {"min": a, "max": b} for a, b in engine.suggest_ranges(n_students, lo, hi)
                ],
            },
        )
    if facts.run_active:
        raise AppError("GENERATION_RUNNING", 409)
    run = run_repo.start(session, project, kind="alternatives", now=now)
    if run is None:  # another request started one a moment ago
        raise AppError("GENERATION_RUNNING", 409)
    starter.start(session, run.id)
    return run.id


def execute_job(
    session: Session,
    run_id: uuid.UUID,
    *,
    time_limit_s: float = TIME_LIMIT_S,
    workers: int = ENGINE_WORKERS,
) -> None:
    """Load the snapshots, generate, save the draft, finish the run. Never raises for a
    failed run: the failure is recorded on the run and the old draft stays (REQ-48)."""
    run = run_repo.get(session, run_id)
    if run is None or run.status != "running":
        return
    if run.kind == "alternatives":
        _execute_alternatives(session, run, time_limit_s=time_limit_s, workers=workers)
        return
    error_code = None
    try:
        with session.begin_nested():  # a failure undoes everything written here
            data = load_generation_input(session, run.project_id)
            assignment = engine.generate(
                data.students,
                data.settings,
                data.accepted_pairs,
                time_limit_s=time_limit_s,
                workers=workers,
            )
            config_repo.replace_draft(session, run.project_id, assignment)
    except engine.SolverError:
        error_code = "SOLVER_ERROR"
    except ValueError:  # the class list changed since the POST and no longer splits (D4)
        error_code = "TEAM_SIZE_NOT_POSSIBLE"
    except Exception:
        log.exception("generation run %s failed", run_id)
        error_code = "INTERNAL_ERROR"
    if error_code is None:
        run_repo.mark_succeeded(session, run, clock.now())
    else:
        run_repo.mark_failed(session, run, error_code, clock.now())


def _execute_alternatives(
    session: Session, run: GenerationRun, *, time_limit_s: float, workers: int
) -> None:
    """The alternatives job (Compare Alternatives step 3, REQ-51, REQ-54, D24).

    Up to ALTERNATIVES configurations from the same snapshots, settings, importance and
    accepted pairs as the draft. Each gives at least min_changed_students(n) students other
    teammates than the draft and than the alternative before it (engine avoid=), and gets
    time_limit_s / ALTERNATIVES, so all of them fit PERF-2's 60 s.
    3b: if the engine finds fewer, the ones found are kept (decided 9 Dec); if it finds
    none, the run fails with NO_ALTERNATIVE_FOUND (REQ-54), but only for a draft that is
    still current (see below). Any failure keeps the draft and the earlier alternatives
    (3a, 3c): they are replaced inside a savepoint.

    The solve runs without the project lock (it can take 50 s), so meanwhile the instructor
    may publish, save a Modify Teams change or change the class list. The draft's id and
    revision are taken before solving; afterwards the project row is locked again (until the
    job's commit) and the alternatives are saved only for that same unpublished draft at the
    same revision. Otherwise they are discarded and the run fails (3c): STALE_REVISION
    (the draft changed), NO_DRAFT (it is gone) or PROJECT_PUBLISHED (Liwa's review of #86).
    This check runs even when the engine found nothing, so a run whose draft changed or was
    published says so instead of NO_ALTERNATIVE_FOUND (Liwa's second review of #86).
    """
    error_code = None
    try:
        with session.begin_nested():  # a failure undoes everything written here
            draft = config_repo.get_current(session, run.project_id)
            error_code = _draft_problem(draft)  # published or gone since the POST
            if error_code is None:
                base = (draft.id, draft.revision)
                data = load_generation_input(session, run.project_id)
                avoid = [[list(t.entry_ids) for t in config_repo.get_teams(session, draft.id)]]
                found = []
                for _ in range(ALTERNATIVES):
                    try:
                        found.append(
                            engine.generate(
                                data.students,
                                data.settings,
                                data.accepted_pairs,
                                time_limit_s=time_limit_s / ALTERNATIVES,
                                workers=workers,
                                avoid=avoid,
                            )
                        )
                    except engine.NoAlternativeFound:
                        break
                    avoid.append(found[-1])
                error_code = _still_current(session, run.project_id, base)
                if error_code is None and not found:
                    error_code = "NO_ALTERNATIVE_FOUND"
                elif error_code is None:
                    config_repo.replace_alternatives(session, run.project_id, found)
    except engine.SolverError:
        error_code = "SOLVER_ERROR"
    except ValueError:  # the class list changed since the POST and no longer splits (D4)
        error_code = "TEAM_SIZE_NOT_POSSIBLE"
    except Exception:
        log.exception("alternatives run %s failed", run.id)
        error_code = "INTERNAL_ERROR"
    if error_code is None:
        run_repo.mark_succeeded(session, run, clock.now())
    else:
        run_repo.mark_failed(session, run, error_code, clock.now())


def _draft_problem(configuration: TeamConfiguration | None) -> str | None:
    """Why no alternatives can be made for the project's current configuration (2a, 2b)."""
    if configuration is None:
        return "NO_DRAFT"
    if configuration.kind != "draft":
        return "PROJECT_PUBLISHED"
    return None


def _still_current(
    session: Session, project_id: uuid.UUID, base: tuple[uuid.UUID, int]
) -> str | None:
    """After the solve: lock the project row again and check that the draft `base`
    (id, revision) the alternatives were made from is still the current, unpublished draft.
    Reads fresh rows, not the ones this session loaded before the solve. Returns the reason
    to discard the alternatives, or None to save them."""
    project = run_repo.get_project_for_update(session, project_id)
    if project is not None and project.published_at is not None:
        return "PROJECT_PUBLISHED"
    current = config_repo.get_current(session, project_id, refresh=True)
    problem = _draft_problem(current)
    if problem is None and (current.id, current.revision) != base:
        problem = "STALE_REVISION"
    return problem


def fail_unfinished_runs(session_factory: Callable[[], Session] | None = None) -> None:
    """On server start (main.py): runs still "running" belonged to the old process (step 4)."""
    session = (session_factory or get_sessionmaker())()
    try:
        failed = run_repo.fail_stale(session, clock.now())
        session.commit()
        if failed:
            log.warning("marked %d unfinished generation runs as failed", len(failed))
    except Exception:  # never stop the server for this (e.g. database not reachable yet)
        log.exception("could not check for unfinished generation runs")
        session.rollback()
    finally:
        session.close()


# ------------------------------------------------------------------ reads
def get_run(session: Session, run_id: uuid.UUID, instructor_id: uuid.UUID) -> GenerationRunOut:
    """GET /generation-runs/{runId} (REQ-48): only the project's instructor; else 404."""
    run = run_repo.get(session, run_id)
    project = project_repo.get_by_id(session, run.project_id) if run else None
    if run is None or project is None or project.instructor_id != instructor_id:
        raise not_found()
    if run.status == "running":
        run_repo.fail_stale(session, clock.now(), older_than=STALE_AFTER)
    return _run_out(run)


def current_teams(session: Session, project: Project) -> ConfigurationOut:
    """GET /projects/{id}/teams (REQ-45, REQ-47, REQ-50): NO_DRAFT if never generated."""
    configuration = config_repo.get_current(session, project.id)
    if configuration is None:
        raise AppError("NO_DRAFT", 409)
    return configuration_view(session, configuration, config_repo.get_teams(session, configuration.id))


def configuration_view(
    session: Session,
    configuration: TeamConfiguration,
    team_rows: list[config_repo.TeamRow],
    *,
    infos: dict[uuid.UUID, config_repo.EntryInfo] | None = None,
) -> ConfigurationOut:
    """Evaluate stored or proposed memberships using the same project snapshots as GET teams."""
    data = load_generation_input(session, configuration.project_id)
    students = {s.entry_id: s for s in data.students}
    if infos is None:
        infos = config_repo.entry_infos(session, configuration.project_id)

    members_of = [[students[e] for e in row.entry_ids] for row in team_rows]
    evaluations = [evaluate_team(members, data.settings) for members in members_of]
    skill_names = catalog.skills_by_ids(session, {r.skill_id for r in data.settings.skill_reqs})
    role_names = catalog.roles_by_ids(session, {r.role_id for r in data.settings.role_reqs})

    def member(entry_id: uuid.UUID) -> TeamMemberOut:
        info = infos[entry_id]
        return TeamMemberOut(
            entry_id=entry_id,
            student_id=info.student_id,
            full_name=info.full_name,
            email=info.email,
            profile_incomplete=not _complete(students.get(entry_id)),
        )

    placed = {e for row in team_rows for e in row.entry_ids}
    summary = summarize(members_of, data.settings)
    return ConfigurationOut(
        configuration_id=configuration.id,
        kind=configuration.kind,
        revision=configuration.revision,
        teams=[
            TeamOut(
                id=row.team_id,
                number=row.number,
                members=[member(e) for e in row.entry_ids],
                evaluation=_evaluation_out(evaluation, skill_names, role_names),
            )
            for row, evaluation in zip(team_rows, evaluations, strict=True)
        ],
        summary=ConfigurationSummaryOut.model_validate(summary, from_attributes=True),
        unplaced_entries=[member(e) for e in infos if e not in placed],
        created_at=configuration.created_at,
    )


# ------------------------------------------------------------------ helpers
def _complete(student: StudentInput | None) -> bool:
    return student is not None and student.complete


def _run_out(run: GenerationRun) -> GenerationRunOut:
    return GenerationRunOut(
        id=run.id,
        project_id=run.project_id,
        kind=run.kind,
        status=run.status,
        error_code=run.error_code,
        started_at=run.started_at,
        finished_at=run.finished_at,
    )


def _evaluation_out(
    evaluation: TeamEvaluation, skill_names: dict, role_names: dict
) -> TeamEvaluationOut:
    """TeamEvaluation (snake_case dataclass) -> the contract's JSON, with names."""
    return TeamEvaluationOut.model_validate(
        {
            "size": evaluation.size,
            "size_status": evaluation.size_status,
            "skills": [
                {
                    "skill_id": s.skill_id,
                    "name": skill_names[s.skill_id].name,
                    "min_level": LEVEL_NAMES[s.min_level],
                    "members_needed": s.members_needed,
                    "members_qualified": s.members_qualified,
                    "members_with_skill": s.members_with_skill,
                    "status": s.status,
                }
                for s in evaluation.skills
            ],
            "experience": {
                "status": evaluation.experience.status,
                "experienced_count": evaluation.experience.experienced_count,
            },
            "roles": {
                "status": evaluation.roles.status,
                "items": [
                    {
                        "role_id": r.role_id,
                        "name": role_names[r.role_id].name,
                        "members_needed": r.members_needed,
                        "members_with_role": r.members_with_role,
                        "met": r.met,
                    }
                    for r in evaluation.roles.items
                ],
            },
            "shared_hours": {
                "status": evaluation.shared_hours.status,
                "hours": evaluation.shared_hours.hours,
                "minimum": evaluation.shared_hours.minimum,
                "slots": sorted(evaluation.shared_hours.slots),
            },
            "incomplete_entry_ids": list(evaluation.incomplete_entry_ids),
        }
    )
