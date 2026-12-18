"""Test-database fixture for every back-end test (db, unit and api). Owner: Yosr.

Needs TEST_DATABASE_URL, a database used only for tests: its name must contain "test",
because the schema is dropped and rebuilt at the start of the run. Without it, tests
that use these fixtures are skipped (pure unit tests still run).

    def test_repo(db_session): ...            # a Session; rolled back after the test

    def test_endpoint(client, db_session):    # API test through the real app
        r = client.post("/api/v1/...", json={...})
        assert db_session.scalar(select(...))  # sees what the request wrote

Fixtures
- db_engine   once per run: fresh schema (downgrade base, upgrade head); also points
              DATABASE_URL and app.db.session.get_engine() at the test database.
- db_session  one Session per test inside an outer transaction that is rolled back at
              the end, so no test sees another test's rows and nothing is ever committed.
              Every table starts empty, also after a test that committed on purpose.
- app         create_app() with get_db overridden to hand out db_session. Each request
              keeps get_db's rule (commit at the end, roll back on any error) inside its
              own savepoint: a failed request undoes only its own writes, and rows the
              test wrote before it (added and flushed, not committed) stay.
- client      TestClient for `app`; sends `X-Requested-With: fetch` on every request.
              To test the missing-header 403, pass headers={"X-Requested-With": ""}.

The clock is reset after every test, so a test that moves it cannot leak into the next.

A test that expects a constraint error directly on db_session (not through a request)
wraps the failing statement in a savepoint, so the session stays usable afterwards:

    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(Skill(name="Python")); db_session.flush()
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core import clock, rate_limit
from app.core.config import get_settings
from app.db import session as app_db
from app.db.models import Base

BACKEND = Path(__file__).resolve().parents[1]
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")

# No background lock job during tests: tests call lock_job functions directly.
os.environ["LOCK_JOB_ENABLED"] = "false"
get_settings.cache_clear()


def alembic_config() -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    return cfg


def _clear_cached_settings() -> None:
    for cached in (get_settings, app_db.get_engine, app_db.get_sessionmaker):
        cached.cache_clear()


@pytest.fixture(scope="session")
def db_engine() -> Iterator[Engine]:
    if not TEST_DATABASE_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    name = make_url(TEST_DATABASE_URL).database or ""
    if "test" not in name.lower():
        pytest.exit(
            f"TEST_DATABASE_URL points at '{name}'. Its schema is dropped before the run, "
            "so use a database whose name contains 'test'.",
            returncode=2,
        )
    os.environ["DATABASE_URL"] = TEST_DATABASE_URL  # alembic env.py and app settings
    _clear_cached_settings()
    cfg = alembic_config()
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    engine = app_db.get_engine()
    yield engine
    engine.dispose()
    _clear_cached_settings()


@lru_cache
def _tables() -> tuple[str, ...]:
    return tuple(f'"{t.name}"' for t in Base.metadata.sorted_tables)


def _remove_committed_rows(engine: Engine) -> None:
    """Some tests commit on purpose (test_deps checks get_db's commit, test_seed runs the
    real script). Empty the tables before a db_session test if they left rows behind."""
    any_rows = " OR ".join(f"EXISTS (SELECT 1 FROM {t})" for t in _tables())
    with engine.begin() as connection:
        if connection.scalar(text(f"SELECT {any_rows}")):
            connection.execute(text(f"TRUNCATE {', '.join(_tables())} CASCADE"))


@pytest.fixture()
def db_session(db_engine: Engine) -> Iterator[Session]:
    _remove_committed_rows(db_engine)
    connection = db_engine.connect()
    outer = connection.begin()
    session = Session(
        bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False
    )
    try:
        yield session
    finally:
        session.close()
        outer.rollback()
        connection.close()


@pytest.fixture()
def app(db_session: Session) -> FastAPI:
    from app.main import create_app

    application = create_app()

    def get_test_db() -> Iterator[Session]:
        # Same rule as app.db.session.get_db, on the test's session: each request runs in
        # its own savepoint, released at the end or rolled back on any error. Rows the test
        # wrote before the request (factories that only flush) are outside that savepoint,
        # so a failed request never removes them. Not closed: the test keeps using it.
        #
        # The context manager also rolls back a savepoint that a failed flush (for example
        # a constraint error) has already deactivated. Checking is_active first skipped that
        # rollback and left the session in PendingRollbackError for the rest of the test.
        with db_session.begin_nested():
            yield db_session

    application.dependency_overrides[app_db.get_db] = get_test_db
    return application


@pytest.fixture()
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app, headers={"X-Requested-With": "fetch"}) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def _reset_clock() -> Iterator[None]:
    yield
    clock.reset()
    rate_limit.reset()  # rate-limit counters must not leak from one test to the next
