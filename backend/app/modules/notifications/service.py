"""Business rules of the `notifications` module (REQ-7). Owner: Liwa."""

import logging
from collections.abc import Mapping
from typing import Any, Literal
from uuid import UUID

from pydantic import TypeAdapter
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import not_found
from app.db.repositories import notifications as repository
from app.db.session import get_sessionmaker
from app.modules.notifications.schemas import (
    NotificationList,
    NotificationPayload,
    NotificationResponse,
    NotificationType,
    TeamNotificationOutcome,
)

_notification_type = TypeAdapter(NotificationType)
_log = logging.getLogger(__name__)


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
    if notification_type in ("teams_published", "team_changed"):
        raise ValueError("Use commit_and_notify_teams for this event (D32)")
    kind = _notification_type.validate_python(notification_type)
    data = NotificationPayload.model_validate(payload)
    required = None
    if kind.startswith("request_"):
        required = "other_student_name"
    elif kind == "lock_date_changed":
        required = "new_lock_at"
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


def commit_and_notify_teams(
    db: Session,
    notification_type: Literal["team_changed", "teams_published"],
    *,
    project_id: UUID,
    project_title: str,
    recipients: Mapping[UUID, int],
) -> TeamNotificationOutcome:
    """Commit the assignment first, then create the entire in-app batch (D32).

    recipients maps each affected account to its team number. Only a fresh
    successful command calls this helper. A failed assignment commit propagates.
    """
    if notification_type not in ("team_changed", "teams_published"):
        raise ValueError("Only team_changed and teams_published use post-commit delivery")
    db.commit()
    if recipients:
        try:
            with get_sessionmaker().begin() as notifications_db:
                write_team_notifications(
                    notifications_db, notification_type, project_id, project_title, recipients
                )
        except Exception:
            _log.exception(
                "Could not create %s notifications for project %s", notification_type, project_id
            )
            return TeamNotificationOutcome(notification_failed=True)
    return TeamNotificationOutcome(notification_failed=False)


def write_team_notifications(
    db: Session,
    kind: Literal["team_changed", "teams_published"],
    project_id: UUID,
    project_title: str,
    recipients: Mapping[UUID, int],
) -> None:
    """Write a D32 batch in the caller's post-commit transaction."""
    for user_id, team_number in recipients.items():
        payload = NotificationPayload(project_title=project_title, team_number=team_number)
        if payload.team_number is None:
            raise ValueError("A team notification requires teamNumber")
        repository.create(
            db,
            user_id=user_id,
            notification_type=kind,
            project_id=project_id,
            payload=payload.model_dump(mode="json", by_alias=True),
            created_at=clock.now(),
        )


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
