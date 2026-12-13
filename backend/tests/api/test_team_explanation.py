"""Team explanation access and lock-snapshot reasons through HTTP."""

from app.db.models import ProfileSnapshot, ProjectRoleReq, ProjectSkillReq, Team, TeamConfiguration
from app.db.repositories import catalog, configurations, profiles, projects


def test_only_current_teams_have_an_explanation(
    db_session, client, project_factory, user_factory, login_as
):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner)
    (entry,) = projects.add_class_list_entries(db_session, project.id, [user_factory().email])
    draft = configurations.replace_draft(db_session, project.id, [[entry.id]])
    (current_team,) = configurations.get_teams(db_session, draft.id)
    alternative = TeamConfiguration(project_id=project.id, kind="alternative")
    db_session.add(alternative)
    db_session.flush()
    other_team = Team(configuration_id=alternative.id, number=1)
    db_session.add(other_team)
    db_session.flush()

    login_as(owner)
    teams_url = f"/api/v1/projects/{project.id}/teams"
    current_url = f"{teams_url}/{current_team.team_id}/explanation"
    assert client.get(current_url).status_code == 200
    unavailable = client.get(f"{teams_url}/{other_team.id}/explanation")
    assert (unavailable.status_code, unavailable.json()) == (404, {"error": {"code": "NOT_FOUND"}})

    draft.kind = "published"
    project.locked_at = project.lock_at
    project.published_at = project.lock_at
    db_session.flush()
    assert client.get(current_url).status_code == 200


def test_explanation_uses_the_same_assessment_and_names_missing_requirements(
    db_session, client, project_factory, user_factory, login_as, movable_clock
):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner, experience_required=True)
    student = user_factory()
    entries = projects.add_class_list_entries(db_session, project.id, [student.email])
    skill, _ = catalog.find_or_create_skill(db_session, "Python")
    role, _ = catalog.find_or_create_role(db_session, "Lead")
    extra, _ = catalog.find_or_create_skill(db_session, "SQL")
    db_session.add_all(
        [
            ProjectSkillReq(
                project_id=project.id, skill_id=skill.id, min_level="intermediate", members_needed=2
            ),
            ProjectRoleReq(project_id=project.id, team_role_id=role.id, members_needed=1),
        ]
    )
    version, _ = profiles.save_version(
        db_session,
        student.id,
        profiles.ProfileData({extra.id: "advanced"}, frozenset(), frozenset({12}), True),
        movable_clock.now(),
    )
    db_session.add(
        ProfileSnapshot(
            entry_id=entries[0].id,
            profile_version_id=version.id,
            is_complete=True,
            taken_at=movable_clock.now(),
        )
    )
    cfg = configurations.replace_draft(db_session, project.id, [[entries[0].id]])
    team = configurations.get_teams(db_session, cfg.id)[0]
    base = f"/api/v1/projects/{project.id}/teams"
    url = f"{base}/{team.team_id}/explanation"
    assert client.get(url).status_code == 401
    login_as(student)
    assert client.get(url).status_code == 403
    login_as(user_factory(role="instructor"))
    assert client.get(url).status_code == 404
    login_as(owner)
    other = project_factory(instructor=owner)
    assert (
        client.get(f"/api/v1/projects/{other.id}/teams/{team.team_id}/explanation").status_code
        == 404
    )
    response = client.get(url)
    assert response.status_code == 200, response.text
    explanation = response.json()
    assert explanation["evaluation"] == client.get(base).json()["teams"][0]["evaluation"]
    assert explanation["evaluation"]["skills"][0]["name"] == "Python"
    assert explanation["evaluation"]["roles"]["items"][0]["name"] == "Lead"
    items = {i["key"]: i["params"] for i in explanation["items"]}
    assert items["explanation.skill.missing"] == dict(
        skillId=str(skill.id),
        minLevel="intermediate",
        membersNeeded=2,
        membersWithSkill=0,
        membersQualified=0,
    )
    assert items["explanation.role.not_met"]["roleId"] == str(role.id)
    assert items["explanation.experience.met"] == {"experiencedCount": 1}
    assert explanation["members"] == [
        {
            "entryId": str(entries[0].id),
            "fullName": student.full_name,
            "skills": [{"skillId": str(extra.id), "name": "SQL", "level": "advanced"}],
            "roles": [],
            "hasExperience": True,
            "profileIncomplete": False,
        }
    ]
