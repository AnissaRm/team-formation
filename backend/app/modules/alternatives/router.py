"""HTTP endpoints of the `alternatives` module (REQ-51 – 54). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from fastapi import APIRouter

router = APIRouter(tags=["alternatives"])
