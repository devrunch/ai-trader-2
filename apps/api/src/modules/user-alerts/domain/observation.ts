import type { DivergenceKind } from '@aitrader/contracts';
import type { EvalMemory } from './alert';

/** What the caller read from the market or feeds for one alert. */
export type Observation =
  /** `high` and `low` cover only what traded since `prev`: a forming bar's running extremes would repeat an old crossing. */
  | { kind: 'price'; prev: number; high: number; low: number; close: number; barTime: number; closed: boolean; fireKey: string }
  | { kind: 'series'; barTime: number; closed: boolean; value: number; other: number }
  | { kind: 'move'; pct: number; barTime: number }
  | { kind: 'divergence'; found: { kind: DivergenceKind; confirmedAt: number; osc: number; price: number }[] }
  | { kind: 'items'; ids: string[]; title: string }
  | { kind: 'none' };

export interface Hit { key: string; value: number | null; barTime: number | null }
export interface Checked { memory: EvalMemory; hit: Hit | null }
