"""delete_project_data.py (D13 / SEC-5): preview, deletion, students on another project."""

from __future__ import annotations

import importlib.util
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace
from contextlib import nullcontext

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import DBAPIError

from app.db.models import ClassListEntry, Profile, ProfileVersion, Project, User
from app.db.repositories import catalog

BACKEND = Path(__file__).resolve().parents[2]


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name, BACKEND / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # a @dataclass in the script looks its module up here
    spec.loader.exec_module(module)
    return module


def _two_projects(db):
    """A: demo.gen001-004, locked (snapshots). B: demo.gen001-002, so 001-002 are on both."""
    for name in ("Python", "SQL", "React", "Figma", "Git", "Docker"):
        catalog.find_or_create_skill(db, name)
    for name in ("Team Leader", "Tester", "UI Designer"):
        catalog.find_or_create_role(db, name)
    demo = _load("make_demo_data")
    a = demo.make(db, students=4, unregistered=1, seed=1, password="demo-pass-2026", locked=True)
    b = demo.make(db, students=2, unregistered=0, seed=2, password="demo-pass-2026")
    return a, b


def _emails(users) -> list[str]:
    return sorted(u.email for u in users)


def _count(db, stmt) -> int:
    return db.scalar(select(func.count()).select_from(stmt.subquery()))


def test_plan_lists_only_students_on_no_other_project_and_changes_nothing(db_session):
    a, _ = _two_projects(db_session)
    script = _load("delete_project_data")
    p = script.plan(db_session, a.id)
    assert _emails(p.students_deleted) == [
        "demo.gen003@std.medipol.edu.tr",
        "demo.gen004@std.medipol.edu.tr",
    ]
    assert p.students_kept == 2 and p.class_list == 5
    assert db_session.get(Project, a.id) is not None


def test_execute_deletes_project_data_and_its_only_students(db_session):
    a, b = _two_projects(db_session)
    script = _load("delete_project_data")
    instructor_id = a.instructor_id
    script.execute(db_session, script.plan(db_session, a.id))
    db_session.flush()
    db_session.expire_all()

    assert db_session.get(Project, a.id) is None
    assert _count(db_session, select(ClassListEntry).where(ClassListEntry.project_id == a.id)) == 0
    left = _emails(db_session.scalars(select(User).where(User.role == "student")))
    assert left == ["demo.gen001@std.medipol.edu.tr", "demo.gen002@std.medipol.edu.tr"]
    assert _count(db_session, select(Profile)) == 2  # only the kept students' profiles
    kept_versions = select(ProfileVersion).join(Profile, Profile.id == ProfileVersion.profile_id)
    assert _count(db_session, kept_versions) == _count(db_session, select(ProfileVersion))
    assert db_session.get(User, instructor_id) is not None
    assert db_session.get(Project, b.id) is not None
    assert _count(db_session, select(ClassListEntry).where(ClassListEntry.project_id == b.id)) == 2


def test_profile_versions_stay_immutable_after_a_deletion(db_session):
    a, _ = _two_projects(db_session)
    script = _load("delete_project_data")
    script.execute(db_session, script.plan(db_session, a.id))
    with pytest.raises(DBAPIError), db_session.begin_nested():
        db_session.execute(delete(ProfileVersion))


def test_unknown_project_has_no_plan(db_session):
    assert _load("delete_project_data").plan(db_session, uuid.uuid4()) is None


def _script_on(db, monkeypatch, answer):
    """The script, using the test session; `answer` stands in for the typed reply."""
    script = _load("delete_project_data")
    settings = SimpleNamespace(database_url="postgresql://localhost/test")
    monkeypatch.setattr(script, "get_settings", lambda: settings)
    monkeypatch.setattr(script, "get_sessionmaker", lambda: lambda: nullcontext(db))
    monkeypatch.setattr("builtins.input", answer)
    return script


def test_nothing_is_deleted_without_confirmation(db_session, monkeypatch, capsys):
    a, _ = _two_projects(db_session)
    script = _script_on(db_session, monkeypatch, lambda _: "no")
    assert script.main([str(a.id)]) == 0
    assert "nothing deleted" in capsys.readouterr().out
    assert _count(db_session, select(Project).where(Project.id == a.id)) == 1


def test_nothing_is_deleted_if_the_students_change_after_the_preview(
    db_session, monkeypatch, capsys
):
    a, b = _two_projects(db_session)

    def user_id(n: int):
        email = f"demo.gen00{n}@std.medipol.edu.tr"
        return db_session.scalar(select(User.id).where(User.email == email))

    first, third = user_id(1), user_id(3)

    def answer(_):  # student 3 joins project B while the prompt is open
        db_session.execute(
            update(ClassListEntry)
            .where(ClassListEntry.project_id == b.id, ClassListEntry.student_id == first)
            .values(student_id=third)
        )
        return "DELETE"

    script = _script_on(db_session, monkeypatch, answer)
    assert script.main([str(a.id)]) == 1
    assert "nothing deleted" in capsys.readouterr().out
    assert _count(db_session, select(Project).where(Project.id == a.id)) == 1
    assert _count(db_session, select(User).where(User.id == third)) == 1