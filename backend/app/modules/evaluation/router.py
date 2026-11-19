"""HTTP endpoints of the `evaluation` module (REQ-46, REQ-55 – 57). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from fastapi import APIRouter

router = APIRouter(tags=["evaluation"])
