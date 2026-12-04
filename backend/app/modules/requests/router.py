"""HTTP endpoints of the `requests` module: Find Teammates (REQ-14 - 26). Owner: Sara.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
An error answered after this request locked the project keeps the lock (REQ-26,
projects/locking.py). Students only (SEC-2): an instructor gets 403; a student not on the class list, or not a
party to the request, gets 404.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Response, status

from app.core.deps import DB, Student, project_for_student
from app.db.models import Project
from app.modules.projects.locking import keep_lock_on_error
from app.modules.requests import service
from app.modules.requests.schemas import (
    MyRequests,
    Recommendations,
    SendRequest,
    TeammateRequestOut,
)

router = APIRouter(tags=["requests"])

ListedProject = Annotated[Project, Depends(project_for_student)]
RequestId = Annotated[UUID, Path(alias="requestId")]


@router.get("/projects/{project_id}/teammates/recommendations", response_model=Recommendations)
def get_recommendations(project: ListedProject, user: Student, db: DB) -> Recommendations:
    return keep_lock_on_error(db, lambda: service.recommendations(db, project, user))


@router.get("/projects/{project_id}/teammate-requests", response_model=MyRequests)
def list_my_requests(project: ListedProject, user: Student, db: DB) -> MyRequests:
    return keep_lock_on_error(db, lambda: service.my_requests(db, project, user))


@router.post(
    "/projects/{project_id}/teammate-requests",
    response_model=TeammateRequestOut,
    status_code=status.HTTP_201_CREATED,
)
def send_request(
    body: SendRequest, project: ListedProject, user: Student, db: DB, response: Response
) -> TeammateRequestOut:
    """201 for a new pending request; 200 with the existing one (REQ-23, flow 5f)."""
    result = keep_lock_on_error(
        db, lambda: service.send_request(db, project, user, body.receiver_id)
    )
    if not isinstance(result, tuple):
        return result  # an error answered after the lock (REQ-26)
    request, created = result
    if not created:
        response.status_code = status.HTTP_200_OK
    return request


@router.get("/teammate-requests/{requestId}", response_model=TeammateRequestOut)
def get_request(request_id: RequestId, user: Student, db: DB) -> TeammateRequestOut:
    return keep_lock_on_error(db, lambda: service.get_request(db, user, request_id))


@router.post("/teammate-requests/{requestId}/accept", response_model=TeammateRequestOut)
def accept(request_id: RequestId, user: Student, db: DB) -> TeammateRequestOut:
    return keep_lock_on_error(db, lambda: service.answer_request(db, user, request_id, "accept"))


@router.post("/teammate-requests/{requestId}/decline", response_model=TeammateRequestOut)
def decline(request_id: RequestId, user: Student, db: DB) -> TeammateRequestOut:
    return keep_lock_on_error(db, lambda: service.answer_request(db, user, request_id, "decline"))


@router.post("/teammate-requests/{requestId}/cancel", response_model=TeammateRequestOut)
def cancel(request_id: RequestId, user: Student, db: DB) -> TeammateRequestOut:
    return keep_lock_on_error(db, lambda: service.answer_request(db, user, request_id, "cancel"))
