"""G4 security items (Yosr): rate limits, password-reset polish, security headers.

- 429 RATE_LIMITED with details.retryAfterSeconds and Retry-After on register,
  resend-verification, login and forgot-password (contract), the same for known and
  unknown addresses; counters slide with core.clock.
- A password reset ends every session opened with the old password and emails a notice;
  sessions from before this change (no password fingerprint) are refused as well.
- Security headers on every response; HSTS only in production.
"""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import replace
from datetime import timedelta

import pytest

from app.core import clock, email, rate_limit, security
from app.core.config import get_settings

STUDENT = "ali@std.medipol.edu.tr"
PASSWORD = "correct horse"


@pytest.fixture(autouse=True)
def _empty_outbox():
    email.outbox.clear()
    yield
    email.outbox.clear()


def register(client, address=STUDENT, password=PASSWORD):
    return client.post(
        "/api/v1/auth/register",
        json={"fullName": "Ali Veli", "email": address, "password": password},
    )


def last_token(template: str) -> str:
    mail = [m for m in email.outbox if m.template == template][-1]
    return re.search(r"token=([\w-]+)", mail.params["link"]).group(1)


def active_user(client, address=STUDENT, password=PASSWORD) -> None:
    assert register(client, address, password).status_code == 201
    verified = client.post("/api/v1/auth/verify", json={"token": last_token("verify_email")})
    assert verified.status_code == 204


def login(client, address=STUDENT, password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"email": address, "password": password})


def assert_rate_limited(response) -> int:
    assert response.status_code == 429, response.text
    error = response.json()["error"]
    assert error["code"] == "RATE_LIMITED"
    seconds = error["details"]["retryAfterSeconds"]
    assert isinstance(seconds, int) and seconds >= 1
    assert response.headers["Retry-After"] == str(seconds)
    return seconds


# ------------------------------------------------------------------ login
def test_five_failed_logins_lock_the_address_for_15_minutes(client):
    active_user(client)
    clock.set_now(clock.now())
    for _ in range(5):
        assert login(client, password="wrong password").status_code == 401
    # Locked, also for the right password, and the answer says how long to wait.
    seconds = assert_rate_limited(login(client))
    assert 14 * 60 < seconds <= 15 * 60
    clock.advance(minutes=15, seconds=1)
    assert login(client).status_code == 200


def test_unknown_address_is_limited_the_same_way(client):
    for _ in range(5):
        assert login(client, "nobody@std.medipol.edu.tr", "x" * 8).status_code == 401
    assert_rate_limited(login(client, "nobody@std.medipol.edu.tr", "x" * 8))


def test_successful_login_clears_failures_and_case_does_not_matter(client):
    active_user(client)
    for _ in range(4):
        assert login(client, password="wrong password").status_code == 401
    assert login(client, STUDENT.upper()).status_code == 200
    for _ in range(4):  # the counter started again from zero
        assert login(client, password="wrong password").status_code == 401
    assert login(client).status_code == 200


def test_limit_of_one_address_does_not_block_another(client):
    active_user(client)
    for _ in range(5):
        login(client, "other@std.medipol.edu.tr", "x" * 8)
    assert login(client).status_code == 200


def test_login_ip_limit(client, monkeypatch):
    monkeypatch.setattr(rate_limit, "LOGIN_IP", replace(rate_limit.LOGIN_IP, limit=3))
    for i in range(3):
        assert login(client, f"s{i}@std.medipol.edu.tr", "x" * 8).status_code == 401
    assert_rate_limited(login(client, "fresh@std.medipol.edu.tr", "x" * 8))


# --------------------------------------------------------- mail endpoints
@pytest.mark.parametrize(
    "path", ["/api/v1/auth/forgot-password", "/api/v1/auth/resend-verification"]
)
def test_three_link_emails_per_address_per_15_minutes(client, path):
    assert register(client).status_code == 201
    email.outbox.clear()
    for _ in range(3):
        assert client.post(path, json={"email": STUDENT}).status_code == 202
    sent = len(email.outbox)
    assert_rate_limited(client.post(path, json={"email": STUDENT}))
    assert len(email.outbox) == sent  # no fourth email
    # Unknown addresses get exactly the same answers (REQ-5: nothing revealed).
    for _ in range(3):
        assert client.post(path, json={"email": "x@std.medipol.edu.tr"}).status_code == 202
    assert_rate_limited(client.post(path, json={"email": "x@std.medipol.edu.tr"}))
    clock.advance(minutes=16)
    assert client.post(path, json={"email": STUDENT}).status_code == 202


def test_register_ip_limit(client, monkeypatch):
    monkeypatch.setattr(rate_limit, "REGISTER_IP", replace(rate_limit.REGISTER_IP, limit=3))
    for i in range(3):
        assert register(client, f"s{i}@std.medipol.edu.tr").status_code == 201
    response = register(client, "one.more@std.medipol.edu.tr")
    assert_rate_limited(response)


def test_limits_can_be_switched_off(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", False)
    for _ in range(8):
        assert login(client, "nobody@std.medipol.edu.tr", "x" * 8).status_code == 401


# ------------------------------------------------------- password reset
def test_reset_ends_old_sessions_and_sends_a_notice(client, app):
    from fastapi.testclient import TestClient

    active_user(client)
    assert login(client).status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 200
    with TestClient(app, headers={"X-Requested-With": "fetch"}) as other_browser:
        assert login(other_browser).status_code == 200

        email.outbox.clear()
        assert (
            client.post("/api/v1/auth/forgot-password", json={"email": STUDENT}).status_code == 202
        )
        reset = client.post(
            "/api/v1/auth/reset-password",
            json={"token": last_token("reset_password"), "password": "brand new pass"},
        )
        assert reset.status_code == 204

        # Both sessions opened with the old password are over.
        assert client.get("/api/v1/auth/me").status_code == 401
        assert other_browser.get("/api/v1/auth/me").status_code == 401
        # The new password works and gives a valid session.
        assert login(other_browser, password="brand new pass").status_code == 200
        assert other_browser.get("/api/v1/auth/me").status_code == 200

    [notice] = [m for m in email.outbox if m.template == "password_changed"]
    assert notice.to == STUDENT
    assert notice.params["link"] == f"{get_settings().app_base_url}/forgot-password"
    assert "token" not in notice.params["link"]


def test_failed_reset_sends_no_notice(client):
    r = client.post("/api/v1/auth/reset-password", json={"token": "nope", "password": "x" * 8})
    assert r.status_code == 409
    assert email.outbox == []


def test_session_token_fingerprint():
    uid = uuid.uuid4()
    token = security.create_session_token(uid, "$2b$12$hash-one")
    user_id, fingerprint = security.read_session(token)
    assert user_id == uid
    assert security.session_matches_password(fingerprint, "$2b$12$hash-one")
    assert not security.session_matches_password(fingerprint, "$2b$12$hash-two")
    assert "hash-one" not in security._unb64(token.split(".")[0]).decode()
    assert not security.session_matches_password(None, "$2b$12$hash-one")


def legacy_session_token(user_id) -> str:
    """A cookie exactly as the server issued it before #119: uid and exp, no fingerprint."""
    expires = clock.now() + timedelta(hours=get_settings().session_hours)
    data = {"uid": str(user_id), "exp": int(expires.timestamp())}
    payload = security._b64(json.dumps(data).encode())
    return f"{payload}.{security._sign(payload)}"


def test_session_from_before_the_update_ends_with_a_password_reset(client, app):
    """Regression (Liwa, #119 review): a session opened before this change carries no
    password fingerprint; it must not outlive a password reset."""
    from fastapi.testclient import TestClient

    active_user(client)
    assert login(client).status_code == 200
    user_id = client.get("/api/v1/auth/me").json()["id"]
    cookie = {get_settings().session_cookie_name: legacy_session_token(user_id)}

    with TestClient(app, headers={"X-Requested-With": "fetch"}, cookies=cookie) as old_browser:
        assert security.read_session(legacy_session_token(user_id)) == (uuid.UUID(user_id), None)
        assert (
            client.post("/api/v1/auth/forgot-password", json={"email": STUDENT}).status_code == 202
        )
        reset = client.post(
            "/api/v1/auth/reset-password",
            json={"token": last_token("reset_password"), "password": "brand new pass"},
        )
        assert reset.status_code == 204
        assert old_browser.get("/api/v1/auth/me").status_code == 401


def test_session_from_before_the_update_needs_one_new_login(client, app):
    """Old cookies cannot be tied to a password, so they are refused from the deploy on;
    logging in again gives a normal session."""
    from fastapi.testclient import TestClient

    active_user(client)
    assert login(client).status_code == 200
    user_id = client.get("/api/v1/auth/me").json()["id"]
    cookie = {get_settings().session_cookie_name: legacy_session_token(user_id)}

    with TestClient(app, headers={"X-Requested-With": "fetch"}, cookies=cookie) as old_browser:
        assert old_browser.get("/api/v1/auth/me").status_code == 401
        assert login(old_browser).status_code == 200
        assert old_browser.get("/api/v1/auth/me").status_code == 200


# ------------------------------------------------------------ headers
def test_security_headers_on_api_and_error_responses(client):
    for response in (
        client.get("/api/v1/health"),
        client.get("/api/v1/auth/me"),  # 401
        client.post("/api/v1/auth/logout", headers={"X-Requested-With": ""}),  # 403 guard
    ):
        h = response.headers
        assert h["X-Content-Type-Options"] == "nosniff"
        assert h["X-Frame-Options"] == "DENY"
        assert h["Referrer-Policy"] == "no-referrer"
        assert h["Content-Security-Policy"] == "default-src 'none'; frame-ancestors 'none'"
        assert h["Cache-Control"] == "no-store"
        assert "Strict-Transport-Security" not in h  # not outside production


def test_hsts_in_production(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "app_env", "production")
    response = client.get("/api/v1/health")
    assert response.headers["Strict-Transport-Security"] == "max-age=31536000; includeSubDomains"
