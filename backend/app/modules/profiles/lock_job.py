"""Lock job and project snapshots (REQ-12, REQ-26). Owner: Yosr.

What the other modules call

    from app.modules.profiles.lock_job import ensure_locked, snapshot_for_new_entry

    ensure_locked(session, project)        # first line of every project-scoped service call
    snapshot_for_new_entry(session, entry) # after adding a student to a locked project

- ensure_locked(session, project): if the lock date has passed and the project is not
  locked yet, then in the caller's transaction, with the project row locked FOR UPDATE:
  one snapshot per class-list entry (latest version saved before the lock date, or none),
  every pending teammate request becomes expired, each sender gets a request_expired
  notification, and locked_at is set. Returns True only for the call that locked it.
  Safe to call any number of times and from two processes at once.
- snapshot_for_new_entry(session, entry): Sara's class-list code calls it for each entry it
  adds. If the project is locked, the entry gets a snapshot of the student's live profile
  at that moment (REQ-12); otherwise nothing happens, because the lock job takes it later.
- The scheduler (APScheduler, one background thread, every minute) runs run_lock_job(),
  so requests expire at the lock date even if nobody opens the project (REQ-26). It is
  started and stopped by the app's lifespan in app/main.py. Set LOCK_JOB_ENABLED=false to
  turn it off (the tests do).

None of these commit: the request (get_db) or run_lock_job commits.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from datetime import timedelta

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy.orm import Session

from app.core import clock
from app.db.models import ClassListEntry, ProfileSnapshot, Project
from app.db.repositories import lock as lock_repo
from app.db.repositories import projects as project_repo
from app.db.repositories import teammate_requests as request_repo
from app.db.session import get_sessionmaker

_log = logging.getLogger(__name__)

JOB_ID = "lock_job"
INTERVAL = timedelta(minutes=1)


# ------------------------------------------------------------------ lock
def ensure_locked(session: Session, project: Project) -> bool:
    """Lock `project` now if its lock date has passed. True if this call locked it."""
    now = clock.now()
    if project.locked_at is not None or project.lock_at > now:
        return False  # the common case: no query, no row lock
    locked = lock_repo.get_for_update(session, project.id)
    if locked is None or locked.locked_at is not None:
        return False  # another request or the scheduler locked it first
    lock_repo.snapshot_class_list(session, locked.id, locked.lock_at)
    expired = request_repo.expire_pending(session, locked.id, now)
    names = lock_repo.full_names(session, (r.receiver_id for r in expired))
    lock_repo.add_notifications(
        session,
        (
            (
                r.sender_id,
                "request_expired",
                locked.id,
                {"projectTitle": locked.title, "otherStudentName": names.get(r.receiver_id, "")},
            )
            for r in expired
        ),
        now,
    )
    lock_repo.mark_locked(session, locked, now)
    _log.info("locked project %s: %d pending request(s) expired", locked.id, len(expired))
    return True


def snapshot_for_new_entry(session: Session, entry: ClassListEntry) -> ProfileSnapshot | None:
    """Snapshot for a student added after the lock (REQ-12). None if the project is not
    locked yet (the lock job will take the snapshot). Call ensure_locked first."""
    project = project_repo.get_by_id(session, entry.project_id)
    if project is None or project.locked_at is None:
        return None
    return lock_repo.snapshot_entry(session, entry, clock.now())


# ------------------------------------------------------------- scheduler
def lock_due_projects(session: Session) -> list[uuid.UUID]:
    """Lock every project whose lock date has passed. Each project in its own savepoint:
    a failure is logged and the others still lock. Does not commit."""
    done: list[uuid.UUID] = []
    for project_id in lock_repo.due_project_ids(session, clock.now()):
        try:
            with session.begin_nested():
                project = project_repo.get_by_id(session, project_id)
                if project is not None and ensure_locked(session, project):
                    done.append(project_id)
        except Exception:
            _log.exception("lock job failed for project %s", project_id)
    return done


def run_lock_job(session_factory: Callable[[], Session] | None = None) -> list[uuid.UUID]:
    """One run of the scheduled job: lock all due projects and commit."""
    session = (session_factory or get_sessionmaker())()
    try:
        done = lock_due_projects(session)
        session.commit()
        return done
    except Exception:
        session.rollback()
        _log.exception("lock job run failed")
        return []
    finally:
        session.close()


_scheduler: BackgroundScheduler | None = None


def start_scheduler() -> BackgroundScheduler:
    """Start the every-minute lock job in a background thread (first run at once)."""
    global _scheduler
    if _scheduler is None:
        scheduler = BackgroundScheduler(timezone="UTC")
        scheduler.add_job(
            run_lock_job,
            IntervalTrigger(seconds=int(INTERVAL.total_seconds())),
            id=JOB_ID,
            max_instances=1,
            coalesce=True,
            next_run_time=clock.now(),
        )
        scheduler.start()
        _scheduler = scheduler
    return _scheduler


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
