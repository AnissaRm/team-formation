"""load_generation_input against PostgreSQL (REQ-12, REQ-44, REQ-45). Owner: Yosr."""

from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta

import pytest

from app.db.models import (
    ClassListEntry,
    ProfileSnapshot,
    Project,
    ProjectRoleReq,
    ProjectSkillReq,
    TeammateRequest,
)
from app.db.repositories import catalog, profiles, users
from app.db.repositories.generation_input import load_generation_input
from app.db.repositories.profiles import ProfileData

LOCK = datetime(2026, 12, 1, 21, 0, tzinfo=UTC)
BEFORE = LOCK - timedelta(days=2)


def _user(db, email, role="student"):
    u = users.create_pending(db, email=email, password_hash="h", full_name=email[:3], role=role)
    users.activate(db, u)
    return u


def _project(db, **over):
    hoca = users.get_by_email(db, "hoca@medipol.edu.tr") or _user(
        db, "hoca@medipol.edu.tr", "instructor"
    )
    data = dict(
        instructor_id=hoca.id,
        title="P",
        course_name="SE",
        min_team_size=3,
        max_team_size=4,
        lock_at=LOCK,
        locked_at=LOCK,
    )
    data.update(over)
    p = Project(**data)
    db.add(p)
    db.flush()
    db.refresh(p)
    return p


def _entry(db, project, email, student=None):
    e = ClassListEntry(
        project_id=project.id, email=email, student_id=student.id if student else None
    )
    db.add(e)
    db.flush()
    return e


def _snapshot(db, entry, version, complete=True):
    db.add(
        ProfileSnapshot(
            entry_id=entry.id,
            profile_version_id=version.id if version else None,
            taken_at=LOCK,
            is_complete=complete,
        )
    )
    db.flush()


@pytest.fixture()
def lists(db_session):
    py, _ = catalog.find_or_create_skill(db_session, "Python")
    sql, _ = catalog.find_or_create_skill(db_session, "SQL")
    lead, _ = catalog.find_or_create_role(db_session, "Team Leader")
    return py, sql, lead


def test_complete_student_comes_from_the_snapshot_version(db_session, lists):
    """REQ-12: a profile edit after the lock date does not change the engine's input."""
    py, sql, lead = lists
    ali = _user(db_session, "ali@std.medipol.edu.tr")
    v1, _ = profiles.save_version(
        db_session,
        ali.id,
        ProfileData(
            skills={py.id: "advanced", sql.id: "beginner"},
            role_ids=frozenset({lead.id}),
            slots=frozenset({32, 33}),
            has_experience=True,
        ),
        BEFORE,
    )
    profiles.save_version(  # after the lock: must be ignored
        db_session,
        ali.id,
        ProfileData(
            skills={sql.id: "advanced"},
            role_ids=frozenset(),
            slots=frozenset({90}),
            has_experience=False,
        ),
        LOCK + timedelta(hours=1),
    )
    p = _project(db_session)
    e = _entry(db_session, p, ali.email, ali)
    _snapshot(db_session, e, v1)

    students, _, _ = load_generation_input(db_session, p.id)
    assert len(students) == 1
    s = students[0]
    assert s.entry_id == e.id and s.complete is True
    assert s.skills == {py.id: 3, sql.id: 1}
    assert s.roles == frozenset({lead.id})
    assert s.slots == frozenset({32, 33})
    assert s.has_experience is True


def test_incomplete_students_are_included_with_empty_data(db_session, lists):
    """REQ-45: no account, no snapshot or an incomplete snapshot -> complete=False."""
    p = _project(db_session)
    no_account = _entry(db_session, p, "yok@std.medipol.edu.tr")
    ece = _user(db_session, "ece@std.medipol.edu.tr")
    no_snapshot = _entry(db_session, p, ece.email, ece)
    can = _user(db_session, "can@std.medipol.edu.tr")
    incomplete = _entry(db_session, p, can.email, can)
    _snapshot(db_session, incomplete, None, complete=False)

    students = load_generation_input(db_session, p.id).students
    assert {s.entry_id for s in students} == {no_account.id, no_snapshot.id, incomplete.id}
    for s in students:
        assert (s.complete, s.skills, s.roles, s.has_experience, s.slots) == (
            False,
            {},
            frozenset(),
            None,
            frozenset(),
        )


def test_settings_with_requirements_and_importance(db_session, lists):
    py, sql, lead = lists
    p = _project(db_session, experience_required=True, min_shared_hours=3)
    db_session.add_all(
        [
            ProjectSkillReq(
                project_id=p.id, skill_id=py.id, min_level="intermediate", members_needed=2
            ),
            ProjectSkillReq(
                project_id=p.id, skill_id=sql.id, min_level="beginner", members_needed=1
            ),
            ProjectRoleReq(project_id=p.id, team_role_id=lead.id, members_needed=1),
        ]
    )
    db_session.flush()

    s = load_generation_input(db_session, p.id).settings
    assert (s.min_size, s.max_size, s.experience_required, s.min_shared_hours) == (3, 4, True, 3)
    assert {(r.skill_id, r.min_level, r.members_needed) for r in s.skill_reqs} == {
        (py.id, 2, 2),
        (sql.id, 1, 1),
    }
    assert [(r.role_id, r.members_needed) for r in s.role_reqs] == [(lead.id, 1)]
    assert s.importance == {
        "requiredSkills": "normal",
        "experience": "normal",
        "preferredRoles": "normal",
        "sharedHours": "normal",
    }


def test_accepted_pairs_only_accepted_and_only_this_project(db_session, lists):
    p, other = _project(db_session), _project(db_session, title="Other")
    a, b, c = (_user(db_session, f"{n}@std.medipol.edu.tr") for n in "abc")
    ea, eb, ec = (_entry(db_session, p, u.email, u) for u in (a, b, c))
    for u in (a, b):
        _entry(db_session, other, u.email, u)
    db_session.add_all(
        [
            TeammateRequest(
                project_id=p.id,
                sender_id=a.id,
                receiver_id=b.id,
                status="accepted",
                answered_at=BEFORE,
            ),
            TeammateRequest(project_id=p.id, sender_id=c.id, receiver_id=a.id),  # pending
            TeammateRequest(
                project_id=other.id,
                sender_id=b.id,
                receiver_id=a.id,
                status="accepted",
                answered_at=BEFORE,
            ),
        ]
    )
    db_session.flush()
    assert load_generation_input(db_session, p.id).accepted_pairs == [(ea.id, eb.id)]
    assert ec.id  # c is on the list but has no accepted pair


def test_students_in_class_list_order(db_session, lists):
    p = _project(db_session)
    for name in ("zeynep", "ali", "mert"):
        _entry(db_session, p, f"{name}@std.medipol.edu.tr")
    students = load_generation_input(db_session, p.id).students
    emails = [db_session.get(ClassListEntry, s.entry_id).email for s in students]
    assert emails == sorted(emails)  # same transaction, same added_at: email decides


def test_unknown_project(db_session):
    import uuid

    with pytest.raises(LookupError):
        load_generation_input(db_session, uuid.uuid4())


def test_100_students_under_one_second(db_session, lists):
    """Acceptance checklist: load_generation_input for 100 students in under one second."""
    py, sql, lead = lists
    p = _project(db_session)
    for i in range(100):
        u = _user(db_session, f"s{i:03d}@std.medipol.edu.tr")
        v, _ = profiles.save_version(
            db_session,
            u.id,
            ProfileData(
                skills={py.id: "intermediate", sql.id: "advanced"},
                role_ids=frozenset({lead.id}),
                slots=frozenset({32 + i % 5, 40}),
                has_experience=i % 3 == 0,
            ),
            BEFORE,
        )
        _snapshot(db_session, _entry(db_session, p, u.email, u), v)
    start = time.perf_counter()
    students, _, _ = load_generation_input(db_session, p.id)
    assert time.perf_counter() - start < 1.0
    assert len(students) == 100 and all(s.complete for s in students)
