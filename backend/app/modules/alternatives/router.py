"""HTTP endpoints of the `alternatives` module (REQ-51 – 54). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends

from app.core.deps import DB, project_for_instructor
from app.db.models import Project
from app.modules.alternatives import service
from app.modules.alternatives.schemas import Alternatives, SelectRequest
from app.modules.generation import service as generation
from app.modules.generation.router import get_job_starter
from app.modules.generation.schemas import ConfigurationOut, RunStarted

router = APIRouter(tags=["alternatives"])
OwnProject = Annotated[Project, Depends(project_for_instructor)]


@router.post("/projects/{project_id}/alternative-runs", status_code=202)
def start_run(
    project: OwnProject, db: DB, starter: Annotated[generation.JobStarter, Depends(get_job_starter)]
) -> RunStarted:
    return RunStarted(run_id=generation.start_alternatives(db, project, starter))


@router.get("/projects/{project_id}/alternatives")
def compare(project: OwnProject, db: DB) -> Alternatives:
    return service.compare(db, project.id)


@router.get("/projects/{project_id}/alternatives/{config_id}")
def details(project: OwnProject, config_id: UUID, db: DB) -> ConfigurationOut:
    return service.details(db, project.id, config_id)


@router.post("/projects/{project_id}/alternatives/{config_id}/select")
def select_alternative(
    project: OwnProject, config_id: UUID, body: SelectRequest, db: DB
) -> ConfigurationOut:
    return service.select_alternative(db, project.id, config_id, body.confirm_replace)
