"""ProjectRepo: projects, their requirements and class lists (REQ-6, REQ-30 - 33, REQ-39).

Plain functions that take a Session. They never commit: get_db commits once per request.
Validation (REQ-31, REQ-36) is the projects service's job; these functions store and read
what the service already accepted. Written by Sara (decision of 26 Nov), reviewed by Yosr.
Settings changes, removing students and the lock job follow with their use cases.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import delete, exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models import (
    ClassListEntry,
    GenerationRun,
    Profile,
    ProfileSnapshot,
    ProfileVersion,
    Project,
    ProjectRoleReq,
    ProjectSkillReq,
    Skill,
    TeamConfiguration,
    TeamRole,
    User,
)


# ------------------------------------------------------------------ value types
@dataclass(frozen=True)
class SkillReqData:
    skill_id: uuid.UUID
    min_level: str  # beginner / intermediate / advanced
    members_needed: int


@dataclass(frozen=True)
class RoleReqData:
    role_id: uuid.UUID
    members_needed: int


@dataclass(frozen=True)
class NewProject:
    """What POST /projects stores (REQ-30, 33, 35). Class-list emails are added separately."""

    title: str
    course_name: str
    description: str | None
    min_team_size: int
    max_team_size: int
    lock_at: datetime
    experience_required: bool = False
    min_shared_hours: int = 0
    requests_enabled: bool = False
    max_links: int | None = None
    skill_reqs: Sequence[SkillReqData] = field(default_factory=tuple)
    role_reqs: Sequence[RoleReqData] = field(default_factory=tuple)


@dataclass(frozen=True)
class SkillReqView:
    """One required skill with its name, for ProjectInstructorView.skillRequirements."""

    skill_id: uuid.UUID
    name: str
    min_level: str
    members_needed: int


@dataclass(frozen=True)
class RoleReqView:
    role_id: uuid.UUID
    name: str
    members_needed: int


@dataclass(frozen=True)
class StateFacts:
    """The stored facts the derived project state needs besides locked_at / published_at
    (contract section 7): an active generation run, and an existing draft."""

    run_active: bool
    has_draft: bool


@dataclass(frozen=True)
class ClassListRow:
    """One row of GET /projects/{id}/class-list (contract ClassListEntry)."""

    entry_id: uuid.UUID
    email: str
    full_name: str | None
    registered: bool
    profile_status: str  # complete / incomplete / none
    added_at: datetime


@dataclass(frozen=True)
class Counts:
    """ProjectCounts: students on the list, registered accounts, complete profiles."""

    students: int
    registered: int
    complete_profiles: int


# ------------------------------------------------------------------ reads
def get_by_id(session: Session, project_id: uuid.UUID) -> Project | None:
    return session.get(Project, project_id)


def is_on_class_list(session: Session, project_id: uuid.UUID, email: str) -> bool:
    """True if `email` is on the project's class list (citext: case-insensitive)."""
    return session.scalar(
        select(
            exists().where(ClassListEntry.project_id == project_id, ClassListEntry.email == email)
        )
    )


def skill_reqs(session: Session, project_id: uuid.UUID) -> list[SkillReqView]:
    """The project's required skills with their names, sorted by name ignoring case."""
    rows = session.execute(
        select(ProjectSkillReq, Skill.name)
        .join(Skill, Skill.id == ProjectSkillReq.skill_id)
        .where(ProjectSkillReq.project_id == project_id)
        .order_by(Skill.name_key)
    )
    return [SkillReqView(r.skill_id, name, r.min_level, r.members_needed) for r, name in rows]


def role_reqs(session: Session, project_id: uuid.UUID) -> list[RoleReqView]:
    """The project's preferred roles with their names, sorted by name ignoring case."""
    rows = session.execute(
        select(ProjectRoleReq, TeamRole.name)
        .join(TeamRole, TeamRole.id == ProjectRoleReq.team_role_id)
        .where(ProjectRoleReq.project_id == project_id)
        .order_by(TeamRole.name_key)
    )
    return [RoleReqView(r.team_role_id, name, r.members_needed) for r, name in rows]


def list_for_instructor(session: Session, instructor_id: uuid.UUID) -> list[tuple[Project, int]]:
    """GET /projects for an instructor: own projects, newest first, with the student count."""
    count = (
        select(func.count())
        .where(ClassListEntry.project_id == Project.id)
        .correlate(Project)
        .scalar_subquery()
    )
    rows = session.execute(
        select(Project, count)
        .where(Project.instructor_id == instructor_id)
        .order_by(Project.created_at.desc(), Project.id)
    )
    return [(p, n) for p, n in rows]


def list_for_student(session: Session, email: str) -> list[Project]:
    """GET /projects for a student: every project whose class list holds this email
    (REQ-6, REQ-32), the nearest lock date first. citext makes the match ignore case."""
    return list(
        session.scalars(
            select(Project)
            .join(ClassListEntry, ClassListEntry.project_id == Project.id)
            .where(ClassListEntry.email == email)
            .order_by(Project.lock_at, Project.id)
        )
    )


def state_facts(session: Session, project_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, StateFacts]:
    """For each project id: is a generation run active, and does a draft exist.

    One query per fact for a whole list, so GET /projects does not ask per project.
    """
    ids = set(project_ids)
    if not ids:
        return {}
    running = set(
        session.scalars(
            select(GenerationRun.project_id).where(
                GenerationRun.project_id.in_(ids), GenerationRun.status == "running"
            )
        )
    )
    drafted = set(
        session.scalars(
            select(TeamConfiguration.project_id).where(
                TeamConfiguration.project_id.in_(ids), TeamConfiguration.kind == "draft"
            )
        )
    )
    return {pid: StateFacts(run_active=pid in running, has_draft=pid in drafted) for pid in ids}


def snapshot_is_complete(session: Session, project_id: uuid.UUID, email: str) -> bool | None:
    """After the lock date: is the snapshot this project uses for this student complete?
    None if the student is not on the list or no snapshot exists yet."""
    return session.scalar(
        select(ProfileSnapshot.is_complete)
        .join(ClassListEntry, ClassListEntry.id == ProfileSnapshot.entry_id)
        .where(ClassListEntry.project_id == project_id, ClassListEntry.email == email)
    )


def _profile_status():
    """complete / incomplete / none for the entry's student, from the live profile."""
    current = (
        select(ProfileVersion.is_complete)
        .join(Profile, Profile.current_version_id == ProfileVersion.id)
        .where(Profile.student_id == ClassListEntry.student_id)
        .correlate(ClassListEntry)
        .scalar_subquery()
    )
    return current


def class_list(session: Session, project_id: uuid.UUID) -> list[ClassListRow]:
    """The class list in the order students were added (SEC-4: the instructor only).

    registered: the entry is linked to an account (set on add, or at verification, D11).
    profile_status: from the student's live profile; "none" if no account or no saved
    profile. (After the lock date the project uses snapshots; that view comes with the lock.)
    """
    complete = _profile_status().label("complete")
    rows = session.execute(
        select(ClassListEntry, User.full_name, complete)
        .outerjoin(User, User.id == ClassListEntry.student_id)
        .where(ClassListEntry.project_id == project_id)
        .order_by(ClassListEntry.added_at, ClassListEntry.email)
    )
    result = []
    for entry, full_name, is_complete in rows:
        if entry.student_id is None or is_complete is None:
            status = "none"
        else:
            status = "complete" if is_complete else "incomplete"
        result.append(
            ClassListRow(
                entry_id=entry.id,
                email=entry.email,
                full_name=full_name,
                registered=entry.student_id is not None,
                profile_status=status,
                added_at=entry.added_at,
            )
        )
    return result


def counts(session: Session, project_id: uuid.UUID) -> Counts:
    """ProjectCounts for the instructor view (same rules as class_list)."""
    rows = class_list(session, project_id)
    return Counts(
        students=len(rows),
        registered=sum(r.registered for r in rows),
        complete_profiles=sum(r.profile_status == "complete" for r in rows),
    )


# ------------------------------------------------------------------ writes
def create(session: Session, *, instructor_id: uuid.UUID, data: NewProject) -> Project:
    """Insert a project with its required skills and preferred roles (REQ-30, 33, 35)."""
    project = Project(
        instructor_id=instructor_id,
        title=data.title,
        course_name=data.course_name,
        description=data.description,
        min_team_size=data.min_team_size,
        max_team_size=data.max_team_size,
        experience_required=data.experience_required,
        min_shared_hours=data.min_shared_hours,
        requests_enabled=data.requests_enabled,
        max_links=data.max_links,
        lock_at=data.lock_at,
    )
    session.add(project)
    session.flush()
    for req in data.skill_reqs:
        session.add(
            ProjectSkillReq(
                project_id=project.id,
                skill_id=req.skill_id,
                min_level=req.min_level,
                members_needed=req.members_needed,
            )
        )
    for req in data.role_reqs:
        session.add(
            ProjectRoleReq(
                project_id=project.id, team_role_id=req.role_id, members_needed=req.members_needed
            )
        )
    session.flush()
    session.refresh(project)  # server defaults: importance, created_at
    return project


def add_class_list_entries(
    session: Session, project_id: uuid.UUID, emails: Iterable[str]
) -> list[ClassListEntry]:
    """Add student emails to the class list (REQ-31, REQ-39). Returns only the new entries.

    The service passes valid @std.medipol.edu.tr addresses (the CHECK constraint refuses
    others). An email already on the list, or repeated in `emails`, is skipped: compare the
    number returned with the number sent to count duplicates. An entry is linked to an
    existing active student account at once; otherwise linking happens at verification
    (users.link_class_list_entries, D11).
    """
    unique: dict[str, str] = {}
    for email in emails:
        cleaned = email.strip()
        unique.setdefault(cleaned.lower(), cleaned)
    if not unique:
        return []

    accounts = dict(
        session.execute(
            select(func.lower(User.email), User.id).where(
                func.lower(User.email).in_(list(unique)),
                User.role == "student",
                User.status == "active",
            )
        ).all()
    )
    new_ids = session.scalars(
        insert(ClassListEntry)
        .values(
            [
                {"project_id": project_id, "email": email, "student_id": accounts.get(key)}
                for key, email in unique.items()
            ]
        )
        .on_conflict_do_nothing(index_elements=["project_id", "email"])
        .returning(ClassListEntry.id)
    ).all()
    if not new_ids:
        return []
    return list(
        session.scalars(
            select(ClassListEntry)
            .where(ClassListEntry.id.in_(new_ids))
            .order_by(ClassListEntry.added_at, ClassListEntry.email)
        )
    )


# ------------------------------------------------------------------ Find Teammates
@dataclass(frozen=True)
class LiveProfileRow:
    """A registered student on the class list with their live (current) profile version,
    or None if they never saved one. Used by Find Teammates (REQ-16: current profiles)."""

    entry_id: uuid.UUID
    student_id: uuid.UUID
    full_name: str
    version: ProfileVersion | None


def class_list_live_profiles(session: Session, project_id: uuid.UUID) -> list[LiveProfileRow]:
    """Every active student account on the class list with its live profile, in one query.
    Entries without an account (not registered yet) are left out: they cannot use Find
    Teammates and cannot be recommended (REQ-16, REQ-21)."""
    rows = session.execute(
        select(ClassListEntry.id, User.id, User.full_name, ProfileVersion)
        .join(User, User.id == ClassListEntry.student_id)
        .outerjoin(Profile, Profile.student_id == User.id)
        .outerjoin(ProfileVersion, ProfileVersion.id == Profile.current_version_id)
        .where(
            ClassListEntry.project_id == project_id,
            User.role == "student",
            User.status == "active",
        )
        .order_by(User.full_name, User.id)
    )
    return [LiveProfileRow(e, s, n, v) for e, s, n, v in rows]


# ------------------------------------------------------------------ edit (REQ-38 - 40)
SETTING_COLUMNS = frozenset(
    {
        "title",
        "course_name",
        "description",
        "min_team_size",
        "max_team_size",
        "experience_required",
        "min_shared_hours",
        "requests_enabled",
        "max_links",
        "lock_at",
    }
)


def update_settings(session: Session, project: Project, changes: dict) -> None:
    """Store the changed project columns (only the names in SETTING_COLUMNS). The service
    has already validated them (REQ-36, REQ-38)."""
    unknown = changes.keys() - SETTING_COLUMNS
    if unknown:
        raise ValueError(f"not a project setting: {sorted(unknown)}")
    for name, value in changes.items():
        setattr(project, name, value)
    session.flush()


def replace_skill_reqs(
    session: Session, project_id: uuid.UUID, reqs: Sequence[SkillReqData]
) -> None:
    """The project's required skills become exactly `reqs` (REQ-33, edit)."""
    session.execute(delete(ProjectSkillReq).where(ProjectSkillReq.project_id == project_id))
    for req in reqs:
        session.add(
            ProjectSkillReq(
                project_id=project_id,
                skill_id=req.skill_id,
                min_level=req.min_level,
                members_needed=req.members_needed,
            )
        )
    session.flush()


def replace_role_reqs(session: Session, project_id: uuid.UUID, reqs: Sequence[RoleReqData]) -> None:
    """The project's preferred roles become exactly `reqs` (REQ-33, edit)."""
    session.execute(delete(ProjectRoleReq).where(ProjectRoleReq.project_id == project_id))
    for req in reqs:
        session.add(
            ProjectRoleReq(
                project_id=project_id, team_role_id=req.role_id, members_needed=req.members_needed
            )
        )
    session.flush()


def registered_student_ids(session: Session, project_id: uuid.UUID) -> list[uuid.UUID]:
    """Accounts linked to the class list, for notices to all its students (REQ-39)."""
    return list(
        session.scalars(
            select(ClassListEntry.student_id)
            .where(ClassListEntry.project_id == project_id, ClassListEntry.student_id.is_not(None))
            .order_by(ClassListEntry.added_at, ClassListEntry.id)
        )
    )


def get_entry(
    session: Session, project_id: uuid.UUID, entry_id: uuid.UUID
) -> ClassListEntry | None:
    """One class-list entry of this project (None if it belongs to another project)."""
    return session.scalars(
        select(ClassListEntry).where(
            ClassListEntry.id == entry_id, ClassListEntry.project_id == project_id
        )
    ).one_or_none()


def entries_by_ids(session: Session, entry_ids: Iterable[uuid.UUID]) -> list[ClassListEntry]:
    ids = list(entry_ids)
    if not ids:
        return []
    return list(session.scalars(select(ClassListEntry).where(ClassListEntry.id.in_(ids))))


def remove_entry(session: Session, entry: ClassListEntry) -> None:
    """Delete a class-list entry (REQ-38). Its snapshot and any draft team membership go
    with it (ON DELETE CASCADE); requests are withdrawn by the service first (REQ-40)."""
    session.delete(entry)
    session.flush()



# ------------------------------------------------------------------ full profile (SEC-3)
def snapshot_of_entry(
    session: Session, entry_id: uuid.UUID
) -> tuple[ProfileSnapshot, ProfileVersion | None] | None:
    """The entry's lock-date snapshot and the profile version it points to (REQ-12), or
    None if it has no snapshot."""
    row = session.execute(
        select(ProfileSnapshot, ProfileVersion)
        .outerjoin(ProfileVersion, ProfileVersion.id == ProfileSnapshot.profile_version_id)
        .where(ProfileSnapshot.entry_id == entry_id)
    ).one_or_none()
    return (row[0], row[1]) if row else None


def live_version_of(session: Session, student_id: uuid.UUID) -> ProfileVersion | None:
    """The student's current profile version, or None if they never saved one."""
    return session.scalars(
        select(ProfileVersion)
        .join(Profile, Profile.current_version_id == ProfileVersion.id)
        .where(Profile.student_id == student_id)
    ).one_or_none()


# ------------------------------------------------------------------ publication (REQ-65, 66)
def mark_published(
    session: Session, project: Project, configuration: TeamConfiguration, now: datetime
) -> None:
    """Approve & Publish step 6: the draft becomes the published configuration, the
    alternatives are deleted, and the project is published (published_at). One transaction
    with the caller; the project row is already locked by the service."""
    session.execute(
        delete(TeamConfiguration).where(
            TeamConfiguration.project_id == project.id, TeamConfiguration.kind == "alternative"
        )
    )
    configuration.kind = "published"
    project.published_at = now
    session.flush()