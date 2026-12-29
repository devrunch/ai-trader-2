import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSpec } from '../../../shared/jobs';
import { AlertEvaluatorJob } from './alert-evaluator.job';

describe('AlertEvaluatorJob', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('registers a minute job that warns when a run is slow', async () => {
    const specs: JobSpec[] = [];
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    let ms = 20_000;
    const job = new AlertEvaluatorJob({ register: spec => { specs.push(spec); return Promise.resolve(); } },
      { run: () => Promise.resolve({ groups: 1, fired: 0, ms }) }, 20_000);
    await job.onModuleInit();
    expect(specs[0]).toMatchObject({ name: 'user-alerts', cron: '* * * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 55_000 });
    await specs[0]?.run(new AbortController().signal);
    expect(warn).not.toHaveBeenCalled();
    ms = 20_001;
    await specs[0]?.run(new AbortController().signal);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ ms: 20_001 }));
  });
});
