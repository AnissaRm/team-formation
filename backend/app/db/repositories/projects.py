"""ProjectRepo: the reads the access-control dependencies need now. The rest
(get_for_update, create, settings changes) follows with the project repositories."""

from __future__ import annotations

import uuid

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.db.models import ClassListEntry, Project


def get_by_id(session: Session, project_id: uuid.UUID) -> Project | None:
    return session.get(Project, project_id)


def is_on_class_list(session: Session, project_id: uuid.UUID, email: str) -> bool:
    """True if `email` is on the project's class list (citext: case-insensitive)."""
    return session.scalar(
        select(
            exists().where(ClassListEntry.project_id == project_id, ClassListEntry.email == email)
        )
    )
