"""make_demo_data.py: valid profiles, a class list, deterministic, reruns reuse students."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from sqlalchemy import func, select

from app.db.models import ClassListEntry, ProfileVersion, User
from app.db.repositories import catalog

BACKEND = Path(__file__).resolve().parents[2]


def _load():
    spec = importlib.util.spec_from_file_location(
        "make_demo_data", BACKEND / "scripts" / "make_demo_data.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _lists(db):
    for name in ("Python", "SQL", "React", "Figma", "Git", "Docker"):
        catalog.find_or_create_skill(db, name)
    for name in ("Team Leader", "Tester", "UI Designer"):
        catalog.find_or_create_role(db, name)


def test_creates_students_profiles_and_class_list(db_session):
    _lists(db_session)
    demo = _load()
    project = demo.make(db_session, students=12, unregistered=3, seed=5, password="demo-pass-2026")
    entries = db_session.scalars(
        select(ClassListEntry).where(ClassListEntry.project_id == project.id)
    ).all()
    assert len(entries) == 15 and sum(e.student_id is None for e in entries) == 3
    versions = db_session.scalars(select(ProfileVersion)).all()
    assert len(versions) == 12
    for v in versions:  # every profile is complete (REQ-11) and inside the D3 grid
        assert v.skills and v.role_ids and v.slots and v.has_experience is not None
        assert all(8 <= s % 24 <= 21 and 0 <= s <= 165 for s in v.slots)


def test_same_seed_same_profiles_and_students_reused(db_session):
    _lists(db_session)
    demo = _load()
    demo.make(db_session, students=5, unregistered=0, seed=9, password="demo-pass-2026")
    before = db_session.scalar(select(func.count()).select_from(ProfileVersion))
    demo.make(db_session, students=5, unregistered=0, seed=9, password="demo-pass-2026")
    assert (
        db_session.scalar(select(func.count()).select_from(User).where(User.role == "student")) == 5
    )
    # Same seed -> same content -> no new versions (REL-2 rule in save_version).
    assert db_session.scalar(select(func.count()).select_from(ProfileVersion)) == before
