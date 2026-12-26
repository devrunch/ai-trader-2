import hashlib
import json
import logging
import math
import re
import secrets
import subprocess
import threading
import uuid
from dataclasses import dataclass
from importlib.resources import files
from time import monotonic, sleep
from typing import BinaryIO, cast, get_args

from pydantic import JsonValue

from sandbox import supervisor
from sandbox.config import Limit, SandboxConfig
from sandbox.errors import SandboxBusyError, SandboxError

log = logging.getLogger("sandbox.runner")

_SUPERVISOR = files("sandbox").joinpath("supervisor.py").read_text(encoding="utf-8")
# Code that was killed reports this, whichever limit it broke.
_KILLED = 137
_READ_SIZE = 65536
# Room past the output cap for the verdict line.
_VERDICT_ROOM = supervisor.NONCE_LENGTH + 32


@dataclass(frozen=True)
class RunResult:
    exit_code: int
    stdout: str
    stderr: str
    duration_s: float
    killed_by: Limit | None


class _Output:
    """One output stream, kept up to a cap and drained past it so the container never blocks on a full pipe."""

    def __init__(self, stream: BinaryIO, limit: int) -> None:
        self._stream = stream
        self._limit = limit
        self._kept = bytearray()
        self.flooded = False
        self.thread = threading.Thread(target=self._drain, daemon=True)

    def _drain(self) -> None:
        while chunk := self._stream.read(_READ_SIZE):
            room = self._limit + _VERDICT_ROOM - len(self._kept)
            self._kept += chunk[:room]
            self.flooded = self.flooded or len(chunk) > room

    def take_verdict(self, nonce: str) -> str | None:
        """Cuts the supervisor's line out of the stream. Anywhere, as leftover processes may write after it."""
        found = re.search(rb"%b:(\w+)\n" % nonce.encode(), self._kept)
        if not found:
            return None
        verdict = found[1].decode()
        del self._kept[found.start() : found.end()]
        return verdict

    @property
    def over(self) -> bool:
        return self.flooded or len(self._kept) > self._limit

    @property
    def text(self) -> str:
        return self._kept[: self._limit].decode(errors="replace")


class Sandbox:
    """Runs Python in a throwaway container with no network, no credentials and the limits in `SandboxConfig`."""

    def __init__(self, config: SandboxConfig) -> None:
        self.config = config
        self.dockerfile = f"FROM python:{config.python}-slim\n"
        if config.libraries:
            # Wheels only: a source package could run its own code during the build, which has network.
            libraries = " ".join(sorted(config.libraries))
            self.dockerfile += f"RUN pip install --no-cache-dir --only-binary=:all: {libraries}\n"
        self.image = "aitrader-sandbox:" + hashlib.sha256(self.dockerfile.encode()).hexdigest()[:16]
        self._slots = threading.BoundedSemaphore(config.max_concurrent_runs)
        self._build_lock = threading.Lock()
        self._built = False

    def build(self) -> None:
        """Builds the image once per Python version and library set."""
        with self._build_lock:
            if self._built:
                return
            if _docker("image", "inspect", self.image).returncode != 0:
                built = _docker("build", "-t", self.image, "-", stdin=self.dockerfile.encode(), timeout_s=900)
                if built.returncode != 0:
                    raise SandboxError(f"Image build failed: {built.stderr.decode(errors='replace')[-2000:]}")
            self._built = True

    def run(self, code: str, data: JsonValue = None) -> RunResult:
        """Runs `code`, which reads `data` as a global and answers by printing."""
        if not self._slots.acquire(blocking=False):
            raise SandboxBusyError(f"{self.config.max_concurrent_runs} runs are already in progress")
        try:
            self.build()
            return self._run(json.dumps({"code": code, "data": data}).encode())
        finally:
            self._slots.release()

    def _run(self, payload: bytes) -> RunResult:
        nonce = secrets.token_hex(supervisor.NONCE_LENGTH // 2)
        name = f"aitrader-sandbox-{uuid.uuid4().hex}"
        started = monotonic()
        try:
            process = subprocess.Popen(
                self._command(name), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0
            )
        except OSError as error:
            raise SandboxError(f"Docker is not responding: {error}") from error
        limit = self.config.max_output_kb * 1024
        out = _Output(cast(BinaryIO, process.stdout), limit)
        err = _Output(cast(BinaryIO, process.stderr), limit)
        stdin = cast(BinaryIO, process.stdin)
        feed = threading.Thread(target=_feed, args=(stdin, nonce.encode() + payload), daemon=True)
        threads = (feed, out.thread, err.thread)
        for thread in threads:
            thread.start()

        stopped: Limit | None = None
        try:
            while process.poll() is None and stopped is None:
                if out.flooded or err.flooded:
                    stopped = "max_output_kb"
                elif monotonic() - started > self.config.timeout_s:
                    stopped = "timeout_s"
                else:
                    sleep(0.02)
        finally:
            if process.poll() is None:
                _stop(name, process)
        for thread in threads:
            thread.join(timeout=5)

        # A verdict outranks `stopped`: the code may have finished while Docker was still removing the container.
        verdict = err.take_verdict(nonce)
        if verdict is None and stopped is None:
            # Docker is down, the image was pruned, or something outside stopped the container.
            self._built = False
            raise SandboxError(f"The container ended without a verdict: {err.text.strip()[-2000:]}")
        killed_by = "max_output_kb" if out.over or err.over else _limit_in(verdict) if verdict else stopped
        exit_code = _KILLED if killed_by or verdict is None else int(verdict)
        return RunResult(exit_code, out.text, err.text, monotonic() - started, killed_by)

    def _command(self, name: str) -> list[str]:
        c = self.config
        return [
            *("docker", "run", "--rm", "-i", "--name", name, "--pull", "never", "--log-driver", "none"),
            # No IPC namespace, so no /dev/shm: /tmp is the only place to write.
            *("--network", "none", "--ipc", "none", "--read-only", "--user", "65534:65534"),
            *("--cap-drop", "ALL", "--security-opt", "no-new-privileges"),
            *("--tmpfs", f"/tmp:rw,noexec,nosuid,size={c.tmp_mb}m", "--workdir", "/tmp"),  # noqa: S108 - the container's
            # The same value for both means no swap.
            *("--memory", f"{c.memory_mb}m", "--memory-swap", f"{c.memory_mb}m"),
            # One more process for the supervisor.
            *("--cpus", str(c.cpus), "--pids-limit", str(c.max_processes + 1)),
            # Without this, numpy starts a thread per host core and can break max_processes by itself.
            *("--env", f"OMP_NUM_THREADS={math.ceil(c.cpus)}"),
            self.image,
            # The supervisor's timeout is a backstop for when this service dies before it can stop the container.
            *("python", "-I", "-c", _SUPERVISOR, str(c.timeout_s + 10)),
        ]


def _limit_in(verdict: str) -> Limit | None:
    return next((limit for limit in get_args(Limit) if limit == verdict), None)


def _feed(stream: BinaryIO, payload: bytes) -> None:
    view = memoryview(payload)
    try:
        while view:
            view = view[stream.write(view) :]
        stream.close()
    except OSError:
        # The container exited before reading its input; the exit code reports why.
        log.debug("container closed its input early")


def _stop(name: str, process: subprocess.Popen[bytes]) -> None:
    """Removes the container. Repeated because it may still be starting when the limit is broken."""
    try:
        for _ in range(10):
            _docker("rm", "-f", name)
            try:
                process.wait(timeout=1)
                return
            except subprocess.TimeoutExpired:
                continue
        raise SandboxError(f"Could not stop container {name}")
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


def _docker(*args: str, stdin: bytes = b"", timeout_s: float = 30) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(["docker", *args], input=stdin, capture_output=True, timeout=timeout_s, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise SandboxError(f"Docker is not responding: {error}") from error
