"""Business rules of the `profiles` module (REQ-8 – 13). Owner: Yosr.

PUT /profile (REQ-8 – 11): a save is complete or it is refused. Invalid or incomplete
input -> 422 VALIDATION_ERROR with error.fields naming every problem, and nothing is
saved. A valid save creates a new immutable version, unless the content equals the
current version (REL-2, Manage Profile flow 7c).
"""

from __future__ import annotations

import uuid
from collections import Counter

from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError
from app.db.models import ProfileVersion, User
from app.db.repositories import catalog
from app.db.repositories import profiles as profile_repo
from app.domain.types import GRID_SLOTS
from app.modules.profiles.schemas import (
    Profile,
    ProfileInput,
    ProjectSnapshotInfo,
    SkillLevel,
    TeamRole,
)


def _problem_with_ids(ids: list[uuid.UUID], known: set[uuid.UUID]) -> str | None:
    if not ids:
        return "REQUIRED"
    if any(n > 1 for n in Counter(ids).values()):
        return "DUPLICATE"
    if set(ids) - known:
        return "NOT_IN_LIST"  # REQ-9: only entries of the shared lists
    return None


def validate(session: Session, data: ProfileInput) -> dict[str, str]:
    """Field name (as in the contract) -> problem code. Empty when the input is valid."""
    problems: dict[str, str] = {}
    skill_ids = [s.skill_id for s in data.skills]
    role_ids = list(data.role_ids)

    skill_problem = _problem_with_ids(skill_ids, catalog.existing_skill_ids(session, skill_ids))
    if skill_problem:
        problems["skills"] = skill_problem
    role_problem = _problem_with_ids(role_ids, catalog.existing_role_ids(session, role_ids))
    if role_problem:
        problems["roleIds"] = role_problem
    if data.has_experience is None:
        problems["hasExperience"] = "REQUIRED"
    if not data.slots:
        problems["slots"] = "REQUIRED"
    elif len(set(data.slots)) != len(data.slots):
        problems["slots"] = "DUPLICATE"
    elif not set(data.slots) <= GRID_SLOTS:
        problems["slots"] = "OUT_OF_RANGE"  # D3: Monday-Sunday, 08:00-22:00
    return problems


def save(session: Session, student: User, data: ProfileInput) -> Profile:
    problems = validate(session, data)
    if problems:
        raise AppError("VALIDATION_ERROR", 422, fields=problems)
    version, _created = profile_repo.save_version(
        session,
        student.id,
        profile_repo.ProfileData(
            skills={s.skill_id: s.level for s in data.skills},
            role_ids=frozenset(data.role_ids),
            slots=frozenset(data.slots),
            has_experience=data.has_experience,
            working_preferences=data.working_preferences,
        ),
        clock.now(),
    )
    return _to_profile(session, version)


def get(session: Session, student: User) -> Profile:
    version = profile_repo.get_current_version(session, student.id)
    return _to_profile(session, version) if version is not None else Profile()


def project_snapshots(session: Session, student: User) -> list[ProjectSnapshotInfo]:
    """REQ-13: locked -> the saved time of the version the project uses (null if none);
    not locked yet -> null, the project will use the latest save before the lock."""
    return [
        ProjectSnapshotInfo(
            project_id=row.project_id,
            project_title=row.title,
            lock_at=row.lock_at,
            locked=row.locked,
            snapshot_saved_at=row.version_saved_at if row.locked else None,
        )
        for row in profile_repo.project_snapshots(session, student.id)
    ]


def _to_profile(session: Session, version: ProfileVersion) -> Profile:
    skill_levels = {uuid.UUID(s["skillId"]): s["level"] for s in version.skills}
    role_ids = [uuid.UUID(r) for r in version.role_ids]
    skills = catalog.skills_by_ids(session, skill_levels)
    roles = catalog.roles_by_ids(session, role_ids)
    return Profile(
        skills=sorted(
            (
                SkillLevel(skill_id=i, name=skills[i].name, level=level)
                for i, level in skill_levels.items()
                if i in skills
            ),
            key=lambda s: s.name.lower(),
        ),
        roles=sorted(
            (TeamRole(id=i, name=roles[i].name) for i in role_ids if i in roles),
            key=lambda r: r.name.lower(),
        ),
        has_experience=version.has_experience,
        working_preferences=version.working_preferences,
        slots=sorted(version.slots),
        is_complete=version.is_complete,
        version_no=version.version_no,
        saved_at=version.saved_at,
    )
