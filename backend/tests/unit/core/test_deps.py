"""Auth dependencies and get_db against a real database.

Needs TEST_DATABASE_URL (schema at head).
"""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

import pytest
from alembic import command
from alembic.config import Config
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core import clock, security
from app.core.config import get_settings
from app.core.deps import (
    current_user,
    project_for_instructor,
    project_for_member,
    project_for_student,
    require_instructor,
    require_student,
)
from app.core.errors import AppError, install_error_handlers
from app.db import session as db_session
from app.db.models import Project, User

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
BACKEND = Path(__file__).resolve().parents[3]


@pytest.fixture(scope="module")
def engine():
    os.environ["DATABASE_URL"] = URL
    for cached in (get_settings, db_session.get_engine, db_session.get_sessionmaker):
        cached.cache_clear()
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    command.upgrade(cfg, "head")
    yield db_session.get_engine()


@pytest.fixture()
def data(engine):
    with engine.begin() as c:
        c.execute(text("TRUNCATE users, projects, skills, team_roles CASCADE"))

        def user(email, role, status="active"):
            return c.execute(
                text(
                    "INSERT INTO users (email, password_hash, full_name, role, status) "
                    "VALUES (:e, 'h', 'N', :r, :s) RETURNING id"
                ),
                {"e": email, "r": role, "s": status},
            ).scalar_one()

        ids = {
            "hoca": user("hoca@medipol.edu.tr", "instructor"),
            "other_hoca": user("other@medipol.edu.tr", "instructor"),
            "ali": user("Ali@std.medipol.edu.tr", "student"),
            "veli": user("veli@std.medipol.edu.tr", "student"),
            "pending": user("new@std.medipol.edu.tr", "student", "pending"),
        }
        ids["project"] = c.execute(
            text(
                "INSERT INTO projects (instructor_id, title, course_name, min_team_size, "
                "max_team_size, lock_at) "
                "VALUES (:i, 'P', 'SE', 3, 5, now() + interval '7 days') RETURNING id"
            ),
            {"i": ids["hoca"]},
        ).scalar_one()
        # Class list written in a different case than the account (citext).
        c.execute(
            text(
                "INSERT INTO class_list_entries (project_id, email) VALUES (:p, "
                "'ali@STD.medipol.edu.tr')"
            ),
            {"p": ids["project"]},
        )
    yield ids
    clock.reset()


@pytest.fixture()
def client(engine):
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/me")
    def me(user: Annotated[User, Depends(current_user)]):
        return {"id": str(user.id)}

    @app.get("/student-only")
    def s(user: Annotated[User, Depends(require_student)]):
        return {}

    @app.get("/instructor-only")
    def i(user: Annotated[User, Depends(require_instructor)]):
        return {}

    @app.get("/i/projects/{project_id}")
    def ip(project: Annotated[Project, Depends(project_for_instructor)]):
        return {"id": str(project.id)}

    @app.get("/s/projects/{project_id}")
    def sp(project: Annotated[Project, Depends(project_for_student)]):
        return {"id": str(project.id)}

    @app.get("/m/projects/{project_id}")
    def mp(project: Annotated[Project, Depends(project_for_member)]):
        return {"id": str(project.id)}

    @app.post("/skills/{name}")
    def add_skill(
        name: str, db: Annotated[Session, Depends(db_session.get_db)], fail: bool = False
    ):
        db.execute(text("INSERT INTO skills (name) VALUES (:n)"), {"n": name})
        if fail:
            raise AppError("VALIDATION_ERROR", 422)
        return {}

    return TestClient(app)


def as_user(client: TestClient, user_id) -> TestClient:
    client.cookies.set(get_settings().session_cookie_name, security.create_session_token(user_id, "h"))
    return client


def code(response) -> tuple[int, str | None]:
    return response.status_code, response.json().get("error", {}).get("code")


def test_no_cookie_bad_cookie_expired_cookie_are_401(client, data):
    assert code(client.get("/me")) == (401, "NOT_AUTHENTICATED")
    client.cookies.set("session", "forged.token")
    assert code(client.get("/me")) == (401, "NOT_AUTHENTICATED")
    clock.set_now(datetime.now(UTC))
    as_user(client, data["ali"])
    clock.advance(hours=8, seconds=1)
    assert code(client.get("/me")) == (401, "NOT_AUTHENTICATED")


def test_pending_or_unknown_account_is_401(client, data):
    assert code(as_user(client, data["pending"]).get("/me")) == (401, "NOT_AUTHENTICATED")
    assert code(as_user(client, uuid.uuid4()).get("/me")) == (401, "NOT_AUTHENTICATED")


def test_active_user_passes(client, data):
    r = as_user(client, data["ali"]).get("/me")
    assert r.status_code == 200 and r.json()["id"] == str(data["ali"])


def test_wrong_role_is_403(client, data):
    assert code(as_user(client, data["ali"]).get("/instructor-only")) == (403, "FORBIDDEN")
    assert code(as_user(client, data["hoca"]).get("/student-only")) == (403, "FORBIDDEN")


def test_project_for_instructor_only_for_the_owner(client, data):
    p = data["project"]
    assert as_user(client, data["hoca"]).get(f"/i/projects/{p}").status_code == 200
    assert code(as_user(client, data["other_hoca"]).get(f"/i/projects/{p}")) == (404, "NOT_FOUND")
    assert code(as_user(client, data["hoca"]).get(f"/i/projects/{uuid.uuid4()}")) == (
        404,
        "NOT_FOUND",
    )
    assert code(as_user(client, data["ali"]).get(f"/i/projects/{p}")) == (403, "FORBIDDEN")


def test_project_for_student_only_if_on_class_list_ignoring_case(client, data):
    p = data["project"]
    assert as_user(client, data["ali"]).get(f"/s/projects/{p}").status_code == 200
    assert code(as_user(client, data["veli"]).get(f"/s/projects/{p}")) == (404, "NOT_FOUND")


def test_project_for_member(client, data):
    p = data["project"]
    assert as_user(client, data["hoca"]).get(f"/m/projects/{p}").status_code == 200
    assert as_user(client, data["ali"]).get(f"/m/projects/{p}").status_code == 200
    assert code(as_user(client, data["veli"]).get(f"/m/projects/{p}")) == (404, "NOT_FOUND")
    assert code(as_user(client, data["other_hoca"]).get(f"/m/projects/{p}")) == (404, "NOT_FOUND")


def test_get_db_commits_on_success_and_rolls_back_on_error(client, data, engine):
    assert client.post("/skills/Python").status_code == 200
    assert client.post("/skills/Rust?fail=true").status_code == 422
    with engine.connect() as c:
        names = set(c.execute(text("SELECT name FROM skills")).scalars())
    assert names == {"Python"}  # REL-1: the failed request saved nothing
