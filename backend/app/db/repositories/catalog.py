"""CatalogRepo: the shared skill and team-role lists (REQ-9, REQ-34).

Names are matched ignoring case and extra spaces through the generated name_key column,
so "machine  LEARNING" finds "Machine Learning".
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models import Skill, TeamRole

Entry = Skill | TeamRole


def _name_key(name: str):
    # Same expression as the generated column in migration 0001.
    return func.lower(func.regexp_replace(func.btrim(name), r"\s+", " ", "g"))


def _list(session: Session, model: type[Entry]) -> list[Entry]:
    return list(session.scalars(select(model).order_by(model.name_key)))


def _find_or_create(session: Session, model: type[Entry], name: str) -> tuple[Entry, bool]:
    """(entry, created). Concurrent calls with the same name both get the one row."""
    clean = " ".join(name.split())
    new_id = session.scalar(
        insert(model)
        .values(name=clean)
        .on_conflict_do_nothing(index_elements=["name_key"])
        .returning(model.id)
    )
    if new_id is not None:
        return session.get(model, new_id), True
    existing = session.scalars(select(model).where(model.name_key == _name_key(clean))).one()
    return existing, False


def _existing_ids(session: Session, model: type[Entry], ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    ids = set(ids)
    if not ids:
        return set()
    return set(session.scalars(select(model.id).where(model.id.in_(ids))))


def _by_ids(
    session: Session, model: type[Entry], ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, Entry]:
    ids = set(ids)
    if not ids:
        return {}
    return {e.id: e for e in session.scalars(select(model).where(model.id.in_(ids)))}


# ------------------------------------------------------------------ skills
def list_skills(session: Session) -> list[Skill]:
    """GET /skills, alphabetical ignoring case."""
    return _list(session, Skill)


def find_or_create_skill(session: Session, name: str) -> tuple[Skill, bool]:
    """POST /skills (REQ-34): the existing skill if the name matches ignoring case."""
    return _find_or_create(session, Skill, name)


def existing_skill_ids(session: Session, ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    """Which of these ids are real skills (REQ-9 validation of a profile or project)."""
    return _existing_ids(session, Skill, ids)


def skills_by_ids(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, Skill]:
    return _by_ids(session, Skill, ids)


# -------------------------------------------------------------- team roles
def list_roles(session: Session) -> list[TeamRole]:
    """GET /team-roles, alphabetical ignoring case."""
    return _list(session, TeamRole)


def find_or_create_role(session: Session, name: str) -> tuple[TeamRole, bool]:
    """POST /team-roles (REQ-34)."""
    return _find_or_create(session, TeamRole, name)


def existing_role_ids(session: Session, ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    return _existing_ids(session, TeamRole, ids)


def roles_by_ids(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, TeamRole]:
    return _by_ids(session, TeamRole, ids)
