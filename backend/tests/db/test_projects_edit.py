"""Editing a project, removing students, CSV upload and account linking. Owner: Sara.

Through the real app and PostgreSQL. Each test names the SRS requirement and the Create
Project flow it covers (Part 2: steps 4 - 5, flows 4a, 5a - 5c, 14a, 15a), REQ-12, REQ-31,
REQ-32, REQ-36, REQ-38 - REQ-40, D11, D12, SEC-2.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import ClassListEntry, Notification, ProfileSnapshot, Project, TeammateRequest
from app.db.repositories import catalog, profiles, users
from app.db.repositories import projects as project_repo
from app.db.repositories import teammate_requests as request_repo
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import NewProject, SkillReqData
from app.modules.projects.service import link_new_account

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)
LOCK = NOW + timedelta(days=3)
RUN = uuid4().hex[:8]
FETCH = {"X-Requested-With": "fetch"}


def std(name: str) -> str:
    return f"{name}.{RUN}@std.medipol.edu.tr"


@pytest.fixture(autouse=True)
def fixed_clock():
    clock.set_now(NOW)
    yield
    clock.reset()


# `app` is the shared fixture in tests/conftest.py: each request runs in its own savepoint
# and an error rolls it back, like get_db in production.


def as_user(app, user) -> TestClient:
    c = TestClient(app)
    c.cookies.set(get_settings().session_cookie_name, create_session_token(user.id, user.password_hash))
    return c


def _account(db, email, name, role="student", active=True):
    u = users.create_pending(db, email=email, password_hash="h", full_name=name, role=role)
    if active:
        users.activate(db, u)
    return u


def _profile(db, user, py):
    profiles.save_version(
        db,
        user.id,
        ProfileData(
            skills={py.id: "advanced"},
            role_ids=frozenset(),
            slots=frozenset({18, 19}),
            has_experience=True,
        ),
        NOW - timedelta(days=1),
    )


@pytest.fixture()
def w(db_session):
    """A project with requests on (max 3 links) and Ali, Ece, Deniz, Fatma on the list."""
    db = db_session
    py, _ = catalog.find_or_create_skill(db, "Python")
    sql, _ = catalog.find_or_create_skill(db, "SQL")
    hoca = _account(db, f"hoca.{RUN}@medipol.edu.tr", "Hoca", "instructor")
    project = project_repo.create(
        db,
        instructor_id=hoca.id,
        data=NewProject(
            title="SE project",
            course_name="Software Engineering",
            description=None,
            min_team_size=2,
            max_team_size=4,
            lock_at=LOCK,
            requests_enabled=True,
            max_links=3,
            skill_reqs=(SkillReqData(py.id, "intermediate", 1),),
        ),
    )
    names = {"ali": "Ali Kaya", "ece": "Ece Demir", "deniz": "Deniz Ak", "fatma": "Fatma Su"}
    people = {k: _account(db, std(k), v) for k, v in names.items()}
    for u in people.values():
        _profile(db, u, py)
    project_repo.add_class_list_entries(db, project.id, [u.email for u in people.values()])
    return SimpleNamespace(db=db, project=project, hoca=hoca, py=py, sql=sql, **people)


def _patch(app, w, user=None, **body):
    return as_user(app, user or w.hoca).patch(
        f"/api/v1/projects/{w.project.id}", json=body, headers=FETCH
    )


def _notes(w, user, kind=None):
    rows = w.db.scalars(select(Notification).where(Notification.user_id == user.id)).all()
    return [(n.type, n.payload) for n in rows if kind is None or n.type == kind]


def _request(w, sender, receiver, accept=False):
    r = request_repo.create_pending(
        w.db, project_id=w.project.id, sender_id=sender.id, receiver_id=receiver.id, now=NOW
    )
    if accept:
        request_repo.answer(w.db, r.id, "accepted", NOW)
    return r


def _status(w, request):
    return w.db.scalar(select(TeammateRequest.status).where(TeammateRequest.id == request.id))


def _entry(w, user):
    return w.db.scalar(
        select(ClassListEntry).where(
            ClassListEntry.project_id == w.project.id, ClassListEntry.email == user.email
        )
    )


# ------------------------------------------------------------------ PATCH (REQ-38)
def test_only_the_fields_sent_change(app, w):
    """REQ-38, flow 15a: edit settings until publication; the rest stays as it was."""
    r = _patch(
        app,
        w,
        title="  New title ",
        maxTeamSize=5,
        skillRequirements=[{"skillId": str(w.sql.id), "minLevel": "beginner", "membersNeeded": 2}],
        description="  Build it  ",
    )
    assert r.status_code == 200, r.json()
    p = r.json()
    assert (p["title"], p["courseName"], p["description"]) == (
        "New title",
        "Software Engineering",
        "Build it",
    )
    assert (p["minTeamSize"], p["maxTeamSize"], p["maxLinks"]) == (2, 5, 3)
    assert [s["name"] for s in p["skillRequirements"]] == ["SQL"]
    assert _patch(app, w, skillRequirements=[]).json()["skillRequirements"] == []


def test_edit_is_checked_like_a_new_project(app, w):
    """REQ-36, flow 14a: every problem at once, nothing saved."""
    r = _patch(
        app,
        w,
        minTeamSize=5,
        skillRequirements=[{"skillId": str(uuid4()), "minLevel": "beginner", "membersNeeded": 1}],
        title=None,
    )
    assert r.status_code == 422
    assert r.json()["error"]["fields"] == {"title": "REQUIRED"}
    r = _patch(
        app,
        w,
        minTeamSize=5,
        skillRequirements=[{"skillId": str(uuid4()), "minLevel": "beginner", "membersNeeded": 1}],
    )
    assert r.json()["error"]["fields"] == {
        "minTeamSize": "OUT_OF_RANGE",
        "maxTeamSize": "OUT_OF_RANGE",
        "skillRequirements.0.skillId": "NOT_IN_LIST",
    }
    assert w.project.min_team_size == 2
    assert _patch(app, w, title="   ").json()["error"]["fields"] == {"title": "TOO_SHORT"}


def test_lock_date_to_a_new_future_date_notifies_every_student(app, w):
    """REQ-38, REQ-39: a new future lock date; all students get lock_date_changed."""
    new = LOCK + timedelta(days=2)
    r = _patch(app, w, lockAt=new.isoformat())
    assert r.status_code == 200
    assert _notes(w, w.ali, "lock_date_changed") == [
        ("lock_date_changed", {"projectTitle": "SE project", "newLockAt": "2026-12-08T12:00:00Z"})
    ]
    assert len(_notes(w, w.fatma, "lock_date_changed")) == 1
    past = _patch(app, w, lockAt=(NOW - timedelta(hours=1)).isoformat())
    assert past.json()["error"]["fields"] == {"lockAt": "IN_PAST"}


def test_lock_date_cannot_change_once_passed(app, w):
    """REQ-38: "Once the lock date has passed, it shall not be changed"; other settings can."""
    clock.set_now(LOCK + timedelta(minutes=1))
    r = _patch(app, w, lockAt=(LOCK + timedelta(days=5)).isoformat())
    assert (r.status_code, r.json()) == (409, {"error": {"code": "LOCK_DATE_PASSED"}})
    same = _patch(app, w, lockAt=LOCK.isoformat(), title="Renamed")  # unchanged date is fine
    assert same.status_code == 200 and same.json()["title"] == "Renamed"


def test_nothing_changes_after_publication(app, w, db_session):
    """REQ-38: "Until teams are published" -> PROJECT_PUBLISHED on every change."""
    clock.set_now(LOCK + timedelta(days=1))
    w.project.locked_at = LOCK
    w.project.published_at = LOCK + timedelta(hours=5)  # published only after the lock
    db_session.flush()
    c = as_user(app, w.hoca)
    base = f"/api/v1/projects/{w.project.id}"
    conflict = {"error": {"code": "PROJECT_PUBLISHED"}}
    assert _patch(app, w, title="X").json() == conflict
    assert (
        c.post(f"{base}/class-list", json={"emails": [std("x")]}, headers=FETCH).json() == conflict
    )
    files = {"file": ("list.csv", b"x@std.medipol.edu.tr\n", "text/csv")}
    assert c.post(f"{base}/class-list/csv", files=files, headers=FETCH).json() == conflict
    entry = _entry(w, w.ali)
    assert c.delete(f"{base}/class-list/{entry.id}", headers=FETCH).json() == conflict


def test_turning_requests_off_withdraws_all_and_notifies_both(app, w):
    """REQ-40, Find Teammates flow 2a: pending and accepted withdrawn, both sides told."""
    pending = _request(w, w.ali, w.ece)
    accepted = _request(w, w.deniz, w.ali, accept=True)
    r = _patch(app, w, requestsEnabled=False)
    assert (r.json()["requestsEnabled"], r.json()["maxLinks"]) == (False, None)
    assert (_status(w, pending), _status(w, accepted)) == ("withdrawn", "withdrawn")
    assert sorted(p["otherStudentName"] for _, p in _notes(w, w.ali, "request_withdrawn")) == [
        "Deniz Ak",
        "Ece Demir",
    ]
    assert _notes(w, w.ece, "request_withdrawn") == [
        ("request_withdrawn", {"projectTitle": "SE project", "otherStudentName": "Ali Kaya"})
    ]


def test_lowering_the_maximum_keeps_accepted_links(app, w):
    """REQ-40, D12: students above the new maximum lose their pending requests only."""
    accepted = _request(w, w.ali, w.ece, accept=True)
    pending = _request(w, w.ali, w.deniz)  # Ali now has 2 links
    other = _request(w, w.fatma, w.ece)  # Ece has 2 links too
    _patch(app, w, maxLinks=1)
    assert _status(w, accepted) == "accepted"
    assert (_status(w, pending), _status(w, other)) == ("withdrawn", "withdrawn")
    assert len(_notes(w, w.deniz, "request_withdrawn")) == 1
    assert len(_notes(w, w.fatma, "request_withdrawn")) == 1
    raised = _request(w, w.deniz, w.fatma)
    _patch(app, w, maxLinks=3)  # raising it withdraws nothing
    assert _status(w, raised) == "pending"


def test_requests_on_need_a_maximum(app, w):
    """REQ-35: turning requests back on needs maxLinks."""
    _patch(app, w, requestsEnabled=False)
    r = _patch(app, w, requestsEnabled=True)
    assert r.json()["error"]["fields"] == {"maxLinks": "REQUIRED"}
    assert _patch(app, w, requestsEnabled=True, maxLinks=2).json()["maxLinks"] == 2


def test_only_the_owner_edits(app, w):
    """SEC-2: a student gets 403, another instructor 404."""
    assert _patch(app, w, w.ali, title="X").status_code == 403
    other = _account(w.db, f"baska.{RUN}@medipol.edu.tr", "Baska", "instructor")
    assert _patch(app, w, other, title="X").status_code == 404


# ------------------------------------------------------------------ class list
def test_remove_student_withdraws_their_requests(app, w):
    """REQ-38, REQ-40, flow 15a: removed; their requests withdrawn; every affected student
    notified, the removed one included (one notice per request, with the other's name)."""
    pending = _request(w, w.ali, w.ece)
    accepted = _request(w, w.deniz, w.ali, accept=True)
    entry = _entry(w, w.ali)
    c = as_user(app, w.hoca)
    r = c.delete(f"/api/v1/projects/{w.project.id}/class-list/{entry.id}", headers=FETCH)
    assert (r.status_code, r.content) == (204, b"")
    assert (_status(w, pending), _status(w, accepted)) == ("withdrawn", "withdrawn")
    assert len(_notes(w, w.ece, "request_withdrawn")) == 1
    assert len(_notes(w, w.deniz, "request_withdrawn")) == 1
    assert sorted(p["otherStudentName"] for _, p in _notes(w, w.ali, "request_withdrawn")) == [
        "Deniz Ak",
        "Ece Demir",
    ]
    assert as_user(app, w.ali).get(f"/api/v1/projects/{w.project.id}").status_code == 404
    again = c.delete(f"/api/v1/projects/{w.project.id}/class-list/{entry.id}", headers=FETCH)
    assert again.status_code == 404


def test_csv_upload_adds_like_a_paste(app, w):
    """REQ-31, step 5, flows 5a - 5b: the email column, invalid listed, repeats once."""
    data = (
        f"Ad;Email\r\nCan;can.{RUN}@std.medipol.edu.tr\r\nCan;CAN.{RUN}@std.medipol.edu.tr\r\n"
        f"Hoca;hoca@medipol.edu.tr\r\nAli;{w.ali.email}\r\n"
    )
    files = {"file": ("liste.csv", data.encode("utf-8"), "text/csv")}
    r = as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/class-list/csv", files=files, headers=FETCH
    )
    assert r.status_code == 200
    assert r.json() == {"added": 1, "duplicates": 2, "invalid": ["hoca@medipol.edu.tr"]}


def test_csv_unreadable_or_missing(app, w):
    """Flow 4a: a file that is not a CSV -> CSV_UNREADABLE; no file -> 422 REQUIRED."""
    url = f"/api/v1/projects/{w.project.id}/class-list/csv"
    c = as_user(app, w.hoca)
    files = {"file": ("list.xlsx", b"PK\x03\x04\x00\x00", "application/octet-stream")}
    r = c.post(url, files=files, headers=FETCH)
    assert (r.status_code, r.json()) == (422, {"error": {"code": "CSV_UNREADABLE"}})
    r = c.post(url, headers=FETCH)
    assert r.status_code == 422 and r.json()["error"]["fields"] == {"file": "REQUIRED"}


def test_broken_csv_adds_nobody(app, w):
    """Flow 4a (Liwa's review of #60): a valid row before a broken quote -> 422
    CSV_UNREADABLE; the class list and the notifications stay as they were."""
    can = _account(w.db, std("can"), "Can Er")
    before = w.db.scalar(
        select(func.count())
        .select_from(ClassListEntry)
        .where(ClassListEntry.project_id == w.project.id)
    )
    data = f'email,name\n{can.email},Can\n{std("eda")},"Eda\n'.encode()
    files = {"file": ("list.csv", data, "text/csv")}
    r = as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/class-list/csv", files=files, headers=FETCH
    )
    assert (r.status_code, r.json()) == (422, {"error": {"code": "CSV_UNREADABLE"}})
    after = w.db.scalar(
        select(func.count())
        .select_from(ClassListEntry)
        .where(ClassListEntry.project_id == w.project.id)
    )
    assert after == before
    assert _notes(w, can) == []


def test_added_student_is_notified(app, w):
    """REQ-39: a student who already has an account gets added_to_project."""
    can = _account(w.db, std("can"), "Can Er")
    r = as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/class-list",
        json={"emails": [can.email, std("noaccount")]},
        headers=FETCH,
    )
    assert r.json()["added"] == 2
    assert _notes(w, can) == [("added_to_project", {"projectTitle": "SE project"})]


def test_student_added_after_the_lock_gets_a_snapshot(app, w):
    """REQ-12, flow 15a: "A student added after the lock date has their snapshot taken
    when they are added"."""
    can = _account(w.db, std("can"), "Can Er")
    _profile(w.db, can, w.py)
    clock.set_now(LOCK + timedelta(hours=2))
    as_user(app, w.hoca).post(
        f"/api/v1/projects/{w.project.id}/class-list", json={"emails": [can.email]}, headers=FETCH
    )
    snap = w.db.get(ProfileSnapshot, _entry(w, can).id)
    assert snap is not None and snap.is_complete and snap.taken_at == clock.now()
    assert w.project.locked_at is not None  # ensure_locked ran first


# ------------------------------------------------------------------ D11
def test_link_new_account_links_and_notifies_once(w):
    """D11, REQ-32, REQ-39, flow 5c: on verification the entry is linked and the student
    gets added_to_project; a second call does nothing."""
    zeynep = _account(w.db, std("zeynep"), "Zeynep", active=False)
    project_repo.add_class_list_entries(w.db, w.project.id, [zeynep.email])
    assert _entry(w, zeynep).student_id is None
    users.activate(w.db, zeynep)
    assert link_new_account(w.db, zeynep) == [w.project.id]
    assert _entry(w, zeynep).student_id == zeynep.id
    assert _notes(w, zeynep) == [("added_to_project", {"projectTitle": "SE project"})]
    assert link_new_account(w.db, zeynep) == []
    assert len(_notes(w, zeynep)) == 1


def test_lock_date_passed_keeps_the_lock_it_triggered(app, w):
    """REQ-26 (Liwa's review of #58, same fix here): the first call after the lock date is
    a lock-date change. It gets 409 LOCK_DATE_PASSED, and the lock stays: the project is
    locked, the pending request expired and its sender notified."""
    pending = _request(w, w.ali, w.ece)
    clock.set_now(LOCK + timedelta(minutes=1))
    r = _patch(app, w, lockAt=(LOCK + timedelta(days=5)).isoformat())
    assert (r.status_code, r.json()) == (409, {"error": {"code": "LOCK_DATE_PASSED"}})
    locked = w.db.scalar(select(Project.locked_at).where(Project.id == w.project.id))
    assert locked == LOCK + timedelta(minutes=1)
    assert _status(w, pending) == "expired"
    assert [t for t, _ in _notes(w, w.ali)] == ["request_expired"]


def test_failed_edit_without_a_lock_changes_nothing(app, w):
    """An invalid edit before the lock date rolls back as usual."""
    r = _patch(app, w, minTeamSize=9)
    assert r.status_code == 422
    assert w.db.scalar(select(Project.locked_at).where(Project.id == w.project.id)) is None
    assert w.db.scalar(select(Project.min_team_size).where(Project.id == w.project.id)) == 2
