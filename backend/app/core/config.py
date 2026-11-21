"""Application settings, read once from environment variables (.env.example lists the names).

Owner: Yosr. Standard library only: no pydantic-settings, no new dependency.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    return default if value is None else value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    app_env: str                 # "development", "test" or "production"
    database_url: str
    secret_key: str              # signs session cookies; long random string on the server
    cookie_secure: bool          # Secure flag on the session cookie (SEC-7); False only for http://localhost
    frontend_base_url: str       # used to build verification / reset links (REQ-3, REQ-5)

    # Fixed by decisions D6 and D7 and the API contract (section 4).
    session_hours: int = 8
    verify_token_hours: int = 24
    reset_token_hours: int = 1
    password_min_length: int = 8
    session_cookie_name: str = "session"

    # REQ-2: role from the exact domain after "@".
    student_domain: str = "std.medipol.edu.tr"
    instructor_domain: str = "medipol.edu.tr"

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


def load_settings() -> Settings:
    app_env = os.environ.get("APP_ENV", "development").strip().lower()
    secret = os.environ.get("SECRET_KEY", "")
    if app_env == "production" and len(secret) < 32:
        raise RuntimeError("SECRET_KEY must be set to at least 32 random characters in production")
    return Settings(
        app_env=app_env,
        database_url=os.environ.get("DATABASE_URL", ""),
        secret_key=secret or "dev-only-secret-change-me-dev-only-secret",
        cookie_secure=_bool("COOKIE_SECURE", default=app_env == "production"),
        frontend_base_url=os.environ.get("FRONTEND_BASE_URL", "http://localhost:5173").rstrip("/"),
    )


@lru_cache
def get_settings() -> Settings:
    """Cached settings. Tests that change env vars call get_settings.cache_clear()."""
    return load_settings()
