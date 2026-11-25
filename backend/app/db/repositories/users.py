"""UserRepo: accounts, one-time tokens and linking class-list entries (REQ-1 – 7, REQ-32).

Plain functions that take a Session. They never commit: get_db commits once per request.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import AuthToken, ClassListEntry, User


# ------------------------------------------------------------------ users
def get_by_id(session: Session, user_id: uuid.UUID) -> User | None:
    return session.get(User, user_id)


def get_by_email(session: Session, email: str) -> User | None:
    # users.email is citext, so this comparison ignores case (REQ-4).
    return session.scalars(select(User).where(User.email == email)).one_or_none()


def create_pending(
    session: Session,
    *,
    email: str,
    password_hash: str,
    full_name: str,
    role: str,
    language: str = "en",
) -> User | None:
    """Insert a pending account. Returns None if the email is already registered (REQ-4),
    also when two registrations race; the caller then raises EMAIL_ALREADY_REGISTERED."""
    user = User(
        email=email,
        password_hash=password_hash,
        full_name=full_name,
        role=role,
        status="pending",
        language=language,
    )
    savepoint = session.begin_nested()
    session.add(user)
    try:
        savepoint.commit()  # flushes the INSERT inside the savepoint
    except IntegrityError as exc:
        savepoint.rollback()
        if "uq_users_email" in str(exc.orig):
            return None
        raise
    return user


def activate(session: Session, user: User) -> None:
    user.status = "active"
    session.flush()


def set_password_hash(session: Session, user: User, password_hash: str) -> None:
    user.password_hash = password_hash
    session.flush()


def set_language(session: Session, user: User, language: str) -> None:
    user.language = language
    session.flush()


# ------------------------------------------------------- one-time tokens
def create_token(
    session: Session, *, user_id: uuid.UUID, purpose: str, token_hash: str, expires_at: datetime
) -> AuthToken:
    """Store a verify / reset token. Only its SHA-256 hex is stored (SEC-6)."""
    token = AuthToken(
        user_id=user_id, purpose=purpose, token_hash=token_hash, expires_at=expires_at
    )
    session.add(token)
    session.flush()
    return token


def get_usable_token(
    session: Session, *, token_hash: str, purpose: str, now: datetime
) -> AuthToken | None:
    """The token if it exists, has this purpose, is unused and not expired; locked FOR UPDATE
    so two clicks on the same link cannot both use it (single use)."""
    return session.scalars(
        select(AuthToken)
        .where(
            AuthToken.token_hash == token_hash,
            AuthToken.purpose == purpose,
            AuthToken.used_at.is_(None),
            AuthToken.expires_at > now,
        )
        .with_for_update()
    ).one_or_none()


def mark_token_used(session: Session, token: AuthToken, now: datetime) -> None:
    token.used_at = now
    session.flush()


def invalidate_tokens(session: Session, *, user_id: uuid.UUID, purpose: str, now: datetime) -> int:
    """Mark every unused token of this purpose as used, e.g. before sending a new link,
    so only the latest link works. Returns how many were invalidated."""
    result = session.execute(
        update(AuthToken)
        .where(
            AuthToken.user_id == user_id,
            AuthToken.purpose == purpose,
            AuthToken.used_at.is_(None),
        )
        .values(used_at=now)
    )
    return result.rowcount


# ------------------------------------------------- class-list linking (REQ-32)
def link_class_list_entries(session: Session, user: User) -> list[uuid.UUID]:
    """After verification: attach every class-list entry with this email to the account.
    Returns the project ids, so the caller can create added_to_project notifications."""
    rows = session.execute(
        update(ClassListEntry)
        .where(ClassListEntry.email == user.email, ClassListEntry.student_id.is_(None))
        .values(student_id=user.id)
        .returning(ClassListEntry.project_id)
    )
    return [row.project_id for row in rows]
