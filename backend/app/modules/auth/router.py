"""HTTP endpoints of the `auth` module (REQ-1 – 7). Owner: Yosr.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Response, status
from sqlalchemy.orm import Session

from app.core.deps import DB, CurrentUser
from app.core.email import send_email
from app.core.security import clear_session_cookie, set_session_cookie
from app.modules.auth import service
from app.modules.auth.schemas import (
    EmailRequest,
    LoginRequest,
    RegisterRequest,
    RegisterResponse,
    ResetPasswordRequest,
    TokenRequest,
    UpdateMeRequest,
    UserOut,
)

router = APIRouter(tags=["auth"])


def _send(db: Session, background: BackgroundTasks, mail: service.Outgoing | None) -> None:
    """Commit first, then queue the email (Liwa's review of #34).

    FastAPI runs background tasks before get_db's commit at the end of the request, so
    queuing alone could send a link whose token is then rolled back. Committing here
    means a failed commit raises (500, get_db rolls back) and nothing is queued. get_db's
    own commit afterwards has nothing left to do.
    """
    db.commit()
    if mail is not None:
        background.add_task(send_email, mail.to, mail.template, mail.params)


@router.post("/auth/register", status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: DB, background: BackgroundTasks) -> RegisterResponse:
    user, mail = service.register(
        db, full_name=body.full_name, email=body.email, password=body.password
    )
    _send(db, background, mail)
    return RegisterResponse(email=user.email)


@router.post("/auth/verify", status_code=status.HTTP_204_NO_CONTENT)
def verify(body: TokenRequest, db: DB) -> Response:
    service.verify(db, body.token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/auth/resend-verification", status_code=status.HTTP_202_ACCEPTED)
def resend_verification(body: EmailRequest, db: DB, background: BackgroundTasks) -> Response:
    _send(db, background, service.resend_verification(db, body.email))
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post("/auth/login")
def login(body: LoginRequest, db: DB, response: Response) -> UserOut:
    user = service.login(db, email=body.email, password=body.password)
    set_session_cookie(response, user.id)
    return UserOut.of(user)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout() -> Response:
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_session_cookie(response)  # always 204, also without a valid session
    return response


@router.post("/auth/forgot-password", status_code=status.HTTP_202_ACCEPTED)
def forgot_password(body: EmailRequest, db: DB, background: BackgroundTasks) -> Response:
    _send(db, background, service.forgot_password(db, body.email))
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post("/auth/reset-password", status_code=status.HTTP_204_NO_CONTENT)
def reset_password(body: ResetPasswordRequest, db: DB) -> Response:
    service.reset_password(db, token=body.token, password=body.password)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/auth/me")
def me(user: CurrentUser) -> UserOut:
    return UserOut.of(user)


@router.patch("/auth/me")
def update_me(body: UpdateMeRequest, user: CurrentUser, db: DB) -> UserOut:
    return UserOut.of(service.update_me(db, user, language=body.language))
