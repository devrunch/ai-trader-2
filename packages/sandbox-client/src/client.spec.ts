import { readFileSync } from 'node:fs';
import { AbortedError, TimeoutError } from '@aitrader/resilience';
import { describe, expect, it, vi } from 'vitest';
import { createSandboxClient, SandboxLimitError, SandboxServiceError } from './index.js';

type Fetch = typeof globalThis.fetch;
const output = { exitCode: 0, stdout: '3.0\n', stderr: '', durationMs: 900 };
// The Python service's tests assert it answers with this same file.
const killed: unknown = JSON.parse(readFileSync(new URL('../../../services/sandbox/tests/fixtures/run-response.json', import.meta.url), 'utf8'));

const answer = (body: unknown, status = 200) => vi.fn<Fetch>(() => Promise.resolve(Response.json(body, { status })));
const hang: Fetch = (_url, init) => new Promise((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')); });
});
const client = (fetch: Fetch, timeoutMs?: number) =>
  createSandboxClient({ baseUrl: 'http://127.0.0.1:8200', token: 'secret', fetch, ...(timeoutMs === undefined ? {} : { timeoutMs }) });

describe('createSandboxClient', () => {
  it('sends the code, data, token and request id, and returns the output', async () => {
    const fetch = answer({ ...output, killedBy: null });
    await expect(client(fetch).run({ code: 'print(1)', data: { x: 1 }, requestId: 'r1' })).resolves.toEqual(output);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toEqual(new URL('http://127.0.0.1:8200/sandbox/v1/run'));
    expect(init).toMatchObject({ method: 'POST', body: '{"code":"print(1)","data":{"x":1}}' });
    expect(init?.headers).toEqual({ authorization: 'Bearer secret', 'content-type': 'application/json', 'x-request-id': 'r1' });
  });

  it('returns the output of code that failed by itself', async () => {
    const failed = { ...output, exitCode: 1, stderr: 'ZeroDivisionError' };
    await expect(client(answer({ ...failed, killedBy: null })).run({ code: '1/0' })).resolves.toEqual(failed);
  });

  it('throws SandboxLimitError with the limit and the output so far when the code was killed', async () => {
    const error = await client(answer(killed)).run({ code: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SandboxLimitError);
    expect(error).toMatchObject({
      message: 'The code was killed: it went over memory_mb', limit: 'memory_mb',
      output: { exitCode: 137, stdout: 'before\n', stderr: '', durationMs: 1234 },
    });
  });

  it('throws SandboxServiceError with the status and code when the service refuses', async () => {
    const error = await client(answer({ code: 'UNAVAILABLE', message: 'busy', requestId: 'r' }, 503)).run({ code: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SandboxServiceError);
    expect(error).toMatchObject({ status: 503, code: 'UNAVAILABLE', message: 'busy' });
  });

  it.each([
    ['a proxy error page', () => new Response('<html>', { status: 502 }), 502],
    ['a 200 in another shape', () => Response.json({ hello: 1 }), 200],
  ])('throws SandboxServiceError for %s', async (_name, respond, status) => {
    const run = client(() => Promise.resolve(respond())).run({ code: 'x' });
    await expect(run).rejects.toMatchObject({ name: 'SandboxServiceError', status, code: undefined });
  });

  it('times out', async () => {
    await expect(client(hang, 5).run({ code: 'x' })).rejects.toBeInstanceOf(TimeoutError);
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const run = client(hang).run({ code: 'x', signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(AbortedError);
  });
});
