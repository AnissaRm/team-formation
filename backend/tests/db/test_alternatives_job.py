"""Compare Alternatives job: start_alternatives and the alternatives run (REQ-51 - 54, D24).

Liwa's POST /projects/{id}/alternative-runs calls start_alternatives; these tests call it
directly with the job run inline (no thread), then read the run and the saved
configurations. Six students without accounts (D5), teams of 2-3, so the engine is quick.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError
from app.db.models import ClassListEntry, GenerationRun, Project, TeamConfiguration, User
from app.db.repositories import configurations as config_repo
from app.db.repositories import generation_runs as run_repo
from app.modules.generation import engine, service

NOW = datetime(2026, 12, 9, 12, tzinfo=UTC)
LOCKED = NOW - timedelta(days=1)


class InlineStarter(service.JobStarter):
    """Runs the job at once in the test's session (no commit, no thread)."""

    def start(self, session: Session, run_id: uuid.UUID) -> None:
        session.flush()
        service.execute_job(session, run_id, time_limit_s=5, workers=1)


@pytest.fixture(autouse=True)
def _clock():
    clock.set_now(NOW)


def _project(db: Session, *, students: int = 6, sizes=(2, 3), draft=True):
    """A locked project with `students` entries (no accounts) and, if asked, a draft of
    teams in class-list order."""
    instructor = User(
        email="teacher@medipol.edu.tr",
        password_hash="x",
        full_name="Dr. Teacher",
        role="instructor",
        status="active",
    )
    db.add(instructor)
    db.flush()
    project = Project(
        instructor_id=instructor.id,
        title="Library Booking App",
        course_name="Database Systems",
        min_team_size=sizes[0],
        max_team_size=sizes[1],
        lock_at=LOCKED,
        locked_at=LOCKED,
    )
    db.add(project)
    db.flush()
    entries = [
        ClassListEntry(
            project_id=project.id,
            email=f"s{i}@std.medipol.edu.tr",
            added_at=LOCKED - timedelta(days=3, minutes=-i),
        )
        for i in range(students)
    ]
    db.add_all(entries)
    db.flush()
    ids = [e.id for e in entries]
    if draft:
        sizes_ = engine.team_sizes(students, *sizes)
        teams, start = [], 0
        for size in sizes_:
            teams.append(ids[start : start + size])
            start += size
        config_repo.replace_draft(db, project.id, teams)
    return project, ids


def _start(db: Session, project: Project) -> GenerationRun:
    run_id = service.start_alternatives(db, project, InlineStarter())
    return run_repo.get(db, run_id)


def _teammates(assignment) -> dict:
    return {e: frozenset(team) - {e} for team in assignment for e in team}


def _changed(a, b) -> int:
    x, y = _teammates(a), _teammates(b)
    return sum(x[e] != y.get(e) for e in x)


def _assignment(db: Session, configuration: TeamConfiguration):
    return [list(t.entry_ids) for t in config_repo.get_teams(db, configuration.id)]


def _draft(db: Session, project: Project) -> TeamConfiguration:
    return config_repo.get_current(db, project.id)


# ------------------------------------------------------------------ normal flow
def test_two_alternatives_are_saved_and_the_draft_stays(db_session):
    """Steps 2-3, REQ-51: two alternatives, each placing every student once and differing
    from the draft and from each other by at least max(2, n/10) students (P8)."""
    project, ids = _project(db_session)
    draft = _draft(db_session, project)
    before = (draft.id, draft.revision, _assignment(db_session, draft))

    run = _start(db_session, project)
    assert (run.kind, run.status, run.error_code) == ("alternatives", "succeeded", None)

    alternatives = config_repo.get_alternatives(db_session, project.id)
    assert [a.revision for a in alternatives] == [1, 2]
    first, second = (_assignment(db_session, a) for a in alternatives)
    for alt in (first, second):
        assert sorted(e for team in alt for e in team) == sorted(ids)
    need = engine.min_changed_students(len(ids))
    assert _changed(first, before[2]) >= need
    assert _changed(second, before[2]) >= need
    assert _changed(second, first) >= need
    now = _draft(db_session, project)
    assert (now.id, now.revision, _assignment(db_session, now)) == before


def test_new_alternatives_replace_the_earlier_ones(db_session):
    """7b: generating new alternatives replaces the earlier ones; the draft stays."""
    project, _ = _project(db_session)
    _start(db_session, project)
    old = {a.id for a in config_repo.get_alternatives(db_session, project.id)}

    run = _start(db_session, project)
    assert run.status == "succeeded"
    new = config_repo.get_alternatives(db_session, project.id)
    assert len(new) == 2 and old.isdisjoint(a.id for a in new)
    kinds = db_session.scalars(
        select(TeamConfiguration.kind).where(TeamConfiguration.project_id == project.id)
    ).all()
    assert sorted(kinds) == ["alternative", "alternative", "draft"]


def test_one_alternative_found_is_kept(db_session, monkeypatch):
    """3b (decided 9 Dec): the engine finds the first alternative but no second one; the
    first is saved and the run succeeds."""
    project, _ = _project(db_session)
    real = engine.generate

    def first_only(*args, avoid=(), **kwargs):
        if len(avoid) > 1:
            raise engine.NoAlternativeFound("none left")
        return real(*args, avoid=avoid, **kwargs)

    monkeypatch.setattr(engine, "generate", first_only)
    run = _start(db_session, project)
    assert run.status == "succeeded"
    assert [a.revision for a in config_repo.get_alternatives(db_session, project.id)] == [1]


# ------------------------------------------------------------------ alternate flows
def test_no_alternative_exists(db_session):
    """3b, REQ-54: 4 students in one team of 4 can only be split one way. The run fails
    with NO_ALTERNATIVE_FOUND and the draft stays."""
    project, _ = _project(db_session, students=4, sizes=(4, 4))
    draft = _draft(db_session, project)

    run = _start(db_session, project)
    assert (run.status, run.error_code) == ("failed", "NO_ALTERNATIVE_FOUND")
    assert config_repo.get_alternatives(db_session, project.id) == []
    assert (_draft(db_session, project).id, _draft(db_session, project).revision) == (
        draft.id,
        draft.revision,
    )


def test_solver_error_keeps_the_earlier_alternatives(db_session, monkeypatch):
    """3c: a solver error fails the run; the draft and the earlier alternatives stay."""
    project, _ = _project(db_session)
    _start(db_session, project)
    before = [a.id for a in config_repo.get_alternatives(db_session, project.id)]

    def broken(*args, **kwargs):
        raise engine.SolverError("solver status MODEL_INVALID")

    monkeypatch.setattr(engine, "generate", broken)
    run = _start(db_session, project)
    assert (run.status, run.error_code) == ("failed", "SOLVER_ERROR")
    assert [a.id for a in config_repo.get_alternatives(db_session, project.id)] == before


def test_no_draft_yet(db_session):
    """2a: no draft, nothing started."""
    project, _ = _project(db_session, draft=False)
    with pytest.raises(AppError) as err:
        service.start_alternatives(db_session, project, InlineStarter())
    assert (err.value.status, err.value.code) == (409, "NO_DRAFT")
    assert db_session.scalar(select(GenerationRun)) is None


def test_after_publication(db_session):
    """2b: Compare Alternatives is not available after publication."""
    project, _ = _project(db_session)
    project.published_at = NOW - timedelta(hours=1)
    db_session.flush()
    with pytest.raises(AppError) as err:
        service.start_alternatives(db_session, project, InlineStarter())
    assert (err.value.status, err.value.code) == (409, "PROJECT_PUBLISHED")


def test_team_sizes_no_longer_possible(db_session):
    """3a, D4: the settings changed since generation and 6 students no longer split into
    teams of 4-5; nothing is started and the suggestions come back."""
    project, _ = _project(db_session)
    project.min_team_size, project.max_team_size = 4, 5
    db_session.flush()
    with pytest.raises(AppError) as err:
        service.start_alternatives(db_session, project, InlineStarter())
    assert (err.value.status, err.value.code) == (409, "TEAM_SIZE_NOT_POSSIBLE")
    assert err.value.details["students"] == 6
    assert db_session.scalar(select(GenerationRun)) is None


def test_one_run_at_a_time(db_session):
    """1a: a second request while a run is active."""
    project, _ = _project(db_session)
    db_session.add(GenerationRun(project_id=project.id, kind="generate", started_at=NOW))
    db_session.flush()
    with pytest.raises(AppError) as err:
        service.start_alternatives(db_session, project, InlineStarter())
    assert (err.value.status, err.value.code) == (409, "GENERATION_RUNNING")


def test_a_new_generation_removes_the_alternatives(db_session):
    """REQ-51: alternatives belong to one draft; a new draft (replace_draft) drops them."""
    project, ids = _project(db_session)
    _start(db_session, project)
    config_repo.replace_draft(db_session, project.id, [ids[:3], ids[3:]])
    assert config_repo.get_alternatives(db_session, project.id) == []


# ------------------------------------------------------------------ changes during the solve
def _change_during_solve(monkeypatch, change, *, finds: bool = True) -> None:
    """The first engine call runs `change` first, as another request would while the job
    solves without the project lock. The changes are core UPDATEs that do not touch the
    objects this session already loaded, like a commit from another transaction.
    finds=False: the engine then finds no alternative at all (NoAlternativeFound)."""
    real = engine.generate
    done = []

    def generate(*args, **kwargs):
        if not done:
            done.append(True)
            change()
        if not finds:
            raise engine.NoAlternativeFound("none left")
        return real(*args, **kwargs)

    monkeypatch.setattr(engine, "generate", generate)


def test_draft_changed_during_the_job_discards_the_results(db_session, monkeypatch):
    """Liwa's review of #86 (REQ-51, 3c): a Modify Teams save or a class-list change raises
    the draft's revision while the engine runs. The new alternatives are discarded, the run
    fails with STALE_REVISION, and the draft and the earlier alternatives stay."""
    project, _ = _project(db_session)
    _start(db_session, project)
    earlier = [a.id for a in config_repo.get_alternatives(db_session, project.id)]
    draft = _draft(db_session, project)
    draft_id, revision = draft.id, draft.revision

    def save_a_change_elsewhere():
        db_session.execute(
            update(TeamConfiguration)
            .where(TeamConfiguration.id == draft_id)
            .values(revision=TeamConfiguration.revision + 1)
            .execution_options(synchronize_session=False)
        )

    _change_during_solve(monkeypatch, save_a_change_elsewhere)
    run = _start(db_session, project)
    assert (run.status, run.error_code) == ("failed", "STALE_REVISION")
    assert [a.id for a in config_repo.get_alternatives(db_session, project.id)] == earlier
    now = config_repo.get_current(db_session, project.id, refresh=True)
    assert (now.id, now.kind, now.revision) == (draft_id, "draft", revision + 1)


def test_published_during_the_job_saves_nothing(db_session, monkeypatch):
    """Liwa's review of #86 (2b, REQ-66): the instructor publishes while the engine runs.
    Nothing is saved, so no alternatives appear after publication, and the run fails with
    PROJECT_PUBLISHED."""
    project, _ = _project(db_session)
    draft_id = _draft(db_session, project).id

    def publish_elsewhere():
        db_session.execute(
            update(Project)
            .where(Project.id == project.id)
            .values(published_at=NOW)
            .execution_options(synchronize_session=False)
        )
        db_session.execute(
            update(TeamConfiguration)
            .where(TeamConfiguration.id == draft_id)
            .values(kind="published")
            .execution_options(synchronize_session=False)
        )

    _change_during_solve(monkeypatch, publish_elsewhere)
    run = _start(db_session, project)
    assert (run.status, run.error_code) == ("failed", "PROJECT_PUBLISHED")
    assert config_repo.get_alternatives(db_session, project.id) == []


def test_draft_changed_during_a_solve_that_finds_nothing(db_session, monkeypatch):
    """Liwa's second review of #86 (3c): the engine finds no alternative, but meanwhile the
    draft's revision was raised. The run fails with STALE_REVISION, not
    NO_ALTERNATIVE_FOUND (that answer was about a draft that no longer exists), and the
    draft and the earlier alternatives stay."""
    project, _ = _project(db_session)
    _start(db_session, project)
    earlier = [a.id for a in config_repo.get_alternatives(db_session, project.id)]
    draft = _draft(db_session, project)
    draft_id, revision = draft.id, draft.revision

    def save_a_change_elsewhere():
        db_session.execute(
            update(TeamConfiguration)
            .where(TeamConfiguration.id == draft_id)
            .values(revision=TeamConfiguration.revision + 1)
            .execution_options(synchronize_session=False)
        )

    _change_during_solve(monkeypatch, save_a_change_elsewhere, finds=False)
    run = _start(db_session, project)
    assert (run.status, run.error_code) == ("failed", "STALE_REVISION")
    assert [a.id for a in config_repo.get_alternatives(db_session, project.id)] == earlier
    now = config_repo.get_current(db_session, project.id, refresh=True)
    assert (now.id, now.kind, now.revision) == (draft_id, "draft", revision + 1)


def test_published_during_a_solve_that_finds_nothing(db_session, monkeypatch):
    """Liwa's second review of #86 (2b, REQ-66): the engine finds no alternative, but
    meanwhile the instructor published. The run fails with PROJECT_PUBLISHED, not
    NO_ALTERNATIVE_FOUND, and nothing is saved."""
    project, _ = _project(db_session)
    draft_id = _draft(db_session, project).id

    def publish_elsewhere():
        db_session.execute(
            update(Project)
            .where(Project.id == project.id)
            .values(published_at=NOW)
            .execution_options(synchronize_session=False)
        )
        db_session.execute(
            update(TeamConfiguration)
            .where(TeamConfiguration.id == draft_id)
            .values(kind="published")
            .execution_options(synchronize_session=False)
        )

    _change_during_solve(monkeypatch, publish_elsewhere, finds=False)
    run = _start(db_session, project)
    assert (run.status, run.error_code) == ("failed", "PROJECT_PUBLISHED")
    assert config_repo.get_alternatives(db_session, project.id) == []
