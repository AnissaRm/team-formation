"""Passwords, one-time tokens, the session cookie and the X-Requested-With check.

SEC-6: passwords are stored only as bcrypt hashes; verification / reset tokens only as
their SHA-256 hex digest (the database rejects anything else in auth_tokens.token_hash).
Session: httpOnly, Secure, SameSite=Lax cookie holding a signed token, valid 8 hours
(contract section 4, decision D6). The token is signed with HMAC-SHA256 from the
standard library, so no new dependency. A login token also carries a short fingerprint of
the password hash, so changing the password (reset) ends every other session at once.

install_request_guard() also adds the security headers to every response (hardening, SEC-7).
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


def password_fingerprint(password_hash: str) -> str:
    """Short keyed digest of the stored hash: changes whenever the password changes, and
    reveals nothing about the hash (the cookie is only signed, not encrypted)."""
    key = get_settings().secret_key.encode("utf-8")
    return _b64(hmac.new(key, b"pw:" + password_hash.encode("ascii"), hashlib.sha256).digest())[:16]


def create_session_token(user_id: uuid.UUID, password_hash: str) -> str:
    """Signed session token. It carries a fingerprint of the password hash, so the session
    ends when the password changes."""
    expires = clock.now() + timedelta(hours=get_settings().session_hours)
    data = {
        "uid": str(user_id),
        "exp": int(expires.timestamp()),
        "pw": password_fingerprint(password_hash),
    }
    payload = _b64(json.dumps(data).encode())
    return f"{payload}.{_sign(payload)}"


def read_session(token: str | None) -> tuple[uuid.UUID, str | None] | None:
    """(user id, password fingerprint or None) if the token is genuine and not expired."""
    if not token or token.count(".") != 1:
        return None
    payload, signature = token.split(".")
    if not hmac.compare_digest(signature, _sign(payload)):
        return None
    try:
        data = json.loads(_unb64(payload))
        if data["exp"] <= clock.now().timestamp():
            return None
        fingerprint = data.get("pw")
        return uuid.UUID(data["uid"]), fingerprint if isinstance(fingerprint, str) else None
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def read_session_token(token: str | None) -> uuid.UUID | None:
    """User id if the token is genuine and not expired, else None."""
    session = read_session(token)
    return session[0] if session else None


def session_matches_password(fingerprint: str | None, password_hash: str) -> bool:
    """False if the session was opened with a password that has changed since. A token with
    no fingerprint was issued before this check existed: it cannot be tied to a password, so
    it is refused too (its holder logs in once more)."""
    return fingerprint is not None and hmac.compare_digest(
        fingerprint, password_fingerprint(password_hash)
    )


def set_session_cookie(response: Response, user_id: uuid.UUID, password_hash: str) -> None:
    s = get_settings()
    response.set_cookie(
        s.session_cookie_name,
        create_session_token(user_id, password_hash),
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


# Sent with every response. The API only returns JSON, so nothing may frame it, sniff it
# into another type or load anything from it; API answers hold personal data, so no
# browser or proxy keeps a copy.
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}
API_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
}
HSTS = "max-age=31536000; includeSubDomains"  # production only: the server is HTTPS-only


def _add_security_headers(request: Request, response: Response) -> None:
    headers = dict(SECURITY_HEADERS)
    if request.url.path.startswith("/api/"):
        headers.update(API_HEADERS)
    if get_settings().is_production:
        headers["Strict-Transport-Security"] = HSTS
    for name, value in headers.items():
        response.headers.setdefault(name, value)


def install_request_guard(app: FastAPI) -> None:
    """Reject state-changing API requests without `X-Requested-With: fetch` (403 FORBIDDEN),
    and add the security headers to every response.

    Together with the SameSite=Lax cookie this blocks cross-site form posts. Called once by main.py.
    """

    @app.middleware("http")
    async def require_fetch_header(request: Request, call_next):
        if (
            request.method in STATE_CHANGING
            and request.url.path.startswith("/api/")
            and request.headers.get("x-requested-with") != "fetch"
        ):
            response = JSONResponse(error_body("FORBIDDEN"), status_code=403)
        else:
            response = await call_next(request)
        _add_security_headers(request, response)
        return response
