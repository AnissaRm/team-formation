"""HTTP endpoints of the `projects` module (REQ-30 – 40). Owner: Sara.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".

GET  /projects                          both roles   own list (REQ-6, REQ-32)
POST /projects                          instructor   create (REQ-30 - 37, REQ-39)
GET  /projects/{project_id}             both roles   one project; the view depends on the role
GET  /projects/{project_id}/class-list  instructor   SEC-4
POST /projects/{project_id}/class-list  instructor   add by paste or one address (REQ-31, 39)
PATCH /projects/{project_id}            instructor   edit settings by state (REQ-36, 38 - 40)
POST /projects/{project_id}/class-list/csv          instructor   add from a CSV file (REQ-31)
DELETE /projects/{project_id}/class-list/{entryId}  instructor   remove a student (REQ-38, 40)
GET /projects/{project_id}/class-list/{entryId}/profile  instructor  full profile (SEC-3)

Access follows core.deps (SEC-2): 401 not logged in, 403 wrong role, 404 not your project.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Header, Path, Response, UploadFile, status

from app.core.deps import DB, CurrentUser, Instructor, project_for_instructor, project_for_member
from app.db.models import Project
from app.db.repositories import idempotency
from app.modules.projects import service
from app.modules.projects.locking import keep_lock_on_error
from app.modules.projects.schemas import (
    AddStudentsRequest,
    AddStudentsResult,
    ClassListEntry,
    InstructorProjectListItem,
    ProjectCreate,
    ProjectInstructorView,
    ProjectStudentView,
    ProjectUpdate,
    StudentFullProfile,
    StudentProjectListItem,
)

router = APIRouter(tags=["projects"])

OwnProject = Annotated[Project, Depends(project_for_instructor)]
MemberProject = Annotated[Project, Depends(project_for_member)]


@router.get(
    "/projects",
    response_model=list[StudentProjectListItem] | list[InstructorProjectListItem],
)
def list_projects(user: CurrentUser, db: DB):
    if user.role == "instructor":
        return service.list_for_instructor(db, user)
    return service.list_for_student(db, user)


@router.post("/projects", response_model=ProjectInstructorView, status_code=status.HTTP_201_CREATED)
def create_project(
    body: ProjectCreate,
    user: Instructor,
    db: DB,
    idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
) -> ProjectInstructorView | Response:
    """REL-2 / Create Project 13a: the same Idempotency-Key returns the first response, and
    the key and the project are saved in one transaction (D33)."""
    stored = idempotency.begin(db, user_id=user.id, key=idempotency_key)
    if stored is not None:
        return stored.as_response()
    project = service.create_project(db, user, body)
    view = service.instructor_view(db, project)
    idempotency.save(db, user_id=user.id, key=idempotency_key, status_code=201, body=view)
    return view


@router.get(
    "/projects/{project_id}",
    response_model=ProjectInstructorView | ProjectStudentView,
)
def get_project(project: MemberProject, user: CurrentUser, db: DB):
    if user.role == "instructor":
        return service.instructor_view(db, project)
    return service.student_view(db, project)


@router.get("/projects/{project_id}/class-list", response_model=list[ClassListEntry])
def get_class_list(project: OwnProject, db: DB) -> list[ClassListEntry]:
    return service.class_list(db, project)


@router.post("/projects/{project_id}/class-list", response_model=AddStudentsResult)
def add_students(body: AddStudentsRequest, project: OwnProject, db: DB) -> AddStudentsResult:
    return keep_lock_on_error(db, lambda: service.add_students(db, project, body.emails))


@router.patch("/projects/{project_id}", response_model=ProjectInstructorView)
def update_project(body: ProjectUpdate, project: OwnProject, db: DB) -> ProjectInstructorView:
    def run() -> ProjectInstructorView:
        service.update_project(db, project, body)
        return service.instructor_view(db, project)

    return keep_lock_on_error(db, run)


@router.post("/projects/{project_id}/class-list/csv", response_model=AddStudentsResult)
def add_students_csv(
    project: OwnProject, db: DB, file: Annotated[UploadFile, File()]
) -> AddStudentsResult:
    data = file.file.read(service.MAX_CSV_BYTES + 1)
    return keep_lock_on_error(db, lambda: service.add_students_from_csv(db, project, data))


@router.delete(
    "/projects/{project_id}/class-list/{entryId}", status_code=status.HTTP_204_NO_CONTENT
)
def remove_student(
    entry_id: Annotated[UUID, Path(alias="entryId")], project: OwnProject, db: DB
) -> Response:
    result = keep_lock_on_error(db, lambda: service.remove_student(db, project, entry_id))
    if result is not None:
        return result  # an error answered after the lock (REQ-26)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/projects/{project_id}/class-list/{entryId}/profile", response_model=StudentFullProfile
)
def student_full_profile(
    entry_id: Annotated[UUID, Path(alias="entryId")], project: OwnProject, db: DB
) -> StudentFullProfile:
    return keep_lock_on_error(db, lambda: service.student_full_profile(db, project, entry_id))
