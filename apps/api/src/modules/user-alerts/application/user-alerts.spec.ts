import { UserAlertCreateSchema, UserAlertSchema, type UserAlertCreate } from '@aitrader/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Alert } from '../domain/alert';
import type { AlertStore, FireStore, NewFire, TickPaths } from './ports';
import { UserAlerts } from './user-alerts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 30, 4, 0);

const priceInput = (over: Record<string, unknown> = {}): UserAlertCreate => UserAlertCreateSchema.parse({
  condition: { kind: 'price-cross', symbol: 'NSE:TCS', direction: 'up', level: 100 }, ...over,
});

function setup() {
  const rows = new Map<string, Alert & { deleted?: boolean }>();
  const fireRows: NewFire[] = [];
  const seen: string[] = [];
  const live = (userId: string): Alert[] => [...rows.values()].filter(a => !a.deleted && a.userId === userId).map(a => structuredClone(a));
  const store: AlertStore = {
    insert: a => { rows.set(a.id, structuredClone(a)); return Promise.resolve(); },
    saveUser: (a, rearm) => {
      const row = rows.get(a.id);
      if (!row) return Promise.resolve();
      const { condition, frequency, expiry, note, channels, state, expiresAt, lastCheckedAt, updatedAt } = a;
      const reset = rearm ? { eval: a.eval, waiting: false, lastError: null } : {};
      rows.set(a.id, structuredClone({ ...row, condition, frequency, expiry, note, channels, state, expiresAt, lastCheckedAt, updatedAt, ...reset }));
      return Promise.resolve();
    },
    saveEvaluation: (a, expectedUpdatedAt) => {
      const row = rows.get(a.id);
      if (!row || row.deleted || row.updatedAt !== expectedUpdatedAt) return Promise.resolve(false);
      const { waiting, lastError, fireCount, lastFiredAt, lastCheckedAt } = a;
      const state = a.state === 'fired' || a.state === 'expired' ? a.state : row.state;
      rows.set(a.id, structuredClone({ ...row, eval: a.eval, state, waiting, lastError, fireCount, lastFiredAt, lastCheckedAt }));
      return Promise.resolve(true);
    },
    get: (userId, id) => Promise.resolve(live(userId).find(a => a.id === id) ?? null),
    list: userId => Promise.resolve(live(userId)),
    active: () => Promise.resolve([...rows.values()].filter(a => !a.deleted && a.state === 'active')),
    countActive: userId => Promise.resolve(live(userId).filter(a => a.state === 'active').length),
    softDelete: (userId, ids) => {
      const hit = live(userId).filter(a => ids.includes(a.id));
      for (const a of hit) rows.set(a.id, { ...a, deleted: true });
      return Promise.resolve(hit.length);
    },
  };
  const fires: FireStore = {
    insert: f => { fireRows.push(f); return Promise.resolve(true); },
    list: (userId, opts) => Promise.resolve(fireRows
      .filter(f => f.userId === userId && (opts.alertId === undefined || f.alertId === opts.alertId))
      .slice(0, opts.limit)
      .map(f => ({ id: f.id, alertId: f.alertId, firedAt: new Date(f.firedAt).toISOString(), title: f.title, body: f.body, symbol: f.symbol, interval: f.interval, barTime: f.barTime, value: f.value, caughtUp: f.caughtUp }))),
    unseen: userId => Promise.resolve(seen.includes(userId) ? 0 : fireRows.filter(f => f.userId === userId).length),
    markSeen: userId => { seen.push(userId); return Promise.resolve(); },
  };
  const publish = vi.fn<(change: { userId: string; alertId: string }) => Promise<void>>(() => Promise.resolve());
  const warn = vi.fn<(message: string) => void>();
  const capped = new Set<string>();
  const tick: TickPaths = { replayDone: () => Promise.resolve(), pathOf: () => 'tick', lastUpdateAt: () => null, judgedThrough: () => null, overCap: id => capped.has(id) };
  const evaluator = { stale: false };
  const clock = { now: NOW };
  let n = 0;
  const price: { value: number | null } = { value: null };
  const last = vi.fn<(symbol: string) => Promise<number | null>>(() => Promise.resolve(price.value));
  const alerts = new UserAlerts(store, fires, { publish }, tick, { last }, {
    clock: () => clock.now,
    id: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    warn, tickSymbolsPerUser: 3, evaluatorStale: () => evaluator.stale,
  });
  const patch = (id: string, over: Partial<Alert>): void => {
    const row = rows.get(id);
    if (!row) throw new Error(`no row ${id}`);
    rows.set(id, { ...row, ...over });
  };
  const row = (id: string): Alert | undefined => rows.get(id);
  return { alerts, store, publish, warn, clock, patch, row, fireRows, tick, capped, evaluator, price, last };
}

const fill = async (alerts: UserAlerts, count: number): Promise<string[]> => {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push((await alerts.create('u1', priceInput())).id);
  return ids;
};

const limitError = { code: 'CONFLICT', message: 'At most 200 active alerts.', details: { reason: 'LIMIT' } };

describe('what the page is told about checking', () => {
  it('reports a late evaluator, the live-symbol cap and which alerts the cap holds back', async () => {
    const { alerts, capped, evaluator } = setup();
    const first = await alerts.create('u1', priceInput());
    const second = await alerts.create('u1', priceInput());
    expect(await alerts.list('u1')).toMatchObject({ evaluatorStale: false, tickSymbolsPerUser: 3 });
    capped.add(second.id);
    evaluator.stale = true;
    const list = await alerts.list('u1');
    expect(list.evaluatorStale).toBe(true);
    expect(Object.fromEntries(list.items.map(a => [a.id, a.overCap]))).toEqual({ [first.id]: false, [second.id]: true });
  });
});

describe('create', () => {
  it('returns a contract-shaped active alert titled from its condition', async () => {
    const { alerts, row } = setup();
    const dto = await alerts.create('u1', priceInput({ note: 'breakout', expiry: '7d' }));
    expect(UserAlertSchema.parse(dto)).toEqual(dto);
    expect(dto).toMatchObject({
      title: 'NSE:TCS crosses above 100', state: 'active', path: 'tick', note: 'breakout', fireCount: 0, lastFiredAt: null,
      createdAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + 7 * DAY).toISOString(),
    });
    expect(row(dto.id)).toMatchObject({ userId: 'u1', eval: {}, lastCheckedAt: null });
  });

  it('reports the minute path for a condition that live prices cannot judge', async () => {
    const { alerts } = setup();
    const dto = await alerts.create('u1', UserAlertCreateSchema.parse({ condition: { kind: 'price-move', symbol: 'NSE:TCS', percent: 2, direction: 'up', minutes: 15 } }));
    expect(dto).toMatchObject({ path: 'minute', note: null });
  });

  it('rejects the 201st active alert', async () => {
    const { alerts } = setup();
    await fill(alerts, 200);
    await expect(alerts.create('u1', priceInput())).rejects.toMatchObject(limitError);
    await expect(alerts.create('u2', priceInput())).resolves.toMatchObject({ state: 'active' });
  });
});

describe('the cap under parallel requests', () => {
  it('rejects the 201st active alert when two creates race', async () => {
    const { alerts } = setup();
    await fill(alerts, 199);
    const results = await Promise.allSettled([alerts.create('u1', priceInput()), alerts.create('u1', priceInput())]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: limitError });
    expect((await alerts.list('u1')).counts.active).toBe(200);
  });

  it('holds when a create races a resume', async () => {
    const { alerts } = setup();
    const { id } = await alerts.create('u1', priceInput());
    await alerts.setState('u1', id, 'paused');
    await fill(alerts, 199);
    const results = await Promise.allSettled([alerts.setState('u1', id, 'active'), alerts.create('u1', priceInput())]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
  });
});

describe('update', () => {
  it('re-arms an alert when it is edited', async () => {
    const { alerts, row, patch, clock } = setup();
    const { id } = await alerts.create('u1', priceInput());
    patch(id, { state: 'fired', eval: { side: 'above' }, waiting: true, lastError: 'boom', fireCount: 1 });
    clock.now += DAY;
    const dto = await alerts.update('u1', id, priceInput({ condition: { kind: 'price-cross', symbol: 'NSE:TCS', direction: 'down', level: 90 }, expiry: '1d' }));
    expect(dto).toMatchObject({ title: 'NSE:TCS crosses below 90', state: 'active', fireCount: 1, waiting: false, lastError: null, expiresAt: new Date(clock.now + DAY).toISOString() });
    expect(row(id)).toMatchObject({ eval: {}, createdAt: NOW, updatedAt: clock.now, lastCheckedAt: clock.now });
  });

  it('leaves a paused alert paused', async () => {
    const { alerts } = setup();
    const { id } = await alerts.create('u1', priceInput());
    await alerts.setState('u1', id, 'paused');
    await expect(alerts.update('u1', id, priceInput())).resolves.toMatchObject({ state: 'paused' });
  });

  it('rejects reviving a finished alert past the active limit', async () => {
    const { alerts, patch } = setup();
    const { id } = await alerts.create('u1', priceInput());
    patch(id, { state: 'expired' });
    await fill(alerts, 200);
    await expect(alerts.update('u1', id, priceInput())).rejects.toMatchObject(limitError);
  });
});

describe('setState', () => {
  it('pauses, then resumes from a fresh side without replaying the pause', async () => {
    const { alerts, row, patch, clock } = setup();
    const { id } = await alerts.create('u1', priceInput());
    patch(id, { eval: { side: 'below' } });
    await expect(alerts.setState('u1', id, 'paused')).resolves.toMatchObject({ state: 'paused' });
    clock.now += DAY;
    await expect(alerts.setState('u1', id, 'active')).resolves.toMatchObject({ state: 'active', expiresAt: new Date(NOW + 30 * DAY).toISOString() });
    expect(row(id)).toMatchObject({ eval: {}, lastCheckedAt: clock.now });
  });

  it.each([['expired state', { state: 'expired' }], ['lapsed while paused', { state: 'paused', expiresAt: NOW }]] as const)(
    'refuses to resume an expired alert (%s)', async (_name, over) => {
      const { alerts, patch } = setup();
      const { id } = await alerts.create('u1', priceInput());
      patch(id, over);
      await expect(alerts.setState('u1', id, 'active')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', httpStatus: 422 });
    });

  it('keeps the evaluation memory when the alert is already in the asked state', async () => {
    const { alerts, row, patch, publish } = setup();
    const { id } = await alerts.create('u1', priceInput());
    patch(id, { eval: { side: 'below' } });
    publish.mockClear();
    await alerts.setState('u1', id, 'active');
    expect(row(id)).toMatchObject({ eval: { side: 'below' } });
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects resuming past the active limit', async () => {
    const { alerts } = setup();
    const { id } = await alerts.create('u1', priceInput());
    await alerts.setState('u1', id, 'paused');
    await fill(alerts, 200);
    await expect(alerts.setState('u1', id, 'active')).rejects.toMatchObject(limitError);
  });
});

describe('writes by owner', () => {
  it('keeps the fire count when the user pauses a stale copy', async () => {
    const { alerts, store, row, patch } = setup();
    const { id } = await alerts.create('u1', priceInput());
    const stale = await store.get('u1', id);
    patch(id, { fireCount: 1, lastFiredAt: NOW, eval: { side: 'above' } });
    vi.spyOn(store, 'get').mockResolvedValueOnce(stale);
    await alerts.setState('u1', id, 'paused');
    expect(row(id)).toMatchObject({ state: 'paused', fireCount: 1, lastFiredAt: NOW });
  });

  it('refuses an evaluation made before a user change', async () => {
    const { alerts, store, row, clock } = setup();
    const { id } = await alerts.create('u1', priceInput());
    const checked = await store.get('u1', id);
    if (!checked) throw new Error('not stored');
    clock.now += 1000;
    await alerts.setState('u1', id, 'paused');
    await expect(store.saveEvaluation({ ...checked, state: 'fired', fireCount: 1 }, checked.updatedAt)).resolves.toBe(false);
    expect(row(id)).toMatchObject({ state: 'paused', fireCount: 0 });
  });
});

describe('copy', () => {
  it('copies an alert as a new active alert with a fresh expiry', async () => {
    const { alerts, row, patch, clock } = setup();
    const source = await alerts.create('u1', priceInput({ expiry: '7d', note: 'n', channels: { email: true } }));
    patch(source.id, { state: 'expired', eval: { side: 'above' }, fireCount: 3, lastFiredAt: NOW });
    clock.now += 10 * DAY;
    const dto = await alerts.copy('u1', source.id);
    expect(dto.id).not.toBe(source.id);
    expect(dto).toMatchObject({ state: 'active', fireCount: 0, lastFiredAt: null, note: 'n', channels: { sound: true, email: true }, expiresAt: new Date(clock.now + 7 * DAY).toISOString() });
    expect(row(dto.id)).toMatchObject({ eval: {} });
  });

  it('rejects a copy past the active limit', async () => {
    const { alerts } = setup();
    const [id = ''] = await fill(alerts, 200);
    await expect(alerts.copy('u1', id)).rejects.toMatchObject(limitError);
  });
});

describe('unknown ids', () => {
  it('rejects ids that are missing or owned by someone else', async () => {
    const { alerts } = setup();
    const { id } = await alerts.create('u1', priceInput());
    const missing = { code: 'NOT_FOUND', message: 'Alert not found' };
    await expect(alerts.update('u2', id, priceInput())).rejects.toMatchObject(missing);
    await expect(alerts.setState('u2', id, 'paused')).rejects.toMatchObject(missing);
    await expect(alerts.copy('u1', 'nope')).rejects.toMatchObject(missing);
    await expect(alerts.remove('u2', [id])).rejects.toMatchObject(missing);
  });
});

describe('remove and list', () => {
  it('deletes softly so the log keeps its fires', async () => {
    const { alerts, row, fireRows } = setup();
    const { id } = await alerts.create('u1', priceInput());
    fireRows.push({ id: 'f1', alertId: id, userId: 'u1', fireKey: 'k', firedAt: NOW, title: 't', body: null, symbol: 'NSE:TCS', interval: null, barTime: null, value: 101, caughtUp: false });
    await alerts.remove('u1', [id]);
    expect(row(id)).toBeDefined();
    expect((await alerts.list('u1')).items).toEqual([]);
    await expect(alerts.fires('u1', { alertId: id, limit: 50 })).resolves.toMatchObject({ items: [{ alertId: id }], unseen: 1 });
  });

  it('counts every state, zero when none', async () => {
    const { alerts, patch } = setup();
    const [a = '', b = '', c = ''] = await fill(alerts, 3);
    await alerts.setState('u1', a, 'paused');
    patch(b, { state: 'fired', lastFiredAt: NOW });
    await alerts.remove('u1', [c]);
    const list = await alerts.list('u1');
    expect(list.counts).toEqual({ active: 0, paused: 1, fired: 1, expired: 0 });
    expect(list.items.find(i => i.id === b)).toMatchObject({ lastFiredAt: new Date(NOW).toISOString() });
  });

  it('marks fires seen', async () => {
    const { alerts, fireRows } = setup();
    fireRows.push({ id: 'f1', alertId: 'a', userId: 'u1', fireKey: 'k', firedAt: NOW, title: 't', body: null, symbol: null, interval: null, barTime: null, value: null, caughtUp: false });
    await alerts.markSeen('u1');
    await expect(alerts.fires('u1', { limit: 50 })).resolves.toMatchObject({ unseen: 0 });
  });
});

describe('bulk', () => {
  it('pauses and resumes only the alerts the action applies to', async () => {
    const { alerts, row, patch } = setup();
    const [a = '', b = '', c = ''] = await fill(alerts, 3);
    patch(b, { state: 'fired' });
    patch(c, { state: 'expired' });
    await alerts.bulk('u1', { action: 'pause', ids: [a, b, c, 'nope'] });
    expect([a, b, c].map(id => row(id)?.state)).toEqual(['paused', 'fired', 'expired']);
    await alerts.bulk('u1', { action: 'resume', ids: [a, b, c] });
    expect([a, b, c].map(id => row(id)?.state)).toEqual(['active', 'active', 'expired']);
  });

  it('changes nothing when a resume would pass the active limit', async () => {
    const { alerts, row } = setup();
    const [a = '', b = ''] = await fill(alerts, 2);
    await alerts.bulk('u1', { action: 'pause', ids: [a, b] });
    await fill(alerts, 199);
    await expect(alerts.bulk('u1', { action: 'resume', ids: [a, b] })).rejects.toMatchObject(limitError);
    expect([row(a)?.state, row(b)?.state]).toEqual(['paused', 'paused']);
  });

  it('deletes the listed alerts', async () => {
    const { alerts } = setup();
    const ids = await fill(alerts, 2);
    await alerts.bulk('u1', { action: 'delete', ids });
    expect((await alerts.list('u1')).items).toEqual([]);
  });
});

describe('changes', () => {
  it('publishes a change after each mutation', async () => {
    const { alerts, publish } = setup();
    const heard: string[] = [];
    alerts.onChange(change => { heard.push(change.alertId); });
    const { id } = await alerts.create('u1', priceInput());
    await alerts.update('u1', id, priceInput());
    await alerts.setState('u1', id, 'paused');
    await alerts.setState('u1', id, 'active');
    const copy = await alerts.copy('u1', id);
    await alerts.bulk('u1', { action: 'pause', ids: [id] });
    await alerts.remove('u1', [copy.id]);
    const expected = [id, id, id, id, copy.id, id, copy.id];
    expect(publish.mock.calls.map(([c]) => c)).toEqual(expected.map(alertId => ({ userId: 'u1', alertId })));
    expect(heard).toEqual(expected);
  });

  it('succeeds and warns when publishing or a listener fails', async () => {
    const { alerts, publish, warn } = setup();
    const after = vi.fn();
    publish.mockRejectedValueOnce(new Error('redis down'));
    alerts.onChange(() => Promise.reject(new Error('watcher broke')));
    alerts.onChange(after);
    await expect(alerts.create('u1', priceInput())).resolves.toMatchObject({ state: 'active' });
    expect(warn.mock.calls.map(([m]) => m)).toEqual([expect.stringContaining('redis down'), expect.stringContaining('watcher broke')]);
    expect(after).toHaveBeenCalledOnce();
  });
});

describe('arming from the last price', () => {
  const range = { kind: 'price-range', symbol: 'NSE:TCS', mode: 'enters', low: 90, high: 110 };

  it('arms a new price alert on the side the price is on, so a later gap through the level fires', async () => {
    const { alerts, row, price, last } = setup();
    price.value = 99;
    const { id } = await alerts.create('u1', priceInput());
    expect(last).toHaveBeenCalledWith('NSE:TCS');
    expect(row(id)?.eval).toEqual({ side: 'below', lastValue: 99 });
  });

  it('arms an alert made past its level above it, so it does not fire at once', async () => {
    const { alerts, row, price } = setup();
    price.value = 101;
    const { id } = await alerts.create('u1', priceInput());
    expect(row(id)?.eval).toEqual({ side: 'above', lastValue: 101 });
  });

  it('arms a range alert inside or outside its bounds', async () => {
    const { alerts, row, price } = setup();
    price.value = 120;
    const { id } = await alerts.create('u1', priceInput({ condition: range }));
    expect(row(id)?.eval).toEqual({ side: 'outside', lastValue: 120 });
  });

  it('arms again from the last price on edit, resume, bulk resume and copy', async () => {
    const { alerts, row, price } = setup();
    const { id } = await alerts.create('u1', priceInput());
    price.value = 99;
    await alerts.update('u1', id, priceInput());
    expect(row(id)?.eval).toEqual({ side: 'below', lastValue: 99 });
    await alerts.setState('u1', id, 'paused');
    price.value = 102;
    await alerts.setState('u1', id, 'active');
    expect(row(id)?.eval).toEqual({ side: 'above', lastValue: 102 });
    await alerts.bulk('u1', { action: 'pause', ids: [id] });
    price.value = 98;
    await alerts.bulk('u1', { action: 'resume', ids: [id] });
    expect(row(id)?.eval).toEqual({ side: 'below', lastValue: 98 });
    const copy = await alerts.copy('u1', id);
    expect(row(copy.id)?.eval).toEqual({ side: 'below', lastValue: 98 });
  });

  it('arms on the first observation when there is no price or the read fails', async () => {
    const { alerts, row, last, warn } = setup();
    const first = await alerts.create('u1', priceInput());
    expect(row(first.id)?.eval).toEqual({});
    last.mockRejectedValueOnce(new Error('vendor down'));
    const second = await alerts.create('u1', priceInput());
    expect(row(second.id)?.eval).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('vendor down'));
  });

  it('leaves a bar-close level to arm on a closed bar', async () => {
    const { alerts, row, price, last } = setup();
    price.value = 101;
    const { id } = await alerts.create('u1', priceInput({ condition: { kind: 'price-cross', symbol: 'NSE:TCS', direction: 'up', level: 100, interval: '15' }, frequency: 'once-per-bar-close' }));
    expect(row(id)?.eval).toEqual({});
    expect(last).not.toHaveBeenCalled();
  });

  it('keeps the reported ids when a news alert is edited', async () => {
    const { alerts, row, patch } = setup();
    const input = priceInput({ condition: { kind: 'news', symbols: ['NSE:TCS'] }, frequency: 'every-time' });
    const { id } = await alerts.create('u1', input);
    patch(id, { eval: { seen: ['h1'] } });
    await alerts.update('u1', id, input);
    expect(row(id)?.eval).toEqual({ seen: ['h1'] });
  });
});
