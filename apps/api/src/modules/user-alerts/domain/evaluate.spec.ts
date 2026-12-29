import { AlertConditionSchema, type AlertFrequency, type DivergenceKind } from '@aitrader/contracts';
import { describe, expect, it } from 'vitest';
import type { Alert } from './alert';
import { evaluate, type Observation } from './evaluate';

const symbol = 'NSE:RELIANCE';
const BAR = 1_700_000_000_000;
const NOW = BAR + 60_000;
const above100 = { kind: 'price-cross', symbol, direction: 'up', level: 100 };
const range = { kind: 'price-range', symbol, mode: 'enters', low: 100, high: 110 };
const divergence = { kind: 'macd-divergence', symbol, interval: '15', kinds: ['regular-bullish'] };

const alert = (condition: unknown, over: Partial<Alert> = {}): Alert => ({
  id: 'a1', userId: 'u1', condition: AlertConditionSchema.parse(condition), frequency: 'every-time', expiry: '30d', note: null,
  channels: { sound: true, email: false }, state: 'active', eval: {}, waiting: false, lastError: null, fireCount: 0, lastFiredAt: null,
  lastCheckedAt: null, expiresAt: BAR + 86_400_000, createdAt: BAR - 60_000, updatedAt: BAR - 60_000, ...over,
});
const price = (close: number, over: Partial<Extract<Observation, { kind: 'price' }>> = {}): Observation =>
  ({ kind: 'price', prev: close, high: close, low: close, close, barTime: BAR, closed: false, fireKey: `t:${String(close)}`, ...over });
const series = (value: number, barTime = BAR, closed = true): Observation => ({ kind: 'series', barTime, closed, value, other: 70 });
const found = (kind: DivergenceKind, confirmedAt: number) => ({ kind, confirmedAt, osc: -2.1, price: 99 });

const run = (start: Alert, observations: Observation[]) => observations.reduce<{ alert: Alert; keys: string[] }>((acc, obs) => {
  const out = evaluate(acc.alert, obs, NOW);
  return { alert: out.alert, keys: out.fire ? [...acc.keys, out.fire.key] : acc.keys };
}, { alert: start, keys: [] });

describe('evaluate', () => {
  it('leaves an inactive alert alone', () => {
    const paused = alert(above100, { state: 'paused' });
    expect(evaluate(paused, price(105), NOW)).toEqual({ alert: paused, fire: null });
  });

  it('expires instead of firing past expiresAt', () => {
    const out = evaluate(alert(above100, { eval: { side: 'below' }, expiresAt: NOW }), price(105), NOW);
    expect(out.alert.state).toBe('expired');
    expect(out.fire).toBeNull();
  });

  it('marks waiting when there is no observation', () => {
    const out = evaluate(alert(above100, { eval: { side: 'below' } }), { kind: 'none' }, NOW);
    expect(out).toMatchObject({ alert: { waiting: true, eval: { side: 'below' } }, fire: null });
  });

  it('clears waiting and the last error once data is back', () => {
    const out = evaluate(alert(above100, { waiting: true, lastError: 'boom' }), price(99), NOW);
    expect(out.alert).toMatchObject({ waiting: false, lastError: null });
  });

  it('clears waiting on a forming bar it otherwise ignores', () => {
    const start = alert({ ...above100, interval: '15' }, { frequency: 'once-per-bar-close', waiting: true });
    expect(evaluate(start, price(101), NOW).alert).toMatchObject({ waiting: false, eval: {} });
  });

  it('ignores an observation that does not suit the condition', () => {
    for (const out of [evaluate(alert(divergence), price(105), NOW), evaluate(alert(above100), series(80), NOW),
      evaluate(alert(above100), { kind: 'move', pct: 9, barTime: BAR }, NOW), evaluate(alert(above100), { kind: 'divergence', found: [] }, NOW),
      evaluate(alert(above100), { kind: 'items', ids: ['n1'], title: 'x' }, NOW)]) {
      expect(out.fire).toBeNull();
      expect(out.alert.eval).toEqual({});
    }
  });
});

describe('evaluate price cross', () => {
  it('does not fire when created beyond the level', () => {
    const out = evaluate(alert(above100), price(105), NOW);
    expect(out.fire).toBeNull();
    expect(out.alert.eval.side).toBe('above');
  });

  it('fires on a spike through the level between updates', () => {
    const out = evaluate(alert(above100, { eval: { side: 'below' } }), price(99.5, { prev: 99, high: 101, low: 98.5, fireKey: 'k1' }), NOW);
    expect(out.fire).toEqual({ key: 'k1', value: 101, barTime: BAR, text: 'NSE:RELIANCE crosses above 100, 101' });
    expect(out.alert).toMatchObject({ fireCount: 1, lastFiredAt: NOW, state: 'active', eval: { side: 'below', lastValue: 99.5 } });
  });

  it('reports the low for a cross down', () => {
    const out = evaluate(alert({ ...above100, direction: 'down' }, { eval: { side: 'above' } }), price(101, { low: 99 }), NOW);
    expect(out.fire?.value).toBe(99);
  });

  it('does not fire again while the price rests on the level after crossing down', () => {
    const start = alert({ ...above100, direction: 'down' }, { eval: { side: 'above' } });
    expect(run(start, [price(99), price(100), price(100)]).keys).toEqual(['t:99']);
  });

  it('does not fire an either alert resting on the level', () => {
    const start = alert({ ...above100, direction: 'either' }, { eval: { side: 'above' } });
    const out = run(start, [price(100), price(100), price(100), price(100), price(100)]);
    expect(out.keys).toEqual([]);
    expect(out.alert.eval.side).toBe('at');
  });

  it('fires up after touching the level from above then rising', () => {
    expect(run(alert(above100), [price(101), price(100), price(102)]).keys).toEqual(['t:102']);
  });

  it('fires once then becomes fired', () => {
    const out = run(alert(above100, { frequency: 'once', eval: { side: 'below' } }), [price(101), price(99), price(102)]);
    expect(out.keys).toEqual(['t:101']);
    expect(out.alert.state).toBe('fired');
  });

  it('fires on each new edge for every-time', () => {
    expect(run(alert(above100, { eval: { side: 'below' } }), [price(101), price(102), price(99), price(103)]).keys).toEqual(['t:101', 't:103']);
  });

  it('fires at most once per bar for once-per-bar', () => {
    const start = alert({ ...above100, interval: '15' }, { frequency: 'once-per-bar', eval: { side: 'below' } });
    const out = run(start, [price(101), price(99), price(102)]);
    expect(out.keys).toEqual(['t:101']);
    expect(out.alert.eval).toMatchObject({ side: 'above', firedBars: [BAR] });
  });

  it('remembers only the last five fired bars', () => {
    const observations = [1, 2, 3, 4, 5, 6].flatMap(i => [price(99, { barTime: i }), price(101, { barTime: i })]);
    const start = alert({ ...above100, interval: '15' }, { frequency: 'once-per-bar', eval: { side: 'below' } });
    expect(run(start, observations).alert.eval.firedBars).toEqual([2, 3, 4, 5, 6]);
  });

  it('ignores forming bars for once-per-bar-close', () => {
    const start = alert({ ...above100, interval: '15' }, { frequency: 'once-per-bar-close', eval: { side: 'below' } });
    const forming = evaluate(start, price(101), NOW);
    expect(forming).toMatchObject({ fire: null, alert: { eval: { side: 'below' } } });
    expect(evaluate(forming.alert, price(101, { closed: true, fireKey: 'c' }), NOW).fire?.key).toBe('c');
  });

  it('ignores a wick that closed back for once-per-bar-close', () => {
    const start = alert({ ...above100, interval: '15' }, { frequency: 'once-per-bar-close', eval: { side: 'below' } });
    const out = evaluate(start, price(99.5, { closed: true, prev: 99, high: 101, low: 99 }), NOW);
    expect(out).toMatchObject({ fire: null, alert: { eval: { side: 'below' } } });
  });
});

describe('evaluate price range', () => {
  it('fires enters when the range is entered by the high', () => {
    const created = evaluate(alert(range), price(99), NOW);
    expect(created.alert.eval.side).toBe('outside');
    const out = evaluate(created.alert, price(99.5, { prev: 99, high: 100.5, fireKey: 'r' }), NOW);
    expect(out.fire).toMatchObject({ key: 'r', value: 100.5 });
    expect(out.alert.eval.side).toBe('outside');
  });

  it('fires enters from above with the low', () => {
    const out = evaluate(alert(range, { eval: { side: 'outside' } }), price(111, { prev: 112, low: 109 }), NOW);
    expect(out.fire?.value).toBe(109);
  });

  it('does not fire enters when created inside the range', () => {
    expect(run(alert(range), [price(105), price(106)]).keys).toEqual([]);
  });

  it('treats a price on a bound as not yet across it', () => {
    const exits = { ...range, mode: 'exits' };
    expect(run(alert(exits), [price(99), price(100), price(99)]).keys).toEqual([]);
    expect(run(alert(exits), [price(105), price(110), price(111)]).keys).toEqual(['t:111']);
    expect(run(alert(range), [price(99), price(100), price(100)]).keys).toEqual([]);
    expect(run(alert(range), [price(99), price(100), price(101)]).keys).toEqual(['t:101']);
  });

  it('judges only closes for once-per-bar-close', () => {
    const start = alert({ ...range, interval: '15' }, { frequency: 'once-per-bar-close', eval: { side: 'outside' } });
    expect(evaluate(start, price(99, { closed: true, high: 105 }), NOW).fire).toBeNull();
    expect(evaluate(start, price(105, { closed: true, high: 120 }), NOW).fire?.value).toBe(105);
  });

  it('fires exits on inside to outside only', () => {
    const exits = { ...range, mode: 'exits' };
    expect(run(alert(exits), [price(105), price(110), price(111), price(112), price(105), price(99)]).keys).toEqual(['t:111', 't:99']);
  });
});

describe('evaluate indicator series', () => {
  const rsi = { kind: 'indicator-value', symbol, interval: '15', indicator: { id: 'rsi' }, direction: 'up', value: 70 };

  it('only records the side on the first observation', () => {
    const out = evaluate(alert(rsi), series(80), NOW);
    expect(out).toMatchObject({ fire: null, alert: { eval: { side: 'above', lastValue: 80 } } });
  });

  it('fires when the value crosses the comparison', () => {
    const out = evaluate(alert(rsi, { eval: { side: 'below' } }), series(71), NOW);
    expect(out.fire).toMatchObject({ key: `bar:${String(BAR)}:above`, value: 71, barTime: BAR });
  });

  it('fires only in the chosen direction', () => {
    expect(run(alert({ ...rsi, direction: 'down' }), [series(60), series(80), series(65)]).keys).toEqual([`bar:${String(BAR)}:below`]);
  });

  it('fires both ways for either', () => {
    expect(run(alert({ ...rsi, direction: 'either' }), [series(60), series(80), series(65)]).keys).toEqual([`bar:${String(BAR)}:above`, `bar:${String(BAR)}:below`]);
  });

  it('does not fire while the value rests on the comparison', () => {
    const start = alert({ ...rsi, direction: 'either' }, { eval: { side: 'above' } });
    expect(run(start, [series(70), series(70), series(70)]).keys).toEqual([]);
  });

  it('ignores a forming bar for once-per-bar-close', () => {
    const out = evaluate(alert(rsi, { frequency: 'once-per-bar-close', eval: { side: 'below' } }), series(80, BAR, false), NOW);
    expect(out).toMatchObject({ fire: null, alert: { eval: { side: 'below' } } });
  });
});

describe('evaluate price move', () => {
  const move = (direction: string) => ({ kind: 'price-move', symbol, percent: 2, direction, minutes: 15 });
  const pct = (value: number): Observation => ({ kind: 'move', pct: value, barTime: BAR });

  it('fires when the move passes the percentage', () => {
    const out = run(alert(move('up')), [pct(1), pct(2), pct(3)]);
    expect(out.keys).toEqual([`bar:${String(BAR)}:above`]);
  });

  it('judges a fall by its direction', () => {
    expect(run(alert(move('down')), [pct(0), pct(3), pct(-2.5)]).keys).toHaveLength(1);
    expect(run(alert(move('up')), [pct(0), pct(-3)]).keys).toEqual([]);
  });

  it('takes the size either way', () => {
    expect(run(alert(move('either')), [pct(0), pct(-3)]).keys).toHaveLength(1);
  });

  it('does not fire when created beyond the threshold', () => {
    expect(run(alert(move('up')), [pct(5)]).keys).toEqual([]);
  });
});

describe('evaluate divergence', () => {
  const seen = (...list: ReturnType<typeof found>[]): Observation => ({ kind: 'divergence', found: list });
  const old = found('regular-bullish', BAR - 900_000);
  const next = found('regular-bullish', BAR);
  const both = { ...divergence, kinds: ['regular-bullish', 'regular-bearish'] };

  it('arms on the first divergence observation without firing', () => {
    const out = evaluate(alert(divergence), seen(old, found('regular-bearish', BAR)), NOW);
    expect(out.fire).toBeNull();
    expect(out.alert.eval.divergences).toEqual([`regular-bullish:${String(BAR - 900_000)}`]);
  });

  it('fires each divergence once', () => {
    const armed = evaluate(alert(divergence), seen(), NOW);
    expect(armed.alert.eval.divergences).toEqual([]);
    const first = evaluate(armed.alert, seen(next), NOW);
    expect(first.fire).toMatchObject({ key: `div:regular-bullish:${String(BAR)}`, value: -2.1, barTime: BAR });
    expect(evaluate(first.alert, seen(next), NOW).fire).toBeNull();
  });

  it('fires a divergence confirmed on the next bar after a fire', () => {
    const following = found('regular-bullish', BAR + 900_000);
    const out = run(alert(divergence), [seen(), seen(next), seen(next, following)]);
    expect(out.keys).toEqual([`div:regular-bullish:${String(BAR)}`, `div:regular-bullish:${String(BAR + 900_000)}`]);
  });

  it('fires two kinds confirmed on the same bar on consecutive calls', () => {
    const pair = seen(next, found('regular-bearish', BAR));
    const out = run(alert(both), [seen(), pair, pair, pair]);
    expect(out.keys).toEqual([`div:regular-bullish:${String(BAR)}`, `div:regular-bearish:${String(BAR)}`]);
  });

  it('fires the oldest unreported divergence first', () => {
    const out = run(alert(divergence), [seen(), seen(next, old)]);
    expect(out.keys).toEqual([`div:regular-bullish:${String(BAR - 900_000)}`]);
  });

  it('keeps 50 keys and never reports one older than it remembers', () => {
    const many = seen(...Array.from({ length: 60 }, (_, i) => found('regular-bullish', i + 1)));
    const out = run(alert(divergence), [many, many]);
    expect(out.keys).toEqual([]);
    expect(out.alert.eval.divergences).toHaveLength(50);
    expect(out.alert.eval.divergences?.[0]).toBe('regular-bullish:11');
  });
});

describe('evaluate news and events', () => {
  const items = (...ids: string[]): Observation => ({ kind: 'items', ids, title: 'Results out' });
  const news = (frequency: AlertFrequency, seen: string[] = []) => alert({ kind: 'news' }, { frequency, eval: { seen } });

  it('fires for the first unseen id and remembers all new ones', () => {
    const out = evaluate(news('every-time', ['n1']), items('n1', 'n2', 'n3'), NOW);
    expect(out.fire).toEqual({ key: 'item:n2', value: null, barTime: null, text: 'Results out' });
    expect(out.alert.eval.seen).toEqual(['n1', 'n2', 'n3']);
  });

  it('does not fire when every id was seen', () => {
    expect(evaluate(news('every-time', ['n1']), items('n1'), NOW).fire).toBeNull();
  });

  it('becomes fired after one item for once', () => {
    expect(evaluate(news('once'), items('n1'), NOW).alert.state).toBe('fired');
  });

  it('keeps the newest 200 seen ids', () => {
    const seen = Array.from({ length: 200 }, (_, i) => `s${String(i)}`);
    const out = evaluate(news('every-time', seen), items('n1'), NOW);
    expect(out.alert.eval.seen).toHaveLength(200);
    expect(out.alert.eval.seen?.[0]).toBe('s1');
    expect(out.alert.eval.seen?.at(-1)).toBe('n1');
  });
});
