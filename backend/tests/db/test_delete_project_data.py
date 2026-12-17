"""delete_project_data.py (D13 / SEC-5): the retention rule, dry run, deletion."""

from __future__ import annotations

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select

from app.core import clock
from app.db.models import ClassListEntry, ProfileVersion, Project, User
from app.db.repositories import catalog

BACKEND = Path(__file__).resolve().parents[2]


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name, BACKEND / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _project(db, lock_at: datetime, seed: int) -> Project:
    for name in ("Python", "SQL", "React", "Figma", "Git", "Docker"):
        catalog.find_or_create_skill(db, name)
    for name in ("Team Leader", "Tester", "UI Designer"):
        catalog.find_or_create_role(db, name)
    project = _load("make_demo_data").make(
        db, students=4, unregistered=1, seed=seed, password="demo-pass-2026"
    )
    project.lock_at = lock_at
    db.flush()
    return project


def _count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


def test_only_projects_past_retention_are_expired(db_session):
    clock.set_now(datetime(2027, 9, 1, tzinfo=UTC))
    script = _load("delete_project_data")
    old = _project(db_session, clock.now() - timedelta(days=181), seed=1)
    _project(db_session, clock.now() - timedelta(days=179), seed=2)
    assert [p.id for p in script.expired_projects(db_session)] == [old.id]
    assert script.expired_projects(db_session, days=365) == []


def test_delete_removes_project_data_and_keeps_accounts_and_profiles(db_session):
    clock.set_now(datetime(2027, 9, 1, tzinfo=UTC))
    script = _load("delete_project_data")
    project = _project(db_session, clock.now() - timedelta(days=200), seed=3)
    users, versions = _count(db_session, User), _count(db_session, ProfileVersion)
    assert script.delete_projects(db_session, [project.id]) == 1
    db_session.flush()
    assert db_session.get(Project, project.id) is None
    assert _count(db_session, ClassListEntry) == 0
    assert _count(db_session, User) == users
    assert _count(db_session, ProfileVersion) == versions


def test_delete_nothing(db_session):
    assert _load("delete_project_data").delete_projects(db_session, []) == 0
