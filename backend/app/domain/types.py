"""Shared data types passed between the engine, the evaluator and the services.

Owner: Anissa. Fixed by the roadmap's *Shared contracts* tab, section 6, and by the
decisions in docs/decisions.md. Do not add or rename fields without a contract change.

These are plain, immutable dataclasses with no database or HTTP code, so the engine
(modules/generation) and the evaluator (modules/evaluation) stay pure functions that are
easy to test. Yosr's loader `load_generation_input(project_id)` builds them from the
project's profile snapshots.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal
from uuid import UUID

# --------------------------------------------------------------------------- basic types

Level = Literal[1, 2, 3]
"""Proficiency level: 1 = beginner, 2 = intermediate, 3 = advanced (REQ-8)."""

LEVEL_NAMES: Mapping[int, str] = {1: "beginner", 2: "intermediate", 3: "advanced"}
LEVEL_FROM_NAME: Mapping[str, Level] = {"beginner": 1, "intermediate": 2, "advanced": 3}

Importance = Literal["low", "normal", "high"]
"""Criterion importance chosen by the instructor (REQ-42). Default: normal."""

Criterion = Literal["requiredSkills", "experience", "preferredRoles", "sharedHours"]
CRITERIA: tuple[Criterion, ...] = ("requiredSkills", "experience", "preferredRoles", "sharedHours")

SkillStatus = Literal["covered", "weak", "missing"]
CriterionStatus = Literal["met", "not_met", "not_applicable"]
SizeStatus = Literal["ok", "below_min", "above_max"]

Slot = int
"""A one-hour slot of the weekly grid: day * 24 + hour, day 0 = Monday (decision D3).

The grid covers Monday-Sunday, 08:00-22:00, so valid slots have 8 <= hour <= 21.
Example: Monday 14:00-15:00 -> 14; Sunday 15:00-16:00 -> 6 * 24 + 15 = 159.
"""

GRID_FIRST_HOUR = 8
GRID_LAST_HOUR = 21  # the 21:00-22:00 slot is the last one
GRID_SLOTS: frozenset[Slot] = frozenset(
    day * 24 + hour for day in range(7) for hour in range(GRID_FIRST_HOUR, GRID_LAST_HOUR + 1)
)


def slot_of(day: int, hour: int) -> Slot:
    """Return the slot number of a weekday (0 = Monday) and a starting hour."""
    return day * 24 + hour


# --------------------------------------------------------------------------- engine input


@dataclass(frozen=True)
class StudentInput:
    """One class-list entry as the engine and the evaluator see it.

    A student with a missing or incomplete profile (complete=False) is treated like an
    empty profile (decision D5): no skills, no roles, unknown experience, and left out of
    the shared-hours calculation. They still count for team size.
    """

    entry_id: UUID  # class-list entry id, not the user id (students without an account too)
    complete: bool  # False -> shown as "profile incomplete"
    skills: Mapping[UUID, Level] = field(default_factory=dict)  # skill_id -> level
    roles: frozenset[UUID] = frozenset()  # preferred team-role ids
    has_experience: bool | None = None  # None if unknown (incomplete profile)
    slots: frozenset[Slot] = frozenset()  # available one-hour slots


@dataclass(frozen=True)
class SkillReq:
    """A required skill: at least `members_needed` members at `min_level` or above (REQ-33)."""

    skill_id: UUID
    min_level: Level
    members_needed: int


@dataclass(frozen=True)
class RoleReq:
    """A preferred role: at least `members_needed` members listing it (REQ-33)."""

    role_id: UUID
    members_needed: int


def default_importance() -> dict[Criterion, Importance]:
    return {criterion: "normal" for criterion in CRITERIA}


@dataclass(frozen=True)
class ProjectSettings:
    """The settings of one project that matter for forming and evaluating teams.

    Everything except the team-size range is optional (decision A7): empty requirement
    tuples, experience not required, min_shared_hours = 0.
    """

    min_size: int
    max_size: int
    skill_reqs: tuple[SkillReq, ...] = ()
    role_reqs: tuple[RoleReq, ...] = ()
    experience_required: bool = False
    min_shared_hours: int = 0
    importance: Mapping[Criterion, Importance] = field(default_factory=default_importance)


Assignment = list[list[UUID]]
"""A complete set of teams: one list of entry_ids per team. Every entry appears exactly once."""

AcceptedPair = tuple[UUID, UUID]
"""Two class-list entries whose teammate request was accepted before the lock date."""


# --------------------------------------------------------------------------- evaluator output
# Field names mirror the TeamEvaluation JSON in the contract (camelCase there, snake_case
# here). The API layer converts them; the evaluator never builds JSON itself.


@dataclass(frozen=True)
class SkillResult:
    skill_id: UUID
    min_level: Level
    members_needed: int
    members_qualified: int  # members at min_level or above
    members_with_skill: int  # members with the skill at any level
    status: SkillStatus  # covered / weak / missing (REQ-46 a)


@dataclass(frozen=True)
class ExperienceResult:
    status: CriterionStatus  # not_applicable when the project does not require it
    experienced_count: int


@dataclass(frozen=True)
class RoleItemResult:
    role_id: UUID
    members_needed: int
    members_with_role: int
    met: bool


@dataclass(frozen=True)
class RolesResult:
    status: CriterionStatus  # met only if every item is met; not_applicable if no roles set
    items: tuple[RoleItemResult, ...]


@dataclass(frozen=True)
class SharedHoursResult:
    status: CriterionStatus
    hours: int
    minimum: int
    slots: frozenset[Slot]


@dataclass(frozen=True)
class TeamEvaluation:
    """The result of the REQ-46 rules for one team. Never stored; always recomputed."""

    size: int
    size_status: SizeStatus
    skills: tuple[SkillResult, ...]
    experience: ExperienceResult
    roles: RolesResult
    shared_hours: SharedHoursResult
    incomplete_entry_ids: tuple[UUID, ...]


@dataclass(frozen=True)
class SkillCounts:
    covered: int
    weak: int
    missing: int


@dataclass(frozen=True)
class MetCount:
    met: int
    total: int


@dataclass(frozen=True)
class ConfigurationSummary:
    """Criterion-by-criterion summary of a whole configuration (REQ-52). No combined score."""

    required_skills: SkillCounts
    experience: MetCount | None  # None when the project does not require experience
    preferred_roles: MetCount | None  # None when the project sets no preferred roles
    shared_hours: MetCount
    profile_incomplete_count: int