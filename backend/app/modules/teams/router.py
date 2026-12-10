"""HTTP endpoints of the `teams` module (REQ-27 – 29, REQ-58 – 62). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header

from app.core.deps import DB, Instructor, Student, project_for_instructor, project_for_student
from app.db.models import Project
from app.modules.teams import service
from app.modules.teams.schemas import (
    ChangePreview,
    MyTeam,
    PreviewRequest,
    SaveChangeRequest,
    SaveChangeResult,
)

router = APIRouter(tags=["teams"])
OwnProject = Annotated[Project, Depends(project_for_instructor)]


@router.get("/projects/{project_id}/my-team", response_model=MyTeam)
def my_team(project: Annotated[Project, Depends(project_for_student)], user: Student, db: DB):
    return service.my_team(db, project, user.email)


@router.post("/projects/{project_id}/teams/changes/preview", response_model=ChangePreview)
def preview_change(project: OwnProject, body: PreviewRequest, db: DB):
    return service.propose(db, project.id, body).preview


@router.post("/projects/{project_id}/teams/changes", response_model=SaveChangeResult)
def save_change(
    project: OwnProject,
    body: SaveChangeRequest,
    db: DB,
    user: Instructor,
    key: Annotated[UUID, Header(alias="Idempotency-Key")],
):
    return service.save_change(db, project, user.id, key, body)
