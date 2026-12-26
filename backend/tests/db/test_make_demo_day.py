"""make_demo_day.py: the three demo projects, a fresh copy of B, the password rule."""

from __future__ import annotations

import importlib.util
from collections import Counter
from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select, update

from app.core import clock
from app.db.models import (
    ClassListEntry,
    ProfileSnapshot,
    Project,
    ProjectSkillReq,
    TeamConfiguration,
    TeammateRequest,
    User,
)
from app.db.repositories import catalog, profiles

BACKEND = Path(__file__).resolve().parents[2]
S1 = "demo.gen001@std.medipol.edu.tr"
PASSWORD = "only-for-this-test"


@pytest.fixture()
def script():
    path = BACKEND / "scripts" / "make_demo_day.py"
    spec = importlib.util.spec_from_file_location("make_demo_day", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def db(db_session):
    for name in ("Python", "SQL", "React", "Figma", "Git", "Docker"):
        catalog.find_or_create_skill(db_session, name)
    for name in ("Team Leader", "Tester", "UI Designer"):
        catalog.find_or_create_role(db_session, name)
    return db_session


def _count(db, model, project, *where) -> int:
    return db.scalar(
        select(func.count()).select_from(model).where(model.project_id == project.id, *where)
    )


def _complete_snapshots(db, project) -> int:
    return db.scalar(
        select(func.count())
        .select_from(ProfileSnapshot)
        .join(ClassListEntry, ClassListEntry.id == ProfileSnapshot.entry_id)
        .where(ClassListEntry.project_id == project.id, ProfileSnapshot.is_complete)
    )


def test_the_three_projects(db, script):
    made = script.create(db, {"A", "B", "C"}, PASSWORD)
    a, b, c = made["A"], made["B"], made["C"]
    assert a.locked_at is None and a.lock_at > clock.now() + timedelta(days=6)
    assert a.requests_enabled and _count(db, ClassListEntry, a) == 8
    assert _count(db, TeammateRequest, a) == 0
    for p in (b, c):
        assert p.locked_at is not None and p.published_at is None
        assert _count(db, ClassListEntry, p) == 12 and _complete_snapshots(db, p) == 12
        assert _count(db, TeammateRequest, p, TeammateRequest.status == "accepted") == 2
    assert _count(db, TeamConfiguration, b) == 0
    assert _count(db, TeamConfiguration, c, TeamConfiguration.kind == "draft") == 1
    s1 = db.scalar(select(User.id).where(User.email == S1))
    for p in (a, b, c):
        assert _count(db, ClassListEntry, p, ClassListEntry.student_id == s1) == 1
    assert len({p.instructor_id for p in (a, b, c)}) == 1


def test_the_required_skills_are_ones_the_students_have(db, script):
    b = script.create(db, {"B"}, PASSWORD)["B"]
    counts = Counter()
    for student_id in db.scalars(
        select(ClassListEntry.student_id).where(ClassListEntry.project_id == b.id)
    ):
        version = profiles.get_current_version(db, student_id)
        counts.update(s["skillId"] for s in version.skills)
    required = db.scalars(
        select(ProjectSkillReq.skill_id).where(ProjectSkillReq.project_id == b.id)
    ).all()
    assert len(required) == 3
    assert sorted(counts[str(s)] for s in required) == sorted(counts.values())[-3:]


def test_a_fresh_b_replaces_only_the_published_b(db, script):
    made = script.create(db, {"A", "B", "C"}, PASSWORD)
    old_b = made["B"].id
    db.execute(update(Project).where(Project.id == old_b).values(published_at=clock.now()))
    fresh = script.create(db, {"B"}, PASSWORD)["B"]
    assert fresh.id != old_b and fresh.published_at is None
    assert _complete_snapshots(db, fresh) == 12
    ids = set(db.scalars(select(Project.id)))
    assert ids == {made["A"].id, made["C"].id, fresh.id}


@pytest.mark.parametrize("password", ["", "short", "demo-pass-2026"])
def test_refuses_a_missing_or_public_password(script, monkeypatch, password):
    monkeypatch.setenv("SEED_DEMO_PASSWORD", password)
    monkeypatch.setattr("builtins.input", lambda _: pytest.fail("must stop before asking"))
    assert script.main(["B"]) == 2
