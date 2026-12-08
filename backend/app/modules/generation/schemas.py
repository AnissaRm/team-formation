"""Pydantic request and response models of the `generation` module. Owner: Anissa.

Field names follow docs/api/openapi.yaml (camelCase in JSON, snake_case in Python):
GenerationRunRequest, RunStarted, GenerationRun, Configuration, Team, TeamMember,
TeamEvaluation and ConfigurationSummary.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

Importance = Literal["low", "normal", "high"]
Level = Literal["beginner", "intermediate", "advanced"]
CriterionStatus = Literal["met", "not_met", "not_applicable"]


class _Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# ------------------------------------------------------------------ requests
class CriterionImportance(_Camel):
    """REQ-42. All four keys are required; the front end sends "normal" by default."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    required_skills: Importance
    experience: Importance
    preferred_roles: Importance
    shared_hours: Importance


class GenerationRunRequest(_Camel):
    importance: CriterionImportance
    confirm_replace: bool = False


# ------------------------------------------------------------------ runs
class RunStarted(_Camel):
    run_id: uuid.UUID


class GenerationRunOut(_Camel):
    id: uuid.UUID
    project_id: uuid.UUID
    kind: Literal["generate", "alternatives"]
    status: Literal["running", "succeeded", "failed"]
    error_code: str | None
    started_at: datetime
    finished_at: datetime | None


# ------------------------------------------------------------------ teams
class SkillResultOut(_Camel):
    skill_id: uuid.UUID
    name: str
    min_level: Level
    members_needed: int
    members_qualified: int
    members_with_skill: int
    status: Literal["covered", "weak", "missing"]


class ExperienceOut(_Camel):
    status: CriterionStatus
    experienced_count: int


class RoleItemOut(_Camel):
    role_id: uuid.UUID
    name: str
    members_needed: int
    members_with_role: int
    met: bool


class RolesOut(_Camel):
    status: CriterionStatus
    items: list[RoleItemOut]


class SharedHoursOut(_Camel):
    status: CriterionStatus
    hours: int
    minimum: int
    slots: list[int]


class TeamEvaluationOut(_Camel):
    """REQ-46 rules, instructor only; computed on every request, never stored."""

    size: int
    size_status: Literal["ok", "below_min", "above_max"]
    skills: list[SkillResultOut]
    experience: ExperienceOut
    roles: RolesOut
    shared_hours: SharedHoursOut
    incomplete_entry_ids: list[uuid.UUID]


class TeamMemberOut(_Camel):
    entry_id: uuid.UUID
    student_id: uuid.UUID | None
    full_name: str | None
    email: str
    profile_incomplete: bool


class TeamOut(_Camel):
    id: uuid.UUID
    number: int
    members: list[TeamMemberOut]
    evaluation: TeamEvaluationOut


class SkillCountsOut(_Camel):
    covered: int
    weak: int
    missing: int


class MetCountOut(_Camel):
    met: int
    total: int


class ConfigurationSummaryOut(_Camel):
    """REQ-52: criterion by criterion, no combined score."""

    required_skills: SkillCountsOut
    experience: MetCountOut | None
    preferred_roles: MetCountOut | None
    shared_hours: MetCountOut
    profile_incomplete_count: int


class ConfigurationOut(_Camel):
    configuration_id: uuid.UUID
    kind: Literal["draft", "alternative", "published"]
    revision: int
    teams: list[TeamOut]
    summary: ConfigurationSummaryOut
    unplaced_entries: list[TeamMemberOut]
    created_at: datetime