"""Profile endpoints (REQ-8 – 13) through the real app on the test database."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.core import clock, security
from app.core.config import get_settings
from app.db.models import ClassListEntry, ProfileSnapshot, ProfileVersion, Project, User
from app.db.repositories import catalog


def make_user(db, email, role, status="active"):
    user = User(
        email=email, password_hash="h", full_name=email.split("@")[0], role=role, status=status
    )
    db.add(user)
    db.flush()
    return user


def log_in(client, user):
    client.cookies.set(get_settings().session_cookie_name, security.create_session_token(user.id, user.password_hash))
    return client


@pytest.fixture()
def lists(db_session):
    python, _ = catalog.find_or_create_skill(db_session, "Python")
    sql, _ = catalog.find_or_create_skill(db_session, "SQL")
    leader, _ = catalog.find_or_create_role(db_session, "Team Leader")
    tester, _ = catalog.find_or_create_role(db_session, "Tester")
    return {"python": python, "sql": sql, "leader": leader, "tester": tester}


@pytest.fixture()
def student(db_session):
    return make_user(db_session, "ali@std.medipol.edu.tr", "student")


@pytest.fixture()
def api(client, student):
    return log_in(client, student)


def body(lists, **changes):
    data = {
        "skills": [
            {"skillId": str(lists["sql"].id), "level": "beginner"},
            {"skillId": str(lists["python"].id), "level": "advanced"},
        ],
        "roleIds": [str(lists["tester"].id), str(lists["leader"].id)],
        "hasExperience": True,
        "workingPreferences": "Evenings, online",
        "slots": [159, 14, 15],
    }
    data.update(changes)
    return data


def versions(db):
    return db.scalar(select(func.count()).select_from(ProfileVersion))


# ----------------------------------------------------------------- GET
def test_empty_profile_before_first_save(api):
    r = api.get("/api/v1/profile")
    assert r.status_code == 200
    assert r.json() == {
        "skills": [],
        "roles": [],
        "hasExperience": None,
        "workingPreferences": None,
        "slots": [],
        "isComplete": False,
        "versionNo": None,
        "savedAt": None,
    }


def test_profile_needs_session_and_student_role(client, db_session):
    assert client.get("/api/v1/profile").status_code == 401
    hoca = make_user(db_session, "hoca@medipol.edu.tr", "instructor")
    log_in(client, hoca)
    for r in (
        client.get("/api/v1/profile"),
        client.put("/api/v1/profile", json={}),
        client.get("/api/v1/profile/project-snapshots"),
    ):
        assert (r.status_code, r.json()["error"]["code"]) == (403, "FORBIDDEN")


# ----------------------------------------------------------------- PUT
def test_first_save_creates_version_1(api, lists, db_session):
    clock.set_now(clock.now().replace(microsecond=0))
    r = api.put("/api/v1/profile", json=body(lists))
    assert r.status_code == 200
    p = r.json()
    assert p["versionNo"] == 1 and p["isComplete"] is True
    assert [s["name"] for s in p["skills"]] == ["Python", "SQL"]  # alphabetical
    assert p["skills"][0] == {
        "skillId": str(lists["python"].id),
        "name": "Python",
        "level": "advanced",
    }
    assert [x["name"] for x in p["roles"]] == ["Team Leader", "Tester"]
    assert p["slots"] == [14, 15, 159]
    assert p["hasExperience"] is True and p["workingPreferences"] == "Evenings, online"
    assert p["savedAt"].startswith(clock.now().strftime("%Y-%m-%dT%H:%M:%S"))
    assert api.get("/api/v1/profile").json() == p


def test_same_content_does_not_create_a_version(api, lists, db_session):
    first = api.put("/api/v1/profile", json=body(lists)).json()
    # Same content in a different order: still the same profile (REL-2, flow 7c).
    again = api.put(
        "/api/v1/profile",
        json=body(lists, slots=[15, 159, 14], roleIds=body(lists)["roleIds"][::-1]),
    ).json()
    assert again == first
    assert versions(db_session) == 1


def test_changed_content_creates_next_version_and_old_one_stays(api, lists, db_session):
    api.put("/api/v1/profile", json=body(lists))
    clock.advance(minutes=5)
    r = api.put("/api/v1/profile", json=body(lists, hasExperience=False, workingPreferences=None))
    assert r.json()["versionNo"] == 2 and r.json()["hasExperience"] is False
    assert r.json()["workingPreferences"] is None
    assert versions(db_session) == 2


def test_incomplete_profile_names_every_missing_part_and_saves_nothing(api, db_session):
    r = api.put("/api/v1/profile", json={"skills": [], "roleIds": [], "slots": []})
    assert r.status_code == 422
    assert r.json()["error"] == {
        "code": "VALIDATION_ERROR",
        "fields": {
            "skills": "REQUIRED",
            "roleIds": "REQUIRED",
            "hasExperience": "REQUIRED",
            "slots": "REQUIRED",
        },
    }
    assert (
        api.put("/api/v1/profile", json={}).json()["error"]["fields"] == r.json()["error"]["fields"]
    )
    assert versions(db_session) == 0


@pytest.mark.parametrize(
    ("change", "fields"),
    [
        ("unknown_skill", {"skills": "NOT_IN_LIST"}),
        ("duplicate_skill", {"skills": "DUPLICATE"}),
        ("unknown_role", {"roleIds": "NOT_IN_LIST"}),
        ("duplicate_role", {"roleIds": "DUPLICATE"}),
        ("slot_at_night", {"slots": "OUT_OF_RANGE"}),  # 23:00 is outside D3
        ("slot_at_7", {"slots": "OUT_OF_RANGE"}),
        ("slot_after_sunday", {"slots": "OUT_OF_RANGE"}),
        ("duplicate_slot", {"slots": "DUPLICATE"}),
    ],
)
def test_invalid_input(api, lists, db_session, change, fields):
    sid = str(lists["python"].id)
    rid = str(lists["leader"].id)
    data = {
        "unknown_skill": body(lists, skills=[{"skillId": str(uuid.uuid4()), "level": "beginner"}]),
        "duplicate_skill": body(
            lists,
            skills=[{"skillId": sid, "level": "beginner"}, {"skillId": sid, "level": "advanced"}],
        ),
        "unknown_role": body(lists, roleIds=[str(uuid.uuid4())]),
        "duplicate_role": body(lists, roleIds=[rid, rid]),
        "slot_at_night": body(lists, slots=[23]),
        "slot_at_7": body(lists, slots=[7]),
        "slot_after_sunday": body(lists, slots=[6 * 24 + 22]),
        "duplicate_slot": body(lists, slots=[14, 14]),
    }[change]
    r = api.put("/api/v1/profile", json=data)
    assert r.status_code == 422
    assert r.json()["error"]["fields"] == fields
    assert versions(db_session) == 0


def test_grid_edges_are_accepted(api, lists):
    r = api.put("/api/v1/profile", json=body(lists, slots=[8, 21, 6 * 24 + 8, 6 * 24 + 21]))
    assert r.status_code == 200


def test_wrong_level_and_long_preferences(api, lists):
    sid = str(lists["python"].id)
    r = api.put("/api/v1/profile", json=body(lists, skills=[{"skillId": sid, "level": "expert"}]))
    assert r.json()["error"]["fields"] == {"skills.0.level": "NOT_IN_LIST"}
    r = api.put("/api/v1/profile", json=body(lists, workingPreferences="x" * 1001))
    assert r.json()["error"]["fields"] == {"workingPreferences": "TOO_LONG"}


# --------------------------------------------------------- project snapshots
def test_project_snapshots(api, lists, db_session, student):
    hoca = make_user(db_session, "hoca@medipol.edu.tr", "instructor")
    now = clock.now()

    def project(title, lock_in_days, locked=False):
        p = Project(
            instructor_id=hoca.id,
            title=title,
            course_name="SE",
            min_team_size=3,
            max_team_size=5,
            lock_at=now + timedelta(days=lock_in_days),
            locked_at=now if locked else None,
        )
        db_session.add(p)
        db_session.flush()
        entry = ClassListEntry(project_id=p.id, email=student.email, student_id=student.id)
        db_session.add(entry)
        db_session.flush()
        return p, entry

    saved = api.put("/api/v1/profile", json=body(lists)).json()
    version = db_session.scalars(select(ProfileVersion)).one()
    old, old_entry = project("Old course", -1, locked=True)
    db_session.add(
        ProfileSnapshot(
            entry_id=old_entry.id, profile_version_id=version.id, taken_at=now, is_complete=True
        )
    )
    project("Open course", 7)
    db_session.flush()

    rows = api.get("/api/v1/profile/project-snapshots").json()
    assert [r["projectTitle"] for r in rows] == ["Old course", "Open course"]  # by lock date
    assert rows[0]["locked"] is True and rows[0]["snapshotSavedAt"] == saved["savedAt"]
    assert rows[1]["locked"] is False and rows[1]["snapshotSavedAt"] is None
    assert set(rows[0]) == {"projectId", "projectTitle", "lockAt", "locked", "snapshotSavedAt"}


def test_project_snapshots_empty(api):
    assert api.get("/api/v1/profile/project-snapshots").json() == []
