import prisma from '../../config/db';
import { utc } from '../data/sqlTime';
import type { KpiDef } from '../data/kpis';
import { summary, penetration, acquisition } from './marketIntel';
import { latestCountryModels } from './rules';


/** Market KPIs: market size, our share, coverage, opportunities and acquisition cost. */
export const marketKpis: KpiDef[] = [
  {
    id: 'tam', group: 'Market', label: 'Total addressable market', unit: 'naira',
    formula: 'Sum of TAM (units × annual ₦ per unit) over country-level models, latest year per segment and revenue stream', denominator: null, source: 'market_models', classification: 'EXTERNAL',
    note: 'As good as the datasets and assumptions behind each model; see the basis on each model.',
    compute: async () => (await summary()).total?.tam ?? null,
  },
  {
    id: 'sam', group: 'Market', label: 'Serviceable market', unit: 'naira',
    formula: 'Sum of SAM (TAM × serviceable share)', denominator: null, source: 'market_models', classification: 'EXTERNAL',
    compute: async () => (await summary()).total?.sam ?? null,
  },
  {
    id: 'som', group: 'Market', label: 'Obtainable market', unit: 'naira',
    formula: 'Sum of SOM (SAM × obtainable share over the horizon)', denominator: null, source: 'market_models', classification: 'EXTERNAL',
    compute: async () => (await summary()).total?.som ?? null,
  },
  {
    id: 'consumer_penetration', group: 'Market', label: 'Consumer penetration', unit: 'percent',
    formula: 'Customers with a paid order in 365 days ÷ units of the latest country-level consumer model', denominator: 'Units in the latest ALL_CONSUMERS (else URBAN_HOUSEHOLDS) country model', source: 'orders, market_models', classification: 'ESTIMATED',
    note: 'A floor: one account counts as one unit.',
    compute: async () => {
      const models = latestCountryModels(await prisma.marketModel.findMany({ where: { segment: { in: ['ALL_CONSUMERS', 'URBAN_HOUSEHOLDS'] } } }));
      const m = models.find((x) => x.segment === 'ALL_CONSUMERS') ?? models[0];
      if (!m) return null;
      return (await penetration(m)).share;
    },
  },
  {
    id: 'states_served', group: 'Market', label: 'States with sales', unit: 'count',
    formula: 'States with an approved vendor that had a paid order in the period', denominator: null, source: 'orders, vendors.state', classification: 'ACTUAL',
    compute: async (c) => {
      const r = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT COUNT(DISTINCT v.state)::int AS n FROM orders o JOIN vendors v ON v.id = o."vendorId"
        WHERE o."paymentStatus" = 'PAID' AND o."createdAt" >= ${utc(c.from)} AND o."createdAt" < ${utc(c.to)}`;
      return r[0]?.n ?? 0;
    },
  },
  {
    id: 'open_opportunities', group: 'Market', label: 'Open opportunities', unit: 'count',
    formula: 'Recorded opportunities not yet won or dropped', denominator: null, source: 'market_opportunities', classification: 'ACTUAL',
    note: 'A snapshot of today.',
    compute: async () => prisma.marketOpportunity.count({ where: { status: { in: ['IDENTIFIED', 'INVESTIGATING', 'PURSUING'] } } }),
  },
  {
    id: 'cac', group: 'Customers', label: 'Customer acquisition cost', unit: 'naira',
    formula: 'Marketing spend prorated to the period ÷ customers whose first paid order fell in it', denominator: 'New paying customers in the period', source: 'marketing_spend, orders', classification: 'ACTUAL',
    note: 'Only as complete as the spend recorded in Market intelligence → Spend.',
    compute: async (c) => (await acquisition(c.from, c.to)).cac,
  },
];

