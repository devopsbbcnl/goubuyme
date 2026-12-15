import prisma from '../../config/db';
import type { KpiDef } from '../data/kpis';
import { accuracyReport } from './forecasts';

const NEEDS = 'No forecast of this kind has been checked against what happened yet.';
const acc = async (kind: string, field: 'mae' | 'brier' | 'mape') => {
  const rows = (await accuracyReport()).filter((r) => r.kind === kind && r.n > 0) as Array<Record<string, unknown>>;
  if (rows.length === 0) return null;
  // The version with the most checked forecasts speaks for the kind.
  const best = rows.sort((a, b) => (b.n as number) - (a.n as number))[0];
  const v = best[field];
  return typeof v === 'number' ? v : null;
};

/** Forecast accuracy and the risks forecasts point at. */
export const forecastKpis: KpiDef[] = [
  {
    id: 'reorder_error_days', group: 'Forecasts', label: 'Reorder forecast error', unit: 'days',
    formula: 'Mean absolute difference between forecast and actual days to the next order', denominator: 'Reorder forecasts checked so far', source: 'predictions (REORDER, resolved)', classification: 'PREDICTED',
    note: NEEDS, compute: () => acc('REORDER', 'mae'),
  },
  {
    id: 'churn_brier', group: 'Forecasts', label: 'Churn forecast score (Brier)', unit: 'score',
    formula: 'Mean of (forecast chance − what happened)², 0 = perfect, 0.25 = a coin toss', denominator: 'Churn forecasts checked so far', source: 'predictions (CHURN, resolved)', classification: 'PREDICTED',
    note: NEEDS, compute: () => acc('CHURN', 'brier'),
  },
  {
    id: 'demand_mape', group: 'Forecasts', label: 'Order demand forecast error', unit: 'percent',
    formula: 'Mean absolute percentage error of 7-day order forecasts', denominator: 'Demand forecasts checked so far (weeks with orders)', source: 'predictions (DEMAND_ORDERS, resolved)', classification: 'PREDICTED',
    note: NEEDS, compute: () => acc('DEMAND_ORDERS', 'mape'),
  },
  {
    id: 'high_churn_risk', group: 'Forecasts', label: 'Customers at high churn risk', unit: 'count',
    formula: 'Customers whose latest open churn forecast is 70% or more', denominator: null, source: 'predictions (CHURN, open)', classification: 'PREDICTED',
    note: 'A snapshot of today.',
    compute: async () => {
      const r = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT COUNT(*)::int AS n FROM (
          SELECT DISTINCT ON ("subjectId") "predictedValue" FROM predictions WHERE kind = 'CHURN' AND status = 'OPEN' ORDER BY "subjectId", "forecastAt" DESC
        ) p WHERE "predictedValue" >= 0.7`;
      return r[0]?.n ?? 0;
    },
  },
  {
    id: 'items_selling_out_soon', group: 'Forecasts', label: 'Items to sell out within 2 days', unit: 'count',
    formula: 'Menu items whose latest open sell-out forecast is 2 days or less', denominator: null, source: 'predictions (STOCKOUT, open)', classification: 'PREDICTED',
    note: 'A snapshot of today.',
    compute: async () => {
      const r = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT COUNT(*)::int AS n FROM (
          SELECT DISTINCT ON ("subjectId") "predictedValue" FROM predictions WHERE kind = 'STOCKOUT' AND status = 'OPEN' ORDER BY "subjectId", "forecastAt" DESC
        ) p WHERE "predictedValue" <= 2`;
      return r[0]?.n ?? 0;
    },
  },
];
