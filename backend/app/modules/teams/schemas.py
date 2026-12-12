"""Pydantic request and response models of the `teams` module. Owner: Liwa."""

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.modules.generation.schemas import ConfigurationOut, TeamMemberOut, TeamOut
from app.modules.profiles.schemas import SkillLevel, TeamRole, UtcDatetime


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Move(CamelModel):
    type: Literal["move"]
    entry_id: UUID
    to_team_id: UUID


class Place(CamelModel):
    type: Literal["place"]
    entry_id: UUID
    to_team_id: UUID


class Swap(CamelModel):
    type: Literal["swap"]
    entry_id_a: UUID
    entry_id_b: UUID


Operation = Annotated[Move | Place | Swap, Field(discriminator="type")]


class PreviewRequest(CamelModel):
    operation: Operation
    base_revision: int = Field(ge=1)


class SaveChangeRequest(PreviewRequest):
    acknowledge_warnings: bool = False


class Warning(CamelModel):
    team_id: UUID
    team_number: int
    kind: Literal["size", "required_skill", "experience", "preferred_roles", "shared_hours"]
    params: dict[str, Any]


class ChangePreview(CamelModel):
    base_revision: int
    changed_teams: list[TeamOut]
    warnings: list[Warning]
    unplaced_entries: list[TeamMemberOut]


class SaveChangeResult(ConfigurationOut):
    notification_failed: bool


class Teammate(CamelModel):
    student_id: UUID | None
    full_name: str | None
    email: str
    skills: list[SkillLevel]
    roles: list[TeamRole]
    is_me: bool


class MyTeam(CamelModel):
    published: bool
    team_number: int | None = None
    members: list[Teammate] = Field(default_factory=list)
    shared_hours: int | None = None
    shared_slots: list[int] = Field(default_factory=list)
    published_at: UtcDatetime | None = None
