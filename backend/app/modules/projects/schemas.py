"""Pydantic request and response models of the `projects` module. Owner: Sara.

Field names follow docs/api/openapi.yaml exactly (camelCase in JSON, snake_case in Python).
Sprint 1 contains the request models of Create Project (REQ-30 - 37) and the project edit
(REQ-38, 40). Response models follow in Sprint 2 with the create and read endpoints.
"""

from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

Level = Literal["beginner", "intermediate", "advanced"]


class CamelModel(BaseModel):
    """Reads and writes camelCase JSON; Python code uses snake_case names."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class SkillRequirementInput(CamelModel):
    """openapi: SkillRequirementInput (REQ-33)."""

    skill_id: UUID
    min_level: Level
    members_needed: int = Field(ge=1)


class RoleRequirementInput(CamelModel):
    """openapi: RoleRequirementInput (REQ-33)."""

    role_id: UUID
    members_needed: int = Field(ge=1)


class ProjectCreate(CamelModel):
    """openapi: ProjectCreate. Only title, course name, team-size range and lock date are
    required (decision A7); the requirement sections may stay empty / off / 0."""

    title: str = Field(min_length=1)
    course_name: str = Field(min_length=1)
    description: str = ""
    min_team_size: int = Field(ge=1)
    max_team_size: int = Field(ge=1)
    skill_requirements: list[SkillRequirementInput] = Field(default_factory=list)
    role_requirements: list[RoleRequirementInput] = Field(default_factory=list)
    experience_required: bool = False
    min_shared_hours: int = Field(default=0, ge=0)
    requests_enabled: bool = False
    max_links: int | None = Field(default=None, ge=1)
    lock_at: AwareDatetime
    emails: list[str] = Field(default_factory=list)


class ProjectUpdate(CamelModel):
    """openapi: ProjectUpdate. Only the fields to change are sent (REQ-38, 40)."""

    title: str | None = Field(default=None, min_length=1)
    course_name: str | None = Field(default=None, min_length=1)
    description: str | None = None
    min_team_size: int | None = Field(default=None, ge=1)
    max_team_size: int | None = Field(default=None, ge=1)
    skill_requirements: list[SkillRequirementInput] | None = None
    role_requirements: list[RoleRequirementInput] | None = None
    experience_required: bool | None = None
    min_shared_hours: int | None = Field(default=None, ge=0)
    requests_enabled: bool | None = None
    max_links: int | None = Field(default=None, ge=1)
    lock_at: AwareDatetime | None = None
