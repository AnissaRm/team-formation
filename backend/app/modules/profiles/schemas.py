"""Pydantic request and response models of the `profiles` module. Owner: Yosr.

ProfileInput accepts empty or missing lists and a missing hasExperience on purpose: the
service then names every missing part at once with REQUIRED (REQ-11), so My Profile can
mark all of them after one save.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, WrapSerializer
from pydantic.alias_generators import to_camel

Level = Literal["beginner", "intermediate", "advanced"]

# Always answer in UTC ("...Z"), whatever time zone the database session uses (a local
# PostgreSQL on a +03:00 machine returns +03:00 timestamps).
UtcDatetime = Annotated[
    datetime, WrapSerializer(lambda v, handler: handler(v.astimezone(UTC) if v else v))
]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class SkillLevelInput(CamelModel):
    skill_id: uuid.UUID
    level: Level


class ProfileInput(CamelModel):
    skills: list[SkillLevelInput] = []
    role_ids: list[uuid.UUID] = []
    has_experience: bool | None = None
    working_preferences: str | None = Field(default=None, max_length=1000)
    slots: list[int] = []


class SkillLevel(CamelModel):
    skill_id: uuid.UUID
    name: str
    level: Level


class TeamRole(CamelModel):
    id: uuid.UUID
    name: str


class Profile(CamelModel):
    skills: list[SkillLevel] = []
    roles: list[TeamRole] = []
    has_experience: bool | None = None
    working_preferences: str | None = None
    slots: list[int] = []
    is_complete: bool = False
    version_no: int | None = None
    saved_at: UtcDatetime | None = None


class ProjectSnapshotInfo(CamelModel):
    project_id: uuid.UUID
    project_title: str
    lock_at: UtcDatetime
    locked: bool
    snapshot_saved_at: UtcDatetime | None
