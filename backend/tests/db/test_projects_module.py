"""projects/ create, read and class list through HTTP, against a real database. Owner: Sara.

Real login (signed session cookie, core.deps) and the real request guard; only get_db is
pointed at the test transaction, so every test is rolled back.
Covers REQ-6, REQ-9, REQ-14, REQ-30 - 33, REQ-35, REQ-36, REQ-39, SEC-2, SEC-3, SEC-4, D25.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import GenerationRun, TeamConfiguration
from app.db.repositories import catalog, profiles, users
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import StateFacts
from app.db.session import get_db
from app.main import create_app
from app.modules.projects.service import derive_state, find_teammates_state, split_emails

NOW = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)
LOCK = (NOW + timedelta(days=7)).isoformat()
RUN = uuid4().hex[:8]  # unique addresses, so rows left by other test files never clash
FETCH = {"X-Requested-With": "fetch"}


def std(name: str) -> str:
    return f"{name}.{RUN}@std.medipol.edu.tr"


def staff(name: str) -> str:
    return f"{name}.{RUN}@medipol.edu.tr"


@pytest.fixture(autouse=True)
def fixed_clock():
    clock.set_now(NOW)
    yield
    clock.reset()


@pytest.fixture()
def app(db_session):
    application = create_app()
    application.dependency_overrides[get_db] = lambda: db_session
    return application


def account(db, email, role, name="Test User"):
    u = users.create_pending(db, email=email, password_hash="h", full_name=name, role=role)
    users.activate(db, u)
    return u


def as_user(app, user) -> TestClient:
    c = TestClient(app)
    if user is not None:
        c.cookies.set(get_settings().session_cookie_name, create_session_token(user.id, user.password_hash))
    return c


@pytest.fixture()
def hoca(db_session):
    return account(db_session, staff("hoca"), "instructor", "Hoca")


@pytest.fixture()
def lists(db_session):
    py, _ = catalog.find_or_create_skill(db_session, "Python")
    sql, _ = catalog.find_or_create_skill(db_session, "SQL")
    lead, _ = catalog.find_or_create_role(db_session, "Team Leader")
    return SimpleNamespace(py=py.id, sql=sql.id, lead=lead.id)


def body(**over):
    b = {
        "title": "SE project",
        "courseName": "Software Engineering",
        "minTeamSize": 4,
        "maxTeamSize": 5,
        "lockAt": LOCK,
    }
    b.update(over)
    return b


def create(app, user, key=None, **over):
    """POST /projects with a fresh Idempotency-Key, as the form does when it opens."""
    headers = {**FETCH, "Idempotency-Key": str(key or uuid4())}
    return as_user(app, user).post("/api/v1/projects", json=body(**over), headers=headers)


# ------------------------------------------------------------------ create (REQ-30 - 37)
def test_instructor_creates_minimal_project(app, hoca):
    """A7: only title, course, team-size range and lock date; the rest defaults."""
    r = create(app, hoca)
    assert r.status_code == 201
    p = r.json()
    assert (p["title"], p["courseName"], p["description"]) == (
        "SE project",
        "Software Engineering",
        "",
    )
    assert (p["minTeamSize"], p["maxTeamSize"]) == (4, 5)
    assert p["skillRequirements"] == [] and p["roleRequirements"] == []
    assert (p["experienceRequired"], p["minSharedHours"], p["requestsEnabled"]) == (False, 0, False)
    assert p["maxLinks"] is None and p["lockedAt"] is None and p["publishedAt"] is None
    assert p["state"] == "open"
    assert p["importance"] == {
        "requiredSkills": "normal",
        "experience": "normal",
        "preferredRoles": "normal",
        "sharedHours": "normal",
    }
    assert p["counts"] == {"students": 0, "registered": 0, "completeProfiles": 0}


def test_create_with_requirements_and_class_list(app, db_session, hoca, lists):
    """REQ-30, 33, 35, 39: requirements stored with names; class list added once each."""
    ali = account(db_session, std("ali"), "student", "Ali")
    r = create(
        app,
        hoca,
        skillRequirements=[
            {"skillId": str(lists.py), "minLevel": "intermediate", "membersNeeded": 2}
        ],
        roleRequirements=[{"roleId": str(lists.lead), "membersNeeded": 1}],
        experienceRequired=True,
        minSharedHours=3,
        requestsEnabled=True,
        maxLinks=2,
        emails=[std("ali"), std("ali").upper(), std("ece"), "  "],
    )
    assert r.status_code == 201, r.json()
    p = r.json()
    assert p["skillRequirements"] == [
        {"skillId": str(lists.py), "name": "Python", "minLevel": "intermediate", "membersNeeded": 2}
    ]
    assert p["roleRequirements"] == [
        {"roleId": str(lists.lead), "name": "Team Leader", "membersNeeded": 1}
    ]
    assert (p["requestsEnabled"], p["maxLinks"], p["minSharedHours"]) == (True, 2, 3)
    assert p["counts"] == {"students": 2, "registered": 1, "completeProfiles": 0}
    rows = as_user(app, hoca).get(f"/api/v1/projects/{p['id']}/class-list").json()
    linked = {row["email"]: row["registered"] for row in rows}
    assert linked == {std("ali"): True, std("ece"): False} and ali.id


def test_create_reports_every_problem_and_saves_nothing(app, hoca, lists):
    """REQ-36 'highlight the errors', REQ-9 lists, REQ-31 student addresses: all at once."""
    r = create(
        app,
        hoca,
        minTeamSize=6,
        maxTeamSize=5,
        lockAt=(NOW - timedelta(hours=1)).isoformat(),
        skillRequirements=[{"skillId": str(uuid4()), "minLevel": "beginner", "membersNeeded": 1}],
        requestsEnabled=True,
        emails=[std("ok"), "hoca@medipol.edu.tr"],
    )
    assert r.status_code == 422
    assert r.json() == {
        "error": {
            "code": "VALIDATION_ERROR",
            "fields": {
                "minTeamSize": "OUT_OF_RANGE",
                "maxTeamSize": "OUT_OF_RANGE",
                "skillRequirements.0.skillId": "NOT_IN_LIST",
                "maxLinks": "REQUIRED",
                "lockAt": "IN_PAST",
                "emails.1": "INVALID_EMAIL",
            },
        }
    }
    assert as_user(app, hoca).get("/api/v1/projects").json() == []


def test_missing_required_field_is_422(app, hoca):
    """A7: title, course, size range and lock date are required."""
    b = body()
    del b["courseName"]
    headers = {**FETCH, "Idempotency-Key": str(uuid4())}
    r = as_user(app, hoca).post("/api/v1/projects", json=b, headers=headers)
    assert r.status_code == 422
    assert r.json()["error"]["fields"] == {"courseName": "REQUIRED"}


@pytest.mark.parametrize("field", ["title", "courseName"])
def test_blank_name_is_a_field_error_and_saves_nothing(app, hoca, field):
    """REQ-36 / A7: a name of only spaces counts as empty (Liwa's review of #16)."""
    r = create(app, hoca, **{field: "   "})
    assert r.status_code == 422
    assert r.json() == {"error": {"code": "VALIDATION_ERROR", "fields": {field: "TOO_SHORT"}}}
    assert as_user(app, hoca).get("/api/v1/projects").json() == []


def test_names_are_saved_trimmed(app, hoca):
    r = create(app, hoca, title="  SE project ", courseName=" Software Engineering  ")
    assert r.status_code == 201
    assert (r.json()["title"], r.json()["courseName"]) == ("SE project", "Software Engineering")


# ------------------------------------------------------------------ Idempotency-Key (REL-2, D33)
def test_same_key_returns_first_project_and_creates_one(app, db_session, hoca):
    """REL-2, Create Project 13a: a retry with the same key gets the first response back."""
    key = uuid4()
    first = create(app, hoca, key=key)
    again = create(app, hoca, key=key, title="Changed on retry")
    assert first.status_code == again.status_code == 201
    assert again.json() == first.json()
    listed = as_user(app, hoca).get("/api/v1/projects").json()
    assert [p["id"] for p in listed] == [first.json()["id"]]


def test_new_key_creates_a_new_project(app, hoca):
    a, b = create(app, hoca), create(app, hoca)
    assert a.json()["id"] != b.json()["id"]
    assert len(as_user(app, hoca).get("/api/v1/projects").json()) == 2


def test_key_belongs_to_its_user(app, db_session, hoca):
    """The same key from another instructor is a different request (key, user_id)."""
    other = account(db_session, staff("baska"), "instructor")
    key = uuid4()
    mine, theirs = create(app, hoca, key=key), create(app, other, key=key)
    assert theirs.status_code == 201 and theirs.json()["id"] != mine.json()["id"]


def test_failed_create_does_not_use_up_the_key(app, hoca):
    """A rejected request is not stored: fixing the form and sending again works."""
    key = uuid4()
    assert create(app, hoca, key=key, minTeamSize=6, maxTeamSize=5).status_code == 422
    assert create(app, hoca, key=key).status_code == 201


@pytest.mark.parametrize(
    ("headers", "code"),
    [({}, "REQUIRED"), ({"Idempotency-Key": "not-a-uuid"}, "OUT_OF_RANGE")],
)
def test_idempotency_key_is_required_uuid(app, hoca, headers, code):
    """openapi IdempotencyKey: required, format uuid."""
    r = as_user(app, hoca).post("/api/v1/projects", json=body(), headers={**FETCH, **headers})
    assert r.status_code == 422
    assert r.json()["error"]["fields"] == {"Idempotency-Key": code}
    assert as_user(app, hoca).get("/api/v1/projects").json() == []


def test_only_instructors_create(app, db_session):
    """SEC-2: 401 without login, 403 for a student."""
    assert create(app, None).status_code == 401
    student = account(db_session, std("s"), "student")
    r = create(app, student)
    assert r.status_code == 403 and r.json() == {"error": {"code": "FORBIDDEN"}}


# ------------------------------------------------------------------ read (REQ-6, D25)
def test_instructor_list_shows_own_projects_with_counts(app, db_session, hoca):
    other = account(db_session, staff("baska"), "instructor")
    mine = create(app, hoca, title="Mine", emails=[std("a"), std("b")]).json()
    create(app, other, title="Not mine")
    items = as_user(app, hoca).get("/api/v1/projects").json()
    assert items == [
        {
            "id": mine["id"],
            "title": "Mine",
            "courseName": "Software Engineering",
            "lockAt": mine["lockAt"],
            "state": "open",
            "studentCount": 2,
        }
    ]


def test_student_list_by_email_with_find_teammates_and_profile(app, db_session, hoca, lists):
    """REQ-6, REQ-32: projects whose class list holds my email; REQ-14 findTeammates state."""
    student = account(db_session, std("ali"), "student")
    with_requests = create(
        app, hoca, title="With requests", requestsEnabled=True, maxLinks=2, emails=[std("ali")]
    ).json()
    create(app, hoca, title="No requests", emails=[std("ali")])
    create(app, hoca, title="Other class", emails=[std("ece")])
    c = as_user(app, student)
    items = {i["title"]: i for i in c.get("/api/v1/projects").json()}
    assert set(items) == {"With requests", "No requests"}
    assert items["With requests"]["findTeammates"] == "open"
    assert items["No requests"]["findTeammates"] == "off"
    assert items["With requests"]["profileComplete"] is False
    assert items["With requests"]["teamsPublished"] is False
    assert "studentCount" not in items["With requests"]

    profiles.save_version(
        db_session,
        student.id,
        ProfileData(
            skills={lists.py: "advanced"},
            role_ids=frozenset({lists.lead}),
            slots=frozenset({8}),
            has_experience=False,
        ),
        NOW,
    )
    items = {i["title"]: i for i in c.get("/api/v1/projects").json()}
    assert items["With requests"]["profileComplete"] is True
    assert with_requests["id"]


def test_get_project_view_depends_on_role(app, db_session, hoca, lists):
    """SEC-3/4: the student view has no settings, counts or class list; D25 requirements."""
    student = account(db_session, std("ali"), "student")
    p = create(
        app,
        hoca,
        skillRequirements=[{"skillId": str(lists.sql), "minLevel": "beginner", "membersNeeded": 1}],
        roleRequirements=[{"roleId": str(lists.lead), "membersNeeded": 1}],
        emails=[std("ali")],
    ).json()
    url = f"/api/v1/projects/{p['id']}"

    full = as_user(app, hoca).get(url).json()
    assert full["counts"]["students"] == 1 and full["minTeamSize"] == 4

    view = as_user(app, student).get(url).json()
    assert set(view) == {
        "id",
        "title",
        "courseName",
        "description",
        "lockAt",
        "state",
        "findTeammates",
        "teamsPublished",
        "skillRequirements",
        "roleRequirements",
    }
    assert view["skillRequirements"][0]["name"] == "SQL"
    assert view["roleRequirements"][0]["name"] == "Team Leader"


def test_get_project_404_for_outsiders(app, db_session, hoca):
    """SEC-2: another instructor or a student not on the list learn nothing (404)."""
    p = create(app, hoca, emails=[std("ali")]).json()
    url = f"/api/v1/projects/{p['id']}"
    other = account(db_session, staff("baska"), "instructor")
    outsider = account(db_session, std("ece"), "student")
    assert as_user(app, other).get(url).status_code == 404
    assert as_user(app, outsider).get(url).status_code == 404
    assert as_user(app, hoca).get(f"/api/v1/projects/{uuid4()}").status_code == 404
    assert as_user(app, None).get(url).status_code == 401


def test_state_reflects_draft_and_running_generation(app, db_session, hoca):
    """Contract section 7: drafted when a draft exists; generating while a run is active."""
    p = create(app, hoca).json()
    url = f"/api/v1/projects/{p['id']}"
    db_session.add(TeamConfiguration(project_id=p["id"], kind="draft"))
    db_session.flush()
    assert as_user(app, hoca).get(url).json()["state"] == "drafted"
    db_session.add(GenerationRun(project_id=p["id"], kind="alternatives"))
    db_session.flush()
    assert as_user(app, hoca).get(url).json()["state"] == "generating"


# ------------------------------------------------------------------ class list (REQ-31, 39)
def test_add_students_by_paste_and_single(app, db_session, hoca):
    """REQ-31: only student addresses, each once; duplicates and invalid entries reported."""
    account(db_session, std("ali"), "student", "Ali Kaya")
    p = create(app, hoca, emails=[std("ece")]).json()
    url = f"/api/v1/projects/{p['id']}/class-list"
    c = as_user(app, hoca)
    r = c.post(
        url,
        json={"emails": [f" {std('ali').upper()} ", std("ali"), std("ece"), "x@gmail.com", "nope"]},
        headers=FETCH,
    )
    assert r.status_code == 200
    assert r.json() == {"added": 1, "duplicates": 2, "invalid": ["x@gmail.com", "nope"]}

    r = c.post(url, json={"emails": [std("can")]}, headers=FETCH)  # single add
    assert r.json() == {"added": 1, "duplicates": 0, "invalid": []}

    rows = {row["email"]: row for row in c.get(url).json()}
    assert set(rows) == {std("ece"), std("ali"), std("can")}
    assert rows[std("ali")]["fullName"] == "Ali Kaya" and rows[std("ali")]["registered"] is True
    assert rows[std("ali")]["profileStatus"] == "none"
    assert rows[std("can")]["registered"] is False


def test_add_students_needs_at_least_one_email(app, hoca):
    p = create(app, hoca).json()
    r = as_user(app, hoca).post(
        f"/api/v1/projects/{p['id']}/class-list", json={"emails": []}, headers=FETCH
    )
    assert r.status_code == 422


def test_class_list_is_instructor_only(app, db_session, hoca):
    """SEC-4: students never see the class list (403); other instructors get 404."""
    p = create(app, hoca, emails=[std("ali")]).json()
    url = f"/api/v1/projects/{p['id']}/class-list"
    student = account(db_session, std("ali"), "student")
    other = account(db_session, staff("baska"), "instructor")
    assert as_user(app, student).get(url).status_code == 403
    assert as_user(app, other).get(url).status_code == 404
    assert (
        as_user(app, other).post(url, json={"emails": [std("x")]}, headers=FETCH).status_code == 404
    )


def test_class_list_frozen_after_publishing(app, db_session, hoca):
    """D24: after publishing, adding students -> 409 PROJECT_PUBLISHED."""
    from app.db.repositories import projects as repo

    p = create(app, hoca).json()
    project = repo.get_by_id(db_session, p["id"])
    project.locked_at = NOW
    project.published_at = NOW
    db_session.flush()
    r = as_user(app, hoca).post(
        f"/api/v1/projects/{p['id']}/class-list", json={"emails": [std("x")]}, headers=FETCH
    )
    assert r.status_code == 409 and r.json() == {"error": {"code": "PROJECT_PUBLISHED"}}


def test_request_guard_on_create(app, hoca):
    """State-changing calls need X-Requested-With: fetch (core security)."""
    r = as_user(app, hoca).post("/api/v1/projects", json=body())
    assert r.status_code == 403


# ------------------------------------------------------------------ pure rules
def _project(**kw):
    base = dict(
        published_at=None, locked_at=None, requests_enabled=True, lock_at=NOW + timedelta(days=1)
    )
    base.update(kw)
    return SimpleNamespace(**base)


@pytest.mark.parametrize(
    ("project", "facts", "state"),
    [
        (_project(), StateFacts(False, False), "open"),
        (_project(locked_at=NOW), StateFacts(False, False), "locked"),
        (_project(locked_at=NOW), StateFacts(False, True), "drafted"),
        (_project(locked_at=NOW), StateFacts(True, True), "generating"),
        (_project(locked_at=NOW, published_at=NOW), StateFacts(False, True), "published"),
    ],
)
def test_derive_state(project, facts, state):
    """Contract section 7."""
    assert derive_state(project, facts) == state


def test_find_teammates_state():
    """REQ-14 / D13: off, open before the lock date, read_only from it."""
    assert find_teammates_state(_project(requests_enabled=False), NOW) == "off"
    assert find_teammates_state(_project(), NOW) == "open"
    assert find_teammates_state(_project(lock_at=NOW), NOW) == "read_only"
    assert find_teammates_state(_project(locked_at=NOW), NOW) == "read_only"


def test_split_emails():
    """REQ-31: trim, lower-case, only @std.medipol.edu.tr; blanks ignored; repeats kept."""
    valid, invalid = split_emails(
        [
            " A@STD.medipol.edu.tr",
            "a@std.medipol.edu.tr",
            "",
            "b@medipol.edu.tr",
            "c@std.medipol.edu.tr.evil.com",
        ]
    )
    assert valid == ["a@std.medipol.edu.tr", "a@std.medipol.edu.tr"]
    assert invalid == ["b@medipol.edu.tr", "c@std.medipol.edu.tr.evil.com"]
