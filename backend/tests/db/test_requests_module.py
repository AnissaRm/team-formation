"""Find Teammates endpoints through the real app and PostgreSQL. Owner: Sara.

Each test names the SRS requirement and the Find Teammates flow it covers (Part 2, use
case Find Teammates): normal flow steps 2 - 10, alternate flows 2a - 2c, 3a, 5a - 5f,
7a - 7b, 9a - 9c; REQ-14 - REQ-26, SEC-2, SEC-3.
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
from app.db.models import Notification, Project, TeammateRequest
from app.db.repositories import catalog, profiles, users
from app.db.repositories import projects as project_repo
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import NewProject, RoleReqData, SkillReqData

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=UTC)
LOCK = NOW + timedelta(days=3)
RUN = uuid4().hex[:8]  # unique addresses, so rows left by other test files never clash
FETCH = {"X-Requested-With": "fetch"}
EVENING = {18, 19, 20, 21}  # Monday 18:00 - 22:00
MORNING = {24 + 9, 24 + 10}  # Tuesday 09:00 - 11:00


def std(name: str) -> str:
    return f"{name}.{RUN}@std.medipol.edu.tr"


@pytest.fixture(autouse=True)
def fixed_clock():
    clock.set_now(NOW)
    yield
    clock.reset()


# `app` is the shared fixture in tests/conftest.py: like get_db, each request runs in its
# own savepoint and an error rolls it back, so these tests see what production keeps.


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
    """A project (requests on, max 2 links, Python Intermediate + Team Leader wanted) and
    its class list: Ali, Ece, Deniz, Fatma (complete profiles), Can (no profile)."""
    db = db_session
    py, _ = catalog.find_or_create_skill(db, "Python")
    sql, _ = catalog.find_or_create_skill(db, "SQL")
    lead, _ = catalog.find_or_create_role(db, "Team Leader")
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
            experience_required=True,
            min_shared_hours=2,
            requests_enabled=True,
            max_links=2,
            skill_reqs=(SkillReqData(py.id, "intermediate", 1),),
            role_reqs=(RoleReqData(lead.id, 1),),
        ),
    )
    people = {
        "ali": _account(db, std("ali"), "Ali Kaya"),
        "ece": _account(db, std("ece"), "Ece Demir"),
        "deniz": _account(db, std("deniz"), "Deniz Ak"),
        "fatma": _account(db, std("fatma"), "Fatma Su"),
        "can": _account(db, std("can"), "Can Er"),
    }

    def save(name, skills, roles, slots, experience):
        profiles.save_version(
            db,
            people[name].id,
            ProfileData(
                skills=skills,
                role_ids=frozenset(roles),
                slots=frozenset(slots),
                has_experience=experience,
            ),
            NOW - timedelta(days=1),
        )

    save("ali", {sql.id: "advanced"}, [], EVENING, False)  # the student using the page
    save("ece", {py.id: "advanced"}, [lead.id], EVENING, True)  # fills every gap
    save("deniz", {py.id: "beginner"}, [], MORNING, False)  # Python below the level
    save("fatma", {sql.id: "beginner"}, [], EVENING, False)
    project_repo.add_class_list_entries(db, project.id, [u.email for u in people.values()])
    return SimpleNamespace(db=db, project=project, hoca=hoca, py=py, sql=sql, lead=lead, **people)


def _recs(app, w, user):
    return as_user(app, user).get(f"/api/v1/projects/{w.project.id}/teammates/recommendations")


def _send(app, w, sender, receiver):
    return as_user(app, sender).post(
        f"/api/v1/projects/{w.project.id}/teammate-requests",
        json={"receiverId": str(receiver.id)},
        headers=FETCH,
    )


def _act(app, user, request_id, action):
    return as_user(app, user).post(
        f"/api/v1/teammate-requests/{request_id}/{action}", headers=FETCH
    )


def _mine(app, w, user):
    return as_user(app, user).get(f"/api/v1/projects/{w.project.id}/teammate-requests").json()


def _notes(w, user):
    rows = w.db.scalars(select(Notification).where(Notification.user_id == user.id)).all()
    return [(n.type, n.payload) for n in rows]


def _requests_between(w, a, b) -> int:
    pair = {a.id, b.id}
    rows = w.db.scalars(
        select(TeammateRequest).where(TeammateRequest.project_id == w.project.id)
    ).all()
    return sum({r.sender_id, r.receiver_id} == pair for r in rows)


# ------------------------------------------------------------------ recommendations
def test_recommendations_ranked_complete_only_and_only_sec3_fields(app, w):
    """REQ-16, REQ-17, SEC-3, step 3: complete profiles only (not Can, not Ali themself),
    best complement first, never experience, email or link count."""
    r = _recs(app, w, w.ali)
    assert r.status_code == 200
    body = r.json()
    assert (body["linksUsed"], body["maxLinks"]) == (0, 2)
    names = [x["fullName"] for x in body["recommendations"]]
    assert names[0] == "Ece Demir"  # Python + Team Leader + shared hours + experience
    assert set(names) == {"Ece Demir", "Deniz Ak", "Fatma Su"}
    ece = body["recommendations"][0]
    assert set(ece) == {
        "studentId",
        "fullName",
        "skills",
        "roles",
        "sharedHours",
        "sharedSlots",
        "requestStatus",
        "canSendRequest",
        "sendBlockedReason",
    }
    assert ece["skills"] == [{"skillId": str(w.py.id), "name": "Python", "level": "advanced"}]
    assert ece["roles"] == [{"id": str(w.lead.id), "name": "Team Leader"}]
    assert (ece["sharedHours"], ece["sharedSlots"]) == (4, sorted(EVENING))
    assert (ece["requestStatus"], ece["canSendRequest"], ece["sendBlockedReason"]) == (
        None,
        True,
        None,
    )


def test_recommendations_when_not_available(app, w):
    """REQ-14, REQ-15, flows 2a (off), 2b (after the lock date), 2c (own profile)."""
    assert _recs(app, w, w.can).json() == {"error": {"code": "PROFILE_INCOMPLETE"}}
    clock.set_now(LOCK)
    assert _recs(app, w, w.ali).json() == {"error": {"code": "REQUESTS_CLOSED"}}
    clock.set_now(NOW)
    w.project.requests_enabled, w.project.max_links = False, None
    w.db.flush()
    r = _recs(app, w, w.ali)
    assert (r.status_code, r.json()) == (409, {"error": {"code": "REQUESTS_OFF"}})


def test_students_only_and_only_classmates(app, w):
    """SEC-2: an instructor gets 403; a student not on the class list gets 404."""
    assert _recs(app, w, w.hoca).status_code == 403
    outsider = _account(w.db, std("out"), "Out Sider")
    assert _recs(app, w, outsider).status_code == 404
    assert _send(app, w, outsider, w.ece).status_code == 404


# ------------------------------------------------------------------ send (REQ-18 - 23)
def test_send_creates_pending_and_notifies_the_receiver(app, w):
    """REQ-18, steps 4 - 8: pending, links used +1 for both, request_received in-app."""
    r = _send(app, w, w.ali, w.ece)
    assert r.status_code == 201
    req = r.json()
    assert (req["status"], req["direction"], req["answeredAt"]) == ("pending", "sent", None)
    assert req["other"]["fullName"] == "Ece Demir" and "email" not in req["other"]
    assert _notes(w, w.ece) == [
        ("request_received", {"projectTitle": "SE project", "otherStudentName": "Ali Kaya"})
    ]
    mine = _mine(app, w, w.ali)
    assert (mine["state"], mine["linksUsed"], mine["maxLinks"]) == ("open", 1, 2)
    assert [x["id"] for x in mine["sent"]] == [req["id"]] and mine["received"] == []
    theirs = _mine(app, w, w.ece)
    assert theirs["received"][0]["other"]["fullName"] == "Ali Kaya"
    assert theirs["received"][0]["direction"] == "received"
    # step 8: the receiver opens it and sees the sender's card
    one = as_user(app, w.ece).get(f"/api/v1/teammate-requests/{req['id']}").json()
    assert (one["direction"], one["other"]["fullName"]) == ("received", "Ali Kaya")


def test_duplicate_send_returns_the_same_request(app, w):
    """REQ-23, flow 5f: sending twice, or back the other way, saves and counts one."""
    first = _send(app, w, w.ali, w.ece)
    again = _send(app, w, w.ali, w.ece)
    back = _send(app, w, w.ece, w.ali)
    assert (again.status_code, back.status_code) == (200, 200)
    assert first.json()["id"] == again.json()["id"] == back.json()["id"]
    assert back.json()["direction"] == "received"
    assert _requests_between(w, w.ali, w.ece) == 1
    assert len(_notes(w, w.ece)) == 1


def test_receiver_must_be_a_complete_classmate(app, w):
    """REQ-21, flow 5d; and only registered classmates on this list can be chosen."""
    r = _send(app, w, w.ali, w.can)
    assert (r.status_code, r.json()) == (409, {"error": {"code": "RECEIVER_PROFILE_INCOMPLETE"}})
    for receiver in (w.ali, w.hoca):  # themself, someone not on the class list
        r = _send(app, w, w.ali, receiver)
        assert r.status_code == 422
        assert r.json()["error"]["fields"] == {"receiverId": "NOT_IN_LIST"}


def test_link_limit_self_with_pending_received_count(app, w):
    """REQ-19, flow 5b: at the maximum the student cannot send, and sees how many
    received requests are pending."""
    _send(app, w, w.deniz, w.ali)
    _send(app, w, w.fatma, w.ali)
    r = _send(app, w, w.ali, w.ece)
    assert r.status_code == 409
    assert r.json() == {
        "error": {"code": "LINK_LIMIT_SELF", "details": {"pendingReceived": 2, "max": 2}}
    }
    recs = {x["fullName"]: x for x in _recs(app, w, w.ali).json()["recommendations"]}
    assert recs["Ece Demir"]["sendBlockedReason"] == "LINK_LIMIT_SELF"
    assert recs["Deniz Ak"]["sendBlockedReason"] == "REQUEST_ALREADY_EXISTS"
    assert recs["Deniz Ak"]["requestStatus"] == "pending"


def test_receiver_full_reveals_no_count(app, w):
    """REQ-20, flow 5c: "This student cannot accept more requests", no link count."""
    _send(app, w, w.deniz, w.ece)
    _send(app, w, w.fatma, w.ece)
    r = _send(app, w, w.ali, w.ece)
    assert (r.status_code, r.json()) == (409, {"error": {"code": "RECEIVER_FULL"}})
    ece = next(
        x for x in _recs(app, w, w.ali).json()["recommendations"] if x["fullName"] == "Ece Demir"
    )
    assert ece["canSendRequest"] is True  # my side only; RECEIVER_FULL shows when sending


# ------------------------------------------------------------------ answers (REQ-24, 25)
def test_accept_is_allowed_at_the_maximum_and_notifies_the_sender(app, w):
    """REQ-24, steps 9 - 10: Ece is at the maximum and can still accept."""
    req = _send(app, w, w.ali, w.ece).json()
    _send(app, w, w.deniz, w.ece)
    r = _act(app, w.ece, req["id"], "accept")
    assert r.status_code == 200
    assert (r.json()["status"], r.json()["direction"]) == ("accepted", "received")
    assert r.json()["answeredAt"] is not None
    assert (
        "request_accepted",
        {"projectTitle": "SE project", "otherStudentName": "Ece Demir"},
    ) in (_notes(w, w.ali))


def test_decline_frees_the_slot_and_blocks_only_that_resend(app, w):
    """REQ-24 flow 9a, REQ-22 flow 5e: declined frees the slot for both; the sender may not
    send again, the receiver may still send the other way."""
    req = _send(app, w, w.ali, w.ece).json()
    r = _act(app, w.ece, req["id"], "decline")
    assert r.json()["status"] == "declined"
    assert (
        "request_declined",
        {"projectTitle": "SE project", "otherStudentName": "Ece Demir"},
    ) in (_notes(w, w.ali))
    assert _mine(app, w, w.ali)["linksUsed"] == 0 and _mine(app, w, w.ece)["linksUsed"] == 0
    again = _send(app, w, w.ali, w.ece)
    assert again.json() == {"error": {"code": "REQUEST_RESEND_NOT_ALLOWED"}}
    ece = next(
        x for x in _recs(app, w, w.ali).json()["recommendations"] if x["fullName"] == "Ece Demir"
    )
    assert (ece["requestStatus"], ece["sendBlockedReason"]) == (
        "declined",
        "REQUEST_RESEND_NOT_ALLOWED",
    )
    assert _send(app, w, w.ece, w.ali).status_code == 201


def test_cancel_by_the_sender_notifies_the_receiver(app, w):
    """REQ-25, flow 7a: only the sender cancels; it frees the slot and cannot be re-sent."""
    req = _send(app, w, w.ali, w.ece).json()
    assert _act(app, w.ece, req["id"], "cancel").status_code == 403  # the receiver
    assert _act(app, w.ali, req["id"], "accept").status_code == 403  # the sender
    r = _act(app, w.ali, req["id"], "cancel")
    assert r.json()["status"] == "cancelled"
    assert (
        "request_cancelled",
        {"projectTitle": "SE project", "otherStudentName": "Ali Kaya"},
    ) in (_notes(w, w.ece))
    assert _send(app, w, w.ali, w.ece).json()["error"]["code"] == "REQUEST_RESEND_NOT_ALLOWED"


def test_only_the_two_students_see_or_answer_a_request(app, w):
    """SEC-3: a third student gets 404, as if the request did not exist."""
    req = _send(app, w, w.ali, w.ece).json()
    assert as_user(app, w.fatma).get(f"/api/v1/teammate-requests/{req['id']}").status_code == 404
    assert _act(app, w.fatma, req["id"], "accept").status_code == 404
    assert _act(app, w.ece, uuid4(), "accept").status_code == 404


@pytest.mark.parametrize("second", ["accept", "decline"])
def test_a_request_is_answered_once(app, w, second):
    """Flows 7b and 9c: no longer pending -> REQUEST_NOT_PENDING with the current status."""
    req = _send(app, w, w.ali, w.ece).json()
    _act(app, w.ece, req["id"], "accept")
    r = _act(app, w.ece, req["id"], second)
    assert (r.status_code, r.json()) == (
        409,
        {"error": {"code": "REQUEST_NOT_PENDING", "details": {"status": "accepted"}}},
    )
    r = _act(app, w.ali, req["id"], "cancel")
    assert r.json()["error"]["details"] == {"status": "accepted"}


# ------------------------------------------------------------------ lock date (REQ-26)
def test_after_the_lock_date_everything_is_read_only(app, w):
    """REQ-26, flows 2b, 5a, 9b: pending requests expire (sender notified), answers and
    sends are refused, and the list stays readable."""
    pending = _send(app, w, w.ali, w.ece).json()
    accepted = _send(app, w, w.deniz, w.ali).json()
    _act(app, w.ali, accepted["id"], "accept")
    clock.set_now(LOCK + timedelta(minutes=1))

    r = _act(app, w.ece, pending["id"], "accept")
    assert r.json() == {"error": {"code": "REQUEST_NOT_PENDING", "details": {"status": "expired"}}}
    assert _send(app, w, w.ali, w.fatma).json() == {"error": {"code": "REQUESTS_CLOSED"}}
    mine = _mine(app, w, w.ali)
    assert mine["state"] == "read_only"
    assert [x["status"] for x in mine["sent"]] == ["expired"]
    assert [x["status"] for x in mine["received"]] == ["accepted"]
    assert ("request_expired", {"projectTitle": "SE project", "otherStudentName": "Ece Demir"}) in (
        _notes(w, w.ali)
    )


def test_list_works_when_requests_are_off(app, w):
    """REQ-14: when requests are off the page shows the state; nothing is sent."""
    w.project.requests_enabled, w.project.max_links = False, None
    w.db.flush()
    mine = _mine(app, w, w.ali)
    assert (mine["state"], mine["maxLinks"], mine["sent"]) == ("off", None, [])
    assert _send(app, w, w.ali, w.ece).json() == {"error": {"code": "REQUESTS_OFF"}}


def test_state_changes_need_the_fetch_header(app, w):
    """Shared request guard (core): a POST without X-Requested-With is refused."""
    r = as_user(app, w.ali).post(
        f"/api/v1/projects/{w.project.id}/teammate-requests", json={"receiverId": str(w.ece.id)}
    )
    assert r.status_code == 403
    assert (
        w.db.scalar(
            select(func.count())
            .select_from(TeammateRequest)
            .where(TeammateRequest.project_id == w.project.id)
        )
        == 0
    )


# ------------------------------------------------------------------ errors keep the lock
def _locked_at(w):
    return w.db.scalar(select(Project.locked_at).where(Project.id == w.project.id))


def _status_of(w, request_id):
    return w.db.scalar(select(TeammateRequest.status).where(TeammateRequest.id == request_id))


@pytest.mark.parametrize("action", ["accept", "decline", "cancel"])
def test_overdue_answer_keeps_the_expiry_and_the_notice(app, w, action):
    """REQ-26, flow 9b (Liwa's review of #58): the first call after the lock date is a
    late answer. It gets 409 REQUEST_NOT_PENDING (expired), and the lock it triggered
    stays: the request is expired in the database and the sender has request_expired."""
    pending = _send(app, w, w.ali, w.ece).json()
    clock.set_now(LOCK + timedelta(minutes=1))
    user = w.ali if action == "cancel" else w.ece
    r = _act(app, user, pending["id"], action)
    assert (r.status_code, r.json()) == (
        409,
        {"error": {"code": "REQUEST_NOT_PENDING", "details": {"status": "expired"}}},
    )
    assert _status_of(w, pending["id"]) == "expired"
    assert _locked_at(w) == LOCK + timedelta(minutes=1)
    assert [t for t, _ in _notes(w, w.ali) if t == "request_expired"] == ["request_expired"]


def test_late_send_and_recommendations_keep_the_lock(app, w):
    """REQ-26, flows 2b and 5a: REQUESTS_CLOSED answers, and the lock they triggered stays."""
    pending = _send(app, w, w.ali, w.ece).json()
    clock.set_now(LOCK + timedelta(minutes=1))
    assert _send(app, w, w.deniz, w.fatma).json() == {"error": {"code": "REQUESTS_CLOSED"}}
    assert _locked_at(w) is not None
    assert _status_of(w, pending["id"]) == "expired"
    assert _recs(app, w, w.ali).json() == {"error": {"code": "REQUESTS_CLOSED"}}
    assert len([t for t, _ in _notes(w, w.ali) if t == "request_expired"]) == 1  # once


def test_an_error_without_a_lock_still_rolls_back(app, w, monkeypatch):
    """Only the lock is kept: an error in a request that did not lock changes nothing."""
    from app.modules.requests import service

    def broken_notify(*args, **kwargs):
        raise service.AppError("INTERNAL_ERROR", 500)

    monkeypatch.setattr(service, "notify", broken_notify)
    r = _send(app, w, w.ali, w.ece)
    assert r.status_code == 500
    assert _mine(app, w, w.ali)["sent"] == []  # the inserted request was rolled back
