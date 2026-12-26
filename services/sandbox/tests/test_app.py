import json
import logging
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import JsonValue

from sandbox.app import create_app
from sandbox.config import SandboxConfig
from sandbox.errors import SandboxBusyError, SandboxError
from sandbox.observability import JsonFormatter
from sandbox.runner import RunResult

TOKEN = "t" * 32
AUTH = {"authorization": f"Bearer {TOKEN}"}
RUN = "/sandbox/v1/run"
KILLED = RunResult(exit_code=137, stdout="before\n", stderr="", duration_s=1.234, killed_by="memory_mb")


class FakeSandbox:
    def __init__(self) -> None:
        self.config = SandboxConfig(max_request_mb=1)
        self.outcome: RunResult | Exception = KILLED
        self.build_error: Exception | None = None
        self.calls: list[tuple[str, JsonValue]] = []

    def build(self) -> None:
        if self.build_error:
            raise self.build_error

    def run(self, code: str, data: JsonValue = None) -> RunResult:
        self.calls.append((code, data))
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


@pytest.fixture
def sandbox() -> FakeSandbox:
    return FakeSandbox()


@pytest.fixture
def client(sandbox: FakeSandbox) -> Iterator[TestClient]:
    with TestClient(create_app(sandbox, TOKEN), raise_server_exceptions=False) as c:
        yield c


def test_runs_the_code_and_answers_in_the_shape_the_node_client_reads(client: TestClient, sandbox: FakeSandbox) -> None:
    res = client.post(RUN, json={"code": "print(1)", "data": {"x": [1]}}, headers=AUTH)
    assert res.status_code == 200
    # packages/sandbox-client parses this same file.
    assert res.json() == json.loads((Path(__file__).parent / "fixtures/run-response.json").read_text(encoding="utf-8"))
    assert sandbox.calls == [("print(1)", {"x": [1]})]


@pytest.mark.parametrize("headers", [{}, {"authorization": "Bearer wrong"}, {"authorization": TOKEN}])
def test_refuses_a_caller_without_the_token(client: TestClient, sandbox: FakeSandbox, headers: dict[str, str]) -> None:
    res = client.post(RUN, json={"code": "print(1)"}, headers={**headers, "x-request-id": "r1"})
    assert res.status_code == 401
    assert res.json() == {"code": "UNAUTHORIZED", "message": "Missing or wrong token", "requestId": "r1"}
    assert sandbox.calls == []


@pytest.mark.parametrize("token", ["", "short"])
def test_refuses_to_start_without_a_long_token(sandbox: FakeSandbox, token: str) -> None:
    with pytest.raises(SandboxError, match="SANDBOX_TOKEN"):
        create_app(sandbox, token)


def test_health_needs_no_token(client: TestClient) -> None:
    res = client.get("/health")
    assert (res.status_code, res.json()) == (200, {"status": "ok"})


def test_stays_up_when_the_image_cannot_be_built(sandbox: FakeSandbox) -> None:
    sandbox.build_error = SandboxError("Docker is not responding")
    with TestClient(create_app(sandbox, TOKEN)) as c:
        assert c.get("/health").status_code == 200


def test_reports_busy_as_unavailable(client: TestClient, sandbox: FakeSandbox) -> None:
    sandbox.outcome = SandboxBusyError("2 runs are already in progress")
    res = client.post(RUN, json={"code": ""}, headers=AUTH)
    assert res.status_code == 503
    assert res.json()["message"] == "2 runs are already in progress"


def test_hides_why_docker_failed(client: TestClient, sandbox: FakeSandbox) -> None:
    sandbox.outcome = SandboxError("secret detail")
    res = client.post(RUN, json={"code": ""}, headers=AUTH)
    assert res.status_code == 503
    assert (res.json()["code"], res.json()["message"]) == ("UNAVAILABLE", "The sandbox is unavailable")


def test_hides_internal_errors(client: TestClient, sandbox: FakeSandbox) -> None:
    sandbox.outcome = RuntimeError("secret detail")
    res = client.post(RUN, json={"code": ""}, headers={**AUTH, "x-request-id": "r2"})
    assert res.status_code == 500
    assert res.json() == {"code": "INTERNAL", "message": "Internal error", "requestId": "r2"}


@pytest.mark.parametrize("body", [{}, {"code": 1}, {"code": "", "timeout_s": 999}])
def test_rejects_a_bad_request(client: TestClient, sandbox: FakeSandbox, body: dict[str, object]) -> None:
    res = client.post(RUN, json=body, headers=AUTH)
    assert (res.status_code, res.json()["code"]) == (422, "VALIDATION_FAILED")
    assert sandbox.calls == []


def test_rejects_a_body_over_the_cap(client: TestClient, sandbox: FakeSandbox) -> None:
    res = client.post(RUN, json={"code": "x" * 1024 * 1024}, headers=AUTH)
    assert (res.status_code, res.json()["code"]) == (413, "VALIDATION_FAILED")
    assert sandbox.calls == []


def test_unknown_routes_are_not_found(client: TestClient) -> None:
    res = client.get("/nope", headers=AUTH)
    assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND")


def test_replaces_an_unsafe_request_id(client: TestClient) -> None:
    assert len(client.get("/health", headers={"x-request-id": "bad id"}).headers["x-request-id"]) == 32


def test_logs_the_outcome_but_never_the_code(client: TestClient, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    client.post(RUN, json={"code": "my_private_code"}, headers=AUTH)
    lines = [json.loads(JsonFormatter().format(r)) for r in caplog.records if r.name.startswith("sandbox.")]
    assert [line["msg"] for line in lines] == ["run", "request"]
    assert (lines[0]["exitCode"], lines[0]["killedBy"]) == (137, "memory_mb")
    assert lines[1]["status"] == 200
    assert "my_private_code" not in json.dumps(lines)
    assert TOKEN not in json.dumps(lines)
