"""Pydantic request and response models of the `catalog` module. Owner: Sara.

Field names follow docs/api/openapi.yaml exactly: Skill, TeamRole, NameRequest.
"""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class NameRequest(BaseModel):
    """Body of POST /skills and POST /team-roles (REQ-34)."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)


class Skill(BaseModel):
    """One entry of the shared skill list (REQ-9)."""

    id: UUID
    name: str


class TeamRole(BaseModel):
    """One entry of the shared team-role list (REQ-9)."""

    id: UUID
    name: str
