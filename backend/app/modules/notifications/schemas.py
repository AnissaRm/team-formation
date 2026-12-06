"""Pydantic request and response models of the `notifications` module. Owner: Liwa."""

from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, field_validator, model_serializer
from pydantic.alias_generators import to_camel

NotificationType = Literal[
    "added_to_project",
    "lock_date_changed",
    "request_received",
    "request_accepted",
    "request_declined",
    "request_cancelled",
    "request_expired",
    "request_withdrawn",
    "teams_published",
    "team_changed",
]


class NotificationPayload(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    project_title: str
    other_student_name: str | None = None
    new_lock_at: AwareDatetime | None = None
    team_number: int | None = None

    @field_validator("new_lock_at")
    @classmethod
    def utc_lock_date(cls, value: datetime | None) -> datetime | None:
        return value.astimezone(UTC) if value is not None else None

    @model_serializer(mode="wrap")
    def omit_unused_fields(self, handler):
        # Optional payload fields are absent, not null, in the API contract.
        return {key: value for key, value in handler(self).items() if value is not None}


class NotificationResponse(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)

    id: UUID
    type: NotificationType
    project_id: UUID | None
    payload: NotificationPayload
    created_at: AwareDatetime
    read_at: AwareDatetime | None

    @field_validator("created_at", "read_at")
    @classmethod
    def utc_timestamp(cls, value: datetime | None) -> datetime | None:
        return value.astimezone(UTC) if value is not None else None


class NotificationList(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    unread_count: int
    items: list[NotificationResponse]


class TeamNotificationOutcome(BaseModel):
    """D32 fields included in successful SaveChangeResult and PublishResult responses."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    notification_failed: bool
