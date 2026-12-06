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


def test_full_mode_is_ready_for_generate_teams(db_session):
    """--full: requirements, accepted/expired requests, no-profile students, snapshots."""
    from app.db.models import ProfileSnapshot, ProjectSkillReq, TeammateRequest
    from app.db.repositories.generation_input import load_generation_input

    _lists(db_session)
    demo = _load()
    project = demo.make(
        db_session,
        students=30,
        unregistered=2,
        seed=3,
        password="demo-pass-2026",
        requirements=True,
        accepted=5,
        pending=3,
        no_profile=2,
        locked=True,
    )
    assert project.locked_at is not None and project.lock_at < project.locked_at
    assert project.experience_required and project.min_shared_hours == 2
    reqs = db_session.scalars(
        select(ProjectSkillReq).where(ProjectSkillReq.project_id == project.id)
    ).all()
    assert len(reqs) == 3 and all(r.members_needed <= project.max_team_size for r in reqs)

    requests = db_session.scalars(
        select(TeammateRequest).where(TeammateRequest.project_id == project.id)
    ).all()
    assert sorted(r.status for r in requests) == ["accepted"] * 5 + ["expired"] * 3
    links: dict = {}
    for r in requests:  # REQ-19: nobody above max_links (counted before the lock)
        for uid in (r.sender_id, r.receiver_id):
            links[uid] = links.get(uid, 0) + 1
    assert max(links.values()) <= project.max_links

    snapshots = db_session.scalars(select(ProfileSnapshot)).all()
    assert len(snapshots) == 32  # one per class-list entry
    students, settings, pairs = load_generation_input(db_session, project.id)
    assert sum(s.complete for s in students) == 28  # 2 without profile, 2 without account
    assert len(pairs) == 5
    assert len(settings.skill_reqs) == 3 and len(settings.role_reqs) == 1

