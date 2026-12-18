"""Register / Log In flows 13a and 13b (REQ-6)."""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import ClassListEntry, Project, User
from app.db.repositories import projects


@pytest.fixture
def student(db_session):
    account = User(
        email=f"list-{uuid4().hex}@std.medipol.edu.tr",
        full_name="List Student",
        password_hash="unused",
        role="student",
        status="active",
    )
    db_session.add(account)
    db_session.flush()
    return account


@pytest.fixture
def api(app, student):
    with TestClient(app, raise_server_exceptions=False) as client:
        client.cookies.set(get_settings().session_cookie_name, create_session_token(student.id, student.password_hash))
        yield client


def test_register_login_13a_no_projects(api):
    response = api.get("/api/v1/projects")
    assert response.status_code == 200
    assert response.json() == []


def test_register_login_13b_project_list_retry(api, student, db_session, monkeypatch):
    instructor = User(
        email=f"list-{uuid4().hex}@medipol.edu.tr",
        full_name="Instructor",
        password_hash="unused",
        role="instructor",
        status="active",
    )
    db_session.add(instructor)
    db_session.flush()
    project = Project(
        instructor_id=instructor.id,
        title="Engineering",
        course_name="SE",
        min_team_size=2,
        max_team_size=4,
        lock_at=clock.now() + timedelta(days=1),
    )
    db_session.add(project)
    db_session.flush()
    db_session.add(
        ClassListEntry(project_id=project.id, email=student.email, student_id=student.id)
    )
    db_session.flush()

    def unavailable(*args):
        raise RuntimeError("simulated storage outage")

    with monkeypatch.context() as patch:
        patch.setattr(projects, "list_for_student", unavailable)
        failed = api.get("/api/v1/projects")
    assert failed.status_code == 500
    assert failed.json() == {"error": {"code": "INTERNAL_ERROR"}}
    retry = api.get("/api/v1/projects")
    assert retry.status_code == 200
    item, = retry.json()
    assert item["id"] == str(project.id)
    assert item["title"] == "Engineering"
