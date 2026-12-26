"""PID 1 of every sandbox container; the host passes this file's source to `python -c`.

Starts the code as its child, stops the container when a limit is broken, and signs off with one verdict line on
stderr: `<nonce>:<limit or exit code>`. The host trusts nothing else, and the code never sees the nonce. When PID 1
exits, the kernel kills everything left in the container.
"""

import ctypes
import os
import signal
import subprocess
import sys
import time

NONCE_LENGTH = 32
PR_SET_DUMPABLE = 4

# Stays the kernel's first choice when memory runs out, so the supervisor survives to report it.
# An uncaught "no space left" ends in SIGUSR2: the file is often deleted before the supervisor can see /tmp full.
BOOTSTRAP = """
import errno, json, os, signal, sys, traceback
with open('/proc/self/oom_score_adj', 'w') as f:
    f.write('1000')
p = json.loads(sys.stdin.buffer.read())
try:
    exec(compile(p['code'], 'main.py', 'exec'), {'__name__': '__main__', 'data': p['data']})
except OSError as error:
    if error.errno != errno.ENOSPC:
        raise
    traceback.print_exc()
    sys.stdout.flush()
    os.kill(os.getpid(), signal.SIGUSR2)
"""


def protect_from_the_code() -> None:
    """The code runs as the same user: without this it could interrupt PID 1 or read and write its memory."""
    # Python handles SIGINT by default; the kernel drops unhandled signals sent to PID 1 from inside.
    signal.signal(signal.SIGINT, signal.SIG_DFL)
    if ctypes.CDLL(None).prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0:
        raise OSError("prctl(PR_SET_DUMPABLE) failed")


def read_nonce() -> bytes:
    """Read unbuffered: the rest of stdin belongs to the code."""
    nonce = b""
    while len(nonce) < NONCE_LENGTH:
        chunk = os.read(0, NONCE_LENGTH - len(nonce))
        if not chunk:
            raise OSError("no nonce on stdin")
        nonce += chunk
    return nonce


def cgroup_count(file: str, key: str) -> int:
    with open("/sys/fs/cgroup/" + file) as f:
        return int(dict(line.split() for line in f)[key])


def broken_limit(deadline: float) -> str | None:
    if cgroup_count("memory.events", "oom_kill"):
        return "memory_mb"
    if cgroup_count("pids.events", "max"):
        return "max_processes"
    if os.statvfs(".").f_bavail == 0:
        return "tmp_mb"
    if time.monotonic() > deadline:
        return "timeout_s"
    return None


def supervise(deadline: float) -> str:
    broken_limit(deadline)  # Fails here, before the code starts, on a host without cgroup v2.
    child = subprocess.Popen([sys.executable, "-I", "-c", BOOTSTRAP]).pid
    while True:
        # Any child: orphans of the code are reaped here, or they would count as processes.
        pid, status = os.waitpid(-1, os.WNOHANG)
        if limit := broken_limit(deadline):
            return limit
        if pid == child:
            break
        if pid == 0:
            time.sleep(0.02)
    code = os.waitstatus_to_exitcode(status)
    if code == -signal.SIGUSR2:
        return "tmp_mb"
    return str(128 - code if code < 0 else code)


def sign_off(nonce: bytes, verdict: str) -> None:
    while True:
        try:
            # The code shares this pipe and may have made it non-blocking.
            os.set_blocking(2, True)
            os.write(2, nonce + b":" + verdict.encode() + b"\n")
            return
        except BlockingIOError:
            time.sleep(0.01)


def main() -> None:
    protect_from_the_code()
    nonce = read_nonce()
    sign_off(nonce, supervise(time.monotonic() + float(sys.argv[1])))


if __name__ == "__main__":
    main()
    # No interpreter shutdown between the verdict and the kill.
    os._exit(0)
