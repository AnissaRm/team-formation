"""ProjectRepo against a real database (TEST_DATABASE_URL). Owner: Sara, reviewer: Yosr.

Covers what create, read and the class list need: REQ-6, REQ-30 - 33, REQ-35, REQ-39, SEC-4.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app.db.models import GenerationRun, TeamConfiguration
from app.db.repositories import catalog, profiles, users
from app.db.repositories import projects as repo
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import NewProject, RoleReqData, SkillReqData

LOCK = datetime(2026, 12, 1, 20, 59, tzinfo=UTC)
T0 = datetime(2026, 11, 26, 10, 0, tzinfo=UTC)
RUN = uuid4().hex[:8]  # unique addresses, so rows left by other test files never clash


def std(name: str) -> str:
    """A student address unique to this test run, e.g. ali.1a2b3c4d@std.medipol.edu.tr."""
    return f"{name}.{RUN}@std.medipol.edu.tr"


def staff(name: str) -> str:
    return f"{name}.{RUN}@medipol.edu.tr"


def _instructor(db, email=None):
    email = email or staff("hoca")
    u = users.create_pending(
        db, email=email, password_hash="h", full_name="Hoca", role="instructor"
    )
    users.activate(db, u)
    return u


def _student(db, email, name="Ali", active=True):
    u = users.create_pending(db, email=email, password_hash="h", full_name=name, role="student")
    if active:
        users.activate(db, u)
    return u


def _project(db, instructor, **over):
    data = dict(
        title="SE project",
        course_name="Software Engineering",
        description=None,
        min_team_size=4,
        max_team_size=5,
        lock_at=LOCK,
    )
    data.update(over)
    return repo.create(db, instructor_id=instructor.id, data=NewProject(**data))


# ------------------------------------------------------------------ create and read
def test_create_minimal_project_gets_defaults(db_session):
    """A7: only title, course, team-size range and lock date are needed."""
    p = _project(db_session, _instructor(db_session))
    assert repo.get_by_id(db_session, p.id) is p
    assert (p.experience_required, p.min_shared_hours, p.requests_enabled, p.max_links) == (
        False,
        0,
        False,
        None,
    )
    assert p.importance == {
        "requiredSkills": "normal",
        "experience": "normal",
        "preferredRoles": "normal",
        "sharedHours": "normal",
    }
    assert p.created_at is not None and p.locked_at is None and p.published_at is None
    assert repo.skill_reqs(db_session, p.id) == [] and repo.role_reqs(db_session, p.id) == []


def test_create_with_requirements_reads_them_back_with_names(db_session):
    """REQ-30, REQ-33: required skills with level and count, preferred roles with count."""
    py, _ = catalog.find_or_create_skill(db_session, "Python")
    sql, _ = catalog.find_or_create_skill(db_session, "SQL")
    lead, _ = catalog.find_or_create_role(db_session, "Team Leader")
    p = _project(
        db_session,
        _instructor(db_session),
        experience_required=True,
        min_shared_hours=3,
        requests_enabled=True,
        max_links=2,
        skill_reqs=(
            SkillReqData(sql.id, "beginner", 2),
            SkillReqData(py.id, "intermediate", 1),
        ),
        role_reqs=(RoleReqData(lead.id, 1),),
    )
    skills = repo.skill_reqs(db_session, p.id)
    assert [(s.name, s.min_level, s.members_needed) for s in skills] == [
        ("Python", "intermediate", 1),
        ("SQL", "beginner", 2),
    ]
    roles = repo.role_reqs(db_session, p.id)
    assert [(r.role_id, r.name, r.members_needed) for r in roles] == [(lead.id, "Team Leader", 1)]
    assert (p.experience_required, p.min_shared_hours, p.max_links) == (True, 3, 2)


def test_database_refuses_min_larger_than_max(db_session):
    """REQ-36 safety net: the service rejects it first, the CHECK constraint too."""
    with pytest.raises(IntegrityError):
        _project(db_session, _instructor(db_session), min_team_size=6, max_team_size=5)


def test_list_for_instructor_only_own_newest_first_with_counts(db_session):
    """REQ-6: an instructor sees their own projects; studentCount from the class list."""
    me, other = _instructor(db_session), _instructor(db_session, staff("baska"))
    first = _project(db_session, me, title="First")
    second = _project(db_session, me, title="Second")
    _project(db_session, other, title="Not mine")
    repo.add_class_list_entries(db_session, first.id, [std("a"), std("b")])
    rows = repo.list_for_instructor(db_session, me.id)
    assert {p.title for p, _ in rows} == {"First", "Second"}
    assert dict((p.id, n) for p, n in rows) == {first.id: 2, second.id: 0}


def test_list_for_student_by_email_ignoring_case(db_session):
    """REQ-6, REQ-32: a student sees every project whose class list holds their email."""
    hoca = _instructor(db_session)
    later = _project(db_session, hoca, title="Later", lock_at=LOCK + timedelta(days=5))
    sooner = _project(db_session, hoca, title="Sooner")
    _project(db_session, hoca, title="Other class")
    for p in (later, sooner):
        repo.add_class_list_entries(db_session, p.id, [std("ali").replace("ali", "ALI", 1)])
    found = repo.list_for_student(db_session, std("ali").upper())
    assert [p.title for p in found] == ["Sooner", "Later"]  # nearest lock date first


def test_state_facts(db_session):
    """Contract section 7: generating while a run is active; drafted when a draft exists."""
    hoca = _instructor(db_session)
    a, b, c = (_project(db_session, hoca, title=t) for t in "abc")
    db_session.add(GenerationRun(project_id=a.id, kind="generate"))
    db_session.add(TeamConfiguration(project_id=b.id, kind="draft"))
    db_session.flush()
    facts = repo.state_facts(db_session, [a.id, b.id, c.id])
    assert (facts[a.id].run_active, facts[a.id].has_draft) == (True, False)
    assert (facts[b.id].run_active, facts[b.id].has_draft) == (False, True)
    assert (facts[c.id].run_active, facts[c.id].has_draft) == (False, False)
    assert repo.state_facts(db_session, []) == {}


# ------------------------------------------------------------------ class list
def test_add_entries_skips_duplicates_and_links_active_accounts(db_session):
    """REQ-31, REQ-39: duplicates added once; existing student accounts linked at once."""
    hoca = _instructor(db_session)
    p = _project(db_session, hoca)
    ali = _student(db_session, std("ali"))
    _student(db_session, std("pending"), active=False)
    added = repo.add_class_list_entries(
        db_session,
        p.id,
        [
            std("ali"),
            std("ali").replace("ali", "ALI", 1),  # repeated in the same paste
            std("new"),
            std("pending"),
        ],
    )
    assert sorted(e.email for e in added) == [
        std("ali"),
        std("new"),
        std("pending"),
    ]
    linked = {e.email: e.student_id for e in added}
    assert linked[std("ali")] == ali.id
    assert linked[std("new")] is None
    assert linked[std("pending")] is None  # linked at verification (D11)

    again = repo.add_class_list_entries(
        db_session, p.id, [std("ali").replace("ali", "Ali", 1), std("x")]
    )
    assert [e.email for e in again] == [std("x")]  # already listed: skipped
    assert repo.add_class_list_entries(db_session, p.id, []) == []


def test_database_refuses_non_student_email(db_session):
    """REQ-31 safety net: only @std.medipol.edu.tr addresses go on a class list."""
    p = _project(db_session, _instructor(db_session))
    with pytest.raises(IntegrityError):
        repo.add_class_list_entries(db_session, p.id, [staff("hoca2")])


def test_class_list_rows_and_counts(db_session):
    """SEC-4 view for the instructor: name, registered, profile status; ProjectCounts."""
    py, _ = catalog.find_or_create_skill(db_session, "Python")
    dev, _ = catalog.find_or_create_role(db_session, "Tester")
    p = _project(db_session, _instructor(db_session))
    with_profile = _student(db_session, std("ali"), name="Ali Kaya")
    _student(db_session, std("ece"), name="Ece Demir")
    profiles.save_version(
        db_session,
        with_profile.id,
        ProfileData(
            skills={py.id: "advanced"},
            role_ids=frozenset({dev.id}),
            slots=frozenset({8, 9}),
            has_experience=True,
        ),
        T0,
    )
    repo.add_class_list_entries(
        db_session,
        p.id,
        [std("ali"), std("ece"), std("noaccount")],
    )
    rows = {r.email: r for r in repo.class_list(db_session, p.id)}
    assert (
        rows[std("ali")].full_name,
        rows[std("ali")].registered,
        rows[std("ali")].profile_status,
    ) == ("Ali Kaya", True, "complete")
    assert (
        rows[std("ece")].registered,
        rows[std("ece")].profile_status,
    ) == (True, "none")
    assert (
        rows[std("noaccount")].full_name,
        rows[std("noaccount")].registered,
        rows[std("noaccount")].profile_status,
    ) == (None, False, "none")
    assert all(r.added_at is not None and r.entry_id for r in rows.values())

    c = repo.counts(db_session, p.id)
    assert (c.students, c.registered, c.complete_profiles) == (3, 2, 1)


def test_is_on_class_list_still_works(db_session):
    """Used by core.deps.project_for_student (SEC-2)."""
    p = _project(db_session, _instructor(db_session))
    repo.add_class_list_entries(db_session, p.id, [std("ali")])
    assert repo.is_on_class_list(db_session, p.id, std("ali").replace("ali", "ALI", 1))
    assert not repo.is_on_class_list(db_session, p.id, std("ece"))


def test_snapshot_is_complete(db_session):
    """After the lock date, profileComplete reads the snapshot the project uses (REQ-12)."""
    from sqlalchemy import text

    p = _project(db_session, _instructor(db_session))
    (entry,) = repo.add_class_list_entries(db_session, p.id, [std("ali")])
    assert repo.snapshot_is_complete(db_session, p.id, std("ali")) is None  # not locked yet
    db_session.execute(
        text(
            "INSERT INTO profile_snapshots (entry_id, profile_version_id, taken_at, is_complete) "
            "VALUES (:e, NULL, :t, false)"
        ),
        {"e": entry.id, "t": T0},
    )
    assert repo.snapshot_is_complete(db_session, p.id, std("ali")) is False
    assert repo.snapshot_is_complete(db_session, p.id, std("ece")) is None
