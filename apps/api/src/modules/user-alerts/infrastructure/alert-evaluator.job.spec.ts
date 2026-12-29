import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadinessResult } from '../../../shared/health';
import type { JobSpec } from '../../../shared/jobs';
import { EvaluatorHeartbeat } from '../application/index';
import { AlertEvaluatorJob } from './alert-evaluator.job';

async function setup() {
  const state = { now: 1_000_000, ms: 20_000, lagNs: 100e6, fail: false, specs: [] as JobSpec[] };
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  const checks = new Map<string, () => Promise<ReadinessResult>>();
  const afterRun = vi.fn(() => Promise.resolve());
  const loop = { enable: vi.fn(), disable: vi.fn(), reset: vi.fn(), percentile: vi.fn(() => state.lagNs) };
  const job = new AlertEvaluatorJob(
    { register: spec => { state.specs.push(spec); return Promise.resolve(); } },
    { run: () => {
      state.now += state.ms;
      return state.fail ? Promise.reject(new Error('db down')) : Promise.resolve({ groups: 1, fired: 0, ms: state.ms });
    } },
    { register: (name, check) => { checks.set(name, check); } },
    { warnMs: 20_000, lagWarnMs: 100, clock: () => state.now, heartbeat: new EvaluatorHeartbeat(() => state.now), loop, afterRun },
  );
  await job.onModuleInit();
  const run = async (): Promise<void> => { await state.specs[0]?.run(new AbortController().signal); };
  const ready = (): Promise<ReadinessResult> | undefined => checks.get('user-alerts')?.();
  return { state, job, run, ready, warn, loop, afterRun };
}

describe('AlertEvaluatorJob', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('registers a minute job that warns when a run is slow', async () => {
    const { state, run, warn } = await setup();
    expect(state.specs[0]).toMatchObject({ name: 'user-alerts', cron: '* * * * *', tz: 'Asia/Kolkata', graceMs: 0, maxRuntimeMs: 55_000 });
    await run();
    expect(warn).not.toHaveBeenCalled();
    state.ms = 20_001;
    await run();
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ ms: 20_001 }));
  });

  it('warns about a slow run that was aborted', async () => {
    const { state, run, warn } = await setup();
    state.fail = true;
    state.ms = 55_000;
    await expect(run()).rejects.toThrow('db down');
    expect(warn).toHaveBeenCalledWith({ message: 'alerts check did not finish', ms: 55_000 });
  });

  it('warns when the event loop lags and starts a new sample each run', async () => {
    const { state, job, run, warn, loop } = await setup();
    await run();
    expect(warn).not.toHaveBeenCalled();
    state.lagNs = 101e6;
    await run();
    expect(warn).toHaveBeenCalledWith({ message: 'event loop lagging', p99Ms: 101 });
    expect(loop.percentile).toHaveBeenCalledWith(99);
    expect(loop.reset).toHaveBeenCalledTimes(2);
    job.onModuleDestroy();
    expect(loop.disable).toHaveBeenCalledOnce();
  });

  it('reports stale when the last successful run is older than 180 s', async () => {
    const { state, run, ready } = await setup();
    state.ms = 0;
    expect(await ready()).toEqual({ status: 'up' });
    state.now += 180_000;
    expect(await ready()).toEqual({ status: 'up' });
    state.now += 1;
    expect(await ready()).toEqual({ status: 'down', reason: 'alerts not checked for over 180 s' });
    state.fail = true;
    await expect(run()).rejects.toThrow('db down');
    expect(await ready()).toMatchObject({ status: 'down' });
    state.fail = false;
    await run();
    expect(await ready()).toEqual({ status: 'up' });
  });

  it('runs the follow-up after every run, also a failed one, and only warns when it rejects', async () => {
    const { state, run, afterRun, warn } = await setup();
    await run();
    state.fail = true;
    afterRun.mockRejectedValueOnce(new Error('reload broke'));
    await expect(run()).rejects.toThrow('db down');
    expect(afterRun).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith('alerts: after-run step failed: reload broke'); });
  });
});
