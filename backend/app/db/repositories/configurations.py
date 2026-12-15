"""ConfigurationRepo: team configurations, their teams and members (REQ-44, REQ-45, REQ-50, REQ-59).

Plain functions that take a Session. They never commit: the caller's transaction decides.
Written by Anissa for the generation runs (decision D34, like D28), reviewed by Yosr.
Liwa's Modify Teams and alternatives can reuse them.

Rules
- At most one draft or published configuration per project (index
  uq_team_configurations_one_current). replace_draft is only called before publication.
- A student is in at most one team per configuration (REQ-59, primary key of team_members).
- Alternatives (kind alternative) are numbered by their revision, 1 and 2
  (replace_alternatives); the draft keeps its own revision.
- revision only grows: a new draft gets the old draft's revision + 1, so a page still
  showing the old draft gets STALE_REVISION instead of editing the new one by mistake.
  It also grows when the class list changes while a draft exists (bump_draft_revision):
  a removed student has left the draft and an added one is unplaced.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models import (
    ClassListEntry,
    ProfileSnapshot,
    ProfileVersion,
    Team,
    TeamConfiguration,
    TeamMember,
    User,
)
from app.db.repositories.lock import get_for_update


@dataclass(frozen=True)
class TeamRow:
    """One team of a configuration, members in class-list order (added_at, then email)."""

    team_id: uuid.UUID
    number: int
    entry_ids: tuple[uuid.UUID, ...]


@dataclass(frozen=True)
class EntryInfo:
    """What the instructor sees of one class-list entry in a team list (contract TeamMember)."""

    entry_id: uuid.UUID
    student_id: uuid.UUID | None  # None while the student has no verified account
    full_name: str | None
    email: str


# ------------------------------------------------------------------ reads
def published_teammates(session: Session, project_id: uuid.UUID, email: str):
    """Read the caller's assignment and its members in one statement, including during moves."""
    own_team = (
        select(TeamMember.team_id)
        .join(TeamConfiguration, TeamConfiguration.id == TeamMember.configuration_id)
        .join(ClassListEntry, ClassListEntry.id == TeamMember.entry_id)
        .where(
            TeamConfiguration.project_id == project_id,
            TeamConfiguration.kind == "published",
            ClassListEntry.project_id == project_id,
            ClassListEntry.email == email,
        )
        .correlate(None)
        .scalar_subquery()
    )
    return session.execute(
        select(
            Team.number,
            ClassListEntry.email,
            ClassListEntry.student_id,
            User.full_name,
            ProfileVersion.skills,
            ProfileVersion.role_ids,
            ProfileVersion.slots,
        )
        .select_from(TeamMember)
        .join(Team, Team.id == TeamMember.team_id)
        .join(ClassListEntry, ClassListEntry.id == TeamMember.entry_id)
        .outerjoin(User, User.id == ClassListEntry.student_id)
        .outerjoin(ProfileSnapshot, ProfileSnapshot.entry_id == ClassListEntry.id)
        .outerjoin(
            ProfileVersion,
            (ProfileVersion.id == ProfileSnapshot.profile_version_id)
            & ProfileSnapshot.is_complete
            & ClassListEntry.student_id.is_not(None),
        )
        .where(Team.id == own_team, ClassListEntry.project_id == project_id)
        .order_by(ClassListEntry.added_at, ClassListEntry.email)
    ).all()


def get_current(
    session: Session, project_id: uuid.UUID, *, refresh: bool = False
) -> TeamConfiguration | None:
    """The project's draft or published configuration; None if teams were never generated.

    refresh=True reloads the row even if this session loaded it before, so a long job sees
    what other requests committed meanwhile (revision, kind; Liwa's review of #86).
    """
    query = select(TeamConfiguration).where(
        TeamConfiguration.project_id == project_id,
        TeamConfiguration.kind.in_(("draft", "published")),
    )
    if refresh:
        query = query.execution_options(populate_existing=True)
    return session.scalars(query).one_or_none()


def get_teams(session: Session, configuration_id: uuid.UUID) -> list[TeamRow]:
    """The teams of one configuration, by team number."""
    teams = list(
        session.scalars(
            select(Team).where(Team.configuration_id == configuration_id).order_by(Team.number)
        )
    )
    members: dict[uuid.UUID, list[uuid.UUID]] = {team.id: [] for team in teams}
    rows = session.execute(
        select(TeamMember.team_id, TeamMember.entry_id)
        .join(ClassListEntry, ClassListEntry.id == TeamMember.entry_id)
        .where(TeamMember.configuration_id == configuration_id)
        .order_by(ClassListEntry.added_at, ClassListEntry.email)
    )
    for team_id, entry_id in rows:
        members[team_id].append(entry_id)
    return [TeamRow(team.id, team.number, tuple(members[team.id])) for team in teams]


def project_team(session: Session, project_id: uuid.UUID, team_id: uuid.UUID) -> TeamRow | None:
    """Find a team in this project's current draft or published configuration (REQ-55)."""
    rows = session.execute(
        select(Team.number, ClassListEntry.id)
        .select_from(Team)
        .join(TeamConfiguration, TeamConfiguration.id == Team.configuration_id)
        .outerjoin(TeamMember, TeamMember.team_id == Team.id)
        .outerjoin(
            ClassListEntry,
            (ClassListEntry.id == TeamMember.entry_id) & (ClassListEntry.project_id == project_id),
        )
        .where(
            Team.id == team_id,
            TeamConfiguration.project_id == project_id,
            TeamConfiguration.kind.in_(("draft", "published")),
        )
        .order_by(ClassListEntry.added_at, ClassListEntry.email)
    ).all()
    if not rows:
        return None
    return TeamRow(team_id, rows[0].number, tuple(entry for _, entry in rows if entry is not None))


def entry_infos(session: Session, project_id: uuid.UUID) -> dict[uuid.UUID, EntryInfo]:
    """Every class-list entry of the project with its account name, in class-list order.

    Used to name team members and to find unplaced entries (added after the teams were
    generated): an entry of this dict that is in no team is unplaced.
    """
    rows = session.execute(
        select(ClassListEntry.id, ClassListEntry.student_id, User.full_name, ClassListEntry.email)
        .outerjoin(User, User.id == ClassListEntry.student_id)
        .where(ClassListEntry.project_id == project_id)
        .order_by(ClassListEntry.added_at, ClassListEntry.email)
    )
    return {
        entry_id: EntryInfo(entry_id, student_id, full_name, email)
        for entry_id, student_id, full_name, email in rows
    }


# ------------------------------------------------------------------ alternatives
def get_alternatives(session: Session, project_id: uuid.UUID) -> list[TeamConfiguration]:
    """The project's alternatives (Compare Alternatives, REQ-52), Alternative 1 first.

    An alternative's revision is its number (1, 2): alternatives never change after they
    are saved, and selecting one makes a new draft through replace_draft (old + 1, D34).
    """
    return list(
        session.scalars(
            select(TeamConfiguration)
            .where(
                TeamConfiguration.project_id == project_id,
                TeamConfiguration.kind == "alternative",
            )
            .order_by(TeamConfiguration.revision)
        )
    )


def replace_alternatives(
    session: Session, project_id: uuid.UUID, assignments: Sequence[Sequence[Sequence[uuid.UUID]]]
) -> list[TeamConfiguration]:
    """Save `assignments` as the project's alternatives, numbered 1, 2 in their revision
    (REQ-51); teams are numbered from 1.

    Deletes the earlier alternatives first (their teams and members go with them, ON DELETE
    CASCADE). The draft is never touched. Runs inside the caller's transaction: if anything
    fails, the caller rolls back and the earlier alternatives stay (Compare Alternatives 3c).
    """
    session.flush()  # write the caller's pending changes before the bulk delete
    session.execute(
        delete(TeamConfiguration).where(
            TeamConfiguration.project_id == project_id,
            TeamConfiguration.kind == "alternative",
        )
    )
    saved = []
    for number, assignment in enumerate(assignments, start=1):
        configuration = TeamConfiguration(
            project_id=project_id, kind="alternative", revision=number
        )
        session.add(configuration)
        session.flush()
        for team_number, entry_ids in enumerate(assignment, start=1):
            team = Team(configuration_id=configuration.id, number=team_number)
            session.add(team)
            session.flush()
            session.add_all(
                TeamMember(configuration_id=configuration.id, team_id=team.id, entry_id=entry_id)
                for entry_id in entry_ids
            )
        session.flush()
        session.refresh(configuration)  # server default: created_at
        saved.append(configuration)
    return saved


# ------------------------------------------------------------------ writes
def bump_draft_revision(session: Session, project_id: uuid.UUID) -> int | None:
    """The class list changed while a draft exists (D34). A removed student leaves the draft
    with their entry (ON DELETE CASCADE) and an added one is unplaced, so a page still
    showing the old draft must get STALE_REVISION. Takes the project row lock first, like
    Modify Teams' save, so its baseRevision check and this change cannot overlap.
    Returns the new revision, or None when the project has no draft (nothing to do)."""
    session.flush()  # write the caller's pending changes first
    get_for_update(session, project_id)
    draft = session.scalars(
        select(TeamConfiguration)
        .where(TeamConfiguration.project_id == project_id, TeamConfiguration.kind == "draft")
        .execution_options(populate_existing=True)
    ).one_or_none()
    if draft is None:
        return None
    draft.revision += 1
    session.flush()
    return draft.revision


def replace_draft(
    session: Session, project_id: uuid.UUID, assignment: Sequence[Sequence[uuid.UUID]]
) -> TeamConfiguration:
    """Save `assignment` as the project's new draft (REQ-50); teams are numbered from 1.

    Deletes the old draft and every alternative first (their teams and members go with
    them, ON DELETE CASCADE). Runs inside the caller's transaction: if anything fails, the
    caller rolls back and the old draft stays (REQ-48). Must not be called after
    publication; the service checks that first.
    """
    session.flush()  # write the caller's pending changes before the bulk delete
    get_for_update(session, project_id)  # serialize revision allocation with manual changes
    previous = session.scalar(
        select(TeamConfiguration.revision).where(
            TeamConfiguration.project_id == project_id, TeamConfiguration.kind == "draft"
        )
    )
    session.execute(
        delete(TeamConfiguration).where(
            TeamConfiguration.project_id == project_id,
            TeamConfiguration.kind.in_(("draft", "alternative")),
        )
    )

    configuration = TeamConfiguration(
        project_id=project_id, kind="draft", revision=(previous or 0) + 1
    )
    session.add(configuration)
    session.flush()
    for number, entry_ids in enumerate(assignment, start=1):
        team = Team(configuration_id=configuration.id, number=number)
        session.add(team)
        session.flush()
        session.add_all(
            TeamMember(configuration_id=configuration.id, team_id=team.id, entry_id=entry_id)
            for entry_id in entry_ids
        )
    session.flush()
    session.refresh(configuration)  # server default: created_at
    return configuration


def apply_memberships(
    session: Session, configuration: TeamConfiguration, destinations: dict[uuid.UUID, uuid.UUID]
) -> None:
    """Apply one validated change while the caller holds the project row lock."""
    members = insert(TeamMember).values(
        [
            {"configuration_id": configuration.id, "entry_id": entry, "team_id": team}
            for entry, team in destinations.items()
        ]
    )
    session.execute(
        members.on_conflict_do_update(
            index_elements=["configuration_id", "entry_id"],
            set_={"team_id": members.excluded.team_id},
        )
    )
    configuration.revision += 1
    session.flush()
