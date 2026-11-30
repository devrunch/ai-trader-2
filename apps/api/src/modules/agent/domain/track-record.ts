/** A trade plan after the grader decided it. */
export interface GradedPlan {
  symbol: string; skill: string | null; againstTrend: boolean | null; confidence: number;
  status: 'target' | 'stop' | 'timeout' | 'expired'; r: number | null; blocked: string | null; source: string;
}
export interface Tally { plans: number; entered: number; wins: number; winRate: number | null; avgR: number | null; totalR: number }
type KeyedTally = Tally & { key: string };
export interface TrackRecord {
  overall: Tally; bySource: KeyedTally[]; byMarket: KeyedTally[]; bySkill: KeyedTally[]; byTrend: KeyedTally[]; byChecks: KeyedTally[]; byConfidence: KeyedTally[];
}
export interface SetupVerdict { basis: string; tally: Tally; weak: boolean; refuse: boolean }

/** Graded plans a setup needs before its record counts. */
const MIN_ENTERED = 10;
/** A setup is refused once it has this many graded plans and loses at least this much per plan. */
const REFUSE_ENTERED = 20;
const REFUSE_AVG_R = -0.3;

const round2 = (n: number): number => Math.round(n * 100) / 100;
const market = (symbol: string): string => symbol.split(':')[0] ?? symbol;
const trendKey = (p: { againstTrend: boolean | null }): string => (p.againstTrend === null ? 'unknown' : p.againstTrend ? 'against' : 'with');
const TREND_LABEL: Record<string, string> = { with: 'with the trend', against: 'against the trend', unknown: 'with the trend unknown' };
const confidenceKey = (c: number): string => (c >= 0.7 ? '0.70+' : c >= 0.5 ? '0.50-0.69' : 'under 0.50');

/** Win rate and R over the plans that were entered; an expired plan counts as a plan, not a trade. */
export function tally(plans: readonly GradedPlan[]): Tally {
  const rs = plans.flatMap(p => (p.status !== 'expired' && p.r !== null ? [p.r] : []));
  const wins = rs.filter(r => r > 0).length;
  const totalR = round2(rs.reduce((sum, r) => sum + r, 0));
  return { plans: plans.length, entered: rs.length, wins, winRate: rs.length ? round2(wins / rs.length) : null, avgR: rs.length ? round2(totalR / rs.length) : null, totalR };
}

function groupBy(plans: readonly GradedPlan[], key: (p: GradedPlan) => string, order?: readonly string[]): KeyedTally[] {
  const groups = new Map<string, GradedPlan[]>(order?.map(k => [k, []]));
  for (const p of plans) { const k = key(p); groups.set(k, [...(groups.get(k) ?? []), p]); }
  return [...groups].filter(([, g]) => g.length > 0).map(([k, g]) => ({ key: k, ...tally(g) }));
}

export function trackRecord(plans: readonly GradedPlan[]): TrackRecord {
  return { overall: tally(plans), bySource: groupBy(plans, p => p.source), byMarket: groupBy(plans, p => market(p.symbol)), bySkill: groupBy(plans, p => p.skill ?? 'none'),
    byTrend: groupBy(plans, trendKey, ['with', 'against', 'unknown']), byChecks: groupBy(plans, p => (p.blocked ? 'would refuse' : 'passed'), ['passed', 'would refuse']),
    byConfidence: groupBy(plans, p => confidenceKey(p.confidence), ['0.70+', '0.50-0.69', 'under 0.50']) };
}

/**
 * The record of the closest setup with enough graded plans: the same symbol on the same side of the trend, then the same skill,
 * then the same market on the same side of the trend. Weak when it loses on average; refused when it loses clearly over many plans.
 */
export function setupVerdict(plans: readonly GradedPlan[], setup: { symbol: string; skill: string | null; againstTrend: boolean | null }): SetupVerdict | null {
  const trend = trendKey(setup);
  const label = TREND_LABEL[trend] ?? trend;
  const candidates: Array<[string, (p: GradedPlan) => boolean]> = [
    [`${setup.symbol} plans ${label}`, p => p.symbol === setup.symbol && trendKey(p) === trend],
    ...(setup.skill ? [[`the ${setup.skill} skill`, (p: GradedPlan) => p.skill === setup.skill] as [string, (p: GradedPlan) => boolean]] : []),
    [`${market(setup.symbol)} plans ${label}`, p => market(p.symbol) === market(setup.symbol) && trendKey(p) === trend],
  ];
  for (const [basis, match] of candidates) {
    const t = tally(plans.filter(match));
    if (t.entered < MIN_ENTERED || t.avgR === null) continue;
    return { basis, tally: t, weak: t.avgR < 0, refuse: t.entered >= REFUSE_ENTERED && t.avgR <= REFUSE_AVG_R };
  }
  return null;
}
