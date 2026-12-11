"""HTTP endpoints of the `generation` module (REQ-41 – 50, PERF-2). Owner: Anissa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse

from app.core.deps import DB, Instructor, project_for_instructor
from app.db.models import Project
from app.modules.generation import service
from app.modules.generation.schemas import (
    ConfigurationOut,
    GenerationRunOut,
    GenerationRunRequest,
    RunStarted,
)
from app.modules.projects.locking import keep_lock_on_error

router = APIRouter(tags=["generation"])

OwnProject = Annotated[Project, Depends(project_for_instructor)]


def get_job_starter() -> service.JobStarter:
    """Tests override this to run the job inline in the test's session."""
    return service.JobStarter()


@router.post(
    "/projects/{project_id}/generation-runs",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=RunStarted,
)
def start_generation_run(
    project: OwnProject,
    body: GenerationRunRequest,
    db: DB,
    starter: Annotated[service.JobStarter, Depends(get_job_starter)],
) -> RunStarted | JSONResponse:
    # REQ-26: if this request locked the project (the lock date just passed) and then
    # answers an error such as TEAM_SIZE_NOT_POSSIBLE, the lock is kept (Sara's #60).
    return keep_lock_on_error(
        db, lambda: RunStarted(run_id=service.start_generation(db, project, body, starter))
    )


@router.get("/generation-runs/{run_id}", response_model=GenerationRunOut)
def get_generation_run(run_id: uuid.UUID, user: Instructor, db: DB) -> GenerationRunOut:
    return service.get_run(db, run_id, user.id)


@router.get("/projects/{project_id}/teams", response_model=ConfigurationOut)
def get_teams(project: OwnProject, db: DB) -> ConfigurationOut:
    return service.current_teams(db, project)