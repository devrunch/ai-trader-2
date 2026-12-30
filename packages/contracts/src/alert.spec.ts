import { describe, expect, it } from 'vitest';
import { AlertConditionSchema, AlertPushSchema, UserAlertBulkSchema, UserAlertCreateSchema, UserAlertUpdateSchema } from './alert.js';

const divergence = { kind: 'macd-divergence', symbol: 'NSE:RELIANCE', interval: '15', kinds: ['regular-bullish'] };
const priceCross = { kind: 'price-cross', symbol: 'NSE:RELIANCE', direction: 'up', level: 3000 };
const indicator = { id: 'rsi' };

describe('AlertConditionSchema', () => {
  it('applies divergence defaults', () => {
    expect(AlertConditionSchema.parse(divergence)).toEqual({ ...divergence,
      macd: { fastLength: 12, slowLength: 26, signalLength: 9, oscillatorMaType: 'EMA', signalMaType: 'EMA', source: 'close' },
      oscillator: 'macd', pivotLeft: 5, pivotRight: 5, minBars: 5, maxBars: 60 });
  });
  it('fills the rest of a partly given MACD', () => {
    expect(AlertConditionSchema.parse({ ...divergence, macd: { fastLength: 8 } })).toMatchObject({ macd: { fastLength: 8, slowLength: 26 } });
  });
  it('takes a MACD price source and rejects anything else', () => {
    expect(AlertConditionSchema.parse({ ...divergence, macd: { source: 'hl2' } })).toMatchObject({ macd: { source: 'hl2' } });
    expect(AlertConditionSchema.safeParse({ ...divergence, macd: { source: 'volume' } }).success).toBe(false);
  });
  it('rejects repeated or missing divergence kinds and minBars not below maxBars', () => {
    expect(AlertConditionSchema.safeParse({ ...divergence, kinds: [] }).success).toBe(false);
    expect(AlertConditionSchema.safeParse({ ...divergence, kinds: ['hidden-bullish', 'hidden-bullish'] }).success).toBe(false);
    expect(AlertConditionSchema.safeParse({ ...divergence, minBars: 60 }).success).toBe(false);
  });
  it('rejects a range whose low is not below its high', () => {
    const range = { kind: 'price-range', symbol: 'NSE:RELIANCE', mode: 'enters', low: 100, high: 110 };
    expect(AlertConditionSchema.safeParse(range).success).toBe(true);
    expect(AlertConditionSchema.safeParse({ ...range, high: 100 }).success).toBe(false);
  });
  it('accepts price-move, indicator, news and event conditions', () => {
    const base = { symbol: 'NSE:RELIANCE', interval: '5', indicator };
    for (const condition of [
      { kind: 'price-move', symbol: 'NSE:RELIANCE', percent: 2, direction: 'either', minutes: 15 },
      { ...base, kind: 'indicator-value', direction: 'up', value: 70 },
      { ...base, kind: 'indicator-plots', plot: 'macd', otherPlot: 'signal', direction: 'up' },
      { ...base, kind: 'price-indicator', direction: 'down' },
      { kind: 'news' },
      { kind: 'event' },
    ]) expect(AlertConditionSchema.safeParse(condition).error).toBeUndefined();
  });
  it('rejects a plot crossing itself and a brief on an event alert', () => {
    expect(AlertConditionSchema.safeParse({ kind: 'indicator-plots', symbol: 'NSE:RELIANCE', interval: '5', indicator, plot: 'macd', otherPlot: 'macd', direction: 'up' }).success).toBe(false);
    expect(AlertConditionSchema.safeParse({ kind: 'event', briefMinutes: 30 }).success).toBe(false);
  });
});

describe('UserAlertCreateSchema', () => {
  it('defaults to once, 30d, sound on, email off', () => {
    expect(UserAlertCreateSchema.parse({ condition: priceCross })).toEqual({ condition: priceCross, frequency: 'once', expiry: '30d', channels: { sound: true, email: false } });
  });
  it('rejects once-per-bar on a divergence', () => {
    for (const condition of [divergence, { kind: 'news' }, { kind: 'event' }]) {
      expect(UserAlertCreateSchema.safeParse({ condition, frequency: 'once-per-bar' }).success).toBe(false);
      expect(UserAlertCreateSchema.safeParse({ condition, frequency: 'every-time' }).success).toBe(true);
    }
  });
  it('rejects once-per-bar on a price cross without an interval', () => {
    for (const frequency of ['once-per-bar', 'once-per-bar-close']) {
      expect(UserAlertCreateSchema.safeParse({ condition: priceCross, frequency }).success).toBe(false);
      expect(UserAlertCreateSchema.safeParse({ condition: { ...priceCross, interval: '15' }, frequency }).success).toBe(true);
    }
  });
  it('rejects a note over 300 characters', () => {
    expect(UserAlertCreateSchema.safeParse({ condition: priceCross, note: 'x'.repeat(300) }).success).toBe(true);
    expect(UserAlertCreateSchema.safeParse({ condition: priceCross, note: 'x'.repeat(301) }).success).toBe(false);
  });
  it('validates an update like a create', () => {
    expect(UserAlertUpdateSchema.parse({ condition: priceCross })).toEqual(UserAlertCreateSchema.parse({ condition: priceCross }));
    expect(UserAlertUpdateSchema.safeParse({ condition: divergence, frequency: 'once-per-bar' }).success).toBe(false);
  });
});

describe('bulk and push shapes', () => {
  it('takes 1 to 200 ids', () => {
    const id = '3f6c1d4e-8a2b-4c5d-9e7f-1a2b3c4d5e6f';
    expect(UserAlertBulkSchema.safeParse({ ids: [id], action: 'pause' }).success).toBe(true);
    expect(UserAlertBulkSchema.safeParse({ ids: [], action: 'pause' }).success).toBe(false);
    expect(UserAlertBulkSchema.safeParse({ ids: Array.from({ length: 201 }, () => id), action: 'delete' }).success).toBe(false);
  });
  it('allows a push with no notification, symbol or interval', () => {
    const id = '3f6c1d4e-8a2b-4c5d-9e7f-1a2b3c4d5e6f';
    expect(AlertPushSchema.safeParse({ notificationId: null, alertId: id, fireId: id, title: 'News', body: null, symbol: null, interval: null, sound: true }).success).toBe(true);
  });
});
