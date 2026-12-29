import { AlertConditionSchema, type AlertCondition } from '@aitrader/contracts';
import { describe, expect, it } from 'vitest';
import { describeCondition, fireText } from './describe';

const parse = (input: unknown): AlertCondition => AlertConditionSchema.parse(input);
const symbol = 'NSE:RELIANCE';
const onIndicator = { symbol, interval: '15', indicator: { id: 'rsi' } };

describe('describeCondition', () => {
  it('describes a divergence alert', () => {
    expect(describeCondition(parse({ kind: 'macd-divergence', symbol, interval: '15', kinds: ['regular-bullish'] }))).toBe('NSE:RELIANCE 15m MACD bullish divergence');
  });

  it('joins several divergence kinds with or', () => {
    expect(describeCondition(parse({ kind: 'macd-divergence', symbol, interval: '60', kinds: ['regular-bullish', 'hidden-bearish'] })))
      .toBe('NSE:RELIANCE 1h MACD bullish or hidden bearish divergence');
  });

  it.each([
    [{ kind: 'price-cross', symbol, direction: 'up', level: 100 }, 'NSE:RELIANCE crosses above 100'],
    [{ kind: 'price-cross', symbol, direction: 'down', level: 100, interval: '1D' }, 'NSE:RELIANCE 1D crosses below 100'],
    [{ kind: 'price-cross', symbol, direction: 'either', level: 100, interval: '240' }, 'NSE:RELIANCE 4h crosses 100'],
    [{ kind: 'price-range', symbol, mode: 'enters', low: 100, high: 110 }, 'NSE:RELIANCE enters 100–110'],
    [{ kind: 'price-range', symbol, mode: 'exits', low: 100, high: 110, interval: '5S' }, 'NSE:RELIANCE 5S exits 100–110'],
    [{ kind: 'price-move', symbol, percent: 2, direction: 'up', minutes: 15 }, 'NSE:RELIANCE moves up 2% in 15m'],
    [{ kind: 'price-move', symbol, percent: 2, direction: 'either', minutes: 60 }, 'NSE:RELIANCE moves 2% in 1h'],
    [{ kind: 'indicator-value', ...onIndicator, direction: 'up', value: 70 }, 'NSE:RELIANCE 15m RSI crosses above 70'],
    [{ kind: 'indicator-plots', ...onIndicator, plot: 'fast', otherPlot: 'slow', direction: 'down' }, 'NSE:RELIANCE 15m RSI fast crosses below slow'],
    [{ kind: 'price-indicator', ...onIndicator, plot: 'basis', direction: 'either' }, 'NSE:RELIANCE 15m price crosses RSI basis'],
    [{ kind: 'news' }, 'News'],
    [{ kind: 'news', symbols: [symbol], keywords: ['results'] }, 'News: NSE:RELIANCE, results'],
    [{ kind: 'event' }, 'Event'],
    [{ kind: 'event', countries: ['USD'], title: 'CPI' }, 'Event: USD, CPI'],
  ])('describes %o', (condition, title) => {
    expect(describeCondition(parse(condition))).toBe(title);
  });
});

describe('fireText', () => {
  const cross = parse({ kind: 'price-cross', symbol, direction: 'up', level: 100 });

  it('appends the value that fired', () => {
    expect(fireText(cross, 101.123456789)).toBe('NSE:RELIANCE crosses above 100, 101.12346');
  });

  it('is the title alone without a value', () => {
    expect(fireText(cross, null)).toBe('NSE:RELIANCE crosses above 100');
  });

  it('shows a move as a percentage', () => {
    expect(fireText(parse({ kind: 'price-move', symbol, percent: 2, direction: 'down', minutes: 15 }), -2.5)).toBe('NSE:RELIANCE moves down 2% in 15m, -2.5%');
  });
});
