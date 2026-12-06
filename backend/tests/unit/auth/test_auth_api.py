"""Accounts endpoints (REQ-1 – 7) through the real app on the test database."""

from __future__ import annotations

import re
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core import clock, email, security
from app.core.config import get_settings
from app.db.models import AuthToken, ClassListEntry, Project, User

STUDENT = "ali@std.medipol.edu.tr"
PASSWORD = "correct horse"


@pytest.fixture(autouse=True)
def _empty_outbox():
    email.outbox.clear()
    yield
    email.outbox.clear()


def code(r):
    return r.status_code, r.json().get("error", {}).get("code") if r.content else None


def register(client, address=STUDENT, password=PASSWORD, name="Ali Veli"):
    return client.post(
        "/api/v1/auth/register", json={"fullName": name, "email": address, "password": password}
    )


def last_token(template="verify_email"):
    mail = [m for m in email.outbox if m.template == template][-1]
    return re.search(r"token=([\w-]+)", mail.params["link"]).group(1)


def active_user(client, address=STUDENT, password=PASSWORD):
    assert register(client, address, password).status_code == 201
    assert client.post("/api/v1/auth/verify", json={"token": last_token()}).status_code == 204


# ------------------------------------------------------------------ register
def test_register_creates_pending_student_and_sends_link(client, db_session):
    r = register(client)
    assert r.status_code == 201
    assert r.json() == {"email": STUDENT, "status": "pending"}
    user = db_session.scalars(select(User).where(User.email == STUDENT)).one()
    assert (user.role, user.status, user.full_name) == ("student", "pending", "Ali Veli")
    assert security.verify_password(PASSWORD, user.password_hash)
    [mail] = email.outbox
    assert mail.to == STUDENT and mail.template == "verify_email"
    assert mail.params["link"].startswith(f"{get_settings().app_base_url}/verify?token=")
    assert "24" in mail.body


def test_register_instructor_role_from_domain(client, db_session):
    assert register(client, "Hoca@Medipol.edu.tr").status_code == 201
    assert db_session.scalars(select(User.role)).one() == "instructor"


def test_register_wrong_domain(client, db_session):
    r = register(client, "x@evil-medipol.edu.tr")
    assert code(r) == (422, "EMAIL_DOMAIN_NOT_ALLOWED")
    assert r.json()["error"]["fields"] == {"email": "INVALID_EMAIL"}
    assert db_session.scalars(select(User)).first() is None
    assert email.outbox == []


def test_register_existing_email_ignoring_case(client):
    assert register(client).status_code == 201
    assert code(register(client, STUDENT.upper())) == (409, "EMAIL_ALREADY_REGISTERED")
    assert len(email.outbox) == 1


@pytest.mark.parametrize(
    ("body", "fields"),
    [
        ({"fullName": "  ", "email": STUDENT, "password": PASSWORD}, {"fullName": "REQUIRED"}),
        ({"fullName": "A", "email": STUDENT, "password": "1234567"}, {"password": "TOO_SHORT"}),
        (
            {"fullName": "A", "email": "not-an-email", "password": PASSWORD},
            {"email": "INVALID_EMAIL"},
        ),
        ({"email": STUDENT}, {"fullName": "REQUIRED", "password": "REQUIRED"}),
    ],
)
def test_register_validation(client, body, fields):
    r = client.post("/api/v1/auth/register", json=body)
    assert code(r) == (422, "VALIDATION_ERROR")
    assert r.json()["error"]["fields"] == fields


def test_eight_character_password_is_enough(client):
    assert register(client, password="12345678").status_code == 201  # D7


# -------------------------------------------------------------------- verify
def test_verify_activates_once(client, db_session):
    register(client)
    token = last_token()
    assert client.post("/api/v1/auth/verify", json={"token": token}).status_code == 204
    assert db_session.scalars(select(User.status)).one() == "active"
    again = client.post("/api/v1/auth/verify", json={"token": token})
    assert code(again) == (409, "TOKEN_INVALID_OR_EXPIRED")


def test_verify_link_expires_after_24_hours(client):
    register(client)
    clock.advance(hours=24, seconds=1)
    r = client.post("/api/v1/auth/verify", json={"token": last_token()})
    assert code(r) == (409, "TOKEN_INVALID_OR_EXPIRED")


def test_verify_unknown_token(client):
    r = client.post("/api/v1/auth/verify", json={"token": "nope"})
    assert code(r) == (409, "TOKEN_INVALID_OR_EXPIRED")


def test_verify_links_class_list_entries(client, db_session):
    hoca = User(
        email="hoca@medipol.edu.tr",
        password_hash="h",
        full_name="Hoca",
        role="instructor",
        status="active",
    )
    db_session.add(hoca)
    db_session.flush()
    project = Project(
        instructor_id=hoca.id,
        title="P",
        course_name="SE",
        min_team_size=3,
        max_team_size=5,
        lock_at=clock.now() + timedelta(days=7),
    )
    db_session.add(project)
    db_session.flush()
    db_session.add(ClassListEntry(project_id=project.id, email=STUDENT.upper()))
    db_session.flush()

    active_user(client)
    entry = db_session.scalars(select(ClassListEntry)).one()
    db_session.refresh(entry)
    user = db_session.scalars(select(User).where(User.email == STUDENT)).one()
    assert entry.student_id == user.id


def test_resend_gives_a_new_link_and_the_old_one_stops_working(client):
    register(client)
    old = last_token()
    r = client.post("/api/v1/auth/resend-verification", json={"email": STUDENT})
    assert r.status_code == 202
    new = last_token()
    assert new != old
    assert code(client.post("/api/v1/auth/verify", json={"token": old}))[0] == 409
    assert client.post("/api/v1/auth/verify", json={"token": new}).status_code == 204


@pytest.mark.parametrize("address", ["nobody@std.medipol.edu.tr", STUDENT])
def test_resend_same_answer_and_no_mail_unless_pending(client, address):
    active_user(client)
    email.outbox.clear()
    r = client.post("/api/v1/auth/resend-verification", json={"email": address})
    assert r.status_code == 202 and r.content == b""
    assert email.outbox == []


# --------------------------------------------------------------------- login
def test_login_sets_session_cookie_and_me_works(client):
    active_user(client)
    r = client.post("/api/v1/auth/login", json={"email": STUDENT.upper(), "password": PASSWORD})
    assert r.status_code == 200
    body = r.json()
    assert body["email"] == STUDENT and body["role"] == "student" and body["language"] == "en"
    assert set(body) == {"id", "email", "fullName", "role", "language"}
    cookie = r.headers["set-cookie"]
    assert "session=" in cookie and "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
    assert "Max-Age=28800" in cookie  # D6: 8 hours
    assert client.get("/api/v1/auth/me").json() == body


@pytest.mark.parametrize(
    ("address", "password"), [(STUDENT, "wrong password"), ("nobody@std.medipol.edu.tr", PASSWORD)]
)
def test_login_wrong_email_or_password_same_error(client, address, password):
    active_user(client)
    r = client.post("/api/v1/auth/login", json={"email": address, "password": password})
    assert code(r) == (401, "INVALID_CREDENTIALS")
    assert "set-cookie" not in r.headers


def test_login_pending_account(client):
    register(client)
    r = client.post("/api/v1/auth/login", json={"email": STUDENT, "password": PASSWORD})
    assert code(r) == (403, "ACCOUNT_NOT_VERIFIED")
    r = client.post("/api/v1/auth/login", json={"email": STUDENT, "password": "wrong password"})
    assert code(r) == (401, "INVALID_CREDENTIALS")  # nothing revealed without the password


def test_session_expires_after_8_hours(client):
    active_user(client)
    client.post("/api/v1/auth/login", json={"email": STUDENT, "password": PASSWORD})
    clock.advance(hours=8, seconds=1)
    assert code(client.get("/api/v1/auth/me")) == (401, "NOT_AUTHENTICATED")


def test_logout_clears_cookie_and_is_always_204(client):
    assert client.post("/api/v1/auth/logout").status_code == 204  # no session at all
    active_user(client)
    client.post("/api/v1/auth/login", json={"email": STUDENT, "password": PASSWORD})
    r = client.post("/api/v1/auth/logout")
    assert r.status_code == 204
    assert 'session=""' in r.headers["set-cookie"] or "Max-Age=0" in r.headers["set-cookie"]
    assert code(client.get("/api/v1/auth/me")) == (401, "NOT_AUTHENTICATED")


def test_me_without_session(client):
    assert code(client.get("/api/v1/auth/me")) == (401, "NOT_AUTHENTICATED")


def test_patch_me_language(client, db_session):
    active_user(client)
    client.post("/api/v1/auth/login", json={"email": STUDENT, "password": PASSWORD})
    r = client.patch("/api/v1/auth/me", json={"language": "tr"})
    assert r.status_code == 200 and r.json()["language"] == "tr"
    assert db_session.scalars(select(User.language)).one() == "tr"
    bad = client.patch("/api/v1/auth/me", json={"language": "de"})
    assert code(bad) == (422, "VALIDATION_ERROR")
    assert bad.json()["error"]["fields"] == {"language": "NOT_IN_LIST"}


def test_state_changing_request_needs_fetch_header(client):
    r = client.post(
        "/api/v1/auth/register",
        json={"fullName": "A", "email": STUDENT, "password": PASSWORD},
        headers={"X-Requested-With": ""},
    )
    assert code(r) == (403, "FORBIDDEN")


# ---------------------------------------------------------- password reset
def test_forgot_and_reset_password(client, db_session):
    active_user(client)
    r = client.post("/api/v1/auth/forgot-password", json={"email": STUDENT})
    assert r.status_code == 202
    token = last_token("reset_password")
    assert "/reset-password?token=" in email.outbox[-1].params["link"]
    r = client.post(
        "/api/v1/auth/reset-password", json={"token": token, "password": "new password"}
    )
    assert r.status_code == 204
    login = client.post("/api/v1/auth/login", json={"email": STUDENT, "password": "new password"})
    assert login.status_code == 200
    old = client.post("/api/v1/auth/login", json={"email": STUDENT, "password": PASSWORD})
    assert code(old) == (401, "INVALID_CREDENTIALS")
    reuse = client.post("/api/v1/auth/reset-password", json={"token": token, "password": "x" * 9})
    assert code(reuse) == (409, "TOKEN_INVALID_OR_EXPIRED")


def test_forgot_password_unknown_email_same_answer_no_mail(client):
    r = client.post("/api/v1/auth/forgot-password", json={"email": "nobody@std.medipol.edu.tr"})
    assert r.status_code == 202 and r.content == b""
    assert email.outbox == []


def test_reset_link_expires_after_one_hour(client):
    active_user(client)
    client.post("/api/v1/auth/forgot-password", json={"email": STUDENT})
    clock.advance(hours=1, seconds=1)
    r = client.post(
        "/api/v1/auth/reset-password",
        json={"token": last_token("reset_password"), "password": "x" * 8},
    )
    assert code(r) == (409, "TOKEN_INVALID_OR_EXPIRED")


def test_only_the_latest_reset_link_works(client):
    active_user(client)
    client.post("/api/v1/auth/forgot-password", json={"email": STUDENT})
    first = last_token("reset_password")
    client.post("/api/v1/auth/forgot-password", json={"email": STUDENT})
    r = client.post("/api/v1/auth/reset-password", json={"token": first, "password": "x" * 8})
    assert code(r) == (409, "TOKEN_INVALID_OR_EXPIRED")


def test_reset_password_too_short(client):
    r = client.post("/api/v1/auth/reset-password", json={"token": "t", "password": "short"})
    assert code(r) == (422, "VALIDATION_ERROR")
    assert r.json()["error"]["fields"] == {"password": "TOO_SHORT"}


def test_tokens_are_stored_only_as_hashes(client, db_session):
    register(client)
    token = last_token()
    stored = db_session.scalars(select(AuthToken.token_hash)).one()
    assert stored == security.hash_token(token) and token not in stored  # SEC-6


def test_failed_request_sends_no_mail(client, db_session, monkeypatch):
    from app.db.repositories import users as user_repo

    def boom(*args, **kwargs):
        raise RuntimeError("database down")

    monkeypatch.setattr(user_repo, "create_token", boom)
    with pytest.raises(RuntimeError):
        register(client)
    assert email.outbox == []
    assert db_session.scalars(select(User)).first() is None  # REL-1
