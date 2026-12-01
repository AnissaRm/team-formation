"""Shared Idempotency-Key helper against a real database. Owner: Sara, reviewer: Yosr.

Covers REL-2 (a repeated command returns the first response) and decision D33.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.db.models import IdempotencyKey
from app.db.repositories import idempotency, users

T0 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
RUN = uuid4().hex[:8]


def _user(db, name="hoca"):
    u = users.create_pending(
        db,
        email=f"{name}.{RUN}.{uuid4().hex[:4]}@medipol.edu.tr",
        password_hash="h",
        full_name="Hoca",
        role="instructor",
    )
    users.activate(db, u)
    return u


def test_first_use_claims_the_key(db_session):
    u, key = _user(db_session), uuid4()
    assert idempotency.begin(db_session, user_id=u.id, key=key, now=T0) is None
    assert db_session.get(IdempotencyKey, (key, u.id)) is not None


def test_saved_response_is_replayed(db_session):
    u, key = _user(db_session), uuid4()
    idempotency.begin(db_session, user_id=u.id, key=key, now=T0)
    body = {"id": str(uuid4()), "createdAt": T0}
    idempotency.save(db_session, user_id=u.id, key=key, status_code=201, body=body)

    stored = idempotency.begin(db_session, user_id=u.id, key=key, now=T0 + timedelta(minutes=5))
    assert stored is not None
    assert (stored.status_code, stored.body) == (
        201,
        {"id": body["id"], "createdAt": T0.isoformat()},
    )
    r = stored.as_response()
    assert r.status_code == 201 and r.body.startswith(b'{"id"')


def test_save_again_replaces_the_response(db_session):
    """D32: after the notify step the stored response gets notificationFailed."""
    u, key = _user(db_session), uuid4()
    idempotency.begin(db_session, user_id=u.id, key=key, now=T0)
    idempotency.save(db_session, user_id=u.id, key=key, status_code=200, body={"ok": True})
    idempotency.save(
        db_session,
        user_id=u.id,
        key=key,
        status_code=200,
        body={"ok": True, "notificationFailed": True},
    )
    stored = idempotency.begin(db_session, user_id=u.id, key=key, now=T0)
    assert stored.body == {"ok": True, "notificationFailed": True}


def test_same_key_other_user_is_separate(db_session):
    a, b, key = _user(db_session, "a"), _user(db_session, "b"), uuid4()
    idempotency.begin(db_session, user_id=a.id, key=key, now=T0)
    idempotency.save(db_session, user_id=a.id, key=key, status_code=201, body={"x": 1})
    assert idempotency.begin(db_session, user_id=b.id, key=key, now=T0) is None


def test_key_older_than_24_hours_is_unused(db_session):
    """Contract section 7: rows older than 24 hours no longer count."""
    u, key = _user(db_session), uuid4()
    idempotency.begin(db_session, user_id=u.id, key=key, now=T0)
    idempotency.save(db_session, user_id=u.id, key=key, status_code=201, body={"x": 1})
    later = T0 + idempotency.KEEP_FOR
    assert idempotency.begin(db_session, user_id=u.id, key=key, now=later) is None
    assert db_session.get(IdempotencyKey, (key, u.id)).response == {}


def test_claimed_but_never_saved_starts_again(db_session):
    """A claim without a response (the work failed) does not block the next try."""
    u, key = _user(db_session), uuid4()
    idempotency.begin(db_session, user_id=u.id, key=key, now=T0)
    assert idempotency.begin(db_session, user_id=u.id, key=key, now=T0) is None
