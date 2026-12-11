"""View Assigned Team through HTTP, before and after publication (REQ-27 to REQ-29)."""

from dataclasses import replace

import pytest

from app.db.models import ProfileSnapshot
from app.db.repositories import catalog, configurations, profiles, projects


@pytest.fixture
def roster(db_session, project_factory, user_factory):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner)
    students = [user_factory() for _ in range(3)]
    emails = [s.email for s in students] + ["unregistered@std.medipol.edu.tr"]
    entries = {
        e.email: e.id for e in projects.add_class_list_entries(db_session, project.id, emails)
    }
    cfg = configurations.replace_draft(
        db_session,
        project.id,
        [
            [entries[emails[i]] for i in (0, 1, 3)],
            [entries[emails[2]]],
        ],
    )
    return project, owner, students, entries, cfg


def test_access_and_hidden_draft(roster, client, login_as, user_factory):
    project, owner, students, _, _ = roster
    url = f"/api/v1/projects/{project.id}/my-team"
    assert client.get(url).status_code == 401
    login_as(owner)
    assert client.get(url).status_code == 403
    login_as(user_factory())
    assert client.get(url).status_code == 404
    login_as(students[0])
    response = client.get(url)
    assert response.status_code == 200
    assert response.json() == dict(
        published=False,
        teamNumber=None,
        members=[],
        sharedHours=None,
        sharedSlots=[],
        publishedAt=None,
    )


def test_is_me_when_class_list_email_has_different_case(
    db_session, project_factory, user_factory, client, login_as
):
    project = project_factory()
    student = user_factory(email="ayla@std.medipol.edu.tr")
    teammate = user_factory()
    listed_email = "AyLa@std.medipol.edu.tr"
    entries = projects.add_class_list_entries(db_session, project.id, [listed_email, teammate.email])
    cfg = configurations.replace_draft(db_session, project.id, [[entry.id for entry in entries]])
    cfg.kind = "published"
    project.locked_at = project.published_at = project.lock_at
    db_session.flush()

    login_as(student)
    response = client.get(f"/api/v1/projects/{project.id}/my-team")
    assert response.status_code == 200, response.text
    assert {member["email"]: member["isMe"] for member in response.json()["members"]} == {
        listed_email: True,
        teammate.email: False,
    }


def test_published_snapshots_privacy_and_current_membership(
    roster, db_session, movable_clock, client, login_as
):
    project, _, students, entries, cfg = roster
    first, second, third = students
    skill, _ = catalog.find_or_create_skill(db_session, "Python")
    role, _ = catalog.find_or_create_role(db_session, "Developer")
    for student, hours in [(first, [12, 13]), (second, [13, 14])]:
        data = profiles.ProfileData(
            {skill.id: "advanced"},
            frozenset([role.id]),
            frozenset(hours),
            True,
            "Private preferences",
        )
        version, _ = profiles.save_version(db_session, student.id, data, movable_clock.now())
        db_session.add(
            ProfileSnapshot(
                entry_id=entries[student.email],
                profile_version_id=version.id,
                is_complete=True,
                taken_at=movable_clock.now(),
            )
        )
        profiles.save_version(
            db_session, student.id, replace(data, slots=frozenset([20])), movable_clock.now()
        )
    cfg.kind = "published"
    project.locked_at = project.lock_at
    project.published_at = project.locked_at
    db_session.flush()
    url = f"/api/v1/projects/{project.id}/my-team"
    login_as(first)
    response = client.get(url)
    assert response.status_code == 200, response.text
    team = response.json()
    assert team["published"] and team["publishedAt"]
    assert (team["teamNumber"], team["sharedHours"], team["sharedSlots"]) == (1, 1, [13])
    members = {m["email"]: m for m in team["members"]}
    assert set(members) == {first.email, second.email, "unregistered@std.medipol.edu.tr"}
    for student in (first, second):
        assert members[student.email] == {
            "studentId": str(student.id),
            "email": student.email,
            "fullName": student.full_name,
            "skills": [{"skillId": str(skill.id), "name": "Python", "level": "advanced"}],
            "roles": [{"id": str(role.id), "name": "Developer"}],
            "isMe": student == first,
        }
    assert members["unregistered@std.medipol.edu.tr"] == {
        "studentId": None,
        "fullName": None,
        "email": "unregistered@std.medipol.edu.tr",
        "skills": [],
        "roles": [],
        "isMe": False,
    }
    login_as(third)
    other = client.get(url).json()
    assert (other["teamNumber"], other["sharedHours"], other["sharedSlots"]) == (2, 0, [])
    assert [m["email"] for m in other["members"]] == [third.email]
    target = configurations.get_teams(db_session, cfg.id)[1]
    configurations.apply_memberships(db_session, cfg, {entries[first.email]: target.team_id})
    login_as(first)
    moved = client.get(url).json()
    assert moved["teamNumber"] == 2
    assert {m["email"] for m in moved["members"]} == {first.email, third.email}
