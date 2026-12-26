import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal, Protocol

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, JsonValue
from pydantic.alias_generators import to_camel
from starlette.concurrency import run_in_threadpool

from sandbox.config import Limit, SandboxConfig
from sandbox.errors import SandboxBusyError, SandboxError
from sandbox.http import EdgeMiddleware, ErrorBody, error_response, install_error_handlers
from sandbox.runner import RunResult

MIN_TOKEN_LENGTH = 32
log = logging.getLogger("sandbox.app")


class Runner(Protocol):
    @property
    def config(self) -> SandboxConfig: ...
    def build(self) -> None: ...
    def run(self, code: str, data: JsonValue = None) -> RunResult: ...


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    data: JsonValue = None


class RunResponse(BaseModel):
    """`killedBy` names the `sandbox.yaml` limit that was broken; an ordinary error is a non-zero `exitCode`."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int
    killed_by: Limit | None


def create_app(sandbox: Runner, token: str) -> FastAPI:
    if len(token) < MIN_TOKEN_LENGTH:
        raise SandboxError(f"SANDBOX_TOKEN must be at least {MIN_TOKEN_LENGTH} characters")

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        try:
            await run_in_threadpool(sandbox.build)
        except SandboxError:
            # Docker may come up later: every run builds the image if it is missing.
            log.exception("image not ready")
        yield

    app = FastAPI(title="AI Trader sandbox", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    install_error_handlers(app)
    app.add_middleware(EdgeMiddleware, token=token, max_body_bytes=sandbox.config.max_request_mb * 1024 * 1024)

    @app.get("/health")
    def health() -> Health:
        return Health()

    @app.post("/sandbox/v1/run", response_model=RunResponse, responses={503: {"model": ErrorBody}})
    async def run(body: RunRequest) -> RunResponse | JSONResponse:
        try:
            result = await run_in_threadpool(sandbox.run, body.code, body.data)
        except SandboxBusyError as error:
            return error_response(503, "UNAVAILABLE", str(error))
        except SandboxError:
            log.exception("run failed")
            return error_response(503, "UNAVAILABLE", "The sandbox is unavailable")
        log.info("run", extra={"exitCode": result.exit_code, "killedBy": result.killed_by})
        return RunResponse(
            exit_code=result.exit_code,
            stdout=result.stdout,
            stderr=result.stderr,
            duration_ms=round(result.duration_s * 1000),
            killed_by=result.killed_by,
        )

    return app
