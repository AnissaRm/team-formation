"""LockRepo: the database side of the lock job and project snapshots (REQ-12, REQ-26).

Owner: Yosr. Caller: app/modules/profiles/lock_job.py (ensure_locked, the scheduler and
snapshot_for_new_entry). Plain functions that take a Session; they never commit.

Rules kept here
- A snapshot points to the latest profile version saved strictly before the lock date
  (REQ-12). An entry without an account, or whose student never saved a profile before
  the lock date, gets a snapshot with no version and is_complete = false (REQ-45).
- Each entry has at most one snapshot (entry_id is the primary key). Inserts use
  ON CONFLICT DO NOTHING, so running the lock twice never changes a snapshot.
- A student added after the lock gets a snapshot of their live profile at that moment,
  taken_at = the time they were added.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import Boolean, cast, func, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models import (
    ClassListEntry,
    Notification,
    Profile,
    ProfileSnapshot,
    ProfileVersion,
    Project,
    User,
)


# ------------------------------------------------------------------- reads
def due_project_ids(session: Session, now: datetime) -> list[uuid.UUID]:
    """Projects whose lock date has passed and that are not locked yet, oldest lock date
    first (uses the partial index ix_projects_lock_at_unlocked)."""
    return list(
        session.scalars(
            select(Project.id)
            .where(Project.locked_at.is_(None), Project.lock_at <= now)
            .order_by(Project.lock_at, Project.id)
        )
    )


def get_for_update(session: Session, project_id: uuid.UUID) -> Project | None:
    """The project row locked FOR UPDATE, re-read from the database (populate_existing), so
    locked_at is current even if this session loaded the project earlier."""
    return session.scalars(
        select(Project)
        .where(Project.id == project_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()


def get_snapshot(session: Session, entry_id: uuid.UUID) -> ProfileSnapshot | None:
    return session.get(ProfileSnapshot, entry_id)


def full_names(session: Session, user_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = set(user_ids)
    if not ids:
        return {}
    return dict(session.execute(select(User.id, User.full_name).where(User.id.in_(ids))).all())


# ------------------------------------------------------------------- writes
def snapshot_class_list(session: Session, project_id: uuid.UUID, lock_at: datetime) -> int:
    """One snapshot per class-list entry of the project, taken at `lock_at` (REQ-12).

    One INSERT ... SELECT whatever the class size. Entries that already have a snapshot
    are skipped. Returns the number of snapshots created."""
    latest = (
        select(ProfileVersion.id, ProfileVersion.is_complete)
        .join(Profile, Profile.id == ProfileVersion.profile_id)
        .where(Profile.student_id == ClassListEntry.student_id, ProfileVersion.saved_at < lock_at)
        .order_by(ProfileVersion.saved_at.desc(), ProfileVersion.version_no.desc())
        .limit(1)
        .correlate(ClassListEntry)
        .lateral("latest")
    )
    rows = (
        select(
            ClassListEntry.id,
            latest.c.id,
            literal(lock_at, ProfileSnapshot.taken_at.type),
            func.coalesce(latest.c.is_complete, cast(literal(False), Boolean)),
        )
        .select_from(ClassListEntry)
        .outerjoin(latest, literal(True))
        .where(ClassListEntry.project_id == project_id)
    )
    created = session.scalars(
        insert(ProfileSnapshot)
        .from_select(["entry_id", "profile_version_id", "taken_at", "is_complete"], rows)
        .on_conflict_do_nothing(index_elements=["entry_id"])
        .returning(ProfileSnapshot.entry_id)
    ).all()
    return len(created)


def snapshot_entry(session: Session, entry: ClassListEntry, taken_at: datetime) -> ProfileSnapshot:
    """Snapshot of one entry: the student's live profile (current version) at `taken_at`.

    No account or no saved profile -> no version, is_complete = false. If the entry
    already has a snapshot it is returned unchanged."""
    version = None
    if entry.student_id is not None:
        version = session.scalars(
            select(ProfileVersion)
            .join(Profile, Profile.current_version_id == ProfileVersion.id)
            .where(Profile.student_id == entry.student_id)
        ).one_or_none()
    session.execute(
        insert(ProfileSnapshot)
        .values(
            entry_id=entry.id,
            profile_version_id=version.id if version is not None else None,
            taken_at=taken_at,
            is_complete=bool(version is not None and version.is_complete),
        )
        .on_conflict_do_nothing(index_elements=["entry_id"])
    )
    snapshot = session.get(ProfileSnapshot, entry.id, populate_existing=True)
    assert snapshot is not None
    return snapshot


def mark_locked(session: Session, project: Project, now: datetime) -> None:
    project.locked_at = now
    session.flush()


def add_notifications(
    session: Session,
    rows: Iterable[tuple[uuid.UUID, str, uuid.UUID, dict]],
    now: datetime,
) -> int:
    """Insert in-app notifications (user_id, type, project_id, payload) in one statement.
    The payload follows contract section 8 (camelCase keys)."""
    values = [
        {"user_id": u, "type": t, "project_id": p, "payload": payload, "created_at": now}
        for u, t, p, payload in rows
    ]
    if not values:
        return 0
    session.execute(insert(Notification).values(values))
    return len(values)
