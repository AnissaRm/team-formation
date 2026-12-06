"""ConfigurationRepo (D34): replace_draft, current configuration, teams, entry names.

REQ-50 draft saved, REQ-48 old draft replaced in one transaction, REQ-59 one team per
student per configuration, REQ-45 unplaced entries can be found.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.db.models import (
    ClassListEntry,
    Project,
    Team,
    TeamConfiguration,
    TeamMember,
    User,
)
from app.db.repositories import configurations as repo

T0 = datetime(2026, 12, 1, 9, tzinfo=UTC)


def _project(db_session, n_students: int = 6) -> tuple[Project, list[ClassListEntry]]:
    instructor = User(
        email="teacher@medipol.edu.tr",
        password_hash="x",
        full_name="Dr. Teacher",
        role="instructor",
        status="active",
    )
    db_session.add(instructor)
    db_session.flush()
    project = Project(
        instructor_id=instructor.id,
        title="Library Booking App",
        course_name="Database Systems",
        min_team_size=2,
        max_team_size=3,
        lock_at=T0,
        locked_at=T0,
    )
    db_session.add(project)
    db_session.flush()
    entries = [
        ClassListEntry(
            project_id=project.id,
            email=f"s{i}@std.medipol.edu.tr",
            added_at=T0 - timedelta(days=1, minutes=-i),
        )
        for i in range(n_students)
    ]
    db_session.add_all(entries)
    db_session.flush()
    return project, entries


def _ids(entries, *indexes):
    return [entries[i].id for i in indexes]


def test_no_configuration_yet(db_session):
    project, _ = _project(db_session)
    assert repo.get_current(db_session, project.id) is None


def test_replace_draft_saves_numbered_teams(db_session):
    project, e = _project(db_session)
    config = repo.replace_draft(db_session, project.id, [_ids(e, 3, 0, 4), _ids(e, 1, 2, 5)])

    assert config.kind == "draft"
    assert config.revision == 1
    assert config.created_at is not None
    assert repo.get_current(db_session, project.id).id == config.id
    teams = repo.get_teams(db_session, config.id)
    assert [t.number for t in teams] == [1, 2]
    # members come back in class-list order, whatever order the engine gave
    assert teams[0].entry_ids == tuple(_ids(e, 0, 3, 4))
    assert teams[1].entry_ids == tuple(_ids(e, 1, 2, 5))


def test_replace_draft_replaces_draft_and_alternatives(db_session):
    project, e = _project(db_session)
    first = repo.replace_draft(db_session, project.id, [_ids(e, 0, 1, 2), _ids(e, 3, 4, 5)])
    alternative = TeamConfiguration(project_id=project.id, kind="alternative")
    db_session.add(alternative)
    db_session.flush()

    second = repo.replace_draft(
        db_session, project.id, [_ids(e, 0, 3), _ids(e, 1, 4), _ids(e, 2, 5)]
    )

    kinds = db_session.scalars(
        select(TeamConfiguration.kind).where(TeamConfiguration.project_id == project.id)
    ).all()
    assert kinds == ["draft"]
    assert second.id != first.id
    assert second.revision == first.revision + 1  # a page on the old draft gets STALE_REVISION
    assert db_session.scalar(select(Team).where(Team.configuration_id == first.id)) is None
    assert (
        db_session.scalar(select(TeamMember).where(TeamMember.configuration_id == first.id)) is None
    )
    assert [t.entry_ids for t in repo.get_teams(db_session, second.id)] == [
        tuple(_ids(e, 0, 3)),
        tuple(_ids(e, 1, 4)),
        tuple(_ids(e, 2, 5)),
    ]


def test_student_in_two_teams_is_refused(db_session):
    """REQ-59: the database refuses it, so a bug in the engine cannot save it."""
    project, e = _project(db_session)
    with pytest.raises(IntegrityError), db_session.begin_nested():
        repo.replace_draft(db_session, project.id, [_ids(e, 0, 1, 2), _ids(e, 2, 3, 4)])


def test_published_configuration_is_current(db_session):
    project, _ = _project(db_session)
    published = TeamConfiguration(project_id=project.id, kind="published", revision=4)
    db_session.add(published)
    db_session.flush()
    assert repo.get_current(db_session, project.id).id == published.id


def test_entry_infos_names_and_unplaced(db_session):
    project, e = _project(db_session, n_students=4)
    student = User(
        email="s1@std.medipol.edu.tr",
        password_hash="x",
        full_name="Ayse Demir",
        role="student",
        status="active",
    )
    db_session.add(student)
    db_session.flush()
    e[1].student_id = student.id
    db_session.flush()
    config = repo.replace_draft(db_session, project.id, [_ids(e, 0, 1), _ids(e, 2, 3)])
    late = ClassListEntry(project_id=project.id, email="late@std.medipol.edu.tr", added_at=T0)
    db_session.add(late)
    db_session.flush()

    infos = repo.entry_infos(db_session, project.id)
    assert list(infos) == [*_ids(e, 0, 1, 2, 3), late.id]
    assert infos[e[1].id].full_name == "Ayse Demir"
    assert infos[e[1].id].student_id == student.id
    assert infos[e[0].id].full_name is None and infos[e[0].id].student_id is None
    placed = {i for t in repo.get_teams(db_session, config.id) for i in t.entry_ids}
    assert [i for i in infos if i not in placed] == [late.id]