import { describe, expect, it } from 'vitest';
import { fillReason } from './close-reason';

const order = (patch: Partial<Parameters<typeof fillReason>[0]> = {}) => ({ clientOrderId: 'web-1', parentOrderId: null, type: 'market' as const, note: null, ...patch });

describe('fillReason', () => {
  it('says why each trade happened: a stop or target, the intraday square-off, the assistant with its reason, or you', () => {
    expect(fillReason(order({ clientOrderId: 'web-1#sl', parentOrderId: 'p', type: 'stop' }))).toEqual({ kind: 'stop', note: null });
    expect(fillReason(order({ clientOrderId: 'protect#x#tp', parentOrderId: 'p', type: 'limit' }))).toEqual({ kind: 'target', note: null });
    expect(fillReason(order({ clientOrderId: 'squareoff#abc' }))).toEqual({ kind: 'square-off', note: null });
    expect(fillReason(order({ clientOrderId: 'agent-7d9f0a2e', note: 'Momentum faded below VWAP' }))).toEqual({ kind: 'assistant', note: 'Momentum faded below VWAP' });
    expect(fillReason(order())).toEqual({ kind: 'you', note: null });
  });
});
