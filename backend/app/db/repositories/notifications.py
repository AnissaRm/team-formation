"""Notification persistence; flush only, caller owns the transaction.

Added for the Nov 25 notification handoff; requires Yosr's repository review.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.db.models import Notification


def create(
    db: Session,
    *,
    user_id: UUID,
    notification_type: str,
    project_id: UUID | None,
    payload: dict[str, Any],
    created_at: datetime,
) -> Notification:
    notification = Notification(
        user_id=user_id,
        type=notification_type,
        project_id=project_id,
        payload=payload,
        created_at=created_at,
    )
    db.add(notification)
    db.flush()
    return notification


def list_for_user(db: Session, user_id: UUID) -> list[Notification]:
    return list(
        db.scalars(
            select(Notification)
            .where(Notification.user_id == user_id)
            .order_by(Notification.created_at.desc(), Notification.id.desc())
        )
    )


def mark_read(db: Session, user_id: UUID, notification_id: UUID, read_at: datetime) -> bool:
    owned = (Notification.id == notification_id, Notification.user_id == user_id)
    updated = db.scalar(
        update(Notification)
        .where(*owned, Notification.read_at.is_(None))
        .values(read_at=read_at)
        .returning(Notification.id)
    )
    # An already-read notification succeeds without changing its first read time.
    return updated is not None or db.scalar(select(Notification.id).where(*owned)) is not None


def mark_all_read(db: Session, user_id: UUID, read_at: datetime) -> None:
    db.execute(
        update(Notification)
        .where(Notification.user_id == user_id, Notification.read_at.is_(None))
        .values(read_at=read_at)
    )
