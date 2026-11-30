"""The test-database fixture itself: isolation, rollback and the get_db override."""

from __future__ import annotations

from typing import Annotated

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError, install_error_handlers
from app.db.models import Skill
from app.db.session import get_db

NAME = "Fixture Isolation Skill"


def _count(db: Session, name: str = NAME) -> int:
    return db.scalar(select(func.count()).select_from(Skill).where(Skill.name == name))


@pytest.fixture()
def routed(app):
    """The `app` fixture plus a test route, then the shared `client` fixture on top.
    Routes and handlers must be added before the client starts the app."""
    if AppError not in app.exception_handlers:  # main.py installs them once G1 is merged
        install_error_handlers(app)

    @app.post("/api/v1/_test/skills/{name}")
    def add(name: str, db: Annotated[Session, Depends(get_db)], fail: bool = False):
        db.add(Skill(name=name))
        db.flush()
        if fail:
            raise AppError("VALIDATION_ERROR", 422)
        return {"name": name}

    return app


@pytest.fixture()
def api(routed, client):
    return client


@pytest.mark.parametrize("run", [1, 2])
def test_each_test_starts_empty_and_is_rolled_back(db_session, run):
    # Runs twice: the row added the first time must be gone the second time.
    assert _count(db_session) == 0
    db_session.add(Skill(name=NAME))
    db_session.flush()
    assert _count(db_session) == 1


def test_commit_inside_the_code_under_test_is_still_rolled_back(db_session, db_engine):
    db_session.add(Skill(name=NAME))
    db_session.commit()  # only releases a savepoint
    with db_engine.connect() as other:  # another connection sees nothing committed
        assert other.scalar(text("SELECT count(*) FROM skills WHERE name = :n"), {"n": NAME}) == 0


def test_schema_is_at_head(db_session):
    version = db_session.scalar(text("SELECT version_num FROM alembic_version"))
    assert version == "0001"


def test_request_writes_are_visible_to_the_test(api, db_session):
    r = api.post(f"/api/v1/_test/skills/{NAME}")
    assert r.status_code == 200
    assert _count(db_session) == 1


def test_failed_request_undoes_only_its_own_writes(api, db_session):
    assert api.post("/api/v1/_test/skills/Kept").status_code == 200
    r = api.post("/api/v1/_test/skills/Dropped", params={"fail": True})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert _count(db_session, "Kept") == 1
    assert _count(db_session, "Dropped") == 0


def test_failed_request_keeps_rows_the_test_wrote_before_it(api, db_session):
    db_session.add(Skill(name="Factory row"))
    db_session.flush()  # a factory that only flushes, like most test setup
    assert api.post("/api/v1/_test/skills/Dropped", params={"fail": True}).status_code == 422
    assert _count(db_session, "Factory row") == 1
    assert _count(db_session, "Dropped") == 0


def test_client_sends_the_fetch_header(api, client):
    assert api.post("/api/v1/_test/skills/X", headers={"X-Requested-With": ""}).status_code in (
        200,  # request guard not in main.py yet (it comes with the G1 PR)
        403,
    )
    assert client.headers["X-Requested-With"] == "fetch"
    assert client.get("/api/v1/health").json() == {"status": "ok"}


def test_constraint_error_in_a_request_leaves_the_session_usable(routed, db_session):
    """Regression (Liwa, #22 review): a flush that hits a constraint inside a request used
    to leave db_session in PendingRollbackError for the rest of the test."""
    db_session.add(Skill(name=NAME))
    db_session.flush()
    with TestClient(
        routed, raise_server_exceptions=False, headers={"X-Requested-With": "fetch"}
    ) as c:
        # Same name again: the unique name_key constraint fails inside the request.
        assert c.post(f"/api/v1/_test/skills/{NAME}").status_code == 500
        assert _count(db_session) == 1  # the test's own row is still there
        assert c.post("/api/v1/_test/skills/After").status_code == 200
    assert _count(db_session, "After") == 1


def test_constraint_error_directly_on_the_session_inside_a_savepoint(db_session):
    """The pattern for tests that expect an IntegrityError without a request."""
    db_session.add(Skill(name=NAME))
    db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(Skill(name=NAME.upper()))  # same name_key, ignoring case
        db_session.flush()
    assert _count(db_session) == 1
