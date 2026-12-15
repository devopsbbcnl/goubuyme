/**
 * Forecasts: make them, check them against what happened, and report each rule's accuracy.
 * Every query respects `asOf` (only records created before it), so a forecast made "as of 30
 * days ago" is an honest back-test. A "paid" order is one whose payment went through at some
 * point (PAID or later REFUNDED); that status is read as it is today.
 *
 * Daily from 04:00 Lagos (jobs/forecastJob.ts): resolve open forecasts, then make new ones.
 */
import type { Prisma, PredictionKind } from '@prisma/client';
import prisma from '../../config/db';
import { utc } from '../data/sqlTime';
import { DAY_MS, median, round } from '../data/stats';
import { lagosDateKey } from '../../utils/jobLock';
import { accuracy, churnProbability, CHURN_WINDOW_DAYS, demandForecast, gapsDays, reorderForecast, stockoutDays, VERSIONS } from './rules';

const PAID_EVER = { in: ['PAID', 'REFUNDED'] as ('PAID' | 'REFUNDED')[] };
const HISTORY_DAYS = 365;

const isoWeek = (d: Date) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / DAY_MS + 1) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
};

type NewPrediction = Prisma.PredictionCreateManyInput;

export interface MakeResult { made: Record<string, number>; skipped: Record<string, string> }

export async function makeForecasts(asOf = new Date()): Promise<MakeResult> {
  const made: Record<string, number> = {};
  const skipped: Record<string, string> = {};
  const day = lagosDateKey(asOf);
  const week = isoWeek(asOf);
  const rows: NewPrediction[] = [];

  // ── Customers: reorder and churn ───────────────────────────────────────────────
  const orders = await prisma.order.findMany({
    where: { paymentStatus: PAID_EVER, createdAt: { lt: asOf, gte: new Date(asOf.getTime() - HISTORY_DAYS * DAY_MS) } },
    select: { createdAt: true, customer: { select: { userId: true } } },
  });
  const byCustomer = new Map<string, Date[]>();
  for (const o of orders) byCustomer.set(o.customer.userId, [...(byCustomer.get(o.customer.userId) ?? []), o.createdAt]);
  const everyoneGaps = [...byCustomer.values()].flatMap((d) => gapsDays(d)).filter((g) => g >= 0.04);
  const everyoneMedian = median(everyoneGaps);

  for (const [userId, dates] of byCustomer) {
    const r = reorderForecast(dates, everyoneGaps, asOf);
    if (r) {
      rows.push({
        kind: 'REORDER', modelVersion: VERSIONS.REORDER, subjectType: 'customer', subjectId: userId, forecastAt: asOf,
        periodStart: asOf, periodEnd: new Date(r.predictedDate.getTime() + 60 * DAY_MS), predictedValue: r.days, predictedDate: r.predictedDate,
        lowValue: r.low, highValue: r.high, confidence: r.confidence, inputs: { orders: dates.length, basis: r.basis },
        dedupeKey: `REORDER:${VERSIONS.REORDER}:${userId}:${week}`,
      });
    }
    const last = Math.max(...dates.map((d) => d.getTime()));
    const sinceLast = (asOf.getTime() - last) / DAY_MS;
    if (sinceLast > 180) continue; // long gone: not a forecast worth making
    const own = gapsDays(dates).filter((g) => g >= 0.04);
    const typical = own.length >= 2 ? median(own) : everyoneMedian;
    if (typical == null) continue;
    const p = churnProbability(sinceLast, typical);
    rows.push({
      kind: 'CHURN', modelVersion: VERSIONS.CHURN, subjectType: 'customer', subjectId: userId, forecastAt: asOf,
      periodStart: asOf, periodEnd: new Date(asOf.getTime() + CHURN_WINDOW_DAYS * DAY_MS), predictedValue: p,
      confidence: own.length >= 2 ? Math.min(1, own.length / 6) : 0.2,
      inputs: { daysSinceLast: round(sinceLast, 1), typicalGapDays: round(typical, 1), orders: dates.length },
      dedupeKey: `CHURN:${VERSIONS.CHURN}:${userId}:${week}`,
    });
  }
  if (byCustomer.size === 0) skipped.customers = 'No paid orders in the last year.';

  // ── Menu items: sell-out ────────────────────────────────────────────────────────
  const sold = await prisma.$queryRaw<Array<{ menuItemId: string; units: number }>>`
    SELECT oi."menuItemId", SUM(oi.quantity)::int AS units
    FROM order_items oi JOIN orders o ON o.id = oi."orderId"
    WHERE o."paymentStatus" IN ('PAID', 'REFUNDED') AND o."createdAt" >= ${utc(new Date(asOf.getTime() - 28 * DAY_MS))} AND o."createdAt" < ${utc(asOf)}
    GROUP BY 1`;
  const soldBy = new Map(sold.map((s) => [s.menuItemId, s.units]));
  const items = await prisma.menuItem.findMany({ where: { id: { in: [...soldBy.keys()] }, isAvailable: true }, select: { id: true, stockQuantity: true } });
  // Stock as of asOf: the latest recorded stock at or before it, else today's value (only right for live runs).
  const stockRows = items.length ? await prisma.menuItemChange.findMany({
    where: { menuItemId: { in: items.map((i) => i.id) }, kind: { in: ['stock_qty', 'baseline_stock_qty'] }, changedAt: { lte: asOf } },
    orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
    select: { menuItemId: true, newValue: true },
  }) : [];
  const stockMap = new Map<string, number | null>();
  for (const s of stockRows) if (!stockMap.has(s.menuItemId)) stockMap.set(s.menuItemId, s.newValue);
  for (const it of items) {
    const stock = stockMap.get(it.id) ?? it.stockQuantity;
    const f = stockoutDays(stock ?? 0, soldBy.get(it.id) ?? 0);
    if (!f) continue;
    rows.push({
      kind: 'STOCKOUT', modelVersion: VERSIONS.STOCKOUT, subjectType: 'menu_item', subjectId: it.id, forecastAt: asOf,
      periodStart: asOf, periodEnd: new Date(asOf.getTime() + (f.days * 2 + 14) * DAY_MS), predictedValue: f.days,
      predictedDate: new Date(asOf.getTime() + f.days * DAY_MS), lowValue: f.low, highValue: f.high,
      confidence: Math.min(1, (soldBy.get(it.id) ?? 0) / 20), inputs: { stock, unitsSold28d: soldBy.get(it.id) ?? 0 },
      dedupeKey: `STOCKOUT:${VERSIONS.STOCKOUT}:${it.id}:${day}`,
    });
  }

  // ── Order demand next 7 days, per state and nationally ─────────────────────────
  const first = await prisma.order.findFirst({ where: { paymentStatus: PAID_EVER, createdAt: { lt: asOf } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
  if (!first || asOf.getTime() - first.createdAt.getTime() < 28 * DAY_MS) {
    skipped.demand = 'Needs 4 full weeks of order history.';
  } else {
    const recent = await prisma.order.findMany({
      where: { paymentStatus: PAID_EVER, createdAt: { gte: new Date(asOf.getTime() - 28 * DAY_MS), lt: asOf } },
      select: { createdAt: true, vendor: { select: { state: true } } },
    });
    const totals = new Map<string, number[]>(); // index 0 = oldest week, 3 = the week just ended
    for (const o of recent) {
      const w = Math.min(3, Math.floor((asOf.getTime() - o.createdAt.getTime()) / (7 * DAY_MS)));
      for (const key of [o.vendor.state, 'all']) {
        const arr = totals.get(key) ?? [0, 0, 0, 0];
        arr[3 - w] += 1;
        totals.set(key, arr);
      }
    }
    if (!totals.has('all')) totals.set('all', [0, 0, 0, 0]);
    for (const [state, weeks] of totals) {
      const f = demandForecast(weeks);
      if (!f) continue;
      rows.push({
        kind: 'DEMAND_ORDERS', modelVersion: VERSIONS.DEMAND_ORDERS, subjectType: 'state', subjectId: state, forecastAt: asOf,
        periodStart: asOf, periodEnd: new Date(asOf.getTime() + 7 * DAY_MS), predictedValue: f.value, lowValue: f.low, highValue: f.high,
        confidence: weeks.every((w) => w > 0) ? 0.6 : 0.3, inputs: { last4Weeks: weeks },
        dedupeKey: `DEMAND_ORDERS:${VERSIONS.DEMAND_ORDERS}:${state}:${day}`,
      });
    }
  }

  for (let i = 0; i < rows.length; i += 1000) {
    await prisma.prediction.createMany({ data: rows.slice(i, i + 1000), skipDuplicates: true });
  }
  // Rows from this run carry forecastAt = asOf exactly; ones skipped as duplicates keep their earlier time.
  const counted = await prisma.prediction.groupBy({ by: ['kind'], where: { forecastAt: asOf }, _count: { _all: true } });
  for (const c of counted) made[c.kind] = c._count._all;
  return { made, skipped };
}

// ── Resolve ───────────────────────────────────────────────────────────────────

export async function resolveForecasts(now = new Date()): Promise<Record<string, { resolved: number; expired: number }>> {
  const out: Record<string, { resolved: number; expired: number }> = {};
  const tally = (k: string, f: 'resolved' | 'expired') => { (out[k] ??= { resolved: 0, expired: 0 })[f]++; };
  const open = await prisma.prediction.findMany({ where: { status: 'OPEN', forecastAt: { lt: now } } });

  const customerIds = [...new Set(open.filter((p) => p.subjectType === 'customer').map((p) => p.subjectId))];
  const custOrders = customerIds.length ? await prisma.order.findMany({
    where: { paymentStatus: PAID_EVER, customer: { userId: { in: customerIds } }, createdAt: { lt: now } },
    select: { createdAt: true, customer: { select: { userId: true } } }, orderBy: { createdAt: 'asc' },
  }) : [];
  const ordersOf = new Map<string, Date[]>();
  for (const o of custOrders) ordersOf.set(o.customer.userId, [...(ordersOf.get(o.customer.userId) ?? []), o.createdAt]);

  const itemIds = [...new Set(open.filter((p) => p.kind === 'STOCKOUT').map((p) => p.subjectId))];
  const outs = itemIds.length ? await prisma.menuItemChange.findMany({
    where: { menuItemId: { in: itemIds }, OR: [{ kind: 'stock_qty', newValue: { lte: 0 } }, { kind: 'deleted' }], changedAt: { lt: now } },
    orderBy: { changedAt: 'asc' }, select: { menuItemId: true, kind: true, changedAt: true },
  }) : [];

  for (const p of open) {
    const resolve = (actualValue: number, actualDate: Date | null) => prisma.prediction.update({
      where: { id: p.id },
      data: { status: 'RESOLVED', resolvedAt: now, actualValue, actualDate, error: Math.round((actualValue - p.predictedValue) * 1000) / 1000 },
    });
    const expire = () => prisma.prediction.update({ where: { id: p.id }, data: { status: 'EXPIRED', resolvedAt: now } });

    if (p.kind === 'REORDER') {
      const next = (ordersOf.get(p.subjectId) ?? []).find((d) => d > p.forecastAt);
      if (next) { await resolve(round((next.getTime() - p.forecastAt.getTime()) / DAY_MS, 2) ?? 0, next); tally(p.kind, 'resolved'); }
      else if (now > p.periodEnd) { await expire(); tally(p.kind, 'expired'); }
    } else if (p.kind === 'CHURN') {
      const next = (ordersOf.get(p.subjectId) ?? []).find((d) => d > p.forecastAt && d <= p.periodEnd);
      if (next) { await resolve(0, next); tally(p.kind, 'resolved'); }
      else if (now >= p.periodEnd) { await resolve(1, null); tally(p.kind, 'resolved'); }
    } else if (p.kind === 'STOCKOUT') {
      const ev = outs.find((o) => o.menuItemId === p.subjectId && o.changedAt > p.forecastAt);
      if (ev?.kind === 'stock_qty') { await resolve(round((ev.changedAt.getTime() - p.forecastAt.getTime()) / DAY_MS, 2) ?? 0, ev.changedAt); tally(p.kind, 'resolved'); }
      else if (ev?.kind === 'deleted' || now > p.periodEnd) { await expire(); tally(p.kind, 'expired'); }
    } else if (p.kind === 'DEMAND_ORDERS' && now >= p.periodEnd) {
      const n = await prisma.order.count({
        where: { paymentStatus: PAID_EVER, createdAt: { gte: p.periodStart, lt: p.periodEnd }, ...(p.subjectId === 'all' ? {} : { vendor: { state: p.subjectId } }) },
      });
      await resolve(n, p.periodEnd);
      tally(p.kind, 'resolved');
    }
  }
  return out;
}

// ── Reports ───────────────────────────────────────────────────────────────────

export async function accuracyReport() {
  const rows = await prisma.prediction.findMany({
    where: { status: 'RESOLVED' },
    select: { kind: true, modelVersion: true, predictedValue: true, actualValue: true, lowValue: true, highValue: true },
  });
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(`${r.kind}|${r.modelVersion}`, [...(groups.get(`${r.kind}|${r.modelVersion}`) ?? []), r]);
  const counts = await prisma.prediction.groupBy({ by: ['kind', 'modelVersion', 'status'], _count: { _all: true } });
  const keys = new Set([...groups.keys(), ...counts.map((c) => `${c.kind}|${c.modelVersion}`)]);
  return [...keys].map((k) => {
    const [kind, modelVersion] = k.split('|');
    const c = (s: string) => counts.find((x) => x.kind === kind && x.modelVersion === modelVersion && x.status === s)?._count._all ?? 0;
    return { kind, modelVersion, open: c('OPEN'), resolved: c('RESOLVED'), expired: c('EXPIRED'), ...accuracy(kind, groups.get(k) ?? []) };
  }).sort((a, b) => a.kind.localeCompare(b.kind));
}

/** The latest open forecasts of a kind, with names for people to act on (admin only). */
export async function latestOpen(kind: PredictionKind, limit = 50) {
  const order: Prisma.PredictionOrderByWithRelationInput[] = kind === 'CHURN' ? [{ predictedValue: 'desc' }] : kind === 'DEMAND_ORDERS' ? [{ predictedValue: 'desc' }] : [{ predictedValue: 'asc' }];
  const rows = await prisma.prediction.findMany({ where: { kind, status: 'OPEN' }, orderBy: [...order, { forecastAt: 'desc' }], take: limit * 3 });
  // Keep the newest forecast per subject.
  const seen = new Set<string>();
  const latest = rows.sort((a, b) => b.forecastAt.getTime() - a.forecastAt.getTime()).filter((r) => (seen.has(r.subjectId) ? false : (seen.add(r.subjectId), true)));
  latest.sort((a, b) => (kind === 'CHURN' || kind === 'DEMAND_ORDERS' ? b.predictedValue - a.predictedValue : a.predictedValue - b.predictedValue));
  const top = latest.slice(0, limit);
  const names = new Map<string, string>();
  if (kind === 'STOCKOUT') {
    const items = await prisma.menuItem.findMany({ where: { id: { in: top.map((t) => t.subjectId) } }, select: { id: true, name: true, vendor: { select: { businessName: true } } } });
    for (const i of items) names.set(i.id, `${i.name} · ${i.vendor.businessName}`);
  } else if (kind === 'REORDER' || kind === 'CHURN') {
    const users = await prisma.user.findMany({ where: { id: { in: top.map((t) => t.subjectId) } }, select: { id: true, name: true } });
    for (const u of users) names.set(u.id, u.name);
  }
  return top.map((t) => ({ ...t, subjectName: names.get(t.subjectId) ?? (t.subjectId === 'all' ? 'Nigeria (all states)' : t.subjectId) }));
}

// ── Anomalies (live flags, not findings) ─────────────────────────────────────────

export interface Anomaly { key: string; type: string; title: string; detail: string; severity: 'high' | 'medium'; at: Date }

export async function anomalies(now = new Date()): Promise<Anomaly[]> {
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const out: Anomaly[] = [];

  // Price changes of 30%+ in a week (typos, or a real jump customers will notice).
  const jumps = await prisma.menuItemChange.findMany({ where: { kind: 'price', changedAt: { gte: weekAgo }, oldValue: { gt: 0 } }, orderBy: { changedAt: 'desc' }, take: 500 });
  const big = jumps.filter((j) => j.newValue != null && Math.abs((j.newValue - (j.oldValue as number)) / (j.oldValue as number)) >= 0.3);
  if (big.length) {
    const items = await prisma.menuItem.findMany({ where: { id: { in: big.map((b) => b.menuItemId) } }, select: { id: true, name: true, vendor: { select: { businessName: true } } } });
    const nm = new Map(items.map((i) => [i.id, `${i.name} (${i.vendor.businessName})`]));
    for (const b of big.slice(0, 20)) {
      const pctChange = Math.round((((b.newValue as number) - (b.oldValue as number)) / (b.oldValue as number)) * 100);
      out.push({ key: `price:${b.id}`, type: 'PRICE_JUMP', severity: Math.abs(pctChange) >= 100 ? 'high' : 'medium', at: b.changedAt, title: `Price ${pctChange > 0 ? 'up' : 'down'} ${Math.abs(pctChange)}%: ${nm.get(b.menuItemId) ?? 'deleted item'}`, detail: `₦${b.oldValue} → ₦${b.newValue}` });
    }
  }

  // Vendors with 3+ missed/rejected orders in a week.
  const inc = await prisma.vendorIncident.groupBy({ by: ['vendorId'], where: { createdAt: { gte: weekAgo } }, _count: { _all: true }, having: { vendorId: { _count: { gte: 3 } } } });
  if (inc.length) {
    const vs = await prisma.vendor.findMany({ where: { id: { in: inc.map((i) => i.vendorId) } }, select: { id: true, businessName: true } });
    for (const i of inc) out.push({ key: `incidents:${i.vendorId}`, type: 'VENDOR_INCIDENTS', severity: i._count._all >= 5 ? 'high' : 'medium', at: now, title: `${vs.find((v) => v.id === i.vendorId)?.businessName ?? 'A vendor'} missed or rejected ${i._count._all} orders this week`, detail: 'Check their opening hours and whether they still want orders.' });
  }

  // Payment failures in the last 24 h at twice the 28-day rate (10+ orders).
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const [o24, f24, o28, f28] = await Promise.all([
    prisma.order.count({ where: { createdAt: { gte: dayAgo, lt: now } } }),
    prisma.order.count({ where: { createdAt: { gte: dayAgo, lt: now }, paymentStatus: 'FAILED' } }),
    prisma.order.count({ where: { createdAt: { gte: new Date(now.getTime() - 28 * DAY_MS), lt: dayAgo } } }),
    prisma.order.count({ where: { createdAt: { gte: new Date(now.getTime() - 28 * DAY_MS), lt: dayAgo }, paymentStatus: 'FAILED' } }),
  ]);
  if (o24 >= 10 && o28 > 0 && f24 / o24 >= 2 * (f28 / o28) && f24 / o24 >= 0.2) {
    out.push({ key: 'payments:24h', type: 'PAYMENT_FAILURES', severity: 'high', at: now, title: `${Math.round((f24 / o24) * 100)}% of payments failed in the last 24 hours`, detail: `Usually ${Math.round((f28 / o28) * 100)}%. Check Paystack status and the payment logs.` });
  }

  // A state's orders yesterday under half its usual day (states that usually have 5+ a day).
  const daily = await prisma.$queryRaw<Array<{ state: string; d: string; n: number }>>`
    SELECT v.state, to_char(date_trunc('day', o."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM-DD') AS d, COUNT(*)::int AS n
    FROM orders o JOIN vendors v ON v.id = o."vendorId"
    WHERE o."paymentStatus" IN ('PAID', 'REFUNDED') AND o."createdAt" >= ${utc(new Date(now.getTime() - 29 * DAY_MS))}
    GROUP BY 1, 2`;
  const yesterday = lagosDateKey(new Date(now.getTime() - DAY_MS));
  const byState = new Map<string, Map<string, number>>();
  for (const r of daily) { const m = byState.get(r.state) ?? new Map(); m.set(r.d, r.n); byState.set(r.state, m); }
  for (const [state, m] of byState) {
    const prior: number[] = [];
    for (let i = 2; i <= 29; i++) prior.push(m.get(lagosDateKey(new Date(now.getTime() - i * DAY_MS))) ?? 0);
    const usual = median(prior) ?? 0;
    const y = m.get(yesterday) ?? 0;
    if (usual >= 5 && y < usual * 0.5) {
      out.push({ key: `demand:${state}:${yesterday}`, type: 'DEMAND_DROP', severity: y === 0 ? 'high' : 'medium', at: now, title: `${state}: ${y} paid orders yesterday, usually ${usual}`, detail: 'Check vendor opening, rider supply and payments in that state.' });
    }
  }
  return out.sort((a, b) => (a.severity === b.severity ? b.at.getTime() - a.at.getTime() : a.severity === 'high' ? -1 : 1));
}
