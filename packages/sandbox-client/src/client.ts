import { withTimeout } from '@aitrader/resilience';
import { z } from 'zod';

const RunResponse = z.object({
  exitCode: z.int(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number(),
  killedBy: z.enum(['timeout_s', 'memory_mb', 'max_processes', 'tmp_mb', 'max_output_kb']).nullable(),
});
const ErrorResponse = z.object({ code: z.string(), message: z.string() });

/** A limit in `services/sandbox/sandbox.yaml`. */
export type SandboxLimit = NonNullable<z.infer<typeof RunResponse>['killedBy']>;
export type SandboxOutput = Omit<z.infer<typeof RunResponse>, 'killedBy'>;

/** The code went over a limit and was killed; `output` is what it wrote before that. */
export class SandboxLimitError extends Error {
  override readonly name = 'SandboxLimitError';

  constructor(readonly limit: SandboxLimit, readonly output: SandboxOutput) {
    super(`The code was killed: it went over ${limit}`);
  }
}

/** The service did not run the code. `status` 503 means busy or Docker down; `code` is unset if it answered in another shape. */
export class SandboxServiceError extends Error {
  override readonly name = 'SandboxServiceError';

  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message);
  }
}

export interface SandboxClientOptions {
  baseUrl: string;
  /** The service's `SANDBOX_TOKEN`. */
  token: string;
  /** Keep it above the service's `timeout_s`, or a slow run fails here before it can report its limit. */
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

export interface SandboxRun {
  /** Python source. It reads `data` as a global and answers by printing. */
  code: string;
  /** Any JSON value. */
  data?: unknown;
  signal?: AbortSignal;
  /** Carried to the service's logs (NFR-OB-1). */
  requestId?: string;
}

export interface SandboxClient {
  /** Resolves when the code ran to its end, also if it failed (`exitCode` is then not 0). Throws `SandboxLimitError` if it was killed. */
  run(run: SandboxRun): Promise<SandboxOutput>;
}

export function createSandboxClient({ baseUrl, token, timeoutMs = 30_000, fetch = globalThis.fetch }: SandboxClientOptions): SandboxClient {
  const url = new URL('/sandbox/v1/run', baseUrl);
  return {
    async run({ code, data = null, signal, requestId }) {
      const { status, payload } = await withTimeout(async callSignal => {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            ...(requestId === undefined ? {} : { 'x-request-id': requestId }),
          },
          body: JSON.stringify({ code, data }),
          signal: callSignal,
        });
        const text = await response.text();
        return { status: response.status, payload: parseJson(text) };
      }, timeoutMs, signal);

      const result = RunResponse.safeParse(payload);
      if (status !== 200 || !result.success) {
        const error = ErrorResponse.safeParse(payload).data;
        throw new SandboxServiceError(status, error?.code, error?.message ?? `Unexpected answer from the sandbox (${String(status)})`);
      }
      const { killedBy, ...output } = result.data;
      if (killedBy) throw new SandboxLimitError(killedBy, output);
      return output;
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
