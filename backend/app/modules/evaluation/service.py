"""Pure team evaluation rules (REQ-46, REQ-55–57). Owner: Liwa."""

from collections import Counter
from collections.abc import Sequence
from typing import TypedDict

from app.domain.types import (
    LEVEL_NAMES,
    ConfigurationSummary,
    ExperienceResult,
    MetCount,
    ProjectSettings,
    RoleItemResult,
    RolesResult,
    SharedHoursResult,
    SizeStatus,
    SkillCounts,
    SkillResult,
    StudentInput,
    TeamEvaluation,
)


def evaluate_team(
    members: Sequence[StudentInput], settings: ProjectSettings
) -> TeamEvaluation:
    """Evaluate validated snapshots without mutation, database, HTTP or clock access.

    Each class-list entry must occur once. Incomplete profiles count toward size
    but contribute no criteria (D5). Shared availability intersects complete
    profiles only; with none it is empty. A zero shared-hours minimum is met.
    Importance affects generation, not these per-criterion results (REQ-46).
    """
    complete = [member for member in members if member.complete]
    size = len(members)
    size_status: SizeStatus = "ok"
    if size < settings.min_size:
        size_status = "below_min"
    elif size > settings.max_size:
        size_status = "above_max"

    skills = []
    for requirement in settings.skill_reqs:
        qualified = sum(
            member.skills.get(requirement.skill_id, 0) >= requirement.min_level
            for member in complete
        )
        present = sum(requirement.skill_id in member.skills for member in complete)
        skills.append(
            SkillResult(
                skill_id=requirement.skill_id,
                min_level=requirement.min_level,
                members_needed=requirement.members_needed,
                members_qualified=qualified,
                members_with_skill=present,
                status=(
                    "covered" if qualified >= requirement.members_needed
                    else "weak" if present else "missing"
                ),
            )
        )

    experienced_count = sum(member.has_experience is True for member in complete)
    role_items = []
    for requirement in settings.role_reqs:
        count = sum(requirement.role_id in member.roles for member in complete)
        role_items.append(
            RoleItemResult(
                role_id=requirement.role_id,
                members_needed=requirement.members_needed,
                members_with_role=count,
                met=count >= requirement.members_needed,
            )
        )

    shared_slots = complete[0].slots if complete else frozenset()
    for member in complete[1:]:
        shared_slots = shared_slots.intersection(member.slots)

    return TeamEvaluation(
        size=size,
        size_status=size_status,
        skills=tuple(skills),
        experience=ExperienceResult(
            status=(
                "not_applicable" if not settings.experience_required
                else "met" if experienced_count else "not_met"
            ),
            experienced_count=experienced_count,
        ),
        roles=RolesResult(
            status=(
                "not_applicable" if not role_items
                else "met" if all(item.met for item in role_items) else "not_met"
            ),
            items=tuple(role_items),
        ),
        shared_hours=SharedHoursResult(
            status="met" if len(shared_slots) >= settings.min_shared_hours else "not_met",
            hours=len(shared_slots),
            minimum=settings.min_shared_hours,
            slots=shared_slots,
        ),
        incomplete_entry_ids=tuple(member.entry_id for member in members if not member.complete),
    )


def summarize(
    teams: Sequence[Sequence[StudentInput]], settings: ProjectSettings
) -> ConfigurationSummary:
    """Summarize a configuration of disjoint teams using the same project settings."""
    results = [evaluate_team(members, settings) for members in teams]
    total = len(results)
    skills = Counter(skill.status for result in results for skill in result.skills)
    return ConfigurationSummary(
        required_skills=SkillCounts(skills["covered"], skills["weak"], skills["missing"]),
        experience=MetCount(sum(r.experience.status == "met" for r in results), total)
        if settings.experience_required else None,
        preferred_roles=MetCount(sum(r.roles.status == "met" for r in results), total)
        if settings.role_reqs else None,
        shared_hours=MetCount(sum(r.shared_hours.status == "met" for r in results), total),
        profile_incomplete_count=sum(len(r.incomplete_entry_ids) for r in results),
    )


class ExplanationItem(TypedDict):
    key: str
    params: dict[str, str | int]


def explanation_items(evaluation: TeamEvaluation) -> list[ExplanationItem]:
    """Build localized-message inputs for the instructor from a team's evaluation."""
    items: list[ExplanationItem] = []
    for skill in evaluation.skills:
        items.append({
            "key": f"explanation.skill.{skill.status}",
            "params": {
                "skillId": str(skill.skill_id),
                "minLevel": LEVEL_NAMES[skill.min_level],
                "membersNeeded": skill.members_needed,
                "membersQualified": skill.members_qualified,
                "membersWithSkill": skill.members_with_skill,
            },
        })
    experience = evaluation.experience
    if experience.status != "not_applicable":
        items.append({
            "key": f"explanation.experience.{experience.status}",
            "params": {"experiencedCount": experience.experienced_count},
        })
    for role in evaluation.roles.items:
        items.append({
            "key": "explanation.role.met" if role.met else "explanation.role.not_met",
            "params": {
                "roleId": str(role.role_id),
                "membersNeeded": role.members_needed,
                "membersWithRole": role.members_with_role,
            },
        })
    shared = evaluation.shared_hours
    items.append({
        "key": f"explanation.sharedHours.{shared.status}",
        "params": {"hours": shared.hours, "minimum": shared.minimum},
    })
    if evaluation.incomplete_entry_ids:
        items.append({
            "key": "explanation.profile.incomplete",
            "params": {"count": len(evaluation.incomplete_entry_ids)},
        })
    return items
