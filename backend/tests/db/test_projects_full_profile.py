"""Instructor's full view of one student's profile (SEC-3, REQ-12, D21). Owner: Sara.

GET /projects/{id}/class-list/{entryId}/profile through the real app and PostgreSQL:
the live profile before the lock date, the snapshot after it, nothing to show for an
address without an account or a profile; only the owner instructor (SEC-2).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import ClassListEntry, Project
from app.db.repositories import catalog, profiles, users
from app.db.repositories import projects as project_repo
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import NewProject

LOCK = datetime(2026, 12, 12, 20, 59, tzinfo=UTC)
BEFORE = LOCK - timedelta(days=2)
RUN = uuid4().hex[:8]


def std(name: str) -> str:
    return f"{name}.{RUN}@std.medipol.edu.tr"


def as_user(app, user) -> TestClient:
    c = TestClient(app)
    c.cookies.set(get_settings().session_cookie_name, create_session_token(user.id, user.password_hash))
    return c


def _account(db, email, name, role="student"):
    u = users.create_pending(db, email=email, password_hash="h", full_name=name, role=role)
    users.activate(db, u)
    return u


@pytest.fixture()
def w(db_session):
    """Ali saved a profile before the lock date and a new one after it; Can has an account
    but no profile; nobody@ has no account."""
    db = db_session
    py, _ = catalog.find_or_create_skill(db, "Python")
    sql, _ = catalog.find_or_create_skill(db, "SQL")
    lead, _ = catalog.find_or_create_role(db, "Team Leader")
    hoca = _account(db, f"hoca.{RUN}@medipol.edu.tr", "Hoca", "instructor")
    clock.set_now(BEFORE)
    project = project_repo.create(
        db,
        instructor_id=hoca.id,
        data=NewProject(
            title="SE project",
            course_name="SE",
            description=None,
            min_team_size=2,
            max_team_size=4,
            lock_at=LOCK,
        ),
    )
    ali = _account(db, std("ali"), "Ali Kaya")
    can = _account(db, std("can"), "Can Er")
    profiles.save_version(
        db,
        ali.id,
        ProfileData(
            skills={py.id: "advanced", sql.id: "beginner"},
            role_ids=frozenset({lead.id}),
            slots=frozenset({19, 18}),
            has_experience=True,
            working_preferences="Evenings, online",
        ),
        BEFORE,
    )
    project_repo.add_class_list_entries(db, project.id, [ali.email, can.email, std("nobody")])
    entry = {
        e.email.split(".")[0]: e.id
        for e in db.scalars(select(ClassListEntry).where(ClassListEntry.project_id == project.id))
    }
    return SimpleNamespace(
        db=db, project=project, hoca=hoca, ali=ali, can=can, py=py, sql=sql, lead=lead, entry=entry
    )


def _get(app, w, name, user=None):
    return as_user(app, user or w.hoca).get(
        f"/api/v1/projects/{w.project.id}/class-list/{w.entry[name]}/profile"
    )


def test_before_the_lock_date_the_live_profile(app, w):
    """SEC-3: the full profile, working preferences included (D21), with names."""
    r = _get(app, w, "ali")
    assert r.status_code == 200, r.text
    assert r.json() == {
        "entryId": str(w.entry["ali"]),
        "fullName": "Ali Kaya",
        "email": w.ali.email,
        "source": "live",
        "savedAt": "2026-12-10T20:59:00Z",
        "skills": [
            {"skillId": str(w.py.id), "name": "Python", "level": "advanced"},
            {"skillId": str(w.sql.id), "name": "SQL", "level": "beginner"},
        ],
        "roles": [{"id": str(w.lead.id), "name": "Team Leader"}],
        "hasExperience": True,
        "workingPreferences": "Evenings, online",
        "slots": [18, 19],
        "isComplete": True,
    }


def test_after_the_lock_date_the_snapshot(app, w):
    """REQ-12: after the lock date the instructor sees what the teams use, not a later
    save. This GET is the first call after the lock date, so it locks the project."""
    clock.set_now(LOCK + timedelta(hours=1))
    profiles.save_version(
        w.db,
        w.ali.id,
        ProfileData(
            skills={w.py.id: "beginner"},
            role_ids=frozenset(),
            slots=frozenset({34}),  # Tuesday 10:00
            has_experience=False,
        ),
        LOCK + timedelta(minutes=30),
    )
    body = _get(app, w, "ali").json()
    assert (body["source"], body["savedAt"], body["slots"]) == (
        "snapshot",
        "2026-12-10T20:59:00Z",
        [18, 19],
    )
    assert body["workingPreferences"] == "Evenings, online"
    assert w.db.scalar(select(Project.locked_at).where(Project.id == w.project.id)) is not None


@pytest.mark.parametrize(("name", "full_name"), [("can", "Can Er"), ("nobody", None)])
def test_nothing_to_show(app, w, name, full_name):
    """No profile saved, or no account yet: source none, empty lists and nulls."""
    body = _get(app, w, name).json()
    assert body == {
        "entryId": str(w.entry[name]),
        "fullName": full_name,
        "email": std(name),
        "source": "none",
        "savedAt": None,
        "skills": [],
        "roles": [],
        "hasExperience": None,
        "workingPreferences": None,
        "slots": [],
        "isComplete": False,
    }


def test_saved_only_after_the_lock_date_shows_none(app, w):
    """REQ-12: Can saves after the lock date; the snapshot has no version, so none."""
    clock.set_now(LOCK + timedelta(hours=1))
    profiles.save_version(
        w.db,
        w.can.id,
        ProfileData(
            skills={w.py.id: "advanced"},
            role_ids=frozenset(),
            slots=frozenset({18}),
            has_experience=True,
        ),
        LOCK + timedelta(minutes=10),
    )
    assert _get(app, w, "can").json()["source"] == "none"


def test_only_the_projects_instructor(app, w):
    """SEC-2, SEC-3: a student gets 403 (even for themself); another instructor 404; an
    entry of another project 404."""
    assert _get(app, w, "ali", user=w.ali).status_code == 403
    other = _account(w.db, f"baska.{RUN}@medipol.edu.tr", "Baska", "instructor")
    assert _get(app, w, "ali", user=other).status_code == 404
    r = as_user(app, w.hoca).get(f"/api/v1/projects/{w.project.id}/class-list/{uuid4()}/profile")
    assert (r.status_code, r.json()) == (404, {"error": {"code": "NOT_FOUND"}})
    # A real entry of the same instructor's other project, asked for under this project.
    second = project_repo.create(
        w.db,
        instructor_id=w.hoca.id,
        data=NewProject(
            title="Other project",
            course_name="SE",
            description=None,
            min_team_size=2,
            max_team_size=4,
            lock_at=LOCK,
        ),
    )
    project_repo.add_class_list_entries(w.db, second.id, [w.ali.email])
    other_entry = w.db.scalar(
        select(ClassListEntry.id).where(ClassListEntry.project_id == second.id)
    )
    r = as_user(app, w.hoca).get(
        f"/api/v1/projects/{w.project.id}/class-list/{other_entry}/profile"
    )
    assert (r.status_code, r.json()) == (404, {"error": {"code": "NOT_FOUND"}})
