"""AppError and the exception handlers that produce the contract's error shape (section 4):

    {"error": {"code": "LINK_LIMIT_SELF", "details": {...}, "fields": {"lockAt": "IN_PAST"}}}

The back end never sends user-facing sentences; the front end translates `code`.

Usage in a service:
    raise AppError("LINK_LIMIT_SELF", 409, details={"pendingReceived": 2, "max": 3})
    raise AppError("VALIDATION_ERROR", 422, fields={"lockAt": "IN_PAST"})
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger(__name__)

# Field problem codes allowed in error.fields (contract section 4).
FIELD_CODES = {
    "REQUIRED",
    "TOO_SHORT",
    "TOO_LONG",
    "INVALID_EMAIL",
    "NOT_IN_LIST",
    "OUT_OF_RANGE",
    "IN_PAST",
    "DUPLICATE",
}


class AppError(Exception):
    def __init__(
        self,
        code: str,
        status: int,
        details: dict[str, Any] | None = None,
        fields: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(code)
        self.code = code
        self.status = status
        self.details = details
        self.fields = fields
        self.headers = headers  # e.g. Retry-After on 429 RATE_LIMITED


# Shortcuts for the errors every module raises.
def not_authenticated() -> AppError:
    return AppError("NOT_AUTHENTICATED", 401)


def forbidden() -> AppError:
    return AppError("FORBIDDEN", 403)


def not_found() -> AppError:
    return AppError("NOT_FOUND", 404)


def error_body(code: str, details: dict | None = None, fields: dict | None = None) -> dict:
    error: dict[str, Any] = {"code": code}
    if details is not None:
        error["details"] = details
    if fields is not None:
        error["fields"] = fields
    return {"error": error}


def _field_code(err: dict) -> str:
    kind = err.get("type", "")
    if kind == "missing":
        return "REQUIRED"
    if kind in {"string_too_short", "too_short"}:
        return "TOO_SHORT"
    if kind in {"string_too_long", "too_long"}:
        return "TOO_LONG"
    if kind in {"literal_error", "enum"}:
        return "NOT_IN_LIST"
    if "email" in str(err.get("msg", "")).lower():
        return "INVALID_EMAIL"
    # Wrong type, number limits, bad format: the contract has no closer code.
    return "OUT_OF_RANGE"


def _field_name(loc: tuple) -> str:
    parts = [str(p) for p in loc if p not in ("body", "query", "path", "header", "cookie")]
    return ".".join(parts) or "body"


_STATUS_CODES = {
    400: "VALIDATION_ERROR",
    401: "NOT_AUTHENTICATED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "NOT_FOUND",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMITED",
}


async def _app_error(_: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        error_body(exc.code, exc.details, exc.fields), status_code=exc.status, headers=exc.headers
    )


async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    fields: dict[str, str] = {}
    for err in exc.errors():
        fields.setdefault(_field_name(tuple(err.get("loc", ()))), _field_code(err))
    return JSONResponse(error_body("VALIDATION_ERROR", fields=fields), status_code=422)


async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    code = _STATUS_CODES.get(exc.status_code, "INTERNAL_ERROR")
    return JSONResponse(
        error_body(code), status_code=exc.status_code, headers=getattr(exc, "headers", None)
    )


async def _unexpected(_: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled error", exc_info=exc)
    return JSONResponse(error_body("INTERNAL_ERROR"), status_code=500)


def install_error_handlers(app: FastAPI) -> None:
    """Called once by main.py (Anissa)."""
    app.add_exception_handler(AppError, _app_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(Exception, _unexpected)
