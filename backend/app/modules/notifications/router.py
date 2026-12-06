"""HTTP endpoints of the `notifications` module (REQ-7). Owner: Liwa.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Path, Response

from app.core.deps import DB, CurrentUser
from app.modules.notifications import service
from app.modules.notifications.schemas import NotificationList

router = APIRouter(tags=["notifications"])


@router.get("/notifications", response_model=NotificationList)
def list_notifications(user: CurrentUser, db: DB) -> NotificationList:
    return service.list_notifications(db, user.id)


@router.post("/notifications/{notificationId}/read", status_code=204)
def mark_read(
    notification_id: Annotated[UUID, Path(alias="notificationId")],
    user: CurrentUser,
    db: DB,
) -> Response:
    service.mark_read(db, user.id, notification_id)
    return Response(status_code=204)


@router.post("/notifications/read-all", status_code=204)
def mark_all_read(user: CurrentUser, db: DB) -> Response:
    service.mark_all_read(db, user.id)
    return Response(status_code=204)
