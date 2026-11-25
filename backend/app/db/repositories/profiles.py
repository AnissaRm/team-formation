"""ProfileRepo: live profile, immutable versions and the snapshot view (REQ-8 – 13).

Validation (REQ-11, REQ-9, D3) is the profiles service's job; this module stores what
the service already accepted. Versions are never updated or deleted (a trigger in
migration 0001 enforces it).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import ClassListEntry, Profile, ProfileSnapshot, ProfileVersion, Project


@dataclass(frozen=True)
class ProfileData:
    """What a save stores. Levels are the contract strings beginner / intermediate / advanced."""

    skills: dict[uuid.UUID, str]  # skill_id -> level
    role_ids: frozenset[uuid.UUID]
    slots: frozenset[int]  # day * 24 + hour
    has_experience: bool
    working_preferences: str | None = None

    def to_columns(self) -> dict[str, Any]:
        """Canonical JSON (sorted), so equal content always compares equal (REL-2)."""
        prefs = (self.working_preferences or "").strip() or None
        return {
            "skills": [
                {"skillId": str(k), "level": self.skills[k]} for k in sorted(self.skills, key=str)
            ],
            "role_ids": sorted(str(r) for r in self.role_ids),
            "slots": sorted(self.slots),
            "has_experience": self.has_experience,
            "working_preferences": prefs,
        }


@dataclass(frozen=True)
class ProjectSnapshotInfo:
    """One row of GET /profile/project-snapshots (REQ-13)."""

    project_id: uuid.UUID
    title: str
    lock_at: datetime
    locked: bool
    version_saved_at: datetime | None  # None if locked without a version, or not locked yet


def _same_content(version: ProfileVersion, cols: dict[str, Any]) -> bool:
    return all(getattr(version, name) == value for name, value in cols.items())


# ------------------------------------------------------------------- reads
def get_by_student(session: Session, student_id: uuid.UUID) -> Profile | None:
    return session.scalars(select(Profile).where(Profile.student_id == student_id)).one_or_none()


def get_current_version(session: Session, student_id: uuid.UUID) -> ProfileVersion | None:
    """The live profile content (GET /profile); None if the student never saved one."""
    return session.scalars(
        select(ProfileVersion)
        .join(Profile, Profile.current_version_id == ProfileVersion.id)
        .where(Profile.student_id == student_id)
    ).one_or_none()


def latest_version_before(
    session: Session, student_id: uuid.UUID, before: datetime
) -> ProfileVersion | None:
    """The latest version saved strictly before `before` (REQ-12; used by the lock job)."""
    return session.scalars(
        select(ProfileVersion)
        .join(Profile, Profile.id == ProfileVersion.profile_id)
        .where(Profile.student_id == student_id, ProfileVersion.saved_at < before)
        .order_by(ProfileVersion.saved_at.desc(), ProfileVersion.version_no.desc())
        .limit(1)
    ).one_or_none()


def project_snapshots(session: Session, student_id: uuid.UUID) -> list[ProjectSnapshotInfo]:
    """For each project whose class list holds this student: which version it uses."""
    rows = session.execute(
        select(
            Project.id,
            Project.title,
            Project.lock_at,
            Project.locked_at,
            ProfileVersion.saved_at,
        )
        .join(ClassListEntry, ClassListEntry.project_id == Project.id)
        .outerjoin(ProfileSnapshot, ProfileSnapshot.entry_id == ClassListEntry.id)
        .outerjoin(ProfileVersion, ProfileVersion.id == ProfileSnapshot.profile_version_id)
        .where(ClassListEntry.student_id == student_id)
        .order_by(Project.lock_at)
    )
    return [
        ProjectSnapshotInfo(
            project_id=r[0],
            title=r[1],
            lock_at=r[2],
            locked=r[3] is not None,
            version_saved_at=r[4],
        )
        for r in rows
    ]


# ------------------------------------------------------------------- write
def save_version(
    session: Session, student_id: uuid.UUID, data: ProfileData, now: datetime
) -> tuple[ProfileVersion, bool]:
    """Store a valid profile. Returns (version, created).

    Creates the profile on the first save. If the content equals the current version,
    nothing is inserted and the current version is returned with created=False
    (REL-2, Manage Profile flow 7c). The profile row is locked FOR UPDATE, so two saves
    from two tabs get consecutive version numbers.
    """
    profile = session.scalars(
        select(Profile).where(Profile.student_id == student_id).with_for_update()
    ).one_or_none()
    if profile is None:
        profile = Profile(student_id=student_id, updated_at=now)
        session.add(profile)
        session.flush()

    cols = data.to_columns()
    if profile.current_version_id is not None:
        current = session.get(ProfileVersion, profile.current_version_id)
        if current is not None and _same_content(current, cols):
            return current, False

    last_no = session.scalar(
        select(func.coalesce(func.max(ProfileVersion.version_no), 0)).where(
            ProfileVersion.profile_id == profile.id
        )
    )
    version = ProfileVersion(
        profile_id=profile.id,
        version_no=last_no + 1,
        saved_at=now,
        is_complete=True,  # REQ-11: the service only saves complete profiles
        **cols,
    )
    session.add(version)
    session.flush()
    profile.current_version_id = version.id
    profile.updated_at = now
    session.flush()
    return version, True
