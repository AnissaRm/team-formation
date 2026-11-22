"""seed.py acceptance: runs twice without duplicates (DBA tab, acceptance checklist).

Uses the same TEST_DATABASE_URL as test_migration_0001.py (schema must be at head).
"""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

BACKEND = Path(__file__).resolve().parents[2]
URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")


def _load_seed():
    spec = importlib.util.spec_from_file_location("seed", BACKEND / "scripts" / "seed.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def fresh_db(monkeypatch):
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    monkeypatch.setenv("DATABASE_URL", URL)
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    engine = create_engine(URL)
    yield engine
    engine.dispose()


def _counts(engine):
    with engine.connect() as c:
        return tuple(
            c.execute(text(f"SELECT count(*) FROM {t}")).scalar_one()
            for t in ("skills", "team_roles", "users")
        )


def test_seed_twice_adds_nothing_the_second_time(fresh_db, monkeypatch):
    seed = _load_seed()
    monkeypatch.delenv("APP_ENV", raising=False)
    assert seed.main([]) == 0
    first = _counts(fresh_db)
    assert first == (len(seed.SKILLS), len(seed.TEAM_ROLES), 7)
    assert seed.main([]) == 0
    assert _counts(fresh_db) == first


def test_demo_users_are_active_with_bcrypt_hashes_and_roles_from_domain(fresh_db, monkeypatch):
    seed = _load_seed()
    assert seed.main([]) == 0
    with fresh_db.connect() as c:
        rows = c.execute(text("SELECT email, role, status, password_hash FROM users")).all()
    for email, role, status, pw_hash in rows:
        assert status == "active"
        assert pw_hash.startswith("$2") and "demo-pass" not in pw_hash
        assert role == ("instructor" if email.endswith("@medipol.edu.tr") else "student")


def test_production_refuses_demo_users(fresh_db, monkeypatch):
    seed = _load_seed()
    monkeypatch.setenv("APP_ENV", "production")
    assert seed.main([]) == 2
    assert seed.main(["--no-demo-users"]) == 0
    assert _counts(fresh_db)[2] == 0


def test_d8_lists_have_58_skills_and_6_roles_without_duplicates():
    seed = _load_seed()
    assert len(seed.SKILLS) == 58 and len(seed.TEAM_ROLES) == 6
    for names in (seed.SKILLS, seed.TEAM_ROLES):
        keys = {" ".join(n.split()).lower() for n in names}
        assert len(keys) == len(names)  # unique ignoring case, like name_key (REQ-34)
