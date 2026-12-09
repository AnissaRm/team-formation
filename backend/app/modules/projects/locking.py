"""Keep a lock when the same request then answers with an error (REQ-26). Owner: Sara.

Yosr's ensure_locked() locks a project inside the caller's transaction: snapshots, pending
requests expired, request_expired sent to each sender. If the same HTTP request then
answers with an AppError (for example REQUEST_NOT_PENDING for an accept that arrives after
the lock date, or REQUESTS_CLOSED for a send), get_db rolls the whole transaction back,
and the lock with it, although the answer already says "expired" (Liwa's review of #58).

    from app.modules.projects.locking import keep_lock_on_error, lock_if_due

    lock_if_due(db, project)                                     # in the service
    return keep_lock_on_error(db, lambda: service.do(db, ...))   # in the router

When this request locked the project and the service then raises an AppError, the error is
answered as a normal response, so the transaction (the lock and nothing else) is kept.
This is safe because every service that uses it checks all its rules before its first
write: the lock is the only change when an error is raised. Any other exception, or an
error in a request that did not lock, rolls back as usual.
"""

from __future__ import annotations

from collections.abc import Callable

from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.errors import AppError, error_body
from app.db.models import Project
from app.modules.profiles.lock_job import ensure_locked

LOCKED_NOW = "projects.locked_now"  # key in Session.info, set only while one call runs


def lock_if_due(db: Session, project: Project) -> bool:
    """ensure_locked, remembering for keep_lock_on_error that this request locked it."""
    locked = ensure_locked(db, project)
    if locked:
        db.info[LOCKED_NOW] = True
    return locked


def keep_lock_on_error[T](db: Session, call: Callable[[], T]) -> T | JSONResponse:
    """Run one service call; if it locked the project and then raised an AppError, answer
    the error without rolling the lock back."""
    db.info.pop(LOCKED_NOW, None)
    try:
        return call()
    except AppError as err:
        if not db.info.get(LOCKED_NOW):
            raise
        body = error_body(err.code, err.details, err.fields)
        return JSONResponse(body, status_code=err.status)
    finally:
        db.info.pop(LOCKED_NOW, None)
