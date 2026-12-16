"""Approve & Publish Teams through the real app and PostgreSQL (REQ-63 - 66). Owner: Sara.

Each test names the SRS requirement and the Approve & Publish flow it covers (Part 2:
steps 2 - 9, flows 2a, 3a, 4a, 6a, 6c, 8a), D32, SEC-2.

The teams_published notifications are created in a second session after the commit (D32,
Liwa's commit_and_notify_teams, tested with real sessions in tests/api/test_notifications.py).
Here every request runs inside the test's savepoint (tests/conftest.py), which cannot be
committed half-way, so for these tests the commit is a flush and the second session is the
test's own session in a savepoint. In production both are real.
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import Notification, Project, TeamConfiguration, TeamMember
from app.db.repositories import catalog, profiles, users
from app.db.repositories import configurations as config_repo
from app.db.repositories import projects as project_repo
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import NewProject, SkillReqData
from app.modules.notifications import service as notification_service
from app.modules.profiles.lock_job import ensure_locked

LOCK = datetime(2026, 12, 7, 20, 59, tzinfo=UTC)
NOW = LOCK + timedelta(days=1)
RUN = uuid4().hex[:8]
FETCH = {"X-Requested-With": "fetch"}


def std(name: str) -> str:
    return f"{name}.{RUN}@std.medipol.edu.tr"


@pytest.fixture(autouse=True)
def same_session_for_notices(db_session, monkeypatch):
    """D32's commit and second session, inside the test's savepoint (see the docstring)."""
    monkeypatch.setattr(db_session, "commit", db_session.flush)

    @contextmanager
    def begin():
        with db_session.begin_nested():
            yield db_session

    monkeypatch.setattr(
        notification_service, "get_sessionmaker", lambda: SimpleNamespace(begin=begin)
    )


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
    """A locked project with a draft of two teams: team 1 (Ali, Bora) meets everything;
    team 2 (Cem, Deniz) has no shared hour, so one shared_hours warning."""
    db = db_session
    py, _ = catalog.find_or_create_skill(db, "Python")
    hoca = _account(db, f"hoca.{RUN}@medipol.edu.tr", "Hoca", "instructor")
    clock.set_now(LOCK - timedelta(days=2))
    project = project_repo.create(
        db,
        instructor_id=hoca.id,
        data=NewProject(
            title="SE project",
            course_name="Software Engineering",
            description=None,
            min_team_size=2,
            max_team_size=3,
            lock_at=LOCK,
            experience_required=True,
            min_shared_hours=1,
            skill_reqs=(SkillReqData(py.id, "intermediate", 1),),
        ),
    )
    plan = {  # name: (python?, experience, free slots)
        "ali": (True, True, {18, 19}),
        "bora": (False, False, {18}),
        "cem": (True, True, {20}),
        "deniz": (False, False, {21}),
    }
    people = {}
    for name, (python, experience, slots) in plan.items():
        u = _account(db, std(name), name.title())
        profiles.save_version(
            db,
            u.id,
            ProfileData(
                skills={py.id: "advanced"} if python else {},
                role_ids=frozenset(),
                slots=frozenset(slots),
                has_experience=experience,
            ),
            LOCK - timedelta(days=1),
        )
        people[name] = u
    entries = project_repo.add_class_list_entries(
        db, project.id, [u.email for u in people.values()]
    )
    entry = {e.email.split(".")[0]: e.id for e in entries}
    clock.set_now(NOW)
    ensure_locked(db, project)  # snapshots (REQ-12)
    config_repo.replace_draft(
        db, project.id, [[entry["ali"], entry["bora"]], [entry["cem"], entry["deniz"]]]
    )
    db.flush()
    return SimpleNamespace(db=db, project=project, hoca=hoca, entry=entry, **people)


def _check(app, w):
    return as_user(app, w.hoca).get(f"/api/v1/projects/{w.project.id}/publication-check")


def _publish(app, w, revision=1, ack=True):
    return as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/publish",
        json={"baseRevision": revision, "acknowledgeWarnings": ack},
        headers=FETCH,
    )


def _notes(w, kind="teams_published"):
    rows = w.db.scalars(select(Notification).where(Notification.type == kind)).all()
    return sorted((n.user_id, n.payload["teamNumber"]) for n in rows)


# ------------------------------------------------------------------ check (REQ-63, 64)
def test_check_shows_teams_statuses_and_warnings(app, w):
    """Steps 2 - 4, REQ-64: final teams with criterion statuses and one warning per team
    and criterion not met (team 2 shares no hour)."""
    r = _check(app, w)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["revision"], body["canPublish"], body["blocking"]) == (1, True, [])
    assert [t["number"] for t in body["teams"]] == [1, 2]
    team2 = body["teams"][1]
    assert body["warnings"] == [
        {
            "teamId": team2["id"],
            "teamNumber": 2,
            "kind": "shared_hours",
            "params": {"hours": 0, "minimum": 1},
        }
    ]
    assert body["summary"]["sharedHours"] == {"met": 1, "total": 2}
    assert "score" not in r.text.lower()  # REQ-52: no combined score


def test_check_warning_kinds_and_params(app, w):
    """Flow 4a: size, skills, experience, roles and hours in the front end's format."""
    from app.modules.generation.schemas import TeamOut
    from app.modules.publish.service import warnings_of

    team = TeamOut.model_validate(
        {
            "id": uuid4(),
            "number": 3,
            "members": [],
            "evaluation": {
                "size": 1,
                "sizeStatus": "below_min",
                "skills": [
                    {
                        "skillId": uuid4(),
                        "name": "Python",
                        "minLevel": "intermediate",
                        "membersNeeded": 1,
                        "membersQualified": 1,
                        "membersWithSkill": 1,
                        "status": "covered",
                    },
                    {
                        "skillId": uuid4(),
                        "name": "SQL",
                        "minLevel": "advanced",
                        "membersNeeded": 1,
                        "membersQualified": 0,
                        "membersWithSkill": 1,
                        "status": "weak",
                    },
                ],
                "experience": {"status": "not_met", "experiencedCount": 0},
                "roles": {
                    "status": "not_met",
                    "items": [
                        {
                            "roleId": uuid4(),
                            "name": "Team Leader",
                            "membersNeeded": 1,
                            "membersWithRole": 0,
                            "met": False,
                        },
                    ],
                },
                "sharedHours": {"status": "met", "hours": 3, "minimum": 2, "slots": []},
                "incompleteEntryIds": [],
            },
        }
    )
    assert [(x.kind, x.params) for x in warnings_of([team])] == [
        ("size", {"size": 1, "sizeStatus": "below_min"}),
        ("required_skill", {"skills": [{"name": "SQL", "status": "weak"}]}),
        ("experience", {}),
        ("preferred_roles", {"roles": ["Team Leader"]}),
    ]


def test_no_draft(app, w):
    """Flow 2a: no saved draft -> NO_DRAFT, nothing published."""
    w.db.execute(
        TeamConfiguration.__table__.delete().where(TeamConfiguration.project_id == w.project.id)
    )
    assert _check(app, w).json() == {"error": {"code": "NO_DRAFT"}}
    assert _publish(app, w).json() == {"error": {"code": "NO_DRAFT"}}


def test_unplaced_student_blocks_publication(app, w):
    """REQ-63, flow 3a: a student added after the teams were generated is in no team."""
    late = _account(w.db, std("eda"), "Eda")
    r = as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/class-list", json={"emails": [late.email]}, headers=FETCH
    )
    assert r.json()["added"] == 1
    body = _check(app, w).json()
    assert body["canPublish"] is False
    assert [(b["kind"], b["email"], b["fullName"]) for b in body["blocking"]] == [
        ("unplaced", late.email, "Eda")
    ]
    assert body["revision"] == 2  # D34: adding a student changes the draft (#83)
    r = _publish(app, w, revision=body["revision"])
    assert (r.status_code, r.json()) == (409, {"error": {"code": "PUBLICATION_BLOCKED"}})
    assert w.db.get(Project, w.project.id).published_at is None


def test_member_of_another_project_blocks_publication(app, w):
    """REQ-63, flow 3a, SEC-2: a team member whose entry belongs to another project (the
    foreign key only checks that the entry exists). The check reports it by its entry ID,
    without that project's name or email, evaluates only this project's students, and
    publishing is refused."""
    other = _account(w.db, f"baska.{RUN}@medipol.edu.tr", "Baska", "instructor")
    zeynep = _account(w.db, std("zeynep"), "Zeynep Gizli")
    elsewhere = project_repo.create(
        w.db,
        instructor_id=other.id,
        data=NewProject(
            title="Other course",
            course_name="Other",
            description=None,
            min_team_size=2,
            max_team_size=3,
            lock_at=LOCK,
        ),
    )
    (stranger,) = project_repo.add_class_list_entries(w.db, elsewhere.id, [zeynep.email])
    draft = config_repo.get_current(w.db, w.project.id)
    team1 = config_repo.get_teams(w.db, draft.id)[0]
    w.db.add(TeamMember(configuration_id=draft.id, team_id=team1.team_id, entry_id=stranger.id))
    w.db.flush()

    r = _check(app, w)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["canPublish"] is False
    assert body["blocking"] == [
        {"kind": "not_on_class_list", "entryId": str(stranger.id), "email": "", "fullName": None}
    ]
    assert "Zeynep" not in r.text and zeynep.email not in r.text
    assert [[m["email"] for m in t["members"]] for t in body["teams"]] == [
        [w.ali.email, w.bora.email],
        [w.cem.email, w.deniz.email],
    ]
    r = _publish(app, w)
    assert (r.status_code, r.json()) == (409, {"error": {"code": "PUBLICATION_BLOCKED"}})
    assert w.db.get(Project, w.project.id).published_at is None
    assert w.db.scalar(select(func.count()).select_from(Notification)) == 0


# ------------------------------------------------------------------ publish (REQ-64 - 66)
def test_stale_revision(app, w):
    """Flow 6c: the reviewed draft changed since the check -> STALE_REVISION."""
    r = _publish(app, w, revision=2)
    assert (r.status_code, r.json()) == (409, {"error": {"code": "STALE_REVISION"}})


def test_warnings_must_be_acknowledged(app, w):
    """REQ-64, flow 4a: with warnings, publishing needs acknowledgeWarnings."""
    r = _publish(app, w, ack=False)
    assert (r.status_code, r.json()) == (409, {"error": {"code": "WARNINGS_NOT_ACKNOWLEDGED"}})
    assert w.db.get(Project, w.project.id).published_at is None
    assert _notes(w) == []


def test_publish_all_teams_once_and_notify_everyone(app, w):
    """REQ-65, steps 6 - 9: published at once, every student notified with their team
    number; alternatives deleted; the project is published."""
    w.db.add(TeamConfiguration(project_id=w.project.id, kind="alternative", revision=1))
    w.db.flush()
    r = _publish(app, w)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["projectId"], body["state"], body["notificationFailed"]) == (
        str(w.project.id),
        "published",
        False,
    )
    assert body["publishedAt"].startswith("2026-12-08T20:59")
    kinds = w.db.scalars(
        select(TeamConfiguration.kind).where(TeamConfiguration.project_id == w.project.id)
    ).all()
    assert kinds == ["published"]
    assert _notes(w) == sorted([(w.ali.id, 1), (w.bora.id, 1), (w.cem.id, 2), (w.deniz.id, 2)])
    project = as_user(app, w.hoca).get(f"/api/v1/projects/{w.project.id}").json()
    assert project["state"] == "published"


def test_second_confirmation_changes_nothing(app, w):
    """Flow 6a: repeated confirmation -> the same status, no second notification."""
    first = _publish(app, w).json()
    clock.set_now(NOW + timedelta(minutes=5))
    again = _publish(app, w, revision=99, ack=False)
    assert again.status_code == 200
    assert again.json()["publishedAt"] == first["publishedAt"]
    assert again.json()["notificationFailed"] is False
    assert len(_notes(w)) == 4


def test_notification_failure_keeps_the_teams_published(app, w, monkeypatch):
    """D32, flow 8a: the notices fail after the commit -> notificationFailed: true and the
    teams stay published."""

    def broken(*args, **kwargs):
        raise RuntimeError("notification store down")

    monkeypatch.setattr(notification_service.repository, "create", broken)
    r = _publish(app, w)
    assert r.status_code == 200
    assert (r.json()["state"], r.json()["notificationFailed"]) == ("published", True)
    assert w.db.get(Project, w.project.id).published_at is not None
    assert _notes(w) == []


def test_after_publication_the_project_is_frozen(app, w):
    """REQ-66: no new students, no settings changes after publication."""
    _publish(app, w)
    c = as_user(app, w.hoca)
    base = f"/api/v1/projects/{w.project.id}"
    published = {"error": {"code": "PROJECT_PUBLISHED"}}
    assert c.post(f"{base}/class-list", json={"emails": [std("x")]}, headers=FETCH).json() == (
        published
    )
    assert c.patch(base, json={"title": "X"}, headers=FETCH).json() == published


# ------------------------------------------------------------------ access (SEC-2)
def test_only_the_projects_instructor(app, w):
    assert (
        as_user(app, w.ali).get(f"/api/v1/projects/{w.project.id}/publication-check").status_code
        == 403
    )
    other = _account(w.db, f"baska.{RUN}@medipol.edu.tr", "Baska", "instructor")
    assert (
        as_user(app, other)
        .post(
            f"/api/v1/projects/{w.project.id}/publish",
            json={"baseRevision": 1, "acknowledgeWarnings": True},
            headers=FETCH,
        )
        .status_code
        == 404
    )
    no_header = as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/publish",
        json={"baseRevision": 1, "acknowledgeWarnings": True},
    )
    assert no_header.status_code == 403
    assert w.db.scalar(select(func.count()).select_from(Notification)) == 0
