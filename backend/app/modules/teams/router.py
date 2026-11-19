"""HTTP endpoints of the `teams` module (REQ-27 – 29, REQ-58 – 62). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from fastapi import APIRouter

router = APIRouter(tags=["teams"])
