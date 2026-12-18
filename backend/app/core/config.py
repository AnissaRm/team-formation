"""Settings read from environment variables or backend/.env. Owner: Yosr.

Kept compatible with the skeleton: same pydantic-settings class, same field names and
defaults, and the module-level `settings` object, so existing imports keep working:

    from app.core.config import settings        # skeleton style, still works
    from app.core.config import get_settings    # used by core/; tests can cache_clear() it
"""

from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # --- from the skeleton (unchanged names and defaults) ---------------------
    database_url: str = (
        "postgresql+psycopg://teamformation:teamformation@localhost:5432/teamformation"
    )
    secret_key: str = "change-me"
    app_base_url: str = (
        "http://localhost:5173"  # front end; verification / reset links (REQ-3, REQ-5)
    )
    email_backend: str = "console"  # console (development, tests) or smtp (server, D2)
    email_from: str = "no-reply@example.com"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    # Console backend only, never in production: also append each email as one JSON line
    # to this file, so Playwright (a separate process) can read the verification link.
    email_outbox_file: str = ""

    # --- added for core/ ----------------------------------------------------
    app_env: str = "development"  # development, test or production
    cookie_secure: bool | None = None  # Secure cookie flag (SEC-7); defaults to True in production
    lock_job_enabled: bool = True  # every-minute lock job (REQ-26); the tests turn it off
    rate_limit_enabled: bool = True  # 429 RATE_LIMITED on the public auth endpoints (SEC-1)

    # Fixed by decisions D6, D7 and the API contract (section 4); not read from env.
    session_hours: int = 8
    verify_token_hours: int = 24
    reset_token_hours: int = 1
    password_min_length: int = 8
    session_cookie_name: str = "session"

    # REQ-2: role from the exact domain after "@".
    student_domain: str = "std.medipol.edu.tr"
    instructor_domain: str = "medipol.edu.tr"

    @model_validator(mode="after")
    def _check(self) -> "Settings":
        self.app_env = self.app_env.strip().lower()
        self.app_base_url = self.app_base_url.rstrip("/")
        if self.cookie_secure is None:
            self.cookie_secure = self.app_env == "production"
        if self.is_production and (self.secret_key == "change-me" or len(self.secret_key) < 32):
            raise ValueError(
                "SECRET_KEY must be set to at least 32 random characters in production"
            )
        if self.is_production and self.email_outbox_file:
            raise ValueError("EMAIL_OUTBOX_FILE is for local and CI test runs, not production")
        return self

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


@lru_cache
def get_settings() -> Settings:
    """Cached settings. Tests that change env vars call get_settings.cache_clear()."""
    return Settings()


settings = get_settings()
