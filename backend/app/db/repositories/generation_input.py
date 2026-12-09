"""load_generation_input: the engine's input, read from the snapshots (REQ-12, REQ-44, REQ-45).

Owner: Yosr. Callers: the generation job (Anissa) and the alternatives job (Liwa).
Builds the shared dataclasses of contract section 6 in four queries, whatever the class
size. It only reads; the caller runs it after the lock job (every entry then has a
snapshot) and inside its own session.

Rules
- Profiles come from each entry's snapshot (REQ-12), never from the live profile, so an
  edit made after the lock date changes nothing.
- An entry with no snapshot, an incomplete snapshot, or no account is a "profile
  incomplete" student (REQ-45): StudentInput(complete=False, skills={}, roles=frozenset(),
  has_experience=None, slots=frozenset()). It is still placed in a team.
- Students are returned in class-list order (added_at, then email), so the same project
  gives the same input every time (the engine's seed then reproduces the same teams).
- accepted_pairs: (sender entry, receiver entry) for every accepted request between two
  students on this class list; the engine treats them as preferences.
"""

from __future__ import annotations

import uuid
from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.db.models import (
    ClassListEntry,
    ProfileSnapshot,
    ProfileVersion,
    Project,
    ProjectRoleReq,
    ProjectSkillReq,
    TeammateRequest,
)
from app.domain.types import ProjectSettings, RoleReq, SkillReq, StudentInput

LEVELS = {"beginner": 1, "intermediate": 2, "advanced": 3}


class GenerationInput(NamedTuple):
    """students, settings, accepted_pairs = load_generation_input(session, project_id)"""

    students: list[StudentInput]
    settings: ProjectSettings
    accepted_pairs: list[tuple[uuid.UUID, uuid.UUID]]


def _incomplete(entry_id: uuid.UUID) -> StudentInput:
    return StudentInput(
        entry_id=entry_id,
        complete=False,
        skills={},
        roles=frozenset(),
        has_experience=None,
        slots=frozenset(),
    )


def _settings(session: Session, project: Project) -> ProjectSettings:
    skill_reqs = tuple(
        SkillReq(
            skill_id=r.skill_id, min_level=LEVELS[r.min_level], members_needed=r.members_needed
        )
        for r in session.scalars(
            select(ProjectSkillReq)
            .where(ProjectSkillReq.project_id == project.id)
            .order_by(ProjectSkillReq.skill_id)
        )
    )
    role_reqs = tuple(
        RoleReq(role_id=r.team_role_id, members_needed=r.members_needed)
        for r in session.scalars(
            select(ProjectRoleReq)
            .where(ProjectRoleReq.project_id == project.id)
            .order_by(ProjectRoleReq.team_role_id)
        )
    )
    return ProjectSettings(
        min_size=project.min_team_size,
        max_size=project.max_team_size,
        skill_reqs=skill_reqs,
        role_reqs=role_reqs,
        experience_required=project.experience_required,
        min_shared_hours=project.min_shared_hours,
        importance=dict(project.importance),
    )


def _students(session: Session, project_id: uuid.UUID) -> list[StudentInput]:
    rows = session.execute(
        select(
            ClassListEntry.id,
            ClassListEntry.student_id,
            ProfileSnapshot.is_complete,
            ProfileVersion.skills,
            ProfileVersion.role_ids,
            ProfileVersion.slots,
            ProfileVersion.has_experience,
        )
        .outerjoin(ProfileSnapshot, ProfileSnapshot.entry_id == ClassListEntry.id)
        .outerjoin(ProfileVersion, ProfileVersion.id == ProfileSnapshot.profile_version_id)
        .where(ClassListEntry.project_id == project_id)
        .order_by(ClassListEntry.added_at, ClassListEntry.email)
    )
    students = []
    for entry_id, student_id, is_complete, skills, role_ids, slots, has_experience in rows:
        if student_id is None or not is_complete or skills is None:
            students.append(_incomplete(entry_id))
            continue
        students.append(
            StudentInput(
                entry_id=entry_id,
                complete=True,
                skills={uuid.UUID(s["skillId"]): LEVELS[s["level"]] for s in skills},
                roles=frozenset(uuid.UUID(r) for r in role_ids),
                has_experience=has_experience,
                slots=frozenset(slots),
            )
        )
    return students


def _accepted_pairs(session: Session, project_id: uuid.UUID) -> list[tuple[uuid.UUID, uuid.UUID]]:
    sender = aliased(ClassListEntry)
    receiver = aliased(ClassListEntry)
    rows = session.execute(
        select(sender.id, receiver.id)
        .select_from(TeammateRequest)
        .join(
            sender,
            (sender.project_id == TeammateRequest.project_id)
            & (sender.student_id == TeammateRequest.sender_id),
        )
        .join(
            receiver,
            (receiver.project_id == TeammateRequest.project_id)
            & (receiver.student_id == TeammateRequest.receiver_id),
        )
        .where(TeammateRequest.project_id == project_id, TeammateRequest.status == "accepted")
        .order_by(TeammateRequest.created_at, TeammateRequest.id)
    )
    return [(a, b) for a, b in rows]


def load_generation_input(session: Session, project_id: uuid.UUID) -> GenerationInput:
    """The engine's input for this project. Raises LookupError if the project doesn't exist."""
    project = session.get(Project, project_id)
    if project is None:
        raise LookupError(f"project {project_id} not found")
    return GenerationInput(
        students=_students(session, project_id),
        settings=_settings(session, project),
        accepted_pairs=_accepted_pairs(session, project_id),
    )
