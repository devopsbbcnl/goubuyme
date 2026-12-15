/**
 * Market intelligence over the database. Two kinds of figures, never mixed up:
 *  - EXTERNAL: published datasets and the TAM/SAM/SOM models built on them (recorded by Operations).
 *  - ACTUAL: what we compute from our own records (by state, prices, affordability, penetration,
 *    signals, acquisition cost). Nothing here infers anyone's income.
 */
import type { MarketModel, VendorCategory } from '@prisma/client';
import prisma from '../../config/db';
import { utc } from '../data/sqlTime';
import { median, round, DAY_MS } from '../data/stats';
import { priceLevels } from '../data/phase2';
import { hhi, latestCountryModels, modelFigures, proratedSpend, SEGMENT_COUNT, signals, type StateFacts } from './rules';

const YEAR_MS = 365 * DAY_MS;

// ── Our customers by state ───────────────────────────────────────────────────────

/**
 * Customers with a paid order in [from, to), each counted once in the state of the vendor they
 * ordered from most (we do not store a customer's state; vendor state is where they shop).
 */
async function customersByState(from: Date, to: Date): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ state: string; n: number }>>`
    SELECT state, COUNT(*)::int AS n FROM (
      SELECT DISTINCT ON (o."customerId") o."customerId", v.state
      FROM orders o JOIN vendors v ON v.id = o."vendorId"
      WHERE o."paymentStatus" = 'PAID' AND o."createdAt" >= ${utc(from)} AND o."createdAt" < ${utc(to)}
      GROUP BY o."customerId", v.state
      ORDER BY o."customerId", COUNT(*) DESC
    ) c GROUP BY state`;
  return new Map(rows.map((r) => [r.state, r.n]));
}

// ── Penetration ───────────────────────────────────────────────────────────────

/** Our count in a model's segment and place, against its units. A floor, never an estimate. */
export async function penetration(m: Pick<MarketModel, 'segment' | 'geoLevel' | 'geography' | 'units'>, now = new Date()) {
  const rule = SEGMENT_COUNT[m.segment];
  if (rule.kind === 'none') return { ours: null, share: null, note: rule.reason };
  const state = m.geoLevel === 'COUNTRY' ? null : m.geography.split('/')[0];
  if (m.geoLevel === 'CITY') return { ours: null, share: null, note: 'We count by state; city-level penetration is not available.' };
  let ours = 0;
  let note: string;
  if (rule.kind === 'customers') {
    const by = await customersByState(new Date(now.getTime() - YEAR_MS), now);
    ours = state ? by.get(state) ?? 0 : [...by.values()].reduce((a, b) => a + b, 0);
    note = 'Customers with a paid order in the last 365 days (one account = one unit; a household may hold several accounts).';
  } else if (rule.kind === 'vendors') {
    ours = await prisma.vendor.count({ where: { approvalStatus: 'APPROVED', parentVendorId: null, category: { in: rule.categories }, ...(state ? { state } : {}) } });
    note = 'Approved businesses on GoBuyMe (branches not counted separately).';
  } else {
    ours = await prisma.rider.count({ where: { approvalStatus: 'APPROVED', ...(state ? { state } : {}) } });
    note = 'Approved riders.';
  }
  return { ours, share: m.units > 0 ? round((ours / m.units) * 100, 2) : null, note };
}

// ── Summary ───────────────────────────────────────────────────────────────────

export async function summary() {
  const [models, datasets, points, openOpps] = await Promise.all([
    prisma.marketModel.findMany(),
    prisma.externalDataset.count(),
    prisma.marketDataPoint.count(),
    prisma.marketOpportunity.count({ where: { status: { in: ['IDENTIFIED', 'INVESTIGATING', 'PURSUING'] } } }),
  ]);
  const used = latestCountryModels(models);
  const figs = used.map((m) => ({ m, f: modelFigures(m) }));
  const byStream = new Map<string, { tam: number; sam: number; som: number }>();
  for (const { m, f } of figs) {
    const s = byStream.get(m.stream) ?? { tam: 0, sam: 0, som: 0 };
    s.tam += f.tam; s.sam += f.sam; s.som += f.som;
    byStream.set(m.stream, s);
  }
  const total = figs.reduce((a, { f }) => ({ tam: a.tam + f.tam, sam: a.sam + f.sam, som: a.som + f.som }), { tam: 0, sam: 0, som: 0 });
  return {
    datasets, points, models: models.length, modelsUsed: used.length, openOpportunities: openOpps,
    total: used.length ? total : null,
    byStream: [...byStream.entries()].map(([stream, v]) => ({ stream, ...v })),
    assumedShare: used.length ? round((figs.filter(({ f }) => f.basis === 'ASSUMED').length / used.length) * 100, 0) : null,
    validated: used.filter((m) => m.lastValidatedAt).length,
  };
}

// ── By state ──────────────────────────────────────────────────────────────────

export async function byState(from: Date, to: Date) {
  const [vendors, riders, orders, items, customers, misses, waits] = await Promise.all([
    prisma.vendor.findMany({ where: { approvalStatus: 'APPROVED' }, select: { id: true, state: true, category: true, parentVendorId: true, businessName: true } }),
    prisma.rider.groupBy({ by: ['state'], where: { approvalStatus: 'APPROVED' }, _count: { _all: true } }),
    prisma.order.findMany({ where: { paymentStatus: 'PAID', createdAt: { gte: from, lt: to } }, select: { vendorId: true, customerId: true, totalAmount: true, vendor: { select: { state: true } } } }),
    prisma.menuItem.findMany({ where: { isAvailable: true, price: { gt: 0 }, vendor: { approvalStatus: 'APPROVED' } }, select: { price: true, vendor: { select: { state: true } } } }),
    customersByState(from, to),
    prisma.searchMiss.groupBy({ by: ['state'], where: { createdAt: { gte: from, lt: to } }, _count: { _all: true } }),
    prisma.$queryRaw<Array<{ state: string | null; m: number | null }>>`
      SELECT b.state, percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (b."occurredAt" - a."occurredAt")) / 60) AS m
      FROM data_events a JOIN data_events b ON b."entityId" = a."entityId" AND b."entityType" = 'order' AND b.name = 'rider_assigned'
      WHERE a."entityType" = 'order' AND a.name = 'order_ready' AND b."occurredAt" >= ${utc(from)} AND b."occurredAt" < ${utc(to)}
        AND b."occurredAt" >= a."occurredAt" AND a.classification <> 'ESTIMATED'
      GROUP BY b.state`,
  ]);

  const names = new Map(vendors.map((v) => [v.id, v.businessName]));
  const states = new Set<string>([...vendors.map((v) => v.state), ...riders.map((r) => r.state ?? ''), ...customers.keys()].filter(Boolean));
  const rows = [...states].map((state) => {
    const vs = vendors.filter((v) => v.state === state);
    const vendorsByCategory: Partial<Record<VendorCategory, number>> = {};
    for (const v of vs) if (!v.parentVendorId) vendorsByCategory[v.category] = (vendorsByCategory[v.category] ?? 0) + 1;
    const os = orders.filter((o) => o.vendor.state === state);
    const gmvByVendor = new Map<string, number>();
    for (const o of os) gmvByVendor.set(o.vendorId, (gmvByVendor.get(o.vendorId) ?? 0) + o.totalAmount);
    const gmv = [...gmvByVendor.values()].reduce((a, b) => a + b, 0);
    const top = [...gmvByVendor.entries()].sort((a, b) => b[1] - a[1])[0];
    const prices = items.filter((i) => i.vendor.state === state).map((i) => i.price);
    return {
      state,
      customers: customers.get(state) ?? 0,
      buyers: new Set(os.map((o) => o.customerId)).size,
      vendors: vs.filter((v) => !v.parentVendorId).length,
      branches: vs.filter((v) => v.parentVendorId).length,
      vendorsByCategory,
      menuItems: prices.length,
      medianItemPrice: round(median(prices), 0),
      paidOrders: os.length,
      gmv: round(gmv, 0) ?? 0,
      topVendorShare: top && gmv > 0 ? round((top[1] / gmv) * 100, 1) : null,
      topVendorName: top ? names.get(top[0]) ?? null : null,
      hhi: hhi([...gmvByVendor.values()]),
      riders: riders.find((r) => r.state === state)?._count._all ?? 0,
      searchesFoundNothing: misses.find((m) => m.state === state)?._count._all ?? 0,
      medianRiderWaitMinutes: round(waits.find((w) => w.state === state)?.m ?? null, 1),
    };
  }).sort((a, b) => b.gmv - a.gmv || b.vendors - a.vendors);
  return { from, to, rows };
}

// ── Affordability (behaviour only; no income is inferred) ─────────────────────────

export async function affordability(from: Date, to: Date) {
  const orders = await prisma.order.findMany({
    where: { paymentStatus: 'PAID', createdAt: { gte: from, lt: to } },
    select: { customerId: true, vendorId: true, totalAmount: true, subtotal: true, deliveryFee: true, promoDiscount: true, freeDeliveryUsed: true, createdAt: true, vendor: { select: { state: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const group = new Map<string, typeof orders>();
  for (const o of orders) {
    const k = o.vendor.state ?? 'Not recorded';
    group.set(k, [...(group.get(k) ?? []), o]);
  }
  const describe = (os: typeof orders) => {
    const byCustomer = new Map<string, typeof orders>();
    for (const o of os) byCustomer.set(o.customerId, [...(byCustomer.get(o.customerId) ?? []), o]);
    const gaps: number[] = [];
    let switchers = 0;
    let repeaters = 0;
    for (const list of byCustomer.values()) {
      if (list.length < 2) continue;
      repeaters++;
      for (let i = 1; i < list.length; i++) gaps.push((list[i].createdAt.getTime() - list[i - 1].createdAt.getTime()) / DAY_MS);
      if (new Set(list.map((o) => o.vendorId)).size > 1) switchers++;
    }
    const totals = os.map((o) => o.totalAmount);
    const fees = os.reduce((s, o) => s + o.deliveryFee, 0);
    const sum = totals.reduce((a, b) => a + b, 0);
    return {
      orders: os.length,
      customers: byCustomer.size,
      medianOrder: round(median(totals), 0),
      averageOrder: os.length ? round(sum / os.length, 0) : null,
      medianSubtotal: round(median(os.map((o) => o.subtotal)), 0),
      deliveryFeeShare: sum > 0 ? round((fees / sum) * 100, 1) : null,
      promoShare: os.length ? round((os.filter((o) => o.promoDiscount > 0 || o.freeDeliveryUsed).length / os.length) * 100, 1) : null,
      under3000Share: os.length ? round((os.filter((o) => o.totalAmount < 3000).length / os.length) * 100, 1) : null,
      medianDaysBetweenOrders: round(median(gaps), 1),
      switchingShare: repeaters ? round((switchers / repeaters) * 100, 1) : null,
    };
  };
  return {
    from, to,
    national: describe(orders),
    states: [...group.entries()].map(([state, os]) => ({ state, ...describe(os) })).sort((a, b) => b.orders - a.orders),
  };
}

// ── Signals ───────────────────────────────────────────────────────────────────

export async function liveSignals(now = new Date()) {
  const from = new Date(now.getTime() - 90 * DAY_MS);
  const [st, prices, misses, recorded] = await Promise.all([
    byState(from, now),
    priceLevels(),
    prisma.$queryRaw<Array<{ term: string; count: number; states: string[] | null }>>`
      SELECT term, COUNT(*)::int AS count, ARRAY_REMOVE(ARRAY_AGG(DISTINCT state), NULL) AS states
      FROM search_misses WHERE "createdAt" >= ${utc(new Date(now.getTime() - 30 * DAY_MS))}
      GROUP BY term HAVING COUNT(*) >= 3 ORDER BY count DESC LIMIT 50`,
    prisma.marketOpportunity.findMany({ where: { signalKey: { not: null } }, select: { id: true, signalKey: true, status: true } }),
  ]);
  const facts: StateFacts[] = st.rows.map((r) => ({
    state: r.state, customers: r.customers, paidOrders: r.paidOrders, vendorsByCategory: r.vendorsByCategory, riders: r.riders,
    topVendorShare: r.topVendorShare, topVendorName: r.topVendorName, medianRiderWaitMinutes: r.medianRiderWaitMinutes,
  }));
  const bySignal = new Map(recorded.map((o) => [o.signalKey as string, o]));
  return signals(facts, prices.rows, misses.map((m) => ({ ...m, states: m.states ?? [] }))).map((s) => ({
    ...s,
    recorded: bySignal.get(s.key) ? { id: bySignal.get(s.key)!.id, status: bySignal.get(s.key)!.status } : null,
  }));
}

// ── Acquisition cost ──────────────────────────────────────────────────────────

/**
 * CAC = marketing spend prorated to the period ÷ customers whose first paid order fell in it.
 * Per source: spend with that source key ÷ website sign-ups with that source who placed a first
 * paid order in the period. App sign-ups carry no source, so they stay unattributed.
 */
export async function acquisition(from: Date, to: Date) {
  const [spend, firsts] = await Promise.all([
    prisma.marketingSpend.findMany({ where: { periodStart: { lt: to }, periodEnd: { gte: from } } }),
    prisma.$queryRaw<Array<{ source: string | null; channel: string | null; n: number }>>`
      SELECT u."signupSource" AS source, u."signupChannel" AS channel, COUNT(*)::int AS n FROM (
        SELECT "customerId", MIN("createdAt") AS first FROM orders WHERE "paymentStatus" = 'PAID' GROUP BY 1
      ) f
      JOIN customers c ON c.id = f."customerId" JOIN users u ON u.id = c."userId"
      WHERE f.first >= ${utc(from)} AND f.first < ${utc(to)}
      GROUP BY 1, 2`,
  ]);
  const newCustomers = firsts.reduce((s, r) => s + r.n, 0);
  const totalSpend = proratedSpend(spend, from, to);
  const keys = [...new Set(spend.map((s) => s.sourceKey).filter((k): k is string => !!k))];
  const bySource = keys.map((k) => {
    const sp = proratedSpend(spend.filter((s) => s.sourceKey === k), from, to);
    const n = firsts.filter((r) => r.source === k).reduce((s, r) => s + r.n, 0);
    return { source: k, spend: sp, newCustomers: n, cac: n > 0 ? round(sp / n, 0) : null };
  });
  const unattributedSpend = proratedSpend(spend.filter((s) => !s.sourceKey), from, to);
  return {
    from, to, spend: totalSpend, newCustomers,
    cac: spend.length && newCustomers > 0 ? round(totalSpend / newCustomers, 0) : null,
    bySource,
    unattributedSpend,
    newCustomersByChannel: Object.entries(firsts.reduce<Record<string, number>>((a, r) => ({ ...a, [r.channel ?? 'not recorded']: (a[r.channel ?? 'not recorded'] ?? 0) + r.n }), {})).map(([channel, n]) => ({ channel, n })),
  };
}
