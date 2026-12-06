"""Unit tests of the Create Project schemas and the REQ-36 validation. Owner: Sara.

Each test names the SRS rule it covers. No database is needed.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.modules.projects.schemas import (
    ProjectCreate,
    ProjectUpdate,
    RoleRequirementInput,
    SkillRequirementInput,
)
from app.modules.projects.service import SettingsToCheck, validate_settings

NOW = datetime(2026, 11, 22, 12, 0, tzinfo=UTC)
PYTHON, SQL = uuid4(), uuid4()
LEADER, TESTER = uuid4(), uuid4()
SKILLS = {PYTHON, SQL}
ROLES = {LEADER, TESTER}


def skill(skill_id=PYTHON, members=1, level="intermediate"):
    return SkillRequirementInput(skill_id=skill_id, min_level=level, members_needed=members)


def role(role_id=LEADER, members=1):
    return RoleRequirementInput(role_id=role_id, members_needed=members)


def settings(**changes):
    values = dict(
        min_team_size=4,
        max_team_size=5,
        skill_requirements=[],
        role_requirements=[],
        requests_enabled=False,
        max_links=None,
        lock_at=NOW + timedelta(days=7),
    )
    values.update(changes)
    return SettingsToCheck(**values)


def check(s, **kwargs):
    return validate_settings(s, known_skill_ids=SKILLS, known_role_ids=ROLES, now=NOW, **kwargs)


# --- valid settings -------------------------------------------------------------------------


def test_minimal_settings_are_valid():
    """A7: only the team-size range and the lock date are needed; requirements may be empty."""
    assert check(settings()) == {}


def test_full_settings_are_valid():
    """REQ-30, 33, 35: skills, roles and requests with a maximum, all within the team size."""
    s = settings(
        skill_requirements=[skill(PYTHON, 2), skill(SQL, 5)],
        role_requirements=[role(LEADER, 1), role(TESTER, 5)],
        requests_enabled=True,
        max_links=3,
    )
    assert check(s) == {}


def test_equal_min_and_max_team_size_is_valid():
    """REQ-36 rejects only min > max."""
    assert check(settings(min_team_size=4, max_team_size=4)) == {}


# --- REQ-36 ---------------------------------------------------------------------------------


def test_min_larger_than_max_is_rejected():
    """REQ-36: minimum team size larger than the maximum."""
    problems = check(settings(min_team_size=6, max_team_size=5))
    assert problems == {"minTeamSize": "OUT_OF_RANGE", "maxTeamSize": "OUT_OF_RANGE"}


def test_skill_needed_by_more_members_than_max_is_rejected():
    """REQ-36: a skill is required by more members than the maximum team size."""
    problems = check(settings(skill_requirements=[skill(PYTHON, 2), skill(SQL, 6)]))
    assert problems == {"skillRequirements.1.membersNeeded": "OUT_OF_RANGE"}


def test_role_needed_by_more_members_than_max_is_rejected():
    """Roadmap (REQ-36 rule applied to roles): each role's membersNeeded <= max."""
    problems = check(settings(role_requirements=[role(LEADER, 6)]))
    assert problems == {"roleRequirements.0.membersNeeded": "OUT_OF_RANGE"}


def test_lock_date_in_the_past_is_rejected():
    """REQ-36: the profile lock date is in the past."""
    problems = check(settings(lock_at=NOW - timedelta(minutes=1)))
    assert problems == {"lockAt": "IN_PAST"}


def test_lock_date_equal_to_now_is_rejected():
    """REQ-36 / REQ-38: the lock date must be in the future, so 'now' is not accepted."""
    assert check(settings(lock_at=NOW)) == {"lockAt": "IN_PAST"}


def test_unchanged_lock_date_is_not_checked_on_edit():
    """REQ-38: an edit that does not change the lock date does not re-check it."""
    s = settings(lock_at=NOW - timedelta(days=1))
    assert check(s, check_lock_at=False) == {}


def test_all_problems_are_reported_together():
    """REQ-36 'shall highlight the errors': every problem at once, not only the first."""
    s = settings(
        min_team_size=6,
        max_team_size=5,
        skill_requirements=[skill(PYTHON, 9)],
        lock_at=NOW - timedelta(days=1),
    )
    assert set(check(s)) == {
        "minTeamSize",
        "maxTeamSize",
        "skillRequirements.0.membersNeeded",
        "lockAt",
    }


# --- requests and shared lists --------------------------------------------------------------


def test_requests_on_without_maximum_is_rejected():
    """REQ-35 and roadmap: maxLinks >= 1 is needed when teammate requests are on."""
    assert check(settings(requests_enabled=True, max_links=None)) == {"maxLinks": "REQUIRED"}


def test_requests_off_without_maximum_is_valid():
    """REQ-35: with requests off, no maximum is needed."""
    assert check(settings(requests_enabled=False, max_links=None)) == {}


def test_unknown_skill_is_rejected():
    """REQ-9 / REQ-33: a required skill must come from the shared list."""
    problems = check(settings(skill_requirements=[skill(uuid4())]))
    assert problems == {"skillRequirements.0.skillId": "NOT_IN_LIST"}


def test_unknown_role_is_rejected():
    """REQ-9 / REQ-33: a preferred role must come from the shared list."""
    problems = check(settings(role_requirements=[role(uuid4())]))
    assert problems == {"roleRequirements.0.roleId": "NOT_IN_LIST"}


def test_same_skill_twice_is_rejected():
    """REQ-33: one minimum level and member count per required skill."""
    problems = check(settings(skill_requirements=[skill(PYTHON, 1), skill(PYTHON, 2)]))
    assert problems == {"skillRequirements.1.skillId": "DUPLICATE"}


def test_same_role_twice_is_rejected():
    """REQ-33: one member count per preferred role."""
    problems = check(settings(role_requirements=[role(LEADER), role(LEADER)]))
    assert problems == {"roleRequirements.1.roleId": "DUPLICATE"}


# --- schemas (field names and required fields from openapi.yaml) -----------------------------


def create_body(**changes):
    body = {
        "title": "Software Engineering project",
        "courseName": "Software Engineering",
        "minTeamSize": 4,
        "maxTeamSize": 5,
        "lockAt": "2026-12-01T20:59:00Z",
    }
    body.update(changes)
    return body


def test_create_reads_camel_case_and_fills_defaults():
    """A7: optional sections default to empty / off / 0."""
    p = ProjectCreate.model_validate(create_body())
    assert p.course_name == "Software Engineering"
    assert p.skill_requirements == [] and p.role_requirements == []
    assert p.experience_required is False and p.min_shared_hours == 0
    assert p.requests_enabled is False and p.max_links is None
    assert p.description == "" and p.emails == []


@pytest.mark.parametrize("missing", ["title", "courseName", "minTeamSize", "maxTeamSize", "lockAt"])
def test_create_requires_the_five_fields(missing):
    """A7: title, course name, team-size range and lock date are required."""
    body = create_body()
    del body[missing]
    with pytest.raises(ValidationError):
        ProjectCreate.model_validate(body)


def test_create_reads_requirements():
    """REQ-33: skill with minimum level and member count; role with member count."""
    sid, rid = str(uuid4()), str(uuid4())
    p = ProjectCreate.model_validate(
        create_body(
            skillRequirements=[{"skillId": sid, "minLevel": "advanced", "membersNeeded": 2}],
            roleRequirements=[{"roleId": rid, "membersNeeded": 1}],
        )
    )
    assert str(p.skill_requirements[0].skill_id) == sid
    assert p.skill_requirements[0].min_level == "advanced"
    assert str(p.role_requirements[0].role_id) == rid


def test_create_rejects_unknown_level():
    """Levels are always beginner / intermediate / advanced."""
    bad = [{"skillId": str(uuid4()), "minLevel": "expert", "membersNeeded": 1}]
    with pytest.raises(ValidationError):
        ProjectCreate.model_validate(create_body(skillRequirements=bad))


def test_create_rejects_lock_date_without_time_zone():
    """D18: dates are exchanged in UTC, so a date without a time zone is refused."""
    with pytest.raises(ValidationError):
        ProjectCreate.model_validate(create_body(lockAt="2026-12-01T20:59:00"))


def test_create_rejects_zero_max_links():
    """openapi: maxLinks is at least 1 when given."""
    with pytest.raises(ValidationError):
        ProjectCreate.model_validate(create_body(requestsEnabled=True, maxLinks=0))


def test_update_accepts_only_the_changed_fields():
    """REQ-38: an edit sends only the fields to change."""
    u = ProjectUpdate.model_validate({"title": "New title"})
    assert u.model_dump(exclude_unset=True) == {"title": "New title"}
