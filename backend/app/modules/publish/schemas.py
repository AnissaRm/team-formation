"""Pydantic request and response models of the `publish` module. Owner: Sara.

Field names follow docs/api/openapi.yaml: PublicationCheck, BlockingProblem, Warning,
PublishRequest, PublishResult (REQ-63 - 66). Teams and the summary use the generation
module's models, the same JSON as GET /projects/{id}/teams.
"""

from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field, field_validator

from app.modules.generation.schemas import ConfigurationSummaryOut, TeamOut
from app.modules.projects.schemas import CamelModel, ProjectState


class BlockingProblem(CamelModel):
    """REQ-63: a reason publication is blocked, with the student concerned."""

    kind: Literal["unplaced", "in_two_teams", "not_on_class_list"]
    entry_id: UUID
    email: str
    full_name: str | None


class Warning(CamelModel):  # noqa: A001  (the contract's name)
    """REQ-64: one team criterion (or the team size) that is not met. teamId/teamNumber are
    null only for a warning about the whole configuration (none yet)."""

    team_id: UUID | None
    team_number: int | None
    kind: Literal["size", "required_skill", "experience", "preferred_roles", "shared_hours"]
    params: dict[str, Any]


class PublicationCheck(CamelModel):
    revision: int
    can_publish: bool
    blocking: list[BlockingProblem]
    warnings: list[Warning]
    teams: list[TeamOut]
    summary: ConfigurationSummaryOut


class PublishRequest(CamelModel):
    base_revision: int = Field(ge=1)
    acknowledge_warnings: bool = False


class PublishResult(CamelModel):
    """D32: notificationFailed is true when the teams are published but the
    teams_published notifications could not be created (flow 8a)."""

    project_id: UUID
    state: ProjectState
    published_at: datetime
    notification_failed: bool

    @field_validator("published_at")
    @classmethod
    def in_utc(cls, value: datetime) -> datetime:
        """Contract: ISO-8601 in UTC (D18), whatever time zone the database answers in."""
        return value.astimezone(UTC)
