"""Pydantic request and response models of the `projects` module. Owner: Sara.

Field names follow docs/api/openapi.yaml exactly (camelCase in JSON, snake_case in Python).
Request models of Create Project (REQ-30 - 37) and the project edit (REQ-38, 40); response
models of create, read and the class list (Sprint 2).
"""

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)
from pydantic.alias_generators import to_camel

Level = Literal["beginner", "intermediate", "advanced"]
# Trimmed before the length check, so "   " is a field error (TOO_SHORT), never a blank name.
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Importance = Literal["low", "normal", "high"]
ProjectState = Literal["open", "locked", "generating", "drafted", "published"]
FindTeammatesState = Literal["off", "open", "read_only"]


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

    title: Name
    course_name: Name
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

    title: Name | None = None
    course_name: Name | None = None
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


# ------------------------------------------------------------------ responses


class SkillRequirement(CamelModel):
    """openapi: SkillRequirement (a required skill with its name)."""

    skill_id: UUID
    name: str
    min_level: Level
    members_needed: int


class RoleRequirement(CamelModel):
    """openapi: RoleRequirement (a preferred role with its name)."""

    role_id: UUID
    name: str
    members_needed: int


class CriterionImportance(CamelModel):
    """openapi: CriterionImportance (REQ-42). Default: all normal."""

    required_skills: Importance = "normal"
    experience: Importance = "normal"
    preferred_roles: Importance = "normal"
    shared_hours: Importance = "normal"


class ProjectCounts(CamelModel):
    students: int
    registered: int
    complete_profiles: int


class ProjectInstructorView(CamelModel):
    """openapi: ProjectInstructorView. Everything the owner instructor sees (REQ-6)."""

    id: UUID
    title: str
    course_name: str
    description: str
    min_team_size: int
    max_team_size: int
    skill_requirements: list[SkillRequirement]
    role_requirements: list[RoleRequirement]
    experience_required: bool
    min_shared_hours: int
    requests_enabled: bool
    max_links: int | None
    lock_at: datetime
    locked_at: datetime | None
    published_at: datetime | None
    state: ProjectState
    importance: CriterionImportance
    counts: ProjectCounts
    created_at: datetime


class ProjectStudentView(CamelModel):
    """openapi: ProjectStudentView. What a student on the class list may see (SEC-3, SEC-4),
    plus the project's requirements for the D25 check."""

    id: UUID
    title: str
    course_name: str
    description: str
    lock_at: datetime
    state: ProjectState
    find_teammates: FindTeammatesState
    teams_published: bool
    skill_requirements: list[SkillRequirement]
    role_requirements: list[RoleRequirement]


class InstructorProjectListItem(CamelModel):
    id: UUID
    title: str
    course_name: str
    lock_at: datetime
    state: ProjectState
    student_count: int


class StudentProjectListItem(CamelModel):
    id: UUID
    title: str
    course_name: str
    lock_at: datetime
    state: ProjectState
    find_teammates: FindTeammatesState
    teams_published: bool
    profile_complete: bool


class AddStudentsRequest(CamelModel):
    """openapi: AddStudentsRequest (REQ-31). Paste or single add: one or more emails."""

    emails: list[str] = Field(min_length=1)


class AddStudentsResult(CamelModel):
    """openapi: AddStudentsResult (REQ-31)."""

    added: int
    duplicates: int
    invalid: list[str]


class ClassListEntry(CamelModel):
    """openapi: ClassListEntry (SEC-4: instructor only)."""

    id: UUID
    email: str
    full_name: str | None
    registered: bool
    profile_status: Literal["complete", "incomplete", "none"]
    added_at: datetime


class SkillLevelOut(CamelModel):
    skill_id: UUID
    name: str
    level: Level


class TeamRoleOut(CamelModel):
    id: UUID
    name: str


class StudentFullProfile(CamelModel):
    """openapi: StudentFullProfile. Instructor only (SEC-3): the snapshot after the lock
    date, the live profile before (REQ-12). Working preferences are shown only here (D21)."""

    entry_id: UUID
    full_name: str | None
    email: str
    source: Literal["snapshot", "live", "none"]
    saved_at: datetime | None
    skills: list[SkillLevelOut]
    roles: list[TeamRoleOut]
    has_experience: bool | None
    working_preferences: str | None
    slots: list[int]
    is_complete: bool

    @field_validator("saved_at")
    @classmethod
    def in_utc(cls, value: datetime | None) -> datetime | None:
        """Contract: ISO-8601 in UTC (D18), whatever time zone the database answers in."""
        return value.astimezone(UTC) if value is not None else None
