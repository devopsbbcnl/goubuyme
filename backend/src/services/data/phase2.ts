/**
 * Reads over the phase 2 records: menu price history, store/rider availability, searches that
 * found nothing and sign-up attribution. History starts on 2026-12-14 (the migration's starting
 * rows); nothing before it is guessed.
 */
import prisma from '../../config/db';
import { utc } from './sqlTime';
import { DAY_MS, median, round } from './stats';

// ── Availability ───────────────────────────────────────────────────────────────

export interface Flip { isOn: boolean; at: Date }

/**
 * Milliseconds "on" and milliseconds tracked within [from, to) for one subject, from its flips in
 * time order. Before the first flip nothing is known, so tracking starts there. Pure.
 */
export function onTime(flips: Flip[], from: Date, to: Date): { onMs: number; trackedMs: number } {
  let onMs = 0;
  let trackedMs = 0;
  for (let i = 0; i < flips.length; i++) {
    const start = Math.max(flips[i].at.getTime(), from.getTime());
    const end = Math.min(i + 1 < flips.length ? flips[i + 1].at.getTime() : to.getTime(), to.getTime());
    if (end <= start) continue;
    trackedMs += end - start;
    if (flips[i].isOn) onMs += end - start;
  }
  return { onMs, trackedMs };
}

async function flipsBySubject(subjectType: 'VENDOR' | 'RIDER', to: Date) {
  const rows = await prisma.availabilityChange.findMany({
    where: { subjectType, changedAt: { lt: to } },
    orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
    select: { subjectId: true, isOn: true, changedAt: true, state: true },
  });
  const by = new Map<string, { flips: Flip[]; state: string | null }>();
  for (const r of rows) {
    const s = by.get(r.subjectId) ?? { flips: [], state: r.state };
    s.flips.push({ isOn: r.isOn, at: r.changedAt });
    s.state = r.state ?? s.state;
    by.set(r.subjectId, s);
  }
  return by;
}

export async function availability(from: Date, to: Date) {
  const [vendorFlips, riderFlips] = await Promise.all([flipsBySubject('VENDOR', to), flipsBySubject('RIDER', to)]);
  const vendorIds = [...vendorFlips.keys()];
  const riderIds = [...riderFlips.keys()];
  const [vendors, riders] = await Promise.all([
    prisma.vendor.findMany({ where: { id: { in: vendorIds }, approvalStatus: 'APPROVED' }, select: { id: true, businessName: true, branchLabel: true, category: true, state: true } }),
    prisma.rider.findMany({ where: { id: { in: riderIds }, approvalStatus: 'APPROVED' }, select: { id: true, state: true } }),
  ]);

  let sumOnMs = 0;
  let sumTrackedMs = 0;
  const vendorRows = vendors.map((v) => {
    const t = onTime(vendorFlips.get(v.id)?.flips ?? [], from, to);
    sumOnMs += t.onMs;
    sumTrackedMs += t.trackedMs;
    return {
      id: v.id, name: v.branchLabel ? `${v.businessName} (${v.branchLabel})` : v.businessName, category: v.category, state: v.state,
      openHours: round(t.onMs / 36e5, 1) ?? 0, trackedHours: round(t.trackedMs / 36e5, 1) ?? 0,
      openShare: t.trackedMs > 0 ? round((t.onMs / t.trackedMs) * 100, 1) : null,
    };
  }).sort((a, b) => (a.openShare ?? -1) - (b.openShare ?? -1));

  const riderByState = new Map<string, { riders: number; onlineHours: number; ridersOnline: number }>();
  for (const r of riders) {
    const t = onTime(riderFlips.get(r.id)?.flips ?? [], from, to);
    const key = r.state ?? 'Not recorded';
    const s = riderByState.get(key) ?? { riders: 0, onlineHours: 0, ridersOnline: 0 };
    s.riders++;
    s.onlineHours += t.onMs / 36e5;
    if (t.onMs > 0) s.ridersOnline++;
    riderByState.set(key, s);
  }

  // Deliveries per online rider-hour, by state of the vendor.
  const delivered = await prisma.order.findMany({ where: { status: 'DELIVERED', createdAt: { gte: from, lt: to } }, select: { vendor: { select: { state: true } } } });
  const deliveredByState = new Map<string, number>();
  for (const o of delivered) deliveredByState.set(o.vendor.state ?? 'Not recorded', (deliveredByState.get(o.vendor.state ?? 'Not recorded') ?? 0) + 1);

  const riderStates = [...riderByState.entries()].map(([state, s]) => ({
    state, riders: s.riders, ridersOnline: s.ridersOnline, onlineHours: round(s.onlineHours, 1) ?? 0,
    deliveries: deliveredByState.get(state) ?? 0,
    deliveriesPerOnlineHour: s.onlineHours > 0 ? round((deliveredByState.get(state) ?? 0) / s.onlineHours, 2) : null,
  })).sort((a, b) => b.onlineHours - a.onlineHours);

  const firstTracked = await prisma.availabilityChange.findFirst({ orderBy: { changedAt: 'asc' }, select: { changedAt: true } });
  return {
    from, to, trackingSince: firstTracked?.changedAt ?? null,
    vendorOpenShare: sumTrackedMs > 0 ? round((sumOnMs / sumTrackedMs) * 100, 1) : null,
    riderOnlineHours: round(riderStates.reduce((s, r) => s + r.onlineHours, 0), 1),
    vendors: vendorRows,
    riderStates,
  };
}

// ── Prices ─────────────────────────────────────────────────────────────────────

/** Median listed price of available items at approved vendors, by state and vendor category, now. */
export async function priceLevels() {
  const items = await prisma.menuItem.findMany({
    where: { isAvailable: true, price: { gt: 0 }, vendor: { approvalStatus: 'APPROVED' } },
    select: { price: true, vendor: { select: { state: true, category: true } } },
  });
  const cell = new Map<string, number[]>();
  const nat = new Map<string, number[]>();
  for (const i of items) {
    const k = `${i.vendor.state}|${i.vendor.category}`;
    cell.set(k, [...(cell.get(k) ?? []), i.price]);
    nat.set(i.vendor.category, [...(nat.get(i.vendor.category) ?? []), i.price]);
  }
  const national = Object.fromEntries([...nat.entries()].map(([c, xs]) => [c, { items: xs.length, median: round(median(xs), 0) }]));
  const rows = [...cell.entries()].map(([k, xs]) => {
    const [state, category] = k.split('|');
    const m = median(xs) ?? 0;
    const n = national[category]?.median ?? null;
    return { state, category, items: xs.length, medianPrice: round(m, 0), vsNationalPct: n ? round(((m - n) / n) * 100, 1) : null };
  }).sort((a, b) => a.state.localeCompare(b.state) || a.category.localeCompare(b.category));
  return { national, rows };
}

/** Weekly median price per vendor category, rebuilt from menu_item_changes (from when tracking started). */
export async function priceWeeks(weeks = 12, now = new Date()) {
  const changes = await prisma.menuItemChange.findMany({
    where: { kind: { in: ['baseline', 'created', 'price', 'deleted'] } },
    orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
    select: { menuItemId: true, vendorId: true, kind: true, newValue: true, changedAt: true },
  });
  if (changes.length === 0) return { weeks: [], categories: [] as string[] };
  const vendorIds = [...new Set(changes.map((c) => c.vendorId))];
  const vendors = await prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, category: true } });
  const cat = new Map(vendors.map((v) => [v.id, v.category as string]));
  const start = changes[0].changedAt.getTime();
  const out: { weekEnding: string; byCategory: Record<string, number | null> }[] = [];
  const categories = [...new Set(vendors.map((v) => v.category as string))].sort();
  for (let w = weeks - 1; w >= 0; w--) {
    const end = now.getTime() - w * 7 * DAY_MS;
    if (end < start) continue;
    const price = new Map<string, { p: number | null; v: string }>();
    for (const c of changes) {
      if (c.changedAt.getTime() > end) break;
      price.set(c.menuItemId, { p: c.kind === 'deleted' ? null : c.newValue, v: c.vendorId });
    }
    const byCat = new Map<string, number[]>();
    for (const { p, v } of price.values()) {
      if (p == null || p <= 0) continue;
      const k = cat.get(v);
      if (!k) continue;
      byCat.set(k, [...(byCat.get(k) ?? []), p]);
    }
    out.push({ weekEnding: new Date(end).toISOString().slice(0, 10), byCategory: Object.fromEntries(categories.map((k) => [k, round(median(byCat.get(k) ?? []), 0)])) });
  }
  return { weeks: out, categories };
}

export async function recentPriceChanges(from: Date, to: Date, limit = 100) {
  const rows = await prisma.menuItemChange.findMany({
    where: { kind: 'price', changedAt: { gte: from, lt: to } },
    orderBy: { changedAt: 'desc' },
    take: limit,
  });
  const items = await prisma.menuItem.findMany({ where: { id: { in: rows.map((r) => r.menuItemId) } }, select: { id: true, name: true } });
  const vendors = await prisma.vendor.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.vendorId))] } }, select: { id: true, businessName: true, state: true, category: true } });
  const itemName = new Map(items.map((i) => [i.id, i.name]));
  const vendor = new Map(vendors.map((v) => [v.id, v]));
  return rows.map((r) => ({
    id: String(r.id), changedAt: r.changedAt, item: itemName.get(r.menuItemId) ?? '(deleted item)', vendor: vendor.get(r.vendorId)?.businessName ?? '(deleted vendor)',
    state: vendor.get(r.vendorId)?.state ?? null, category: vendor.get(r.vendorId)?.category ?? null,
    oldPrice: r.oldValue, newPrice: r.newValue,
    changePct: r.oldValue && r.newValue != null ? round(((r.newValue - r.oldValue) / r.oldValue) * 100, 1) : null,
  }));
}

/** Items selling out in the period, and items out of stock now. */
export async function stockouts(from: Date, to: Date) {
  const [soldOut, outNow, available] = await Promise.all([
    prisma.menuItemChange.count({ where: { kind: 'stock_qty', changedAt: { gte: from, lt: to }, oldValue: { gt: 0 }, newValue: { lte: 0 } } }),
    prisma.menuItem.count({ where: { isAvailable: true, stockQuantity: { lte: 0 }, vendor: { approvalStatus: 'APPROVED' } } }),
    prisma.menuItem.count({ where: { isAvailable: true, vendor: { approvalStatus: 'APPROVED' } } }),
  ]);
  return { soldOut, outNow, available };
}

// ── Searches that found nothing ─────────────────────────────────────────────────

export async function searchMisses(from: Date, to: Date, limit = 100) {
  const rows = await prisma.$queryRaw<Array<{ term: string; count: number; states: string[] | null; last: Date }>>`
    SELECT term, COUNT(*)::int AS count, ARRAY_REMOVE(ARRAY_AGG(DISTINCT state), NULL) AS states, MAX("createdAt") AS last
    FROM search_misses WHERE "createdAt" >= ${utc(from)} AND "createdAt" < ${utc(to)}
    GROUP BY term ORDER BY count DESC, last DESC LIMIT ${limit}`;
  const total = await prisma.searchMiss.count({ where: { createdAt: { gte: from, lt: to } } });
  return { total, terms: rows.map((r) => ({ ...r, states: r.states ?? [], repeated: r.count >= 3 })) };
}

// ── Sign-up attribution ─────────────────────────────────────────────────────────

export async function attribution(from: Date, to: Date) {
  const users = await prisma.user.findMany({
    where: { createdAt: { gte: from, lt: to }, role: { in: ['CUSTOMER', 'VENDOR', 'RIDER'] } },
    select: { id: true, role: true, signupChannel: true, signupSource: true, signupCampaign: true, customer: { select: { orders: { where: { paymentStatus: 'PAID' }, select: { id: true }, take: 1 } } } },
  });
  type Row = { key: string; signups: number; customers: number; ordered: number };
  const group = (keyOf: (u: (typeof users)[number]) => string) => {
    const m = new Map<string, Row>();
    for (const u of users) {
      const k = keyOf(u);
      const r = m.get(k) ?? { key: k, signups: 0, customers: 0, ordered: 0 };
      r.signups++;
      if (u.role === 'CUSTOMER') {
        r.customers++;
        if ((u.customer?.orders.length ?? 0) > 0) r.ordered++;
      }
      m.set(k, r);
    }
    return [...m.values()].map((r) => ({ ...r, orderRate: r.customers > 0 ? round((r.ordered / r.customers) * 100, 1) : null })).sort((a, b) => b.signups - a.signups);
  };
  return {
    total: users.length,
    byChannel: group((u) => u.signupChannel ?? 'not recorded'),
    bySource: group((u) => (u.signupChannel === 'web' ? u.signupSource ?? 'direct / unknown' : `(${u.signupChannel ?? 'not recorded'})`)),
    byCampaign: group((u) => u.signupCampaign ?? '—').filter((r) => r.key !== '—'),
  };
}
