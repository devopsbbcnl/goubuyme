/**
 * Forecast rules (pure, unit-tested). Each rule has a version string stored on every prediction:
 * a changed rule gets a new version and runs alongside the old one until its recorded accuracy
 * is better. Simple, explainable rules on purpose; no machine learning.
 */
import { DAY_MS, mean, median, quantile } from '../data/stats';

export const VERSIONS = {
  REORDER: 'reorder-median-gap-v1',
  CHURN: 'churn-overdue-ratio-v1',
  STOCKOUT: 'stockout-28d-rate-v1',
  DEMAND_ORDERS: 'demand-mean-4wk-v1',
} as const;

export const CHURN_WINDOW_DAYS = 60;

/** Gaps in days between consecutive dates (sorted ascending). */
export function gapsDays(dates: Date[]): number[] {
  const s = [...dates].sort((a, b) => a.getTime() - b.getTime());
  const out: number[] = [];
  for (let i = 1; i < s.length; i++) out.push((s[i].getTime() - s[i - 1].getTime()) / DAY_MS);
  return out;
}

export interface ReorderForecast { predictedDate: Date; days: number; low: number; high: number; basis: 'own' | 'everyone'; confidence: number }

/**
 * Next order = last order + the customer's median gap (from 2+ gaps), else everyone's median gap.
 * Range: 25th–75th percentile of the same gaps. Null when already overdue (nothing useful to say:
 * that is what churn risk covers) or when there is no gap to go on. Days are from `asOf`.
 */
export function reorderForecast(orderDates: Date[], everyoneGaps: number[], asOf: Date): ReorderForecast | null {
  if (orderDates.length === 0) return null;
  const own = gapsDays(orderDates).filter((g) => g >= 0.04); // ignore re-orders within an hour
  const useOwn = own.length >= 2;
  const gaps = useOwn ? own : everyoneGaps;
  const mid = median(gaps);
  if (mid == null) return null;
  const last = Math.max(...orderDates.map((d) => d.getTime()));
  const predicted = last + mid * DAY_MS;
  if (predicted <= asOf.getTime()) return null;
  const sinceLast = (asOf.getTime() - last) / DAY_MS;
  const lo = Math.max(0, (quantile(gaps, 0.25) ?? mid) - sinceLast);
  const hi = Math.max(lo, (quantile(gaps, 0.75) ?? mid) - sinceLast);
  return {
    predictedDate: new Date(predicted),
    days: round1((predicted - asOf.getTime()) / DAY_MS),
    low: round1(lo),
    high: round1(hi),
    basis: useOwn ? 'own' : 'everyone',
    confidence: useOwn ? Math.min(1, own.length / 6) : 0.2,
  };
}

/**
 * Chance of no paid order in the next 60 days, from how overdue the customer is against their
 * typical gap: 0.1 up to the typical gap, rising linearly to 0.9 at three times it.
 */
export function churnProbability(daysSinceLast: number, typicalGapDays: number): number {
  const gap = Math.max(typicalGapDays, 1);
  const ratio = daysSinceLast / gap;
  if (ratio <= 1) return 0.1;
  if (ratio >= 3) return 0.9;
  return Math.round((0.1 + ((ratio - 1) / 2) * 0.8) * 100) / 100;
}

/** Beyond this, a sell-out forecast says nothing useful (and the stock is often a placeholder like 999). */
export const STOCKOUT_HORIZON_DAYS = 90;

/**
 * Days until stock runs out at the last 28 days' sales rate. Null with no recent sales, or when it
 * would take longer than the horizon.
 */
export function stockoutDays(stock: number, unitsSold28d: number): { days: number; low: number; high: number } | null {
  if (stock <= 0 || unitsSold28d <= 0) return null;
  const perDay = unitsSold28d / 28;
  const days = stock / perDay;
  if (days > STOCKOUT_HORIZON_DAYS) return null;
  return { days: round1(days), low: round1(days * 0.5), high: round1(days * 1.5) };
}

/** Next 7 days = mean of the last four 7-day totals; range = their min and max. Needs all four. */
export function demandForecast(weeklyTotals: number[]): { value: number; low: number; high: number } | null {
  if (weeklyTotals.length < 4) return null;
  const last4 = weeklyTotals.slice(-4);
  return { value: round1(mean(last4) ?? 0), low: Math.min(...last4), high: Math.max(...last4) };
}

// ── Accuracy ──────────────────────────────────────────────────────────────────

export interface Resolved { predictedValue: number; actualValue: number | null; lowValue: number | null; highValue: number | null }

export function accuracy(kind: string, rows: Resolved[]) {
  const r = rows.filter((x) => x.actualValue != null) as (Resolved & { actualValue: number })[];
  if (r.length === 0) return { n: 0 };
  const errors = r.map((x) => x.actualValue - x.predictedValue);
  const inRange = r.filter((x) => x.lowValue != null && x.highValue != null && x.actualValue >= x.lowValue && x.actualValue <= x.highValue).length;
  const base = { n: r.length, bias: round2(mean(errors) ?? 0), mae: round2(mean(errors.map(Math.abs)) ?? 0), insideRange: Math.round((inRange / r.length) * 1000) / 10 };
  if (kind === 'CHURN') {
    const brier = mean(r.map((x) => (x.predictedValue - x.actualValue) ** 2)) ?? 0;
    const hits = r.filter((x) => (x.predictedValue >= 0.5 ? 1 : 0) === x.actualValue).length;
    return { n: r.length, brier: round3(brier), hitRate: Math.round((hits / r.length) * 1000) / 10, bias: base.bias };
  }
  if (kind === 'DEMAND_ORDERS') {
    const ape = r.filter((x) => x.actualValue > 0).map((x) => Math.abs(x.actualValue - x.predictedValue) / x.actualValue);
    return { ...base, mape: ape.length ? Math.round((mean(ape) ?? 0) * 1000) / 10 : null };
  }
  return base;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
