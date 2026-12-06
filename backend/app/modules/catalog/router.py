"""HTTP endpoints of the `catalog` module (REQ-9, REQ-34). Owner: Sara.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".

GET  /skills, /team-roles   any logged-in user (401 otherwise)      REQ-9
POST /skills, /team-roles   instructors only (403 for students)     REQ-34
     201 with the new entry, or 200 with the existing entry when the name already exists.
"""

from fastapi import APIRouter, Response, status

from app.core.deps import DB, CurrentUser, Instructor
from app.modules.catalog import service
from app.modules.catalog.schemas import NameRequest, Skill, TeamRole

router = APIRouter(tags=["catalog"])


@router.get("/skills", response_model=list[Skill])
def list_skills(_: CurrentUser, db: DB) -> list[Skill]:
    return [Skill(id=s.id, name=s.name) for s in service.list_skills(db)]


@router.post(
    "/skills",
    response_model=Skill,
    status_code=status.HTTP_201_CREATED,
    responses={200: {"model": Skill, "description": "Existing entry with the same name"}},
)
def add_skill(body: NameRequest, _: Instructor, db: DB, response: Response) -> Skill:
    skill, created = service.add_skill(db, body.name)
    if not created:
        response.status_code = status.HTTP_200_OK
    return Skill(id=skill.id, name=skill.name)


@router.get("/team-roles", response_model=list[TeamRole])
def list_team_roles(_: CurrentUser, db: DB) -> list[TeamRole]:
    return [TeamRole(id=r.id, name=r.name) for r in service.list_team_roles(db)]


@router.post(
    "/team-roles",
    response_model=TeamRole,
    status_code=status.HTTP_201_CREATED,
    responses={200: {"model": TeamRole, "description": "Existing entry with the same name"}},
)
def add_team_role(body: NameRequest, _: Instructor, db: DB, response: Response) -> TeamRole:
    role, created = service.add_team_role(db, body.name)
    if not created:
        response.status_code = status.HTTP_200_OK
    return TeamRole(id=role.id, name=role.name)
