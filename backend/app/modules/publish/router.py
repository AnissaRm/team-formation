"""HTTP endpoints of the `publish` module: Approve & Publish Teams (REQ-63 - 66). Owner: Sara.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
Only the project's instructor (SEC-2): a student gets 403, another instructor 404.
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.deps import DB, project_for_instructor
from app.db.models import Project
from app.modules.projects.locking import keep_lock_on_error
from app.modules.publish import service
from app.modules.publish.schemas import PublicationCheck, PublishRequest, PublishResult

router = APIRouter(tags=["publish"])

OwnProject = Annotated[Project, Depends(project_for_instructor)]


@router.get("/projects/{project_id}/publication-check", response_model=PublicationCheck)
def publication_check(project: OwnProject, db: DB) -> PublicationCheck:
    return keep_lock_on_error(db, lambda: service.publication_check(db, project))


@router.post("/projects/{project_id}/publish", response_model=PublishResult)
def publish(body: PublishRequest, project: OwnProject, db: DB) -> PublishResult:
    return keep_lock_on_error(db, lambda: service.publish(db, project, body))
