import { describe, expect, it } from 'vitest';
import { continuousSegments } from './continuous-segments';

const end = (date: string) => Date.parse(`${date}T23:59:59.999+05:30`);
const chain = [{ id: 'NSE:NIFTYV2026', expiry: '2026-10-27' }, { id: 'NSE:NIFTYX2026', expiry: '2026-11-24' }, { id: 'NSE:NIFTYZ2026', expiry: '2026-12-29' }];

describe('continuous futures segments', () => {
  it('gives each stretch of time to the contract that was front month then, clipped to the range', () => {
    const from = Date.parse('2026-10-19T00:00:00Z'); const to = Date.parse('2026-11-28T00:00:00Z');
    expect(continuousSegments(chain, 1, from, to)).toEqual([
      { id: 'NSE:NIFTYV2026', next: 'NSE:NIFTYX2026', from, to: end('2026-10-27') },
      { id: 'NSE:NIFTYX2026', next: 'NSE:NIFTYZ2026', from: end('2026-10-27') + 1, to: end('2026-11-24') },
      { id: 'NSE:NIFTYZ2026', next: null, from: end('2026-11-24') + 1, to },
    ]);
  });

  it('uses the next contract along for the second month, and nothing for a range before the chain', () => {
    const from = Date.parse('2026-11-01T00:00:00Z'); const to = Date.parse('2026-11-10T00:00:00Z');
    expect(continuousSegments(chain, 2, from, to)).toEqual([{ id: 'NSE:NIFTYZ2026', next: null, from, to }]);
    expect(continuousSegments(chain, 1, Date.parse('2027-02-01T00:00:00Z'), Date.parse('2027-02-02T00:00:00Z'))).toEqual([]);
  });
});
