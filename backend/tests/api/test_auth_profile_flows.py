"""Register / Log In and Manage Profile across requests (SRS 3.2)."""

from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core import clock, email
from app.core.config import get_settings
from app.db.models import ClassListEntry, ProfileSnapshot, ProfileVersion, Project, User
from app.db.repositories import catalog, profiles, users

AUTH = "/api/v1/auth"
PROFILE = "/api/v1/profile"
LOGIN = {"email": "student@std.medipol.edu.tr", "password": "test-password"}
REGISTER = {"fullName": "Test Student", **LOGIN}


@pytest.fixture
def api(app, monkeypatch):
    # Observe the HTTP 500 response for the simulated storage failures.
    monkeypatch.setattr(get_settings(), "email_backend", "console")
    monkeypatch.setattr(email, "outbox", [])
    with TestClient(app, raise_server_exceptions=False, headers={"X-Requested-With": "fetch"}) as c:
        yield c


def verify_from_outbox(api):
    [message] = email.outbox
    assert (message.to, message.template) == (LOGIN["email"], "verify_email")
    [token] = parse_qs(urlsplit(message.params["link"]).query)["token"]
    assert api.post(f"{AUTH}/verify", json={"token": token}).status_code == 204


@pytest.fixture
def active_account(api):
    assert api.post(f"{AUTH}/register", json=REGISTER).status_code == 201
    verify_from_outbox(api)


@pytest.fixture
def student_api(api, active_account):
    response = api.post(f"{AUTH}/login", json=LOGIN)
    assert response.status_code == 200
    assert response.json()["role"] == "student"
    return api


@pytest.fixture
def profile_input(db_session):
    skill, _ = catalog.find_or_create_skill(db_session, "Python")
    role, _ = catalog.find_or_create_role(db_session, "Tester")
    return {
        "skills": [{"skillId": str(skill.id), "level": "intermediate"}],
        "roleIds": [str(role.id)],
        "hasExperience": False,
        "slots": [9, 14],
    }


def storage_unavailable(*args, **kwargs):
    raise RuntimeError("simulated storage outage")


def assert_storage_error(response):
    assert response.status_code == 500
    assert response.json() == {"error": {"code": "INTERNAL_ERROR"}}


def test_register_login_6b_registration_can_be_retried(api, monkeypatch, db_session):
    # Registration already inserted the pending account when token storage fails.
    with monkeypatch.context() as patch:
        patch.setattr(users, "create_token", storage_unavailable)
        assert_storage_error(api.post(f"{AUTH}/register", json=REGISTER))
    assert email.outbox == []
    assert db_session.scalar(select(func.count()).select_from(User)) == 0
    assert api.post(f"{AUTH}/register", json=REGISTER).status_code == 201
    verify_from_outbox(api)
    assert api.post(f"{AUTH}/login", json=LOGIN).status_code == 200
    assert db_session.scalar(select(func.count()).select_from(User)) == 1


def test_register_login_10b_login_can_be_retried(api, active_account, monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(users, "get_by_email", storage_unavailable)
        assert_storage_error(api.post(f"{AUTH}/login", json=LOGIN))
    assert api.get(f"{AUTH}/me").status_code == 401
    assert api.post(f"{AUTH}/login", json=LOGIN).status_code == 200
    assert api.get(f"{AUTH}/me").json()["email"] == LOGIN["email"]


def test_register_login_10c_replace_expired_reset_link(api, active_account):
    clock.set_now(clock.now())
    address = {"email": LOGIN["email"]}
    assert api.post(f"{AUTH}/forgot-password", json=address).status_code == 202
    first = email.outbox[-1]
    assert first.template == "reset_password"
    [old_token] = parse_qs(urlsplit(first.params["link"]).query)["token"]
    clock.advance(hours=get_settings().reset_token_hours, seconds=1)
    new_password = "replacement-password"
    expired = api.post(
        f"{AUTH}/reset-password", json={"token": old_token, "password": new_password}
    )
    assert expired.status_code == 409
    assert expired.json()["error"]["code"] == "TOKEN_INVALID_OR_EXPIRED"
    assert api.post(f"{AUTH}/forgot-password", json=address).status_code == 202
    replacement = email.outbox[-1]
    assert (replacement.template, replacement.to) == ("reset_password", LOGIN["email"])
    [new_token] = parse_qs(urlsplit(replacement.params["link"]).query)["token"]
    assert new_token != old_token
    reset = api.post(f"{AUTH}/reset-password", json={"token": new_token, "password": new_password})
    assert reset.status_code == 204
    assert api.post(f"{AUTH}/login", json={**address, "password": new_password}).status_code == 200


def test_manage_profile_2a_failed_read_can_be_retried(student_api, profile_input, monkeypatch):
    saved = student_api.put(PROFILE, json=profile_input)
    assert saved.status_code == 200
    with monkeypatch.context() as patch:
        patch.setattr(profiles, "get_current_version", storage_unavailable)
        assert_storage_error(student_api.get(PROFILE))
    reloaded = student_api.get(PROFILE)
    assert reloaded.status_code == 200
    assert reloaded.json() == saved.json()


def test_manage_profile_7a_failed_save_preserves_last_version(
    student_api, profile_input, monkeypatch, db_session
):
    saved = student_api.put(PROFILE, json=profile_input)
    assert saved.status_code == 200
    changed = {**profile_input, "slots": [15]}
    save_version = profiles.save_version

    def fail_after_write(*args, **kwargs):
        save_version(*args, **kwargs)
        raise RuntimeError("simulated failure after flush")

    with monkeypatch.context() as patch:
        patch.setattr(profiles, "save_version", fail_after_write)
        assert_storage_error(student_api.put(PROFILE, json=changed))
    assert student_api.get(PROFILE).json() == saved.json()
    assert db_session.scalar(select(func.count()).select_from(ProfileVersion)) == 1
    retry = student_api.put(PROFILE, json=changed)
    assert retry.status_code == 200
    assert retry.json()["versionNo"] == 2 and retry.json()["slots"] == [15]
    assert student_api.get(PROFILE).json() == retry.json()


def test_manage_profile_7b_live_edit_preserves_locked_snapshot(
    student_api, profile_input, db_session
):
    clock.set_now(clock.now())
    first = student_api.put(PROFILE, json=profile_input)
    assert first.status_code == 200
    version = db_session.scalars(select(ProfileVersion)).one()
    student = users.get_by_email(db_session, LOGIN["email"])
    instructor = User(
        email="tutor@medipol.edu.tr",
        full_name="Tutor",
        role="instructor",
        status="active",
        password_hash="unused",
    )
    db_session.add(instructor)
    db_session.flush()
    lock_at = clock.now() + timedelta(hours=1)
    clock.advance(hours=1)
    project = Project(
        title="Locked project",
        course_name="SE",
        instructor_id=instructor.id,
        min_team_size=2,
        max_team_size=4,
        lock_at=lock_at,
        locked_at=lock_at,
    )
    db_session.add(project)
    db_session.flush()
    entry = ClassListEntry(project_id=project.id, email=student.email, student_id=student.id)
    db_session.add(entry)
    db_session.flush()
    db_session.add(
        ProfileSnapshot(
            entry_id=entry.id, profile_version_id=version.id, taken_at=lock_at, is_complete=True
        )
    )
    db_session.flush()
    clock.advance(minutes=5)

    edited = student_api.put(PROFILE, json={**profile_input, "hasExperience": True})
    assert edited.status_code == 200
    assert edited.json()["versionNo"] == 2 and edited.json()["hasExperience"] is True
    assert edited.json()["savedAt"] != first.json()["savedAt"]
    assert student_api.get(PROFILE).json() == edited.json()
    snapshots = student_api.get(f"{PROFILE}/project-snapshots")
    assert snapshots.status_code == 200
    [snapshot] = snapshots.json()
    assert snapshot["projectId"] == str(project.id)
    assert snapshot["locked"] is True
    assert snapshot["snapshotSavedAt"] == first.json()["savedAt"]
