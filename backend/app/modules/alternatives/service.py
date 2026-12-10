"""Business rules of the `alternatives` module (REQ-51 – 54). Owner: Liwa."""

from uuid import UUID

from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found
from app.db.models import TeamConfiguration
from app.db.repositories import configurations as repo
from app.db.repositories import projects
from app.db.repositories.generation_input import load_generation_input
from app.db.repositories.lock import get_for_update
from app.modules.alternatives.schemas import Alternatives, AlternativeSummary
from app.modules.evaluation.service import summarize
from app.modules.generation.schemas import ConfigurationOut, ConfigurationSummaryOut
from app.modules.generation.service import configuration_view


def compare(db: Session, project_id: UUID) -> Alternatives:
    draft = repo.get_current(db, project_id)
    if draft is None or draft.kind != "draft":
        raise AppError("NO_DRAFT", 409)
    data = load_generation_input(db, project_id)
    members = {student.entry_id: student for student in data.students}

    def summary(cfg: TeamConfiguration) -> AlternativeSummary:
        teams = [[members[i] for i in row.entry_ids] for row in repo.get_teams(db, cfg.id)]
        scores = summarize(teams, data.settings)
        return AlternativeSummary(
            configuration_id=cfg.id,
            kind=cfg.kind,
            summary=ConfigurationSummaryOut.model_validate(scores, from_attributes=True),
        )

    return Alternatives(
        draft=summary(draft),
        alternatives=[summary(cfg) for cfg in repo.get_alternatives(db, project_id)],
    )


def _alternative(db: Session, project_id: UUID, config_id: UUID) -> TeamConfiguration:
    for cfg in repo.get_alternatives(db, project_id):
        if cfg.id == config_id:
            return cfg
    raise not_found()


def details(db: Session, project_id: UUID, config_id: UUID) -> ConfigurationOut:
    cfg = _alternative(db, project_id, config_id)
    return configuration_view(db, cfg, repo.get_teams(db, cfg.id))


def select_alternative(
    db: Session, project_id: UUID, config_id: UUID, confirmed: bool
) -> ConfigurationOut:
    project = get_for_update(db, project_id)
    if project is None:
        raise not_found()
    if project.published_at is not None:
        raise AppError("PROJECT_PUBLISHED", 409)
    if not confirmed:
        raise AppError("VALIDATION_ERROR", 422, fields={"confirmReplace": "REQUIRED"})
    if projects.state_facts(db, [project_id])[project_id].run_active:
        raise AppError("GENERATION_RUNNING", 409)
    cfg = _alternative(db, project_id, config_id)
    draft = repo.get_current(db, project_id)
    if draft is None:
        raise not_found()
    rows = repo.get_teams(db, cfg.id)
    selected = repo.replace_draft(db, project_id, [row.entry_ids for row in rows])
    return configuration_view(db, selected, repo.get_teams(db, selected.id))
