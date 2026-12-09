"""Verification and reset emails leave only after a successful commit (Liwa, #34).

Each test makes the request's commit fail and checks that no email was sent and nothing
was saved. On the old code (mail queued, commit at the end of the request) the email was
already in the outbox.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core import email
from app.db.models import AuthToken, User

STUDENT = "ali@std.medipol.edu.tr"
PASSWORD = "correct horse"


@pytest.fixture(autouse=True)
def _empty_outbox():
    email.outbox.clear()
    yield
    email.outbox.clear()


def failing_client(app, db_session, monkeypatch) -> TestClient:
    """From now on every commit fails; the client answers 500 instead of raising."""

    def commit_fails() -> None:
        raise RuntimeError("commit failed (test)")

    monkeypatch.setattr(db_session, "commit", commit_fails)
    return TestClient(app, headers={"X-Requested-With": "fetch"}, raise_server_exceptions=False)


def register(client, address=STUDENT):
    return client.post(
        "/api/v1/auth/register",
        json={"fullName": "Ali Veli", "email": address, "password": PASSWORD},
    )


def tokens(db_session) -> int:
    return len(db_session.scalars(select(AuthToken)).all())


def test_register_sends_nothing_when_commit_fails(app, db_session, monkeypatch):
    with failing_client(app, db_session, monkeypatch) as failing:
        assert register(failing).status_code == 500
    assert email.outbox == []
    assert db_session.scalars(select(User)).first() is None
    assert tokens(db_session) == 0


@pytest.mark.parametrize(
    "path", ["/api/v1/auth/resend-verification", "/api/v1/auth/forgot-password"]
)
def test_link_emails_send_nothing_when_commit_fails(client, app, db_session, monkeypatch, path):
    assert register(client).status_code == 201  # a pending account, committed normally
    email.outbox.clear()
    before = tokens(db_session)
    with failing_client(app, db_session, monkeypatch) as failing:
        assert failing.post(path, json={"email": STUDENT}).status_code == 500
    assert email.outbox == []
    assert tokens(db_session) == before


def test_mail_still_sent_after_a_good_commit(client):
    assert register(client).status_code == 201
    [mail] = email.outbox
    assert mail.to == STUDENT and mail.template == "verify_email"
