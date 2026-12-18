"""HTTP endpoints of the `auth` module (REQ-1 – 7). Owner: Yosr.

Paths are written in full (for example "/projects/{project_id}/..."): main.py adds
the "/api/v1" prefix. Do not add a prefix here, several modules share "/projects".
"""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Request, Response, status
from sqlalchemy.orm import Session

from app.core import rate_limit
from app.core.deps import DB, CurrentUser
from app.core.email import send_email
from app.core.errors import AppError
from app.core.rate_limit import client_ip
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
def register(
    body: RegisterRequest, request: Request, db: DB, background: BackgroundTasks
) -> RegisterResponse:
    rate_limit.check(rate_limit.REGISTER_IP, client_ip(request))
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
def resend_verification(
    body: EmailRequest, request: Request, db: DB, background: BackgroundTasks
) -> Response:
    rate_limit.check(rate_limit.RESEND_IP, client_ip(request))
    rate_limit.check(rate_limit.RESEND_EMAIL, body.email)
    _send(db, background, service.resend_verification(db, body.email))
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post("/auth/login")
def login(body: LoginRequest, request: Request, db: DB, response: Response) -> UserOut:
    # Per IP every attempt counts; per email only failed ones, and 5 failures lock that
    # address for 15 minutes, also for the right password (no guessing in the meantime).
    rate_limit.check(rate_limit.LOGIN_IP, client_ip(request))
    rate_limit.check(rate_limit.LOGIN_EMAIL, body.email, count=False)
    try:
        user = service.login(db, email=body.email, password=body.password)
    except AppError as error:
        if error.code == "INVALID_CREDENTIALS":
            rate_limit.record(rate_limit.LOGIN_EMAIL, body.email)
        raise
    rate_limit.clear(rate_limit.LOGIN_EMAIL, body.email)
    set_session_cookie(response, user.id, user.password_hash)
    return UserOut.of(user)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout() -> Response:
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_session_cookie(response)  # always 204, also without a valid session
    return response


@router.post("/auth/forgot-password", status_code=status.HTTP_202_ACCEPTED)
def forgot_password(
    body: EmailRequest, request: Request, db: DB, background: BackgroundTasks
) -> Response:
    rate_limit.check(rate_limit.FORGOT_IP, client_ip(request))
    rate_limit.check(rate_limit.FORGOT_EMAIL, body.email)
    _send(db, background, service.forgot_password(db, body.email))
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post("/auth/reset-password", status_code=status.HTTP_204_NO_CONTENT)
def reset_password(body: ResetPasswordRequest, db: DB, background: BackgroundTasks) -> Response:
    # The new password also ends every other session (current_user compares the password
    # fingerprint in the cookie). The browser that reset it has to log in again.
    _send(db, background, service.reset_password(db, token=body.token, password=body.password))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/auth/me")
def me(user: CurrentUser) -> UserOut:
    return UserOut.of(user)


@router.patch("/auth/me")
def update_me(body: UpdateMeRequest, user: CurrentUser, db: DB) -> UserOut:
    return UserOut.of(service.update_me(db, user, language=body.language))
