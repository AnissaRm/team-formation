"""HTTP endpoints of the `evaluation` module (REQ-46, REQ-55 – 57). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends

from app.core.deps import DB, project_for_instructor
from app.db.models import Project
from app.modules.evaluation.schemas import TeamExplanation
from app.modules.evaluation.views import explain_team

router = APIRouter(tags=["evaluation"])


@router.get("/projects/{project_id}/teams/{team_id}/explanation", response_model=TeamExplanation)
def team_explanation(
    project: Annotated[Project, Depends(project_for_instructor)], team_id: UUID, db: DB
):
    return explain_team(db, project.id, team_id)
