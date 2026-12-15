"""Pydantic request and response models of the `evaluation` module. Owner: Liwa."""

from uuid import UUID

from app.modules.evaluation.service import ExplanationItem
from app.modules.generation.schemas import TeamEvaluationOut
from app.modules.profiles.schemas import CamelModel, SkillLevel, TeamRole


class ExplainedMember(CamelModel):
    entry_id: UUID
    full_name: str | None
    skills: list[SkillLevel]
    roles: list[TeamRole]
    has_experience: bool | None
    profile_incomplete: bool


class TeamExplanation(CamelModel):
    team_id: UUID
    team_number: int
    members: list[ExplainedMember]
    items: list[ExplanationItem]
    evaluation: TeamEvaluationOut
