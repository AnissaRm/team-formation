"""GenerationRunRepo: generation and alternatives runs (REQ-41 – 43, REQ-48, REQ-51).

Plain functions that take a Session. They never commit: the caller's transaction decides.
Written by Anissa for the generation runs (decision D34, like D28), reviewed by Yosr.

Rules
- One running run per project (index uq_generation_runs_one_running): start() returns
  None instead of a second run, also when two requests race.
- A finished run always has finished_at (check ck_generation_runs_finished_at_matches_status).
- Times come from the caller (core.clock.now()), never from the database clock, so tests
  can move the clock.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from datetime import datetime, timedelta

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import GenerationRun, Project


# ------------------------------------------------------------------ reads
def get(session: Session, run_id: uuid.UUID) -> GenerationRun | None:
    return session.get(GenerationRun, run_id)


def get_project_for_update(session: Session, project_id: uuid.UUID) -> Project | None:
    """The project row locked FOR UPDATE until the transaction ends.

    Serializes "start a run" with the other changes of the same project (publish, settings,
    class list), so the state checks of POST generation-runs stay true until the commit.
    Here rather than in projects.py so that it does not collide with Sara's open #16.
    """
    return session.get(Project, project_id, with_for_update=True, populate_existing=True)


# ------------------------------------------------------------------ writes
def start(
    session: Session,
    project: Project,
    *,
    kind: str,
    now: datetime,
    importance: Mapping[str, str] | None = None,
) -> GenerationRun | None:
    """Insert a running run (kind: generate / alternatives) and return it.

    importance: the instructor's criterion importance for this run (REQ-42); stored on the
    project, so the job and later alternatives use the same values. None keeps it.
    Returns None if the project already has a running run (Generate Teams 5b).
    """
    run = GenerationRun(project_id=project.id, kind=kind, status="running", started_at=now)
    savepoint = session.begin_nested()
    if importance is not None:
        project.importance = dict(importance)
    session.add(run)
    try:
        savepoint.commit()  # flushes both inside the savepoint
    except IntegrityError as exc:
        savepoint.rollback()
        if "uq_generation_runs_one_running" in str(exc.orig):
            return None
        raise
    return run


def mark_succeeded(session: Session, run: GenerationRun, now: datetime) -> None:
    run.status = "succeeded"
    run.error_code = None
    run.finished_at = now
    session.flush()


def mark_failed(session: Session, run: GenerationRun, error_code: str, now: datetime) -> None:
    """error_code: SOLVER_ERROR, TEAM_SIZE_NOT_POSSIBLE, NO_ALTERNATIVE_FOUND, INTERNAL_ERROR,
    or for an alternatives run whose draft changed meanwhile: STALE_REVISION, NO_DRAFT or
    PROJECT_PUBLISHED."""
    run.status = "failed"
    run.error_code = error_code
    run.finished_at = now
    session.flush()


def fail_stale(
    session: Session, now: datetime, older_than: timedelta | None = None
) -> list[uuid.UUID]:
    """Mark running runs as failed with INTERNAL_ERROR; returns their ids.

    older_than=None: every running run (on server start the process that ran them is gone).
    older_than=timedelta(minutes=10): only runs started before now - 10 minutes.
    """
    condition = GenerationRun.status == "running"
    if older_than is not None:
        condition = condition & (GenerationRun.started_at < now - older_than)
    rows = session.execute(
        update(GenerationRun)
        .where(condition)
        .values(status="failed", error_code="INTERNAL_ERROR", finished_at=now)
        .returning(GenerationRun.id)
        .execution_options(synchronize_session=False)
    )
    ids = [row.id for row in rows]
    for loaded in list(session.identity_map.values()):  # loaded runs show the new status
        if isinstance(loaded, GenerationRun) and loaded.id in ids:
            session.expire(loaded)
    return ids