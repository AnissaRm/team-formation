"""The draft's revision when the class list changes after generation (D34, REQ-38, REQ-45).

A page still showing the old draft must get STALE_REVISION: removing a student takes them
out of the draft (ON DELETE CASCADE), adding one leaves them unplaced, and both raise the
draft's revision by one. Without a draft, or when nothing was added, nothing changes.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import ClassListEntry, Project, TeamConfiguration, User
from app.db.repositories import configurations as repo

T0 = datetime(2026, 12, 1, 9, tzinfo=UTC)


def _project(db_session, n_students: int = 6):
    """A locked project (lock date passed) with `n_students` entries without accounts."""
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
    return instructor, project, entries


def _draft(db_session, project, e):
    return repo.replace_draft(
        db_session, project.id, [[e[0].id, e[1].id, e[2].id], [e[3].id, e[4].id, e[5].id]]
    )


def _login(client, user: User) -> None:
    client.cookies.set(get_settings().session_cookie_name, create_session_token(user.id, user.password_hash))


def _teams(client, project):
    r = client.get(f"/api/v1/projects/{project.id}/teams")
    assert r.status_code == 200, r.text
    return r.json()


# ------------------------------------------------------------------ repository
def test_bump_without_a_draft_does_nothing(db_session):
    _, project, _ = _project(db_session)
    assert repo.bump_draft_revision(db_session, project.id) is None
    assert db_session.scalar(select(TeamConfiguration)) is None


def test_bump_raises_only_the_draft(db_session):
    _, project, e = _project(db_session)
    draft = _draft(db_session, project, e)
    assert draft.revision == 1
    alternative = TeamConfiguration(project_id=project.id, kind="alternative", revision=1)
    db_session.add(alternative)
    db_session.flush()

    assert repo.bump_draft_revision(db_session, project.id) == 2
    revisions = dict(
        db_session.execute(
            select(TeamConfiguration.kind, TeamConfiguration.revision).where(
                TeamConfiguration.project_id == project.id
            )
        ).all()
    )
    assert revisions == {"draft": 2, "alternative": 1}


# ------------------------------------------------------------------ through the API
def test_removing_a_student_after_generation_raises_the_revision(client, db_session):
    """REQ-38, D34: the removed student leaves the draft, and a page on the old revision
    would get STALE_REVISION."""
    instructor, project, e = _project(db_session)
    _draft(db_session, project, e)
    _login(client, instructor)
    before = _teams(client, project)

    r = client.delete(f"/api/v1/projects/{project.id}/class-list/{e[0].id}")
    assert r.status_code == 204, r.text

    after = _teams(client, project)
    assert after["revision"] == before["revision"] + 1
    placed = [m["entryId"] for t in after["teams"] for m in t["members"]]
    assert sorted(placed) == sorted(str(x.id) for x in e[1:])


def test_adding_a_student_after_generation_raises_the_revision(client, db_session):
    """REQ-38, REQ-45, D34: the added student is unplaced, so the draft changed."""
    instructor, project, e = _project(db_session)
    _draft(db_session, project, e)
    _login(client, instructor)
    before = _teams(client, project)

    r = client.post(
        f"/api/v1/projects/{project.id}/class-list",
        json={"emails": ["late@std.medipol.edu.tr"]},
    )
    assert r.status_code == 200, r.text
    assert r.json()["added"] == 1

    after = _teams(client, project)
    assert after["revision"] == before["revision"] + 1
    assert [m["email"] for m in after["unplacedEntries"]] == ["late@std.medipol.edu.tr"]


def test_adding_only_duplicates_keeps_the_revision(client, db_session):
    """Nothing was added, so the draft did not change."""
    instructor, project, e = _project(db_session)
    _draft(db_session, project, e)
    _login(client, instructor)
    before = _teams(client, project)

    r = client.post(f"/api/v1/projects/{project.id}/class-list", json={"emails": [e[0].email]})
    assert (r.status_code, r.json()["added"], r.json()["duplicates"]) == (200, 0, 1)
    assert _teams(client, project)["revision"] == before["revision"]
