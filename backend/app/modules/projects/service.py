"""Business rules of the `projects` module (REQ-30 - 40). Owner: Sara.

Sprint 1: the REQ-36 settings validation. It is a pure function (no database, no HTTP), so it
can be unit-tested on its own. The create and edit endpoints call it and turn a non-empty
result into a 422 VALIDATION_ERROR response whose `fields` is the returned dictionary.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from app.core import clock
from app.modules.projects.schemas import RoleRequirementInput, SkillRequirementInput

# FieldProblem values from docs/api/openapi.yaml
REQUIRED = "REQUIRED"
NOT_IN_LIST = "NOT_IN_LIST"
OUT_OF_RANGE = "OUT_OF_RANGE"
IN_PAST = "IN_PAST"
DUPLICATE = "DUPLICATE"


@dataclass(frozen=True)
class SettingsToCheck:
    """The project settings after a create or an edit, in one shape for both cases."""

    min_team_size: int
    max_team_size: int
    skill_requirements: Sequence[SkillRequirementInput]
    role_requirements: Sequence[RoleRequirementInput]
    requests_enabled: bool
    max_links: int | None
    lock_at: datetime


def validate_settings(
    settings: SettingsToCheck,
    *,
    known_skill_ids: Collection[UUID],
    known_role_ids: Collection[UUID],
    check_lock_at: bool = True,
    now: datetime | None = None,
) -> dict[str, str]:
    """Return {field: FieldProblem} for every problem, or {} when the settings are valid.

    REQ-36: minimum team size larger than the maximum; a skill required by more members than
    the maximum team size; a profile lock date in the past. From the roadmap (Back-End tab,
    Sara): the same check for roles, and a maximum number of links when requests are on.
    REQ-9 / REQ-33: every skill and role must exist in the shared lists, at most once.

    `check_lock_at` is False when an edit does not change the lock date, so that editing an
    open project does not fail on an unchanged date. Every problem is reported at once so the
    form can highlight all of them (REQ-36 "shall highlight the errors").
    """
    problems: dict[str, str] = {}
    current = now if now is not None else clock.now()

    if settings.min_team_size > settings.max_team_size:
        problems["minTeamSize"] = OUT_OF_RANGE
        problems["maxTeamSize"] = OUT_OF_RANGE

    seen_skills: set[UUID] = set()
    for i, req in enumerate(settings.skill_requirements):
        prefix = f"skillRequirements.{i}"
        if req.skill_id not in known_skill_ids:
            problems[f"{prefix}.skillId"] = NOT_IN_LIST
        elif req.skill_id in seen_skills:
            problems[f"{prefix}.skillId"] = DUPLICATE
        seen_skills.add(req.skill_id)
        if req.members_needed > settings.max_team_size:
            problems[f"{prefix}.membersNeeded"] = OUT_OF_RANGE

    seen_roles: set[UUID] = set()
    for i, req in enumerate(settings.role_requirements):
        prefix = f"roleRequirements.{i}"
        if req.role_id not in known_role_ids:
            problems[f"{prefix}.roleId"] = NOT_IN_LIST
        elif req.role_id in seen_roles:
            problems[f"{prefix}.roleId"] = DUPLICATE
        seen_roles.add(req.role_id)
        if req.members_needed > settings.max_team_size:
            problems[f"{prefix}.membersNeeded"] = OUT_OF_RANGE

    if settings.requests_enabled and settings.max_links is None:
        problems["maxLinks"] = REQUIRED

    if check_lock_at and settings.lock_at <= current:
        problems["lockAt"] = IN_PAST

    return problems
