"""Business rules of the `publish` module: Approve & Publish Teams (REQ-63 - 66). Owner: Sara.

GET /projects/{id}/publication-check (steps 2 - 4) and POST /projects/{id}/publish
(steps 5 - 9), following the roadmap's Back-End tab (Sara, Publication):

- The teams, their evaluations and the summary come from the generation module's
  current_teams() (Liwa's evaluator on the project's snapshots, the same rules as View
  Team Explanation & Gap Analysis, step 3).
- Blocking problems (REQ-63, flow 3a): class-list entries in no team, in two teams, or team
  members not on the class list. Members are checked against this project's class list
  before the evaluation, so an entry of another project is reported (without its name or
  email) and never evaluated.
- Warnings (REQ-64, flow 4a): per team, in this order: size outside the limits, required
  skills not covered, experience not met, preferred roles not met, shared hours not met.
  The params match the front end's mock (frontend/src/mocks/publication.ts).
- Publish: the project row is locked; already published -> the existing status (6a);
  baseRevision differs -> STALE_REVISION (6c); blocking -> PUBLICATION_BLOCKED;
  warnings not acknowledged -> WARNINGS_NOT_ACKNOWLEDGED; otherwise the draft becomes the
  published configuration, the alternatives are deleted and published_at is set (REQ-65,
  66). The teams_published notifications are created after the commit (D32, Liwa's
  commit_and_notify_teams): if that fails the teams stay published and the answer says
  notificationFailed: true (flow 8a).
"""

from __future__ import annotations

import uuid
from collections import Counter
from dataclasses import replace

from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError
from app.db.models import Project
from app.db.repositories import configurations as config_repo
from app.db.repositories import lock as lock_repo
from app.db.repositories import projects as project_repo
from app.modules.generation.schemas import ConfigurationOut, TeamOut
from app.modules.generation.service import configuration_view
from app.modules.notifications.service import commit_and_notify_teams
from app.modules.projects.locking import lock_if_due
from app.modules.publish.schemas import (
    BlockingProblem,
    PublicationCheck,
    PublishRequest,
    PublishResult,
    Warning,
)


# ------------------------------------------------------------------ check (REQ-63, 64)
def _blocking(config: ConfigurationOut, off_list: list[uuid.UUID]) -> list[BlockingProblem]:
    """REQ-63, flow 3a: who is in no team, in two teams, or in a team but not on the list.

    An entry of another project is shown by its ID only: its name and email belong to
    that project, not to this instructor's."""
    problems = [
        BlockingProblem(kind="unplaced", entry_id=m.entry_id, email=m.email, full_name=m.full_name)
        for m in config.unplaced_entries
    ]
    members = [m for team in config.teams for m in team.members]
    counts = Counter(m.entry_id for m in members)
    seen = set()
    for m in members:
        if m.entry_id in seen:
            continue
        seen.add(m.entry_id)
        if counts[m.entry_id] > 1:  # cannot happen with the unique index; still checked
            problems.append(
                BlockingProblem(
                    kind="in_two_teams", entry_id=m.entry_id, email=m.email, full_name=m.full_name
                )
            )
    problems += [
        BlockingProblem(kind="not_on_class_list", entry_id=e, email="", full_name=None)
        for e in off_list
    ]
    return problems


def warnings_of(teams: list[TeamOut]) -> list[Warning]:
    """REQ-64, flow 4a: one warning per team and criterion that is not met, team size
    included. Same kinds and params as the front end's mock."""
    warnings: list[Warning] = []
    for team in teams:
        e = team.evaluation

        def add(kind: str, params: dict, team: TeamOut = team) -> None:
            warnings.append(
                Warning(team_id=team.id, team_number=team.number, kind=kind, params=params)
            )

        if e.size_status != "ok":
            add("size", {"size": e.size, "sizeStatus": e.size_status})
        skills = [s for s in e.skills if s.status != "covered"]
        if skills:
            add(
                "required_skill", {"skills": [{"name": s.name, "status": s.status} for s in skills]}
            )
        if e.experience.status == "not_met":
            add("experience", {})
        if e.roles.status == "not_met":
            add("preferred_roles", {"roles": [r.name for r in e.roles.items if not r.met]})
        if e.shared_hours.status == "not_met":
            add("shared_hours", {"hours": e.shared_hours.hours, "minimum": e.shared_hours.minimum})
    return warnings


def publication_check(db: Session, project: Project) -> PublicationCheck:
    """GET /projects/{id}/publication-check (REQ-63, 64, steps 2 - 4). NO_DRAFT if there
    are no teams (flow 2a)."""
    lock_if_due(db, project)
    configuration = config_repo.get_current(db, project.id)
    if configuration is None:
        raise AppError("NO_DRAFT", 409)
    # Members are checked against this project's class list first (REQ-63): the
    # evaluation only knows this project's snapshots, and another project's entry must not
    # be named here.
    infos = config_repo.entry_infos(db, project.id)
    rows = config_repo.get_teams(db, configuration.id)
    off_list = list(dict.fromkeys(e for row in rows for e in row.entry_ids if e not in infos))
    rows = [replace(row, entry_ids=tuple(e for e in row.entry_ids if e in infos)) for row in rows]
    config = configuration_view(db, configuration, rows, infos=infos)
    blocking = _blocking(config, off_list)
    return PublicationCheck(
        revision=config.revision,
        can_publish=not blocking,
        blocking=blocking,
        warnings=warnings_of(config.teams),
        teams=config.teams,
        summary=config.summary,
    )


# ------------------------------------------------------------------ publish (REQ-64 - 66)
def _published(project: Project, notification_failed: bool) -> PublishResult:
    return PublishResult(
        project_id=project.id,
        state="published",
        published_at=project.published_at,
        notification_failed=notification_failed,
    )


def publish(db: Session, project: Project, body: PublishRequest) -> PublishResult:
    """POST /projects/{id}/publish (steps 5 - 9). Publishes all teams once."""
    lock_if_due(db, project)
    project = lock_repo.get_for_update(db, project.id) or project  # two clicks: one wins
    if project.published_at is not None:  # flow 6a: same answer, nothing sent again
        return _published(project, notification_failed=False)
    check = publication_check(db, project)
    if body.base_revision != check.revision:
        raise AppError("STALE_REVISION", 409)  # flow 6c
    if not check.can_publish:
        raise AppError("PUBLICATION_BLOCKED", 409)  # REQ-63, flow 3a
    if check.warnings and not body.acknowledge_warnings:
        raise AppError("WARNINGS_NOT_ACKNOWLEDGED", 409)  # REQ-64, flow 4a

    configuration = config_repo.get_current(db, project.id)
    project_repo.mark_published(db, project, configuration, clock.now())
    # REQ-65: every registered student on the class list, with their team number. Students
    # without an account have nobody to notify yet.
    recipients = {
        m.student_id: team.number
        for team in check.teams
        for m in team.members
        if m.student_id is not None
    }
    outcome = commit_and_notify_teams(  # D32: commits the publication first
        db,
        "teams_published",
        project_id=project.id,
        project_title=project.title,
        recipients=recipients,
    )
    return _published(project, notification_failed=outcome.notification_failed)
