"""core/ without a database.

Clock, passwords, tokens, session cookie, error shape, request guard.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

from app.core import clock, security
from app.core.config import get_settings
from app.core.errors import AppError, install_error_handlers


@pytest.fixture(autouse=True)
def _reset_clock():
    yield
    clock.reset()


# -------------------------------------------------------------------- clock
def test_clock_is_utc_and_can_be_moved():
    assert clock.now().tzinfo is not None
    clock.set_now(datetime(2026, 12, 1, 9, 0, tzinfo=UTC))
    assert clock.now() == datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
    clock.advance(hours=25)
    assert clock.now() == datetime(2026, 12, 2, 10, 0, tzinfo=UTC)
    clock.reset()
    assert clock.now().year >= 2026


def test_clock_refuses_naive_datetimes():
    with pytest.raises(ValueError):
        clock.set_now(datetime(2026, 12, 1))  # noqa: DTZ001 (naive on purpose)


# --------------------------------------------------------------- passwords
def test_password_hash_and_verify():
    h = security.hash_password("correct horse")
    assert h.startswith("$2") and "correct horse" not in h
    assert security.verify_password("correct horse", h)
    assert not security.verify_password("wrong horse", h)
    assert not security.verify_password("x", "not-a-hash")


def test_very_long_passwords_work():
    long_pw = "ü" * 100  # 200 bytes, over bcrypt's 72-byte limit
    assert security.verify_password(long_pw, security.hash_password(long_pw))


# ---------------------------------------------------------- one-time tokens
def test_one_time_token_stores_only_sha256():
    token, digest = security.new_one_time_token()
    assert len(digest) == 64 and token not in digest
    assert security.hash_token(token) == digest


# ---------------------------------------------------------------- sessions
def test_session_token_round_trip_and_expiry_after_8_hours():
    uid = uuid.uuid4()
    clock.set_now(datetime(2026, 11, 21, 12, 0, tzinfo=UTC))
    token = security.create_session_token(uid, "h")
    assert security.read_session_token(token) == uid
    clock.advance(hours=7, minutes=59)
    assert security.read_session_token(token) == uid
    clock.advance(minutes=1)
    assert security.read_session_token(token) is None


@pytest.mark.parametrize("bad", [None, "", "abc", "a.b.c", "eyJ1aWQiOiAiMSJ9.forged"])
def test_session_token_rejects_garbage(bad):
    assert security.read_session_token(bad) is None


def test_session_token_rejects_tampered_payload():
    _payload, sig = security.create_session_token(uuid.uuid4(), "h").split(".")
    other_payload = security.create_session_token(uuid.uuid4(), "h").split(".")[0]
    assert security.read_session_token(f"{other_payload}.{sig}") is None


def test_session_cookie_flags():
    app = FastAPI()

    @app.get("/login")
    def login():
        from fastapi import Response

        r = Response()
        security.set_session_cookie(r, uuid.uuid4(), "h")
        return r

    header = TestClient(app).get("/login").headers["set-cookie"].lower()
    assert "httponly" in header and "samesite=lax" in header and "max-age=28800" in header


# ------------------------------------------------------------ error shape
class Body(BaseModel):
    title: str = Field(min_length=3)
    maxLinks: int = Field(ge=1)


def _app() -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    security.install_request_guard(app)

    @app.post("/api/v1/thing")
    def thing(body: Body):
        raise AppError("LINK_LIMIT_SELF", 409, details={"pendingReceived": 2, "max": 3})

    @app.get("/api/v1/boom")
    def boom():
        raise RuntimeError("bug")

    return TestClient(app, raise_server_exceptions=False)


FETCH = {"X-Requested-With": "fetch"}


def test_app_error_shape():
    r = _app().post("/api/v1/thing", json={"title": "abc", "maxLinks": 2}, headers=FETCH)
    assert r.status_code == 409
    assert r.json() == {
        "error": {"code": "LINK_LIMIT_SELF", "details": {"pendingReceived": 2, "max": 3}}
    }


def test_validation_error_lists_fields_with_contract_codes():
    r = _app().post("/api/v1/thing", json={"title": "ab"}, headers=FETCH)
    assert r.status_code == 422
    assert r.json() == {
        "error": {
            "code": "VALIDATION_ERROR",
            "fields": {"title": "TOO_SHORT", "maxLinks": "REQUIRED"},
        }
    }


def test_unknown_route_and_unexpected_error_use_the_shape():
    client = _app()
    assert client.get("/api/v1/nope").json() == {"error": {"code": "NOT_FOUND"}}
    r = client.get("/api/v1/boom")
    assert r.status_code == 500 and r.json() == {"error": {"code": "INTERNAL_ERROR"}}


def test_state_changing_request_needs_x_requested_with_fetch():
    r = _app().post("/api/v1/thing", json={"title": "abc", "maxLinks": 2})
    assert r.status_code == 403 and r.json() == {"error": {"code": "FORBIDDEN"}}


# ------------------------------------------------------------------ config
def test_production_needs_a_real_secret(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    get_settings.cache_clear()
    with pytest.raises(ValueError):
        get_settings()
    monkeypatch.setenv("SECRET_KEY", "x" * 40)
    get_settings.cache_clear()
    s = get_settings()
    assert (
        s.cookie_secure
        and s.session_hours == 8
        and s.verify_token_hours == 24
        and s.reset_token_hours == 1
    )
    get_settings.cache_clear()


def test_skeleton_settings_still_work():
    from app.core.config import Settings, settings

    assert isinstance(settings, Settings)
    s = Settings()
    assert s.email_backend == "console" and s.email_from and s.app_base_url
    assert not s.app_base_url.endswith("/")
