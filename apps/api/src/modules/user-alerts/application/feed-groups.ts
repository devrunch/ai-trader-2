import { dueEvents, newsMatches, type EconomicEvent, type NewsItemFull } from '@aitrader/contracts';
import type { Alert } from '../domain/alert';
import type { Observation } from '../domain/evaluate';
import { observed, type Outcome, type RunContext } from './outcome';

const MINUTE_MS = 60_000;

/** Percent moves over one look-back, read for all their symbols at once. */
export async function judgeMoves(ctx: RunContext, minutes: number, alerts: Alert[]): Promise<Outcome[]> {
  const symbols = [...new Set(alerts.flatMap(a => a.condition.kind === 'price-move' ? [a.condition.symbol] : []))];
  const moves = await ctx.readers.minutes.changePct(symbols, minutes, ctx.now, ctx.signal);
  const barTime = Math.floor(ctx.now / MINUTE_MS) * MINUTE_MS;
  return alerts.map(alert => {
    const pct = alert.condition.kind === 'price-move' ? moves.get(alert.condition.symbol) : null;
    return observed(ctx, alert, pct == null ? { kind: 'none' } : { kind: 'move', pct, barTime });
  });
}

const items = (alert: Alert, found: { id: string; title: string }[]): Observation => {
  const seen = alert.eval.seen ?? [];
  return { kind: 'items', ids: found.map(i => i.id), title: found.find(i => !seen.includes(i.id))?.title ?? '' };
};

function headlines(alert: Alert, news: NewsItemFull[]): Observation {
  const { condition } = alert;
  if (condition.kind !== 'news') return { kind: 'none' };
  const found = news.filter(n => Date.parse(n.publishedAt) >= alert.createdAt && newsMatches(condition, n))
    .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  return items(alert, found);
}

function releases(alert: Alert, events: EconomicEvent[], now: number): Observation {
  const { condition } = alert;
  if (condition.kind !== 'event') return { kind: 'none' };
  return items(alert, dueEvents({ createdAt: alert.createdAt, seen: alert.eval.seen ?? [] }, condition, events, now));
}

export async function judgeNews(ctx: RunContext, alerts: Alert[]): Promise<Outcome[]> {
  const news = await ctx.readers.feeds.news(ctx.signal);
  return alerts.map(a => observed(ctx, a, headlines(a, news)));
}

export async function judgeEvents(ctx: RunContext, alerts: Alert[]): Promise<Outcome[]> {
  const events = await ctx.readers.feeds.events(ctx.signal);
  return alerts.map(a => observed(ctx, a, releases(a, events, ctx.now)));
}
