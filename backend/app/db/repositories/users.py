"""UserRepo: the reads core/ needs now. The full repository (create, activate,
password change) follows on Sun 22 Nov with the auth module."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import User


def get_by_id(session: Session, user_id: uuid.UUID) -> User | None:
    return session.get(User, user_id)


def get_by_email(session: Session, email: str) -> User | None:
    # users.email is citext, so this comparison ignores case (REQ-4).
    return session.scalars(select(User).where(User.email == email)).one_or_none()
