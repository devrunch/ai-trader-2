# SB-1 internal Python sandbox service

Owner request (2026-12-26): a service, usable only inside this repository, that runs Python in a sandbox; libraries and every limit come from a YAML or JSON file; code over a limit is killed and the error comes back.

## What changed
- `services/sandbox`: FastAPI service, `POST /sandbox/v1/run`. One throwaway container per run: no network, no credentials, read-only, unprivileged. `sandbox.yaml` holds the libraries and limits.
- `packages/sandbox-client`: typed Node client; a killed run throws `SandboxLimitError` naming the limit.
- `scripts/check-python.mjs`: `check:python` now covers both Python services. New scripts `test:sandbox` (real containers, in `check:code`) and `sandbox` (start it).
- `Dockerfile`: copies the new package's manifest, or the production install would miss its dependencies.
- `docs/GAP.md`: FR-AG-14, E20 and NFR-SC-2 updated.

## Tests
- `pnpm test:sandbox`: 35 passed on real containers (every limit, isolation, Docker down, outside kill).
- `services/sandbox` without Docker: 42 passed. `packages/sandbox-client`: 8 passed.
- Node client against the running service, by hand: a result, a memory kill, a busy refusal and a wrong token.
- `docker build --target build .`: the production image still builds with the new package.

## Judgment calls
- **Access:** loopback by default plus a required token (at least 32 characters), since "in repo only" needs more than an unpublished port.
- **Not deployed:** it needs control of Docker, which is root on the host, and the Coolify server hosts other sites. Not in `docker-compose.coolify.yml`.
- **`cpus` never kills:** it is a speed cap; runaway CPU use ends at `timeout_s`.
- **The client is written by hand,** not generated: one endpoint. `services/sandbox/tests/fixtures/run-response.json` is asserted on both sides, so the two cannot drift.
- **No API module yet:** nothing calls it, and an unused module would be dead code (R-8).

- **Verdicts, not exit codes:** the supervisor inside the container signs off with a per-run nonce the code cannot read. No sign-off means the service answers 503, so Docker failing is never reported as the code failing.
- **No `/dev/shm`:** `/tmp` is the only writable place, so `multiprocessing` pools and locks don't work.

## Review
Two adversarial reviewers reported 7 defects; all are fixed, each with a test: SIGINT to PID 1, readable PID 1 memory, a `/tmp` overflow missed when the file is freed at once, writable `/dev/shm`, Docker failures reported as the code's own error, a finished run reported as a timeout, and an outside kill blamed on memory.

## Known limit
Code that catches a "no space left" error and frees the space within about 20 ms goes on running.

## Follow-ups
- A `sandbox` API module (port, gateway with retry and circuit breaker, `SANDBOX_URL` and `SANDBOX_TOKEN` in the config) with its first caller.
- FR-AG-14 also wants output checked against each skill's schema; that belongs to the skill runner.
- A host for it in production.
- Regenerate `architecture/` (new package and service).
