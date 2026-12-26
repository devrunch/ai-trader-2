"""How the runner reads the end of a run, with a local process standing in for `docker run`."""

import subprocess
import sys

import pytest

from sandbox import runner
from sandbox.config import SandboxConfig
from sandbox.errors import SandboxError
from sandbox.runner import RunResult, Sandbox

# newline: the real container is Linux, also when these tests run on Windows.
READ_NONCE = "import sys, time; sys.stderr.reconfigure(newline='\\n'); nonce = sys.stdin.buffer.read(32).decode(); "


def run_with(monkeypatch: pytest.MonkeyPatch, container: str) -> RunResult:
    def docker(*_args: str, **_options: object) -> subprocess.CompletedProcess[bytes]:
        return subprocess.CompletedProcess([], 0, b"", b"")

    monkeypatch.setattr(runner, "_docker", docker)
    box = Sandbox(SandboxConfig(timeout_s=1, max_output_kb=1))
    monkeypatch.setattr(box, "_command", lambda _name: [sys.executable, "-c", READ_NONCE + container])
    return box.run("")


def test_code_that_finished_is_not_a_timeout_when_docker_is_slow_to_exit(monkeypatch: pytest.MonkeyPatch) -> None:
    result = run_with(monkeypatch, "print('done'); print(nonce + ':0', file=sys.stderr, flush=True); time.sleep(1.5)")
    assert result.duration_s > 1
    assert (result.killed_by, result.exit_code, result.stdout.strip()) == (None, 0, "done")


def test_a_run_past_the_deadline_without_a_verdict_is_a_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    result = run_with(monkeypatch, "time.sleep(1.5)")
    assert (result.killed_by, result.exit_code) == ("timeout_s", 137)


def test_an_exit_without_a_verdict_is_never_a_result(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(SandboxError, match="without a verdict: cannot connect"):
        run_with(monkeypatch, "sys.exit('cannot connect')")


def test_finds_the_verdict_among_later_output_and_hides_it(monkeypatch: pytest.MonkeyPatch) -> None:
    result = run_with(monkeypatch, "sys.stderr.write(f'before {nonce}:7\\nafter')")
    assert (result.exit_code, result.stderr) == (7, "before after")
