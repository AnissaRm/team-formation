"""Instructor explanation built from the same locked inputs as the configuration summary."""

from uuid import UUID

from sqlalchemy.orm import Session

from app.core.errors import not_found
from app.db.repositories import catalog, configurations
from app.db.repositories.generation_input import load_generation_input
from app.domain.types import LEVEL_NAMES
from app.modules.evaluation.schemas import ExplainedMember, TeamExplanation
from app.modules.evaluation.service import evaluate_team, explanation_items
from app.modules.generation.service import evaluation_out
from app.modules.profiles.schemas import SkillLevel, TeamRole


def explain_team(db: Session, project_id: UUID, team_id: UUID) -> TeamExplanation:
    team = configurations.project_team(db, project_id, team_id)
    if team is None:
        raise not_found()
    data = load_generation_input(db, project_id)
    profiles = {s.entry_id: s for s in data.students}
    infos = configurations.entry_infos(db, project_id)
    members = [profiles[i] for i in team.entry_ids if i in profiles and i in infos]
    evaluation = evaluate_team(members, data.settings)
    skill_ids = {s.skill_id for s in evaluation.skills}
    role_ids = {r.role_id for r in evaluation.roles.items}
    for member in members:
        skill_ids.update(member.skills)
        role_ids.update(member.roles)
    skills = catalog.skills_by_ids(db, skill_ids)
    roles = catalog.roles_by_ids(db, role_ids)
    return TeamExplanation(
        team_id=team_id,
        team_number=team.number,
        members=[
            ExplainedMember(
                entry_id=m.entry_id,
                full_name=infos[m.entry_id].full_name,
                skills=[
                    SkillLevel(skill_id=i, name=skills[i].name, level=LEVEL_NAMES[m.skills[i]])
                    for i in sorted(
                        m.skills.keys() & skills.keys(), key=lambda i: skills[i].name.casefold()
                    )
                ],
                roles=[
                    TeamRole(id=i, name=roles[i].name)
                    for i in sorted(m.roles & roles.keys(), key=lambda i: roles[i].name.casefold())
                ],
                has_experience=m.has_experience,
                profile_incomplete=not m.complete,
            )
            for m in members
        ],
        items=explanation_items(evaluation),
        evaluation=evaluation_out(evaluation, skills, roles),
    )
