"""Pydantic request and response models of the `requests` module. Owner: Sara.

Field names follow docs/api/openapi.yaml exactly (camelCase in JSON, snake_case in Python):
StudentCard, Recommendation(s), SendRequest, TeammateRequest, MyRequests (REQ-14 - 25).
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from app.modules.projects.schemas import CamelModel, FindTeammatesState, Level

RequestStatus = Literal["pending", "accepted", "declined", "cancelled", "expired", "withdrawn"]
SendBlockedReason = Literal[
    "LINK_LIMIT_SELF", "REQUEST_RESEND_NOT_ALLOWED", "REQUEST_ALREADY_EXISTS"
]


class SkillLevel(CamelModel):
    skill_id: UUID
    name: str
    level: Level


class TeamRoleOut(CamelModel):
    """openapi: TeamRole."""

    id: UUID
    name: str


class StudentCard(CamelModel):
    """openapi: StudentCard. The only data one student may see about another (SEC-3):
    never experience, email or link count."""

    student_id: UUID
    full_name: str
    skills: list[SkillLevel]
    roles: list[TeamRoleOut]
    shared_hours: int
    shared_slots: list[int]


class Recommendation(StudentCard):
    """openapi: Recommendation. canSendRequest reflects only my side and the pair (REQ-20)."""

    request_status: RequestStatus | None
    can_send_request: bool
    send_blocked_reason: SendBlockedReason | None


class Recommendations(CamelModel):
    """openapi: Recommendations. Ranked best first (REQ-16); the score is never returned."""

    links_used: int
    max_links: int
    recommendations: list[Recommendation]


class SendRequest(CamelModel):
    """openapi: SendRequest (REQ-18)."""

    receiver_id: UUID


class TeammateRequestOut(CamelModel):
    """openapi: TeammateRequest, seen from the student who asks."""

    id: UUID
    project_id: UUID
    status: RequestStatus
    direction: Literal["sent", "received"]
    other: StudentCard
    created_at: datetime
    answered_at: datetime | None


class MyRequests(CamelModel):
    """openapi: MyRequests (REQ-14, REQ-17)."""

    state: FindTeammatesState
    links_used: int
    max_links: int | None
    sent: list[TeammateRequestOut]
    received: list[TeammateRequestOut]
