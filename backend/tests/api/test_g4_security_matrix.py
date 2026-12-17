"""G4 role and field visibility across the same project before and after publication."""

import pytest

from app.db.models import ProfileSnapshot
from app.db.repositories import catalog, configurations, profiles, projects


@pytest.mark.parametrize("published", [False, True], ids=["draft", "published"])
def test_project_team_visibility_matrix(
    db_session, client, login_as, user_factory, project_factory, movable_clock, published
):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner, experience_required=True)
    alice, bob, cara = [user_factory() for _ in range(3)]
    enrolled = {u.email for u in (alice, bob, cara)}
    entries = {
        e.email: e.id for e in projects.add_class_list_entries(db_session, project.id, enrolled)
    }
    skill, _ = catalog.find_or_create_skill(db_session, "Python")
    role, _ = catalog.find_or_create_role(db_session, "Developer")
    version, _ = profiles.save_version(
        db_session,
        bob.id,
        profiles.ProfileData(
            {skill.id: "advanced"},
            frozenset([role.id]),
            frozenset([12, 13]),
            True,
            "Private working preferences",
        ),
        movable_clock.now(),
    )
    db_session.add(
        ProfileSnapshot(
            entry_id=entries[bob.email],
            profile_version_id=version.id,
            is_complete=True,
            taken_at=project.lock_at,
        )
    )
    cfg = configurations.replace_draft(
        db_session, project.id, [[entries[alice.email], entries[bob.email]], [entries[cara.email]]]
    )
    project.locked_at = project.lock_at
    if published:
        cfg.kind = "published"
        project.published_at = project.lock_at
    db_session.flush()

    base = f"/api/v1/projects/{project.id}"
    paths = ("", "/class-list", "/teams", "/my-team")
    # SEC-1/2/4: each row exercises real routes against the same populated resource.
    actors = [
        (None, (401, 401, 401, 401)),
        (user_factory(role="instructor"), (404, 404, 404, 403)),
        (user_factory(), (404, 403, 403, 404)),
        (owner, (200, 200, 200, 403)),
        (alice, (200, 403, 403, 200)),
        (cara, (200, 403, 403, 200)),
    ]
    errors = {401: "NOT_AUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}
    allowed = {}
    for actor, statuses in actors:
        if actor is not None:
            login_as(actor)
        for path, status in zip(paths, statuses, strict=True):
            response = client.get(base + path)
            assert response.status_code == status, (path, response.text)
            body = response.json()
            if status in errors:
                assert body == {"error": {"code": errors[status]}}
            else:
                allowed[actor.id, path] = body

    assert {e["email"] for e in allowed[owner.id, "/class-list"]} == enrolled
    assessment = allowed[owner.id, "/teams"]["teams"][0]["evaluation"]
    assert assessment["experience"]["experiencedCount"] == 1
    for viewer in (alice, cara):
        assert set(allowed[viewer.id, ""]) == {
            "id",
            "title",
            "courseName",
            "description",
            "lockAt",
            "state",
            "findTeammates",
            "teamsPublished",
            "skillRequirements",
            "roleRequirements",
        }
    own_team = allowed[alice.id, "/my-team"]
    other_team = allowed[cara.id, "/my-team"]
    if not published:
        assert (
            own_team
            == other_team
            == {
                "published": False,
                "teamNumber": None,
                "members": [],
                "sharedHours": None,
                "sharedSlots": [],
                "publishedAt": None,
            }
        )
        return

    for team, expected in [(own_team, {alice.email, bob.email}), (other_team, {cara.email})]:
        assert set(team) == {
            "published",
            "teamNumber",
            "members",
            "sharedHours",
            "sharedSlots",
            "publishedAt",
        }
        assert team["published"] is True
        assert {m["email"] for m in team["members"]} == expected
        for member in team["members"]:
            assert set(member) == {"studentId", "fullName", "email", "skills", "roles", "isMe"}
    bob_card = next(m for m in own_team["members"] if m["email"] == bob.email)
    assert bob_card["skills"] == [{"skillId": str(skill.id), "name": "Python", "level": "advanced"}]
    assert bob_card["roles"] == [{"id": str(role.id), "name": "Developer"}]
    assert (own_team["sharedHours"], own_team["sharedSlots"]) == (2, [12, 13])
