import { describe, expect, it, vi } from 'vitest';
import type { Bar, IndicatorResult } from '@aitrader/contracts';
import { LiveIndicators, type IndicatorEngine } from './live-indicators';
import type { SubscriptionRef } from './live-subscriptions';

const subs: Record<string, SubscriptionRef> = {
  's1': { id: '00000000-0000-4000-8000-0000000000a1', socketId: 'sock1', instrumentId: 'NSE:INFY', interval: '5' },
  's2': { id: '00000000-0000-4000-8000-0000000000a2', socketId: 'sock2', instrumentId: 'NSE:INFY', interval: '5' },
};
const bar = (time: number, close: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 1 });
const sma = { kind: 'builtin' as const, id: 'sma', inputs: { length: 2 } };

function setup() {
  const closed = vi.fn();
  const open = vi.fn<IndicatorEngine['open']>(() => {
    const result: IndicatorResult = { instrumentId: 'NSE:INFY', resolvedId: 'NSE:INFY', interval: '5', ref: 'builtin:sma@1', inputs: { length: 2 },
      times: [1000, 2000], plots: [{ id: 'ma', values: [null, 10] }], status: { state: 'ok' } };
    return Promise.resolve({ result, stream: { push: (b: Bar) => Promise.resolve({ barTime: b.time, values: { ma: b.close } }), close: closed } });
  });
  const sent: Array<[string, string, unknown]> = [];
  const warn = vi.fn<(message: string) => void>();
  const live = new LiveIndicators({ describe: (socketId, id) => Object.values(subs).find(s => s.id === id && s.socketId === socketId) ?? null },
    { open }, (socketId, event, payload) => { sent.push([socketId, event, payload]); }, warn);
  return { live, open, closed, sent, warn };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('LiveIndicators (FR-IN-5)', () => {
  it('two sockets with the same indicator share one instance, and each bar is applied once', async () => {
    const { live, open, sent } = setup();
    expect(await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'a', indicator: sma }] })).toMatchObject({ ok: true, results: [{ instanceId: 'a' }] });
    await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ instanceId: 'b', indicator: { ...sma, inputs: { length: 2 } } }] });
    expect(open).toHaveBeenCalledTimes(1);
    live.bar(subs.s1 as SubscriptionRef, bar(3000, 12), 7);
    live.bar(subs.s2 as SubscriptionRef, bar(3000, 12), 7); // same bar through the second subscription
    await flush();
    expect(sent).toEqual([
      ['sock1', 'indicator', { subscriptionId: subs.s1?.id, instanceId: 'a', barTime: 3000, values: { ma: 12 }, seq: 7 }],
      ['sock2', 'indicator', { subscriptionId: subs.s2?.id, instanceId: 'b', barTime: 3000, values: { ma: 12 }, seq: 7 }],
    ]);
  });

  it('a late joiner gets the series as it stands, including live updates', async () => {
    const { live } = setup();
    await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'a', indicator: sma }] });
    live.bar(subs.s1 as SubscriptionRef, bar(3000, 12), 7);
    live.bar(subs.s1 as SubscriptionRef, bar(3000, 13), 8); // the forming bar again
    await flush();
    const ack = await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ instanceId: 'b', indicator: sma }] });
    expect(ack).toMatchObject({ ok: true, results: [{ result: { times: [1000, 2000, 3000], plots: [{ values: [null, 10, 13] }] } }] });
  });

  it('closes the instance when its last listener leaves', async () => {
    const { live, closed } = setup();
    await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'a', indicator: sma }] });
    await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ instanceId: 'b', indicator: sma }] });
    live.ended(subs.s1?.id ?? '');
    await flush();
    expect(closed).not.toHaveBeenCalled();
    live.unsubscribe('sock2', { subscriptionId: subs.s2?.id });
    await flush();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('refuses another socket\'s subscription, bad specs, and reports an engine error per instance', async () => {
    const { live, open } = setup();
    expect(await live.subscribe('sock2', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'a', indicator: sma }] })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [] })).toMatchObject({ ok: false, code: 'INVALID' });
    open.mockRejectedValueOnce(Object.assign(new Error('Unknown indicator "nope"'), { code: 'VALIDATION_FAILED' }));
    expect(await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'x', indicator: { kind: 'builtin', id: 'nope', inputs: {} } }] }))
      .toMatchObject({ ok: true, results: [{ instanceId: 'x', error: { code: 'VALIDATION_FAILED', message: 'Unknown indicator "nope"' } }] });
  });
});

describe('LiveIndicators drawings', () => {
  const line = (time: number) => ({ from: { time: 0, value: 1 }, to: { time, value: 2 }, pane: 'price' as const, tone: 'bull' as const, label: 'Bull' });
  const macddiv = { instanceId: 'd', indicator: { kind: 'builtin' as const, id: 'macddiv', inputs: {} } };

  it('sends new drawings when a bar closes', async () => {
    const { live, open, closed, sent } = setup();
    let drawn = 1000;
    const base = open.getMockImplementation() as IndicatorEngine['open'];
    open.mockImplementation(async request => {
      const opened = await base(request);
      return { ...opened, result: { ...opened.result, drawings: [line(drawn)] } };
    });
    await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [macddiv] });
    live.bar(subs.s1 as SubscriptionRef, bar(2000, 11), 6); // still forming
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    drawn = 2000;
    live.bar(subs.s1 as SubscriptionRef, bar(3000, 12), 7); // 2000 has closed
    await flush();
        expect(sent.at(-1)).toEqual(['sock1', 'indicator', { subscriptionId: subs.s1?.id, instanceId: 'd', barTime: 3000, values: { ma: 12 }, seq: 7, drawings: [line(2000)] }]);
    expect(closed).toHaveBeenCalledTimes(1); // the recompute's stream; the live one stays
    const late = await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ ...macddiv, instanceId: 'e' }] });
    expect(late).toMatchObject({ ok: true, results: [{ result: { drawings: [line(2000)] } }] });
  });

  type Opened = Awaited<ReturnType<IndicatorEngine['open']>>;
  /** Each open answers with the drawings `next` returns. */
  async function drawing(next: () => Promise<number>) {
    const h = setup();
    const base = h.open.getMockImplementation() as IndicatorEngine['open'];
    h.open.mockImplementation(async request => {
      const time = await next();
      const opened: Opened = await base(request);
      return { ...opened, result: { ...opened.result, drawings: [line(time)] } };
    });
    await h.live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [macddiv] });
    const drawings = () => h.sent.flatMap(([, , payload]) => (payload as { drawings?: unknown[] }).drawings ?? []);
    return { ...h, drawings };
  }
  const s1 = subs.s1 as SubscriptionRef;

  it('redraws over the same range as the first load', async () => {
    const { live, open } = await drawing(() => Promise.resolve(1000));
    live.bar(s1, bar(3000, 12), 7);
    await flush();
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1]?.[0]).toEqual(open.mock.calls[0]?.[0]);
  });

  it('draws a divergence confirmed by the session\'s last bar without a reload', async () => {
    let drawn = 1000;
    const { live, drawings } = await drawing(() => Promise.resolve(drawn));
    drawn = 2000;
    live.bar(s1, bar(2000, 11), 6, true); // the last bar closes; none follows
    await flush();
    expect(drawings()).toEqual([line(2000)]);
  });

  it('keeps the newer drawings when an older recompute finishes last', async () => {
    const waiting: Array<(time: number) => void> = [];
    let first = true;
    const { live, drawings } = await drawing(() => {
      if (first) { first = false; return Promise.resolve(1000); }
      return new Promise(resolve => { waiting.push(resolve); });
    });
    live.bar(s1, bar(3000, 12), 7);
    await flush();
    live.bar(s1, bar(4000, 13), 8);
    await flush();
    waiting[1]?.(3000);
    await flush();
    waiting[0]?.(2000);
    await flush();
    expect(drawings()).toEqual([line(3000)]);
  });

  it('warns and keeps the old drawings when a recompute fails', async () => {
    const { live, open, warn, drawings } = await drawing(() => Promise.resolve(1000));
    open.mockRejectedValueOnce(Object.assign(new Error('secret detail'), { name: 'TimeoutError' }));
    live.bar(s1, bar(3000, 12), 7);
    await flush();
    expect(warn).toHaveBeenCalledWith('Indicator redraw failed for NSE:INFY 5: TimeoutError');
    expect(drawings()).toEqual([]);
    const late = await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ ...macddiv, instanceId: 'e' }] });
    expect(late).toMatchObject({ ok: true, results: [{ result: { drawings: [line(1000)] } }] });
  });

  it('does not recompute an indicator without drawings', async () => {
    const { live, open } = setup();
    await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'a', indicator: sma }] });
    live.bar(subs.s1 as SubscriptionRef, bar(3000, 12), 7);
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

// FR-IN-13: an indicator whose source is another indicator on the same bar subscription.
describe('LiveIndicators chains', () => {
  const rsi = { instanceId: 'p', label: 'RSI 14', indicator: { kind: 'builtin' as const, id: 'rsi', inputs: {} } };
  const child = { instanceId: 'c', label: 'SMA 9', indicator: { kind: 'builtin' as const, id: 'sma', inputs: { source: { from: 'p', plot: 'rsi' } } } };
  const subscribe = (live: LiveIndicators, indicators: unknown[]) => live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators });

  it('hands the child the parent it points at, even when the parent comes in an earlier call', async () => {
    const { live, open } = setup();
    await subscribe(live, [rsi]);
    await subscribe(live, [child]);
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: 'c', label: 'SMA 9', others: [rsi] }));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('finds a parent listed after the child in the same call, and passes only what the child reaches', async () => {
    const { live, open } = setup();
    const unrelated = { instanceId: 'z', indicator: sma };
    await subscribe(live, [child, unrelated, rsi]);
    const request = open.mock.calls.find(([r]) => r.instanceId === 'c')?.[0];
    expect(request).toMatchObject({ others: [rsi] });
    expect(open.mock.calls.find(([r]) => r.instanceId === 'z')?.[0]).not.toHaveProperty('others');
  });

  it('asks the engine without a parent after the parent was removed, so the child reports it (E28)', async () => {
    const { live, open } = setup();
    await subscribe(live, [rsi, child]);
    live.unsubscribe('sock1', { subscriptionId: subs.s1?.id });
    await subscribe(live, [child]);
    expect(open.mock.calls.at(-1)?.[0]).not.toHaveProperty('others');
  });

  it('does not share an instance between chains with different parents', async () => {
    const { live, open } = setup();
    await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [rsi, child] });
    await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ ...rsi, indicator: { ...rsi.indicator, inputs: { length: 7 } } }, child] });
    expect(open.mock.calls.filter(([r]) => r.instanceId === 'c')).toHaveLength(2);
  });
});

// FR-IN-5, FR-IN-10: per-bar colours travel with their values.
describe('LiveIndicators colours', () => {
  it('sends a tick\'s colours and gives a late joiner the series with them', async () => {
    const { live, open, sent } = setup();
    open.mockImplementation(() => Promise.resolve({
      result: { instrumentId: 'NSE:INFY', resolvedId: 'NSE:INFY', interval: '5', ref: 'pine:0123456789ab@1', inputs: {},
        times: [1000], plots: [{ id: 'ma', values: [1], colors: ['#111111'] }], status: { state: 'ok' } },
      stream: { push: (b: Bar) => Promise.resolve({ barTime: b.time, values: { ma: b.close }, colors: { ma: b.close > 12 ? '#333333' : '#222222' } }), close: () => undefined },
    }));
    await live.subscribe('sock1', { subscriptionId: subs.s1?.id, indicators: [{ instanceId: 'a', indicator: sma }] });
    live.bar(subs.s1 as SubscriptionRef, bar(2000, 12), 1);
    live.bar(subs.s1 as SubscriptionRef, bar(2000, 13), 2);
    await flush();
    expect(sent.at(-1)?.[2]).toMatchObject({ values: { ma: 13 }, colors: { ma: '#333333' } });
    const ack = await live.subscribe('sock2', { subscriptionId: subs.s2?.id, indicators: [{ instanceId: 'b', indicator: sma }] });
    expect(ack).toMatchObject({ results: [{ result: { plots: [{ values: [1, 13], colors: ['#111111', '#333333'] }] } }] });
  });
});
