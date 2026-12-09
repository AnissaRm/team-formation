"""HTTP endpoints of the `profiles` module (REQ-8 – 13). Owner: Yosr.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from __future__ import annotations

from fastapi import APIRouter

from app.core.deps import DB, Student
from app.modules.profiles import service
from app.modules.profiles.schemas import Profile, ProfileInput, ProjectSnapshotInfo

router = APIRouter(tags=["profiles"])


@router.get("/profile")
def get_profile(student: Student, db: DB) -> Profile:
    return service.get(db, student)


@router.put("/profile")
def save_profile(body: ProfileInput, student: Student, db: DB) -> Profile:
    return service.save(db, student, body)


@router.get("/profile/project-snapshots")
def project_snapshots(student: Student, db: DB) -> list[ProjectSnapshotInfo]:
    return service.project_snapshots(db, student)
