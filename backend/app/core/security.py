"""Passwords, one-time tokens, the session cookie and the X-Requested-With check.

SEC-6: passwords are stored only as bcrypt hashes; verification / reset tokens only as
their SHA-256 hex digest (the database rejects anything else in auth_tokens.token_hash).
Session: httpOnly, Secure, SameSite=Lax cookie holding a signed token, valid 8 hours
(contract section 4, decision D6). The token is signed with HMAC-SHA256 from the
standard library, so no new dependency.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import uuid
from datetime import timedelta

import bcrypt
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

from app.core import clock
from app.core.config import get_settings
from app.core.errors import error_body

# ------------------------------------------------------------------ passwords
_BCRYPT_MAX_BYTES = 72  # bcrypt ignores bytes after 72; newer versions raise instead


def _pw_bytes(password: str) -> bytes:
    return password.encode("utf-8")[:_BCRYPT_MAX_BYTES]


def hash_password(password: str) -> str:
    return bcrypt.hashpw(_pw_bytes(password), bcrypt.gensalt()).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(_pw_bytes(password), password_hash.encode("ascii"))
    except ValueError:  # malformed hash
        return False


# A real hash to compare against when the email is unknown, so "unknown email" and
# "wrong password" take the same time (REQ-1, INVALID_CREDENTIALS for both).
DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(16))


# --------------------------------------------------------- one-time tokens
def new_one_time_token() -> tuple[str, str]:
    """Return (token for the link, SHA-256 hex to store). 32 random bytes."""
    token = secrets.token_urlsafe(32)
    return token, hash_token(token)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- sessions
def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign(payload: str) -> str:
    key = get_settings().secret_key.encode("utf-8")
    return _b64(hmac.new(key, payload.encode("ascii"), hashlib.sha256).digest())


def create_session_token(user_id: uuid.UUID) -> str:
    expires = clock.now() + timedelta(hours=get_settings().session_hours)
    payload = _b64(json.dumps({"uid": str(user_id), "exp": int(expires.timestamp())}).encode())
    return f"{payload}.{_sign(payload)}"


def read_session_token(token: str | None) -> uuid.UUID | None:
    """User id if the token is genuine and not expired, else None."""
    if not token or token.count(".") != 1:
        return None
    payload, signature = token.split(".")
    if not hmac.compare_digest(signature, _sign(payload)):
        return None
    try:
        data = json.loads(_unb64(payload))
        if data["exp"] <= clock.now().timestamp():
            return None
        return uuid.UUID(data["uid"])
    except (ValueError, KeyError, TypeError):
        return None


def set_session_cookie(response: Response, user_id: uuid.UUID) -> None:
    s = get_settings()
    response.set_cookie(
        s.session_cookie_name,
        create_session_token(user_id),
        max_age=s.session_hours * 3600,
        httponly=True,
        secure=s.cookie_secure,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(
        s.session_cookie_name, path="/", httponly=True, secure=s.cookie_secure, samesite="lax"
    )


# ------------------------------------------ X-Requested-With: fetch (contract §4)
STATE_CHANGING = {"POST", "PUT", "PATCH", "DELETE"}


def install_request_guard(app: FastAPI) -> None:
    """Reject state-changing API requests without `X-Requested-With: fetch` (403 FORBIDDEN).

    Together with the SameSite=Lax cookie this blocks cross-site form posts. Called once by main.py.
    """

    @app.middleware("http")
    async def require_fetch_header(request: Request, call_next):
        if (
            request.method in STATE_CHANGING
            and request.url.path.startswith("/api/")
            and request.headers.get("x-requested-with") != "fetch"
        ):
            return JSONResponse(error_body("FORBIDDEN"), status_code=403)
        return await call_next(request)
