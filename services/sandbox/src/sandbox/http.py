"""The HTTP edge: request ids, the token check, the body cap, one log line per request, and the shared error shape."""

import hmac
import logging
import re
import uuid
from time import perf_counter
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from sandbox.observability import REQUEST_ID

ErrorCode = Literal["VALIDATION_FAILED", "NOT_FOUND", "UNAUTHORIZED", "UNAVAILABLE", "INTERNAL"]
OPEN_PATHS = frozenset({"/health"})

_SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,128}")
access_log = logging.getLogger("sandbox.access")
log = logging.getLogger("sandbox.errors")


class ErrorBody(BaseModel):
    """The error shape shared with the Node API (SRD 11)."""

    code: ErrorCode
    message: str
    requestId: str  # noqa: N815 - wire name


def error_response(status: int, code: ErrorCode, message: str) -> JSONResponse:
    return JSONResponse(ErrorBody(code=code, message=message, requestId=REQUEST_ID.get()).model_dump(), status)


class EdgeMiddleware:
    """Rejects a caller without the token before reading its body, and a body over the cap before parsing it."""

    def __init__(self, app: ASGIApp, token: str, max_body_bytes: int) -> None:
        self.app = app
        self.expected = f"Bearer {token}".encode()
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            await self.app(scope, receive, send)
            return
        if scope["type"] != "http":
            return
        headers = Headers(scope=scope)
        supplied = headers.get("x-request-id", "")
        request_id = supplied if _SAFE_ID.fullmatch(supplied) else uuid.uuid4().hex
        token = REQUEST_ID.set(request_id)
        started = perf_counter()
        status = 0

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)["x-request-id"] = request_id
            await send(message)

        try:
            await self._handle(scope, headers, receive, send_with_id)
        except Exception:
            log.exception("unhandled error")
            if status:
                raise
            await error_response(500, "INTERNAL", "Internal error")(scope, receive, send_with_id)
        finally:
            duration_ms = round((perf_counter() - started) * 1000, 3)
            extra = {"method": scope["method"], "path": scope["path"], "status": status, "durationMs": duration_ms}
            access_log.info("request", extra=extra)
            REQUEST_ID.reset(token)

    async def _handle(self, scope: Scope, headers: Headers, receive: Receive, send: Send) -> None:
        authorization = headers.get("authorization", "").encode("latin-1")
        if scope["path"] not in OPEN_PATHS and not hmac.compare_digest(authorization, self.expected):
            await error_response(401, "UNAUTHORIZED", "Missing or wrong token")(scope, receive, send)
            return
        body = bytearray()
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > self.max_body_bytes:
                too_big = f"Request body exceeds {self.max_body_bytes} bytes"
                await error_response(413, "VALIDATION_FAILED", too_big)(scope, receive, send)
                return
        buffered: list[Message] = [{"type": "http.request", "body": bytes(body), "more_body": False}]

        async def replay() -> Message:
            return buffered.pop() if buffered else await receive()

        await self.app(scope, replay, send)


async def _http_error(_request: Request, exc: Exception) -> JSONResponse:
    status = exc.status_code if isinstance(exc, HTTPException) else 500
    code: ErrorCode = "NOT_FOUND" if status == 404 else "VALIDATION_FAILED"
    return error_response(status, code, str(getattr(exc, "detail", "Internal error")))


async def _validation_error(_request: Request, exc: Exception) -> JSONResponse:
    errors = exc.errors() if isinstance(exc, RequestValidationError) else []
    where = "; ".join(f"{'.'.join(str(part) for part in e['loc'])}: {e['msg']}" for e in errors)
    return error_response(422, "VALIDATION_FAILED", where or "Request validation failed")


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(HTTPException, _http_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
