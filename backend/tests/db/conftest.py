"""Shared database fixtures for repository tests (base of the Mon 23 test-database fixture).

- db_engine: one per test run; the database in TEST_DATABASE_URL is migrated to head.
- db_session: one Session per test inside a transaction that is rolled back at the end,
  so tests never see each other's rows. Code under test may use savepoints freely.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

BACKEND = Path(__file__).resolve().parents[2]
URL = os.environ.get("TEST_DATABASE_URL")


@pytest.fixture(scope="session")
def db_engine():
    if not URL:
        pytest.skip("TEST_DATABASE_URL not set")
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    os.environ["DATABASE_URL"] = URL
    command.upgrade(cfg, "head")
    engine = create_engine(URL)
    yield engine
    engine.dispose()


@pytest.fixture()
def db_session(db_engine):
    connection = db_engine.connect()
    outer = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        outer.rollback()
        connection.close()
