"""UserRepo, CatalogRepo and ProfileRepo against a real database (TEST_DATABASE_URL)."""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from app.db.repositories import catalog, profiles, users
from app.db.repositories.profiles import ProfileData

T0 = datetime(2026, 11, 22, 10, 0, tzinfo=UTC)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _student(db, email="ali@std.medipol.edu.tr"):
    return users.create_pending(
        db, email=email, password_hash="$2b$12$x", full_name="Ali", role="student"
    )


# ------------------------------------------------------------------ users
def test_create_pending_and_lookup_ignoring_case(db_session):
    u = _student(db_session)
    assert u.status == "pending" and u.language == "en"
    assert users.get_by_email(db_session, "ALI@std.medipol.edu.tr").id == u.id
    assert users.get_by_id(db_session, u.id) is u


def test_create_pending_returns_none_for_existing_email_and_session_stays_usable(db_session):
    _student(db_session)
    assert _student(db_session, "Ali@STD.medipol.edu.tr") is None
    assert users.get_by_email(db_session, "ali@std.medipol.edu.tr") is not None


def test_activate_password_language(db_session):
    u = _student(db_session)
    users.activate(db_session, u)
    users.set_password_hash(db_session, u, "$2b$12$new")
    users.set_language(db_session, u, "tr")
    db_session.expire_all()
    u = users.get_by_id(db_session, u.id)
    assert (u.status, u.password_hash, u.language) == ("active", "$2b$12$new", "tr")


def test_token_single_use_expiry_and_purpose(db_session):
    u = _student(db_session)
    users.create_token(
        db_session,
        user_id=u.id,
        purpose="verify",
        token_hash=_hash("t1"),
        expires_at=T0 + timedelta(hours=24),
    )
    get = users.get_usable_token
    assert get(db_session, token_hash=_hash("t1"), purpose="reset", now=T0) is None
    assert (
        get(db_session, token_hash=_hash("t1"), purpose="verify", now=T0 + timedelta(hours=25))
        is None
    )
    tok = get(db_session, token_hash=_hash("t1"), purpose="verify", now=T0)
    assert tok is not None
    users.mark_token_used(db_session, tok, T0)
    assert get(db_session, token_hash=_hash("t1"), purpose="verify", now=T0) is None


def test_invalidate_tokens_keeps_only_new_links(db_session):
    u = _student(db_session)
    for t in ("a", "b"):
        users.create_token(
            db_session,
            user_id=u.id,
            purpose="reset",
            token_hash=_hash(t),
            expires_at=T0 + timedelta(hours=1),
        )
    assert users.invalidate_tokens(db_session, user_id=u.id, purpose="reset", now=T0) == 2
    assert (
        users.get_usable_token(db_session, token_hash=_hash("a"), purpose="reset", now=T0) is None
    )


def test_link_class_list_entries_returns_projects(db_session):
    hoca = users.create_pending(
        db_session, email="hoca@medipol.edu.tr", password_hash="h", full_name="H", role="instructor"
    )
    p = db_session.execute(
        text(
            "INSERT INTO projects (instructor_id, title, course_name, min_team_size, "
            "max_team_size, lock_at) VALUES (:i, 'P', 'SE', 3, 5, now()) RETURNING id"
        ),
        {"i": hoca.id},
    ).scalar_one()
    db_session.execute(
        text(
            "INSERT INTO class_list_entries (project_id, email) "
            "VALUES (:p, 'ALI@std.medipol.edu.tr')"
        ),
        {"p": p},
    )
    u = _student(db_session)
    assert users.link_class_list_entries(db_session, u) == [p]
    assert users.link_class_list_entries(db_session, u) == []  # already linked


# ---------------------------------------------------------------- catalog
def test_find_or_create_reuses_existing_name_ignoring_case_and_spaces(db_session):
    s1, created1 = catalog.find_or_create_skill(db_session, "  Machine   Learning ")
    s2, created2 = catalog.find_or_create_skill(db_session, "machine learning")
    assert created1 and not created2 and s1.id == s2.id and s1.name == "Machine Learning"
    r1, _ = catalog.find_or_create_role(db_session, "Tester")
    r2, created = catalog.find_or_create_role(db_session, "TESTER")
    assert r1.id == r2.id and not created


def test_lists_sorted_and_id_checks(db_session):
    for name in ("python", "C", "Figma"):
        catalog.find_or_create_skill(db_session, name)
    names = [s.name for s in catalog.list_skills(db_session)]
    assert names == sorted(names, key=str.lower)
    known = {s.id for s in catalog.list_skills(db_session)}
    stranger = uuid.uuid4()
    assert catalog.existing_skill_ids(db_session, known | {stranger}) == known
    assert catalog.existing_role_ids(db_session, []) == set()
    assert set(catalog.skills_by_ids(db_session, known)) == known


# --------------------------------------------------------------- profiles
@pytest.fixture()
def lists(db_session):
    py, _ = catalog.find_or_create_skill(db_session, "Python")
    sql, _ = catalog.find_or_create_skill(db_session, "SQL")
    dev, _ = catalog.find_or_create_role(db_session, "Back-End Developer")
    return py.id, sql.id, dev.id


def _data(py, sql, dev, **over):
    base = {
        "skills": {py: "advanced", sql: "beginner"},
        "role_ids": frozenset({dev}),
        "slots": frozenset({14, 8, 159}),
        "has_experience": True,
        "working_preferences": " evenings ",
    }
    return ProfileData(**(base | over))


def test_first_save_creates_profile_and_version_1(db_session, lists):
    u = _student(db_session)
    assert profiles.get_current_version(db_session, u.id) is None
    v, created = profiles.save_version(db_session, u.id, _data(*lists), T0)
    assert created and v.version_no == 1 and v.is_complete
    assert v.slots == [8, 14, 159] and v.working_preferences == "evenings"
    assert profiles.get_current_version(db_session, u.id).id == v.id
    assert profiles.get_by_student(db_session, u.id).updated_at == T0


def test_same_content_does_not_create_a_version(db_session, lists):
    u = _student(db_session)
    v1, _ = profiles.save_version(db_session, u.id, _data(*lists), T0)
    v2, created = profiles.save_version(db_session, u.id, _data(*lists), T0 + timedelta(hours=1))
    assert not created and v2.id == v1.id


def test_changed_content_creates_next_version(db_session, lists):
    py, sql, dev = lists
    u = _student(db_session)
    profiles.save_version(db_session, u.id, _data(py, sql, dev), T0)
    v2, created = profiles.save_version(
        db_session, u.id, _data(py, sql, dev, has_experience=False), T0 + timedelta(days=1)
    )
    assert created and v2.version_no == 2
    assert profiles.get_current_version(db_session, u.id).id == v2.id


def test_latest_version_before_lock(db_session, lists):
    py, sql, dev = lists
    u = _student(db_session)
    v1, _ = profiles.save_version(db_session, u.id, _data(py, sql, dev), T0)
    profiles.save_version(
        db_session, u.id, _data(py, sql, dev, slots=frozenset({9})), T0 + timedelta(days=2)
    )
    lock = T0 + timedelta(days=1)
    assert profiles.latest_version_before(db_session, u.id, lock).id == v1.id
    assert profiles.latest_version_before(db_session, u.id, T0) is None


def test_project_snapshots_view(db_session, lists):
    u = _student(db_session)
    v, _ = profiles.save_version(db_session, u.id, _data(*lists), T0)
    hoca = users.create_pending(
        db_session, email="hoca@medipol.edu.tr", password_hash="h", full_name="H", role="instructor"
    )
    ids = {}
    for title, locked in (("Open", False), ("Locked", True)):
        ids[title] = db_session.execute(
            text(
                "INSERT INTO projects (instructor_id, title, course_name, min_team_size, "
                "max_team_size, lock_at, locked_at) VALUES (:i, :t, 'SE', 3, 5, :l, :ld) "
                "RETURNING id"
            ),
            {"i": hoca.id, "t": title, "l": T0 + timedelta(days=1), "ld": T0 if locked else None},
        ).scalar_one()
        entry = db_session.execute(
            text(
                "INSERT INTO class_list_entries (project_id, email, student_id) "
                "VALUES (:p, :e, :s) RETURNING id"
            ),
            {"p": ids[title], "e": u.email, "s": u.id},
        ).scalar_one()
        if locked:
            db_session.execute(
                text(
                    "INSERT INTO profile_snapshots (entry_id, profile_version_id, taken_at, "
                    "is_complete) VALUES (:e, :v, :t, true)"
                ),
                {"e": entry, "v": v.id, "t": T0},
            )
    rows = {r.title: r for r in profiles.project_snapshots(db_session, u.id)}
    assert rows["Locked"].locked and rows["Locked"].version_saved_at == T0
    assert not rows["Open"].locked and rows["Open"].version_saved_at is None
