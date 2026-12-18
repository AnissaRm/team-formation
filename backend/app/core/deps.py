"""Auth dependencies every endpoint starts with (Back-End tab, "Rules for all four").

    @router.get("/projects/{project_id}/class-list")
    def class_list(
        project: Annotated[Project, Depends(project_for_instructor)], db: DB
    ): ...

SEC-2 order: session first (401), then role (403), then ownership or membership (404,
so a user who may not know the project exists learns nothing).
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import forbidden, not_authenticated, not_found
from app.core.security import read_session, session_matches_password
from app.db.models import Project, User
from app.db.repositories import projects as project_repo
from app.db.repositories import users as user_repo
from app.db.session import get_db

DB = Annotated[Session, Depends(get_db)]


def current_user(request: Request, db: DB) -> User:
    """The logged-in, verified user, or 401 NOT_AUTHENTICATED. A session opened before the
    user's password changed (reset) is no longer valid."""
    session = read_session(request.cookies.get(get_settings().session_cookie_name))
    user = user_repo.get_by_id(db, session[0]) if session else None
    if (
        user is None
        or user.status != "active"
        or not session_matches_password(session[1], user.password_hash)
    ):
        raise not_authenticated()
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_student(user: CurrentUser) -> User:
    if user.role != "student":
        raise forbidden()
    return user


def require_instructor(user: CurrentUser) -> User:
    if user.role != "instructor":
        raise forbidden()
    return user


Student = Annotated[User, Depends(require_student)]
Instructor = Annotated[User, Depends(require_instructor)]


def project_for_instructor(project_id: uuid.UUID, user: Instructor, db: DB) -> Project:
    """The project if the caller is the instructor who owns it; otherwise 404."""
    project = project_repo.get_by_id(db, project_id)
    if project is None or project.instructor_id != user.id:
        raise not_found()
    return project


def project_for_student(project_id: uuid.UUID, user: Student, db: DB) -> Project:
    """The project if the caller's email is on its class list; otherwise 404."""
    project = project_repo.get_by_id(db, project_id)
    if project is None or not project_repo.is_on_class_list(db, project_id, user.email):
        raise not_found()
    return project


def project_for_member(project_id: uuid.UUID, user: CurrentUser, db: DB) -> Project:
    """For endpoints open to both (e.g. GET /projects/{id}): owner instructor or listed student."""
    project = project_repo.get_by_id(db, project_id)
    if project is None:
        raise not_found()
    if user.role == "instructor" and project.instructor_id == user.id:
        return project
    if user.role == "student" and project_repo.is_on_class_list(db, project_id, user.email):
        return project
    raise not_found()
