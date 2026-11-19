"""HTTP endpoints of the `projects` module (REQ-30 – 40). Owner: Sara.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from fastapi import APIRouter

router = APIRouter(tags=["projects"])
