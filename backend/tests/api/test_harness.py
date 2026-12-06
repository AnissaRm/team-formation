"""Session integration checks on test-only routes until auth endpoints land.

Uses the real auth dependencies, repository, signed cookies and PostgreSQL.
These checks do not claim coverage of the still-unimplemented login endpoint.
"""

import pytest

from app.core.config import get_settings
from app.core.deps import CurrentUser, Instructor
from app.core.errors import AppError, install_error_handlers


@pytest.fixture
def auth_routes(app):
    # The pending G1 application wiring installs these in production.
    if AppError not in app.exception_handlers:
        install_error_handlers(app)

    @app.get("/api/v1/_test/me")
    def me(user: CurrentUser):
        return {"id": str(user.id), "role": user.role}

    @app.get("/api/v1/_test/instructor")
    def instructor(user: Instructor):
        return {"id": str(user.id)}


@pytest.fixture
def api(auth_routes, client):
    return client


def test_anonymous_session_is_rejected(api):
    response = api.get("/api/v1/_test/me")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NOT_AUTHENTICATED"


def test_session_reads_factory_user_and_switches_identity(api, user_factory, login_as):
    first, second = user_factory(), user_factory(role="instructor")
    for user in (first, second):
        login_as(user)
        response = api.get("/api/v1/_test/me")
        assert response.status_code == 200
        assert response.json() == {"id": str(user.id), "role": user.role}


def test_pending_account_cannot_use_signed_session(api, user_factory, login_as):
    login_as(user_factory(status="pending"))
    assert api.get("/api/v1/_test/me").status_code == 401


def test_student_cannot_access_instructor_route(api, user_factory, login_as):
    login_as(user_factory())
    response = api.get("/api/v1/_test/instructor")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "FORBIDDEN"


def test_session_expires_at_boundary(api, user_factory, login_as, movable_clock):
    login_as(user_factory())
    movable_clock.advance(hours=get_settings().session_hours, seconds=-1)
    assert api.get("/api/v1/_test/me").status_code == 200
    movable_clock.advance(seconds=1)
    assert api.get("/api/v1/_test/me").status_code == 401


def test_project_factory_creates_valid_owner(db_session, project_factory):
    from app.db.models import User

    project = project_factory()
    owner = db_session.get(User, project.instructor_id)
    assert owner.role == "instructor"
    assert project.min_team_size <= project.max_team_size
