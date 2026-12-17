"""Business rules of the `auth` module (REQ-1 – 7). Owner: Yosr.

The services change the database and return what the router needs; they never send mail
or set cookies themselves. Every function returns an `Outgoing` email (or None) and the
router hands it to BackgroundTasks, so the mail leaves only after the commit.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy.orm import Session

from app.core import clock, security
from app.core.config import get_settings
from app.core.errors import AppError
from app.db.models import User
from app.db.repositories import users as user_repo
from app.modules.projects import service as projects


@dataclass(frozen=True)
class Outgoing:
    """An email to send after the commit."""

    to: str
    template: str
    params: dict[str, str]


# ------------------------------------------------------------------ REQ-2
def role_for_email(email: str) -> str | None:
    """'student' or 'instructor' from the exact domain after the last @, or None.

    The whole domain is compared, lower-cased: x@std.medipol.edu.tr is a student and
    never an instructor, x@evil-medipol.edu.tr and x@medipol.edu.tr.evil.com are neither.
    """
    _, at, domain = email.strip().rpartition("@")
    if not at:
        return None
    domain = domain.lower()
    s = get_settings()
    if domain == s.student_domain:
        return "student"
    if domain == s.instructor_domain:
        return "instructor"
    return None


# ------------------------------------------------------------- one-time links
def _new_link(session: Session, user: User, purpose: str) -> Outgoing:
    """Invalidate the user's older links of this purpose and create a new one (only the
    latest link works). Returns the email that carries it."""
    s = get_settings()
    now = clock.now()
    hours = s.verify_token_hours if purpose == "verify" else s.reset_token_hours
    user_repo.invalidate_tokens(session, user_id=user.id, purpose=purpose, now=now)
    token, token_hash = security.new_one_time_token()
    user_repo.create_token(
        session,
        user_id=user.id,
        purpose=purpose,
        token_hash=token_hash,
        expires_at=now + timedelta(hours=hours),
    )
    page = "verify" if purpose == "verify" else "reset-password"
    return Outgoing(
        to=user.email,
        template="verify_email" if purpose == "verify" else "reset_password",
        params={
            "name": user.full_name,
            "link": f"{s.app_base_url}/{page}?token={token}",
            "hours": str(hours),
        },
    )


def _use_token(session: Session, token: str, purpose: str) -> User:
    now = clock.now()
    row = user_repo.get_usable_token(
        session, token_hash=security.hash_token(token), purpose=purpose, now=now
    )
    if row is None:
        raise AppError("TOKEN_INVALID_OR_EXPIRED", 409)
    user_repo.mark_token_used(session, row, now)
    return user_repo.get_by_id(session, row.user_id)


# --------------------------------------------------------------- endpoints
def register(
    session: Session, *, full_name: str, email: str, password: str
) -> tuple[User, Outgoing]:
    """REQ-1, 2, 4: a pending account and its verification link."""
    role = role_for_email(email)
    if role is None:
        raise AppError("EMAIL_DOMAIN_NOT_ALLOWED", 422, fields={"email": "INVALID_EMAIL"})
    user = user_repo.create_pending(
        session,
        email=email.strip(),
        password_hash=security.hash_password(password),
        full_name=full_name,
        role=role,
    )
    if user is None:
        raise AppError("EMAIL_ALREADY_REGISTERED", 409)
    return user, _new_link(session, user, "verify")


def verify(session: Session, token: str) -> User:
    """REQ-3: activate the account, then link class-list entries (REQ-32)."""
    user = _use_token(session, token, "verify")
    if user.status != "active":
        user_repo.activate(session, user)
    user_repo.invalidate_tokens(session, user_id=user.id, purpose="verify", now=clock.now())
    _link_class_list(session, user)
    return user


def resend_verification(session: Session, email: str) -> Outgoing | None:
    """REQ-3. Same answer either way; a link only goes to a pending account."""
    user = user_repo.get_by_email(session, email.strip())
    if user is None or user.status != "pending":
        return None
    return _new_link(session, user, "verify")


def login(session: Session, *, email: str, password: str) -> User:
    """REQ-1, REQ-6. Unknown email and wrong password give the same error and take the
    same time. ACCOUNT_NOT_VERIFIED only after a correct password, so it reveals nothing."""
    user = user_repo.get_by_email(session, email.strip())
    stored = user.password_hash if user is not None else security.DUMMY_PASSWORD_HASH
    if not security.verify_password(password, stored) or user is None:
        raise AppError("INVALID_CREDENTIALS", 401)
    if user.status != "active":
        raise AppError("ACCOUNT_NOT_VERIFIED", 403)
    return user


def forgot_password(session: Session, email: str) -> Outgoing | None:
    """REQ-5. Same answer either way; a link only goes to an existing account."""
    user = user_repo.get_by_email(session, email.strip())
    if user is None:
        return None
    return _new_link(session, user, "reset")


def reset_password(session: Session, *, token: str, password: str) -> Outgoing:
    """REQ-5. One use; every other reset link of the account stops working, and every
    session opened with the old password ends (core/security.py). Returns the notice that
    the password changed, so the owner hears about a reset they did not ask for."""
    user = _use_token(session, token, "reset")
    user_repo.set_password_hash(session, user, security.hash_password(password))
    user_repo.invalidate_tokens(session, user_id=user.id, purpose="reset", now=clock.now())
    return Outgoing(
        to=user.email,
        template="password_changed",
        params={
            "name": user.full_name,
            "link": f"{get_settings().app_base_url}/forgot-password",
        },
    )


def update_me(session: Session, user: User, *, language: str | None) -> User:
    """USE-1: interface language."""
    if language is not None and language != user.language:
        user_repo.set_language(session, user, language)
    return user


# ------------------------------------------------------------------ REQ-32
def _link_class_list(session: Session, user: User) -> None:
    """Decision D11: the verify step calls Sara's projects.service.link_new_account(session,
    user), which links the class-list entries and creates the added_to_project
    notifications. Until her function is merged, link the entries here without
    notifications, so a new student still sees their projects (REQ-32)."""
    link_new_account = getattr(projects, "link_new_account", None)
    if link_new_account is not None:
        link_new_account(session, user)
    else:
        user_repo.link_class_list_entries(session, user)
