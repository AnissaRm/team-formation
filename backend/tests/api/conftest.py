"""Liwa's API harness, layered on Yosr's transaction-isolated DB fixtures."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.core import clock, security
from app.core.config import get_settings
from app.db.models import Project, User


@pytest.fixture
def movable_clock():
    """Freeze application time; callers may set_now() or advance()."""
    clock.set_now(datetime(2026, 11, 24, 9, tzinfo=UTC))
    try:
        yield clock
    finally:
        clock.reset()


@pytest.fixture
def user_factory(db_session):
    def create(*, role="student", status="active", password="Test-password-123", **overrides):
        domain = "medipol.edu.tr" if role == "instructor" else "std.medipol.edu.tr"
        values = {
            "email": f"test-{uuid4().hex}@{domain}",
            "full_name": "API Test User",
            "role": role,
            "status": status,
            "language": "en",
            "password_hash": security.hash_password(password),
        }
        values.update(overrides)
        user = User(**values)
        db_session.add(user)
        db_session.flush()
        return user

    return create


@pytest.fixture
def project_factory(db_session, user_factory):
    def create(*, instructor=None, **overrides):
        instructor = instructor if instructor is not None else user_factory(role="instructor")
        values = {
            "instructor_id": instructor.id,
            "title": "API Test Project",
            "course_name": "Software Engineering",
            "min_team_size": 3,
            "max_team_size": 5,
            "lock_at": datetime(2026, 12, 1, 9, tzinfo=UTC),
        }
        values.update(overrides)
        project = Project(**values)
        db_session.add(project)
        db_session.flush()
        return project

    return create


@pytest.fixture
def login_as(client):
    """Install a real signed session, without bypassing authentication dependencies.

    This is setup for protected-endpoint tests, not a test of POST /auth/login.
    """

    def login(user):
        name = get_settings().session_cookie_name
        for cookie in list(client.cookies.jar):
            if cookie.name == name:
                client.cookies.jar.clear(cookie.domain, cookie.path, cookie.name)
        client.cookies.set(name, security.create_session_token(user.id, user.password_hash))
        return client

    return login
