"""HTTP endpoints of the `generation` module (REQ-41 – 50, PERF-2). Owner: Anissa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from fastapi import APIRouter

router = APIRouter(tags=["generation"])
