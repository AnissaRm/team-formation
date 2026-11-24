"""Business rules of the `notifications` module (REQ-7). Owner: Liwa."""

from typing import Any
from uuid import UUID

from pydantic import TypeAdapter
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import not_found
from app.db.repositories import notifications as repository
from app.modules.notifications.schemas import (
    NotificationList,
    NotificationPayload,
    NotificationResponse,
    NotificationType,
)

_notification_type = TypeAdapter(NotificationType)


def notify(
    db: Session,
    user_id: UUID,
    notification_type: NotificationType,
    *,
    payload: dict[str, Any],
    project_id: UUID | None = None,
) -> NotificationResponse:
    """Create an in-app message in the caller's transaction; never commit or email.

    The calling operation owns authorization and idempotency. Call only once per
    event/recipient, after checking any repeated-command/idempotency key.
    Invalid internal payloads raise ValueError before any database write.
    """
    kind = _notification_type.validate_python(notification_type)
    data = NotificationPayload.model_validate(payload)
    required = None
    if kind.startswith("request_"):
        required = "other_student_name"
    elif kind == "lock_date_changed":
        required = "new_lock_at"
    elif kind in ("teams_published", "team_changed"):
        required = "team_number"
    if required is not None and getattr(data, required) is None:
        raise ValueError(f"{kind} requires {required}")
    row = repository.create(
        db,
        user_id=user_id,
        notification_type=kind,
        project_id=project_id,
        payload=data.model_dump(mode="json", by_alias=True),
        created_at=clock.now(),
    )
    return NotificationResponse.model_validate(row)


def list_notifications(db: Session, user_id: UUID) -> NotificationList:
    items = [
        NotificationResponse.model_validate(row) for row in repository.list_for_user(db, user_id)
    ]
    return NotificationList(unread_count=sum(item.read_at is None for item in items), items=items)


def mark_read(db: Session, user_id: UUID, notification_id: UUID) -> None:
    if not repository.mark_read(db, user_id, notification_id, clock.now()):
        raise not_found()


def mark_all_read(db: Session, user_id: UUID) -> None:
    repository.mark_all_read(db, user_id, clock.now())
