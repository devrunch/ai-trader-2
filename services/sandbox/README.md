# Sandbox service

Runs Python in a throwaway Docker container and returns what it printed. Internal to this repository: it listens on loopback and answers only callers that send its token.

For reviewed scripts (SRD FR-AG-14). Code the assistant writes stays off the server (FR-AG-7), so don't give the agent a tool that sends its own code here.

## What a run can do
- **Reach:** no network, no credentials, no host files, read-only filesystem except `/tmp`, an unprivileged user. There is no `/dev/shm`, so `multiprocessing` pools and locks don't work; `subprocess` and threads do.
- **Input and output:** the code reads the global `data` (any JSON value) and answers by printing.
- **Limits and libraries:** all in [sandbox.yaml](sandbox.yaml). Code that catches a "no space left" error and frees the space at once can go on running; every other broken limit always ends the run. Libraries are exact pins with prebuilt wheels, built into the image when the service starts, never installed during a run.

## Endpoints
- `GET /health` → `{ "status": "ok" }`, no token. It says the service is up, not that Docker is.
- `POST /sandbox/v1/run` with `Authorization: Bearer <SANDBOX_TOKEN>` and `{ code, data? }` → `{ exitCode, stdout, stderr, durationMs, killedBy }`

| Outcome | Answer |
|---|---|
| The code finished | 200, `exitCode` 0 |
| The code failed by itself | 200, `exitCode` not 0, traceback in `stderr` |
| The code went over a limit and was killed | 200, `killedBy` is the `sandbox.yaml` key, `exitCode` 137, output so far included |
| Wrong token, bad request, body over `max_request_mb` | 401, 422, 413 |
| `max_concurrent_runs` reached, Docker down, or the container stopped from outside | 503 |

## Use it from Node
```ts
import { createSandboxClient, SandboxLimitError } from '@aitrader/sandbox-client';

const sandbox = createSandboxClient({ baseUrl: 'http://127.0.0.1:8200', token });
const { exitCode, stdout } = await sandbox.run({ code: "print(sum(data['x']))", data: { x: [1, 2] } });
// A killed run throws SandboxLimitError: error.limit is 'memory_mb', error.output is what it printed first.
```

## Run
Needs [uv](https://docs.astral.sh/uv/) and Docker (a host with cgroup v2). `SANDBOX_TOKEN` is any secret of at least 32 characters.

```sh
export SANDBOX_TOKEN=$(openssl rand -hex 32)
pnpm sandbox   # 127.0.0.1:8200; the first start builds the image
```

Restart it after changing `sandbox.yaml`.

**Where it may run:** the service controls Docker, which is root on that machine. Run it on a host of its own, never in the API container or with the Docker socket mounted on the shared server. It is not part of `docker-compose.coolify.yml`.

## Check
```sh
pnpm check:python   # lint, format, types, tests without Docker
pnpm test:sandbox   # real containers: every limit and the isolation
```

Both run inside `pnpm check:code`.
