"""Real containers: what the code can do, and that every limit kills it and says which one."""

import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from pydantic import JsonValue

from sandbox.config import Limit, SandboxConfig
from sandbox.errors import SandboxBusyError, SandboxError
from sandbox.runner import Sandbox

pytestmark = pytest.mark.docker

CONFIG = SandboxConfig.load(Path(__file__).parents[1] / "sandbox.yaml")
CAPS = "import os; print(os.getuid(), [l for l in open('/proc/self/status') if l.startswith('CapEff')][0].split()[1])"

SIGNALS_PID_1 = """
import os, signal, time
for number in signal.valid_signals():
    os.kill(1, number)
time.sleep(0.2)
print('alive')
"""


def sandbox(**changes: object) -> Sandbox:
    return Sandbox(SandboxConfig.model_validate({**CONFIG.model_dump(), **changes}))


@pytest.mark.parametrize(
    ("code", "data", "stdout"),
    [
        ("import numpy as np; print(np.mean(data['x']))", {"x": [1, 2, 6]}, "3.0"),
        ("print(data)", "₹ é", "₹ é"),
        ("print(len(data))", "a" * 5_000_000, "5000000"),
        ("open('a', 'w').write('1'); print(open('a').read())", None, "1"),
        (SIGNALS_PID_1, None, "alive"),
        (CAPS, None, "65534 0000000000000000"),
        ("import os; print([k for k in os.environ if 'TOKEN' in k])", None, "[]"),
    ],
    ids=["numpy", "unicode", "5 MB input", "writes to tmp", "cannot signal pid 1", "unprivileged", "no token"],
)
def test_runs_code(code: str, data: JsonValue, stdout: str) -> None:
    result = sandbox().run(code, data)
    assert (result.exit_code, result.killed_by, result.stdout.strip()) == (0, None, stdout)


@pytest.mark.parametrize(
    ("code", "exit_code", "stderr"),
    [
        ("1/0", 1, "ZeroDivisionError"),
        ("import sys; sys.exit(3)", 3, ""),
        ("import socket; socket.create_connection(('1.1.1.1', 443), 3)", 1, "unreachable"),
        ("open('/usr/x', 'w')", 1, "Read-only"),
        ("import pandas", 1, "ModuleNotFoundError"),
        ("import os; os.kill(os.getpid(), 9)", 137, ""),
        ("import sys; sys.stderr.write('0' * 32 + ':memory_mb\\n'); sys.exit(5)", 5, ":memory_mb"),
        ("open('/dev/shm/a', 'w')", 1, "No such file"),
        ("open('/proc/1/mem', 'r+b')", 1, "Permission denied"),
        ("import os; os.listdir('/proc/1/fd')", 1, "Permission denied"),
    ],
)
def test_reports_the_codes_own_failure_without_blaming_a_limit(code: str, exit_code: int, stderr: str) -> None:
    result = sandbox().run(code)
    assert (result.exit_code, result.killed_by) == (exit_code, None)
    assert stderr in result.stderr


CHILD_OOM = "import subprocess, sys\nsubprocess.run([sys.executable, '-c', 'x = bytearray(10**9)'])"
THREADS = "import threading, time\nfor _ in range(9): threading.Thread(target=time.sleep, args=(5,)).start()"
FORKS_THEN_INTERRUPTS = """
import os, signal, time
try:
    while True:
        if os.fork() == 0: time.sleep(5)
except OSError:
    os.kill(1, signal.SIGINT)
time.sleep(5)
"""
FREES_FULL_TMP = "import tempfile\nwith tempfile.NamedTemporaryFile() as f: f.write(b'x' * 100 * 2**20)"
BLOCKS_STDERR = "import os\nos.set_blocking(2, False)\nx = bytearray(10**9)"
HIDES_FULL_TMP = "try:\n f = open('a', 'wb', 0)\n while True: f.write(b'x' * 65536)\nexcept OSError: pass"


@pytest.mark.parametrize(
    ("limit", "changes", "code"),
    [
        ("timeout_s", {"timeout_s": 3}, "while True: pass"),
        ("memory_mb", {}, "x = bytearray(10**9)"),
        ("memory_mb", {}, CHILD_OOM),
        ("max_processes", {}, "import os\nwhile True: os.fork()"),
        ("max_processes", {"max_processes": 3}, THREADS),
        ("max_processes", {"max_processes": 8}, FORKS_THEN_INTERRUPTS),
        ("tmp_mb", {}, HIDES_FULL_TMP),
        ("tmp_mb", {}, FREES_FULL_TMP),
        ("memory_mb", {}, BLOCKS_STDERR),
        ("max_output_kb", {}, "while True: print('x' * 1000)"),
        ("max_output_kb", {}, "import sys; sys.stderr.write('x' * 400_000)"),
    ],
)
def test_kills_code_over_a_limit_and_names_it(limit: Limit, changes: dict[str, object], code: str) -> None:
    result = sandbox(**changes).run("print('before', flush=True)\n" + code)
    assert (result.killed_by, result.exit_code) == (limit, 137)
    assert result.stdout.startswith("before")
    assert len(result.stdout) <= CONFIG.max_output_kb * 1024


def test_output_of_exactly_the_cap_is_kept() -> None:
    result = sandbox(max_output_kb=1).run("print('x' * 1023)")
    assert (result.killed_by, len(result.stdout)) == (None, 1024)


def test_docker_going_down_is_not_the_codes_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    box = sandbox()
    box.build()
    monkeypatch.setenv("DOCKER_HOST", "tcp://127.0.0.1:1")
    with pytest.raises(SandboxError, match="without a verdict"):
        box.run("print(1)")


def test_a_container_removed_from_outside_is_not_blamed_on_a_limit() -> None:
    box = sandbox()
    box.build()
    with ThreadPoolExecutor(1) as pool:
        run = pool.submit(box.run, "import time; time.sleep(8)")
        time.sleep(1.5)
        listed = subprocess.run(
            ["docker", "ps", "-q", "--filter", f"ancestor={box.image}"], capture_output=True, check=True
        )
        subprocess.run(["docker", "kill", *listed.stdout.decode().split()], capture_output=True, check=True)
        with pytest.raises(SandboxError, match="without a verdict"):
            run.result()


def test_refuses_a_run_over_max_concurrent_runs_and_frees_the_slot_after() -> None:
    box = sandbox(max_concurrent_runs=1)
    box.build()
    with ThreadPoolExecutor(1) as pool:
        first = pool.submit(box.run, "import time; time.sleep(2)")
        time.sleep(0.5)
        with pytest.raises(SandboxBusyError):
            box.run("print(1)")
        assert first.result().exit_code == 0
    assert box.run("print(1)").exit_code == 0


def test_rebuilds_after_the_image_was_removed() -> None:
    box = sandbox(libraries=[])
    box.build()
    subprocess.run(["docker", "rmi", "-f", box.image], check=True, capture_output=True)
    with pytest.raises(SandboxError, match="without a verdict"):
        box.run("print(1)")
    assert box.run("print(1)").stdout == "1\n"


def test_reports_a_library_version_that_does_not_exist() -> None:
    with pytest.raises(SandboxError, match="No matching distribution"):
        sandbox(libraries=["numpy==99.99.99"]).build()


def test_leaves_no_container_behind() -> None:
    sandbox(timeout_s=3).run("while True: pass")
    listed = subprocess.run(
        ["docker", "ps", "-aq", "--filter", "name=aitrader-sandbox-"], capture_output=True, check=True
    )
    assert listed.stdout == b""
