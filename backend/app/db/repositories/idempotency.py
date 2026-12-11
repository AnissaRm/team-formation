"""Idempotency-Key replay: the one shared helper (REL-2, decision D33). Owner: Sara, reviewer: Yosr.

Used by POST /projects (Sara) and POST .../teams/changes (Liwa). The front end creates the
key when the form or preview opens; repeating a command with the same key returns the first
response instead of doing the work twice (contract section 4).

How to use it, inside the request's one transaction (get_db):

    stored = idempotency.begin(db, user_id=user.id, key=key)
    if stored is not None:
        return stored.as_response()          # replay: nothing is done again
    ... do the work ...
    idempotency.save(db, user_id=user.id, key=key, status_code=201, body=view)

- begin() claims the key with INSERT ... ON CONFLICT DO NOTHING. A second request with the
  same key that arrives while the first is still running waits on the primary key until the
  first commits, then gets its stored response. If the first fails, its transaction (and so
  the claim) is rolled back and the second runs normally. Failed requests are never stored.
- save() writes the response in the same transaction as the work, so the key and the change
  are saved together or not at all.
- save() may be called again later to replace the stored response. D32: for team_changed and
  teams_published the notifications are created after the commit; the caller then calls
  save() again in that second step with notificationFailed set, so a replay returns the
  same answer as the first call.
- A key is scoped to its user (primary key (key, user_id)). Rows are deleted after 24 hours
  (contract section 7); an older row that still exists is treated as unused.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core import clock
from app.db.models import IdempotencyKey

KEEP_FOR = timedelta(hours=24)
_IN_PROGRESS: dict[str, Any] = {}  # placeholder until save(); never seen by another request


@dataclass(frozen=True)
class StoredResponse:
    status_code: int
    body: Any
    pending_notification: dict | None = None

    def as_response(self) -> JSONResponse:
        """The first response again, with its status code."""
        return JSONResponse(content=self.body, status_code=self.status_code)


def begin(
    session: Session, *, user_id: uuid.UUID, key: uuid.UUID, now: datetime | None = None
) -> StoredResponse | None:
    """Claim `key` for this request. Returns the stored response if the key was used before
    by this user (replay), or None if this request should do the work and then call save()."""
    now = now or clock.now()
    claimed = session.scalar(
        insert(IdempotencyKey)
        .values(key=key, user_id=user_id, response=_IN_PROGRESS, created_at=now)
        .on_conflict_do_nothing(index_elements=["key", "user_id"])
        .returning(IdempotencyKey.key)
    )
    if claimed is not None:
        return None

    row = session.scalars(
        select(IdempotencyKey)
        .where(IdempotencyKey.key == key, IdempotencyKey.user_id == user_id)
        .with_for_update()
    ).one()
    if row.created_at <= now - KEEP_FOR or not row.response:
        # Expired (not yet deleted), or never completed: start again with this request.
        row.created_at = now
        row.response = _IN_PROGRESS
        session.flush()
        return None
    return StoredResponse(
        status_code=row.response["status"],
        body=row.response["body"],
        pending_notification=row.response.get("pendingNotification"),
    )


def save(
    session: Session,
    *,
    user_id: uuid.UUID,
    key: uuid.UUID,
    status_code: int,
    body: Any,
    pending_notification: dict | None = None,
) -> None:
    """Store the response of the request that claimed `key` (or replace it, see D32)."""
    response = {"status": status_code, "body": jsonable_encoder(body, by_alias=True)}
    if pending_notification is not None:
        # Private replay metadata; a retry can finish D32 if the first worker stopped after commit.
        response["pendingNotification"] = jsonable_encoder(pending_notification)
    session.execute(
        update(IdempotencyKey)
        .where(IdempotencyKey.key == key, IdempotencyKey.user_id == user_id)
        .values(response=response)
    )
    session.flush()


__all__ = ["KEEP_FOR", "StoredResponse", "begin", "save"]
