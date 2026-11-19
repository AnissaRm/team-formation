"""Settings read from environment variables or backend/.env. Owner: Yosr."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://teamformation:teamformation@localhost:5432/teamformation"
    secret_key: str = "change-me"
    app_base_url: str = "http://localhost:5173"
    email_backend: str = "console"
    email_from: str = "no-reply@example.com"


settings = Settings()
