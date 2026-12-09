"""Catalog endpoints (REQ-9, REQ-34, SEC-2). Owner: Sara.

No database: the login dependency and the catalog repository are replaced by fakes, so
these tests check the HTTP behaviour only (status codes, body shape, who may call what).
The repository itself is tested against PostgreSQL in tests/db/test_repositories.py.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.deps import current_user
from app.core.errors import install_error_handlers, not_authenticated
from app.db.session import get_db
from app.modules.catalog import router as catalog_router
from app.modules.catalog import service

INSTRUCTOR = SimpleNamespace(id=uuid4(), role="instructor", status="active")
STUDENT = SimpleNamespace(id=uuid4(), role="student", status="active")


class FakeCatalog:
    """Stands in for app.db.repositories.catalog: same functions, kept in memory."""

    def __init__(self) -> None:
        self.skills: dict[str, SimpleNamespace] = {}
        self.roles: dict[str, SimpleNamespace] = {}

    def _find_or_create(self, table: dict, name: str):
        key = service.name_key(name)
        if key in table:
            return table[key], False
        table[key] = SimpleNamespace(id=uuid4(), name=" ".join(name.split()))
        return table[key], True

    def list_skills(self, _db):
        return [self.skills[k] for k in sorted(self.skills)]

    def list_roles(self, _db):
        return [self.roles[k] for k in sorted(self.roles)]

    def find_or_create_skill(self, _db, name):
        return self._find_or_create(self.skills, name)

    def find_or_create_role(self, _db, name):
        return self._find_or_create(self.roles, name)


@pytest.fixture()
def fake(monkeypatch):
    repo = FakeCatalog()
    monkeypatch.setattr(service, "catalog_repo", repo)
    return repo


def client_as(user) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(catalog_router.router, prefix="/api/v1")
    app.dependency_overrides[get_db] = lambda: None

    def who():
        if user is None:
            raise not_authenticated()
        return user

    app.dependency_overrides[current_user] = who
    return TestClient(app)


# ------------------------------------------------------------------ REQ-9 lists
@pytest.mark.parametrize("path", ["/api/v1/skills", "/api/v1/team-roles"])
def test_lists_need_login(fake, path):
    """SEC-2: not logged in -> 401 NOT_AUTHENTICATED."""
    r = client_as(None).get(path)
    assert r.status_code == 401
    assert r.json() == {"error": {"code": "NOT_AUTHENTICATED"}}


@pytest.mark.parametrize("user", [STUDENT, INSTRUCTOR])
def test_both_roles_can_read_the_skill_list_sorted(fake, user):
    """REQ-9: students choose from the list; sorted by name ignoring case."""
    for name in ("SQL", "python", "Figma"):
        fake.find_or_create_skill(None, name)
    r = client_as(user).get("/api/v1/skills")
    assert r.status_code == 200
    assert [s["name"] for s in r.json()] == ["Figma", "python", "SQL"]
    assert set(r.json()[0]) == {"id", "name"}  # openapi Skill: id and name only


def test_role_list(fake):
    """REQ-9: preferred roles come from the shared role list."""
    fake.find_or_create_role(None, "Tester")
    r = client_as(STUDENT).get("/api/v1/team-roles")
    assert r.status_code == 200 and [x["name"] for x in r.json()] == ["Tester"]


# ------------------------------------------------------------------ REQ-34 add
@pytest.mark.parametrize("path", ["/api/v1/skills", "/api/v1/team-roles"])
def test_instructor_adds_new_entry_201(fake, path):
    """REQ-34: an instructor adds a new entry -> 201 with id and name."""
    r = client_as(INSTRUCTOR).post(path, json={"name": "Rust"})
    assert r.status_code == 201
    assert r.json()["name"] == "Rust" and r.json()["id"]


@pytest.mark.parametrize("path", ["/api/v1/skills", "/api/v1/team-roles"])
def test_same_name_ignoring_case_returns_existing_200(fake, path):
    """REQ-34: same name ignoring case and spaces -> the existing entry, 200, no copy."""
    c = client_as(INSTRUCTOR)
    first = c.post(path, json={"name": "Machine Learning"}).json()
    r = c.post(path, json={"name": "  machine   LEARNING "})
    assert r.status_code == 200
    assert r.json() == first


@pytest.mark.parametrize("path", ["/api/v1/skills", "/api/v1/team-roles"])
def test_students_cannot_add(fake, path):
    """REQ-34 / SEC-2: only instructors add -> 403 FORBIDDEN for a student."""
    r = client_as(STUDENT).post(path, json={"name": "Rust"})
    assert r.status_code == 403
    assert r.json() == {"error": {"code": "FORBIDDEN"}}
    assert fake.skills == {} and fake.roles == {}


@pytest.mark.parametrize("path", ["/api/v1/skills", "/api/v1/team-roles"])
def test_add_needs_login(fake, path):
    r = client_as(None).post(path, json={"name": "Rust"})
    assert r.status_code == 401


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"name": ""}, "TOO_SHORT"),
        ({"name": "   "}, "TOO_SHORT"),
        ({"name": "x" * 81}, "TOO_LONG"),
        ({}, "REQUIRED"),
    ],
)
def test_invalid_name_is_422_with_field_code(fake, body, code):
    """openapi NameRequest: 1 to 80 characters after trimming -> 422 VALIDATION_ERROR."""
    r = client_as(INSTRUCTOR).post("/api/v1/skills", json=body)
    assert r.status_code == 422
    assert r.json() == {"error": {"code": "VALIDATION_ERROR", "fields": {"name": code}}}
    assert fake.skills == {}
