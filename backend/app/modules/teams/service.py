"""Business rules of the `teams` module (REQ-27 – 29, REQ-58 – 62). Owner: Liwa."""

import logging
from dataclasses import dataclass
from uuid import UUID

from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found
from app.db.models import Project, TeamConfiguration, User
from app.db.repositories import catalog, configurations, idempotency
from app.db.repositories.lock import get_for_update
from app.db.session import get_sessionmaker
from app.modules.generation.schemas import ConfigurationOut, TeamOut
from app.modules.generation.service import configuration_view
from app.modules.notifications.service import write_team_notifications
from app.modules.profiles.schemas import SkillLevel, TeamRole
from app.modules.teams.schemas import (
    ChangePreview,
    Move,
    MyTeam,
    Operation,
    Place,
    PreviewRequest,
    SaveChangeRequest,
    SaveChangeResult,
    Swap,
    Teammate,
    Warning,
)

log = logging.getLogger(__name__)


def my_team(db: Session, project: Project, user: User) -> MyTeam:
    if project.published_at is None:
        return MyTeam(published=False)
    rows = configurations.published_teammates(db, project.id, user.email)
    result = MyTeam(published=True, published_at=project.published_at)
    if not rows:
        return result  # listed after publication and not yet placed

    skills = catalog.skills_by_ids(db, (UUID(s["skillId"]) for r in rows for s in r.skills or []))
    roles = catalog.roles_by_ids(db, (UUID(i) for r in rows for i in r.role_ids or []))
    result.team_number = rows[0].number
    availability = [set(r.slots) for r in rows if r.slots is not None]
    result.shared_slots = sorted(set.intersection(*availability)) if availability else []
    result.shared_hours = len(result.shared_slots)
    for row in rows:
        member_skills = [
            SkillLevel(skill_id=i, name=skills[i].name, level=s["level"])
            for s in row.skills or []
            if (i := UUID(s["skillId"])) in skills
        ]
        member_roles = [
            TeamRole(id=i, name=roles[i].name)
            for raw in row.role_ids or []
            if (i := UUID(raw)) in roles
        ]
        result.members.append(
            Teammate(
                student_id=row.student_id,
                full_name=row.full_name,
                email=row.email,
                skills=sorted(member_skills, key=lambda s: s.name.casefold()),
                roles=sorted(member_roles, key=lambda r: r.name.casefold()),
                is_me=row.student_id == user.id,
            )
        )
    return result


def _destinations(
    op: Operation, rows: list[configurations.TeamRow], entries: dict[UUID, configurations.EntryInfo]
) -> dict[UUID, UUID]:
    """Resolve entry IDs only within this configuration and class list (REQ-59)."""
    origins = {entry: row.team_id for row in rows for entry in row.entry_ids}
    if isinstance(op, Swap):
        a, b = origins.get(op.entry_id_a), origins.get(op.entry_id_b)
        if a is None or b is None or a == b:
            raise AppError("INVALID_CHANGE", 422)
        return {op.entry_id_a: b, op.entry_id_b: a}

    source = origins.get(op.entry_id)
    if op.entry_id not in entries or op.to_team_id not in {row.team_id for row in rows}:
        raise AppError("INVALID_CHANGE", 422)
    if isinstance(op, Move) and (source is None or source == op.to_team_id):
        raise AppError("INVALID_CHANGE", 422)
    if isinstance(op, Place) and source is not None:
        raise AppError("INVALID_CHANGE", 422)
    return {op.entry_id: op.to_team_id}


def _warnings(team: TeamOut) -> list[Warning]:
    result = []

    def add(kind, **params):
        result.append(Warning(team_id=team.id, team_number=team.number, kind=kind, params=params))

    e = team.evaluation
    if e.size_status != "ok":
        add("size", size=e.size, sizeStatus=e.size_status)
    skills = [{"name": s.name, "status": s.status} for s in e.skills if s.status != "covered"]
    if skills:
        add("required_skill", skills=skills)
    if e.experience.status == "not_met":
        add("experience")
    if e.roles.status == "not_met":
        add("preferred_roles", roles=[role.name for role in e.roles.items if not role.met])
    if e.shared_hours.status == "not_met":
        add("shared_hours", hours=e.shared_hours.hours, minimum=e.shared_hours.minimum)
    return result


@dataclass
class ProposedChange:
    configuration: TeamConfiguration
    destinations: dict[UUID, UUID]
    view: ConfigurationOut
    preview: ChangePreview


def propose(db: Session, project_id: UUID, request: PreviewRequest) -> ProposedChange:
    """Validate and evaluate in memory. Save holds this same lock through the write."""
    if get_for_update(db, project_id) is None:
        raise not_found()
    cfg = configurations.get_current(db, project_id)
    if cfg is None:
        raise AppError("NO_DRAFT", 409)
    if cfg.revision != request.base_revision:
        raise AppError("STALE_REVISION", 409)
    rows = configurations.get_teams(db, cfg.id)
    entries = configurations.entry_infos(db, project_id)
    changes = _destinations(request.operation, rows, entries)
    memberships = {entry: row.team_id for row in rows for entry in row.entry_ids}
    affected = set(changes.values())
    affected.update(memberships[e] for e in changes if e in memberships)
    memberships.update(changes)
    # Keep GET /teams ordering, including newly placed entries.
    by_team = {row.team_id: [] for row in rows}
    for entry in entries:
        if entry in memberships:
            by_team[memberships[entry]].append(entry)
    proposed = [
        configurations.TeamRow(row.team_id, row.number, tuple(by_team[row.team_id])) for row in rows
    ]
    view = configuration_view(db, cfg, proposed, infos=entries)
    changed = [team for team in view.teams if team.id in affected]
    preview = ChangePreview(
        base_revision=cfg.revision,
        changed_teams=changed,
        unplaced_entries=view.unplaced_entries,
        warnings=[warning for team in changed for warning in _warnings(team)],
    )
    return ProposedChange(cfg, changes, view, preview)


def _finish_replay(
    db: Session, user_id: UUID, key: UUID, stored: idempotency.StoredResponse
) -> SaveChangeResult | JSONResponse:
    """The key row is locked. Commit the notices and final response together (D32/D33)."""
    pending = stored.pending_notification
    if pending is None:
        return stored.as_response()
    failed = False
    try:
        with db.begin_nested():
            write_team_notifications(
                db,
                "team_changed",
                UUID(pending["projectId"]),
                pending["projectTitle"],
                {UUID(user): number for user, number in pending["recipients"].items()},
            )
    except Exception:
        log.exception("Could not notify affected teams for project %s", pending["projectId"])
        failed = True
    result = SaveChangeResult.model_validate({**stored.body, "notificationFailed": failed})
    idempotency.save(db, user_id=user_id, key=key, status_code=200, body=result)
    return result


def save_change(
    db: Session, project: Project, user_id: UUID, key: UUID, request: SaveChangeRequest
) -> SaveChangeResult | JSONResponse:
    stored = idempotency.begin(db, user_id=user_id, key=key)
    if stored is not None:
        return _finish_replay(db, user_id, key, stored)
    change = propose(db, project.id, request)
    if change.preview.warnings and not request.acknowledge_warnings:
        raise AppError("WARNINGS_NOT_ACKNOWLEDGED", 409)
    configurations.apply_memberships(db, change.configuration, change.destinations)
    result = SaveChangeResult(
        **change.view.model_dump(exclude={"revision"}),
        revision=change.configuration.revision,
        notification_failed=False,
    )
    recipients = {
        str(member.student_id): team.number
        for team in change.preview.changed_teams
        for member in team.members
        if member.student_id is not None
    }
    if change.configuration.kind != "published" or not recipients:
        idempotency.save(db, user_id=user_id, key=key, status_code=200, body=result)
        return result

    # Store enough to finish the post-commit step even if the worker stops here.
    # A simultaneous replay may win the row lock and finish it for the original caller.
    pending = {
        "projectId": str(project.id),
        "projectTitle": project.title,
        "recipients": recipients,
    }
    idempotency.save(
        db, user_id=user_id, key=key, status_code=200, body=result, pending_notification=pending
    )
    db.commit()
    with get_sessionmaker().begin() as after_commit:
        stored = idempotency.begin(after_commit, user_id=user_id, key=key)
        if stored is None:
            raise RuntimeError("Missing committed team change")
        return _finish_replay(after_commit, user_id, key, stored)
