/**
 * Fills data_events from the records' own lifecycle timestamps: accounts, onboarding steps,
 * vendors, riders, menu items, orders (with their order_events history), offers, store credit,
 * earnings, payouts and tickets. Reading the records rather than hooking every handler means no
 * code path can forget to log, and the same pass backfills history. Every event has a
 * deterministic dedupeKey (`name:entity`), so passes overlap safely and a re-run never duplicates.
 *
 * Live: every 10 minutes over records changed in the last 3 hours (DATA_EVENTS_ENABLED=false
 * stops it). Full: an admin starts it from Data intelligence (POST /admin/data/collect), which
 * reads everything and marks what it adds as backfilled.
 *
 * Ids only. Never copy a name, email, phone, address or free text into an event.
 */
import type { DataClass, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { EVENT_BY_NAME, STATUS_EVENT } from './events';
import { collectPhase2 } from './phase2Collector';

export type Ev = {
  name: string;
  at: Date | null | undefined;
  key: string;
  actorType: string;
  actorId?: string | null;
  customerId?: string | null;
  vendorId?: string | null;
  riderId?: string | null;
  entityType?: string;
  entityId?: string;
  sourceModule: string;
  status?: string | null;
  state?: string | null;
  city?: string | null;
  classification?: DataClass;
  properties?: Prisma.InputJsonValue;
};

const PAGE = 500;
export const LIVE_LOOKBACK_MS = 3 * 60 * 60 * 1000;

export interface CollectResult {
  scanned: number;
  inserted: number;
  bySource: Record<string, { scanned: number; inserted: number }>;
}

/** Turns events into rows. Throws on a name the catalogue does not know (add it there first). */
export function toRows(events: Ev[], backfilled: boolean) {
  return events
    .filter((e) => e.at instanceof Date && !Number.isNaN(e.at.getTime()))
    .map((e) => {
      const def = EVENT_BY_NAME.get(e.name);
      if (!def) throw new Error(`data event ${e.name} is not in the catalogue (services/data/events.ts)`);
      if (def.source !== 'collector') throw new Error(`data event ${e.name} is not a collector event`);
      return {
        name: e.name,
        schemaVersion: def.version,
        occurredAt: e.at as Date,
        actorType: e.actorType,
        actorId: e.actorId ?? null,
        customerId: e.customerId ?? null,
        vendorId: e.vendorId ?? null,
        riderId: e.riderId ?? null,
        entityType: e.entityType ?? null,
        entityId: e.entityId ?? null,
        sourceModule: e.sourceModule,
        status: e.status ?? null,
        state: e.state ?? null,
        city: e.city ?? null,
        classification: e.classification ?? def.classification,
        properties: e.properties ?? undefined,
        backfilled,
        dedupeKey: `${e.name}:${e.key}`,
      };
    });
}

export async function write(events: Ev[], backfilled: boolean): Promise<number> {
  const data = toRows(events, backfilled);
  if (data.length === 0) return 0;
  const r = await prisma.dataEvent.createMany({ data, skipDuplicates: true });
  return r.count;
}

/** Walks a table in id order, PAGE rows at a time. */
export async function eachPage<T extends { id: string }>(
  fetch: (args: { take: number; skip?: number; cursor?: { id: string }; orderBy: { id: 'asc' } }) => Promise<T[]>,
  handle: (rows: T[]) => Promise<void>,
): Promise<number> {
  let cursor: string | undefined;
  let total = 0;
  for (;;) {
    const rows = await fetch({ take: PAGE, orderBy: { id: 'asc' }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (rows.length === 0) break;
    total += rows.length;
    await handle(rows);
    if (rows.length < PAGE) break;
    cursor = rows[rows.length - 1].id;
  }
  return total;
}

// ── Orders ─────────────────────────────────────────────────────────────────────

export interface OrderForEvents {
  id: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  subtotal: number;
  deliveryFee: number;
  platformFee: number;
  totalAmount: number;
  promoDiscount: number;
  creditApplied: number;
  freeDeliveryUsed: boolean;
  distanceKm: number | null;
  riderId: string | null;
  rating: number | null;
  createdAt: Date;
  updatedAt: Date;
  statusChangedAt: Date | null;
  riderAssignedAt: Date | null;
  vendorViewedAt: Date | null;
  autoCancelledAt: Date | null;
  vendorId: string;
  customer: { userId: string };
  vendor: { state: string | null; city: string | null; category: string; parentVendorId: string | null };
  items: { quantity: number }[];
  events: { id: string; type: string; toStatus: string | null; fromStatus: string | null; actorType: string; actorId: string | null; createdAt: Date; meta: Prisma.JsonValue }[];
}

/** Every event an order implies. Pure: exported for tests. */
export function orderEvents(o: OrderForEvents): Ev[] {
  const base = {
    customerId: o.customer.userId,
    vendorId: o.vendorId,
    entityType: 'order',
    entityId: o.id,
    state: o.vendor.state,
    city: o.vendor.city,
  };
  const out: Ev[] = [];
  const itemCount = o.items.reduce((s, i) => s + i.quantity, 0);

  out.push({
    ...base,
    name: 'order_placed',
    at: o.createdAt,
    key: o.id,
    actorType: 'CUSTOMER',
    actorId: o.customer.userId,
    sourceModule: 'ordering',
    status: o.status,
    properties: {
      subtotal: o.subtotal,
      deliveryFee: o.deliveryFee,
      platformFee: o.platformFee,
      totalAmount: o.totalAmount,
      promoDiscount: o.promoDiscount,
      creditApplied: o.creditApplied,
      freeDeliveryUsed: o.freeDeliveryUsed,
      paymentMethod: o.paymentMethod,
      items: itemCount,
      distanceKm: o.distanceKm,
      vendorCategory: o.vendor.category,
      branch: o.vendor.parentVendorId != null,
    },
  });

  const events = [...o.events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const statusEvents = events.filter((e) => e.type === 'STATUS_CHANGED' && e.toStatus);
  for (const e of statusEvents) {
    const name = STATUS_EVENT[e.toStatus as string];
    if (!name) continue;
    out.push({
      ...base,
      name,
      at: e.createdAt,
      key: o.id, // first move into a status wins (events are sorted)
      actorType: e.actorType,
      actorId: e.actorId,
      riderId: name === 'order_picked_up' || name === 'order_in_transit' || name === 'order_delivered' ? o.riderId : null,
      sourceModule: ['order_picked_up', 'order_in_transit', 'order_delivered'].includes(name) ? 'logistics' : 'ordering',
      status: e.toStatus,
      properties: { fromStatus: e.fromStatus },
    });
  }
  // Orders from before order_events existed: only the status they are in now is known, and only
  // roughly when. Earlier steps happened but we do not know when, so they are left out.
  if (statusEvents.length === 0 && STATUS_EVENT[o.status]) {
    const name = STATUS_EVENT[o.status];
    out.push({
      ...base,
      name,
      at: o.statusChangedAt ?? o.updatedAt,
      key: o.id,
      actorType: 'SYSTEM',
      riderId: name === 'order_delivered' ? o.riderId : null,
      sourceModule: ['order_picked_up', 'order_in_transit', 'order_delivered'].includes(name) ? 'logistics' : 'ordering',
      status: o.status,
      classification: 'ESTIMATED',
    });
  }

  const assigned = events.filter((e) => e.type === 'RIDER_ASSIGNED');
  for (const e of assigned) {
    out.push({ ...base, name: 'rider_assigned', at: e.createdAt, key: `ev:${e.id}`, actorType: e.actorType, actorId: e.actorId, riderId: riderFromMeta(e.meta) ?? o.riderId, sourceModule: 'logistics' });
  }
  if (assigned.length === 0 && o.riderAssignedAt && o.riderId) {
    out.push({ ...base, name: 'rider_assigned', at: o.riderAssignedAt, key: `order:${o.id}`, actorType: 'RIDER', riderId: o.riderId, sourceModule: 'logistics' });
  }
  for (const e of events.filter((x) => x.type === 'RIDER_UNASSIGNED')) {
    out.push({ ...base, name: 'rider_unassigned', at: e.createdAt, key: `ev:${e.id}`, actorType: e.actorType, actorId: e.actorId, riderId: riderFromMeta(e.meta, 'previousRiderId'), sourceModule: 'logistics' });
  }
  for (const e of events.filter((x) => x.type === 'CREDIT_ISSUED')) {
    const amount = typeof e.meta === 'object' && e.meta && !Array.isArray(e.meta) ? (e.meta as Record<string, unknown>).amount : undefined;
    out.push({ ...base, name: 'order_credit_issued', at: e.createdAt, key: `ev:${e.id}`, actorType: e.actorType, actorId: e.actorId, sourceModule: 'payments', properties: { amount: typeof amount === 'number' ? amount : null } });
  }

  if (o.vendorViewedAt) out.push({ ...base, name: 'order_seen_by_vendor', at: o.vendorViewedAt, key: o.id, actorType: 'VENDOR', sourceModule: 'ordering' });
  if (o.autoCancelledAt) out.push({ ...base, name: 'order_auto_cancelled', at: o.autoCancelledAt, key: o.id, actorType: 'SYSTEM', sourceModule: 'ordering' });
  if (o.rating != null) {
    out.push({ ...base, name: 'order_rated', at: o.updatedAt, key: o.id, actorType: 'CUSTOMER', actorId: o.customer.userId, riderId: o.riderId, sourceModule: 'ordering', classification: 'ESTIMATED', properties: { rating: o.rating } });
  }
  if (o.paymentStatus === 'FAILED') {
    out.push({ ...base, name: 'payment_failed', at: o.statusChangedAt ?? o.updatedAt, key: o.id, actorType: 'SYSTEM', sourceModule: 'payments', classification: 'ESTIMATED', properties: { paymentMethod: o.paymentMethod, totalAmount: o.totalAmount } });
  }
  return out;
}

const riderFromMeta = (meta: Prisma.JsonValue, key = 'riderId'): string | null => {
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    const v = (meta as Record<string, unknown>)[key];
    if (typeof v === 'string') return v;
  }
  return null;
};

const ORDER_SELECT = {
  id: true, status: true, paymentStatus: true, paymentMethod: true, subtotal: true, deliveryFee: true, platformFee: true,
  totalAmount: true, promoDiscount: true, creditApplied: true, freeDeliveryUsed: true, distanceKm: true, riderId: true,
  rating: true, createdAt: true, updatedAt: true, statusChangedAt: true, riderAssignedAt: true, vendorViewedAt: true,
  autoCancelledAt: true, vendorId: true,
  customer: { select: { userId: true } },
  vendor: { select: { state: true, city: true, category: true, parentVendorId: true } },
  items: { select: { quantity: true } },
  events: { select: { id: true, type: true, toStatus: true, fromStatus: true, actorType: true, actorId: true, createdAt: true, meta: true } },
} satisfies Prisma.OrderSelect;

// ── The run ───────────────────────────────────────────────────────────────────

const ONBOARDING_EVENT: Record<string, Record<string, string>> = {
  EMAIL_VERIFIED: { CUSTOMER: 'email_verified', VENDOR: 'email_verified', RIDER: 'email_verified', LOGISTICS_COMPANY: 'email_verified' },
  FIRST_ORDER: { CUSTOMER: 'customer_first_order' },
  VENDOR_PROFILE_COMPLETED: { VENDOR: 'vendor_profile_completed' },
  DOCUMENTS_SUBMITTED: { VENDOR: 'vendor_documents_submitted', RIDER: 'rider_documents_submitted' },
  APPROVED: { VENDOR: 'vendor_approved', RIDER: 'rider_approved' },
};

export async function collect(mode: 'live' | 'full', now = new Date()): Promise<CollectResult> {
  const backfilled = mode === 'full';
  const since = mode === 'live' ? new Date(now.getTime() - LIVE_LOOKBACK_MS) : undefined;
  const changed = (field: string) => (since ? { [field]: { gte: since } } : {});
  const result: CollectResult = { scanned: 0, inserted: 0, bySource: {} };
  const tally = (source: string, scanned: number, inserted: number) => {
    const s = (result.bySource[source] ??= { scanned: 0, inserted: 0 });
    s.scanned += scanned;
    s.inserted += inserted;
    result.scanned += scanned;
    result.inserted += inserted;
  };
  const run = async <T extends { id: string }>(
    source: string,
    fetch: (args: { take: number; skip?: number; cursor?: { id: string }; orderBy: { id: 'asc' } }) => Promise<T[]>,
    map: (row: T) => Ev[],
  ) => {
    let inserted = 0;
    const scanned = await eachPage(fetch, async (rows) => {
      inserted += await write(rows.flatMap(map), backfilled);
    });
    tally(source, scanned, inserted);
  };

  // Accounts
  await run(
    'users',
    (a) => prisma.user.findMany({
      ...a,
      where: since ? { OR: [{ createdAt: { gte: since } }, { updatedAt: { gte: since } }] } : {},
      select: { id: true, role: true, createdAt: true, phoneVerifiedAt: true, referredById: true, deletedAt: true },
    }),
    (u) => {
      const base = { actorType: u.role, actorId: u.id, entityType: 'user', entityId: u.id, sourceModule: 'accounts', customerId: u.role === 'CUSTOMER' ? u.id : null };
      const ev: Ev[] = [{ ...base, name: 'account_registered', at: u.createdAt, key: u.id, properties: { role: u.role } }];
      if (u.referredById) ev.push({ ...base, name: 'account_referred', at: u.createdAt, key: u.id, properties: { referrerId: u.referredById } });
      if (u.phoneVerifiedAt) ev.push({ ...base, name: 'phone_verified', at: u.phoneVerifiedAt, key: `${u.id}:${u.phoneVerifiedAt.toISOString()}` });
      if (u.deletedAt) ev.push({ ...base, name: 'account_deleted', at: u.deletedAt, key: u.id });
      return ev;
    },
  );

  await run(
    'onboarding_events',
    (a) => prisma.onboardingEvent.findMany({ ...a, where: changed('createdAt'), select: { id: true, userId: true, role: true, event: true, createdAt: true } }),
    (o) => {
      const name = ONBOARDING_EVENT[o.event]?.[o.role];
      if (!name) return [];
      return [{
        name, at: o.createdAt, key: `${o.userId}:${o.role}`, actorType: o.role, actorId: o.userId,
        customerId: o.role === 'CUSTOMER' ? o.userId : null, entityType: 'user', entityId: o.userId,
        sourceModule: 'accounts', properties: { role: o.role },
      }];
    },
  );

  await run(
    'vendors',
    (a) => prisma.vendor.findMany({ ...a, where: changed('createdAt'), select: { id: true, userId: true, category: true, state: true, city: true, commissionTier: true, parentVendorId: true, createdAt: true } }),
    (v) => [{
      name: 'vendor_registered', at: v.createdAt, key: v.id, actorType: 'VENDOR', actorId: v.userId, vendorId: v.id,
      entityType: 'vendor', entityId: v.id, sourceModule: 'accounts', state: v.state, city: v.city,
      properties: { category: v.category, tier: v.commissionTier, branch: v.parentVendorId != null },
    }],
  );

  await run(
    'riders',
    (a) => prisma.rider.findMany({ ...a, where: changed('createdAt'), select: { id: true, userId: true, vehicleType: true, state: true, city: true, companyId: true, createdAt: true } }),
    (r) => [{
      name: 'rider_registered', at: r.createdAt, key: r.id, actorType: 'RIDER', actorId: r.userId, riderId: r.id,
      entityType: 'rider', entityId: r.id, sourceModule: 'accounts', state: r.state, city: r.city,
      properties: { vehicleType: r.vehicleType, fleet: r.companyId != null },
    }],
  );

  await run(
    'vendor_plan_changes',
    (a) => prisma.vendorPlanChange.findMany({ ...a, where: changed('createdAt'), select: { id: true, vendorId: true, fromTier: true, toTier: true, initiatedBy: true, actorUserId: true, createdAt: true } }),
    (p) => [{
      name: 'vendor_plan_changed', at: p.createdAt, key: p.id, actorType: p.initiatedBy === 'ADMIN' ? 'ADMIN' : 'VENDOR', actorId: p.actorUserId,
      vendorId: p.vendorId, entityType: 'vendor', entityId: p.vendorId, sourceModule: 'accounts', properties: { fromTier: p.fromTier, toTier: p.toTier },
    }],
  );

  await run(
    'vendor_incidents',
    (a) => prisma.vendorIncident.findMany({ ...a, where: changed('createdAt'), select: { id: true, vendorId: true, orderId: true, incidentType: true, createdAt: true } }),
    (i) => [{
      name: 'vendor_incident_recorded', at: i.createdAt, key: i.id, actorType: 'SYSTEM', vendorId: i.vendorId,
      entityType: 'order', entityId: i.orderId, sourceModule: 'ordering', properties: { incidentType: i.incidentType },
    }],
  );

  await run(
    'menu_items',
    (a) => prisma.menuItem.findMany({ ...a, where: changed('createdAt'), select: { id: true, vendorId: true, price: true, category: true, createdAt: true, vendor: { select: { state: true, city: true, category: true } } } }),
    (m) => [{
      name: 'menu_item_created', at: m.createdAt, key: m.id, actorType: 'VENDOR', vendorId: m.vendorId, entityType: 'menu_item', entityId: m.id,
      sourceModule: 'menu', state: m.vendor.state, city: m.vendor.city, properties: { price: m.price, vendorCategory: m.vendor.category },
    }],
  );

  await run(
    'orders',
    (a) => prisma.order.findMany({
      ...a,
      where: since ? { OR: [{ updatedAt: { gte: since } }, { events: { some: { createdAt: { gte: since } } } }] } : {},
      select: ORDER_SELECT,
    }),
    (o) => orderEvents(o as OrderForEvents),
  );

  await run(
    'offer_redemptions',
    (a) => prisma.offerRedemption.findMany({ ...a, where: changed('createdAt'), select: { id: true, offerId: true, userId: true, orderId: true, discount: true, createdAt: true } }),
    (r) => [{
      name: 'offer_redeemed', at: r.createdAt, key: r.id, actorType: 'CUSTOMER', actorId: r.userId, customerId: r.userId,
      entityType: 'order', entityId: r.orderId, sourceModule: 'marketing', properties: { offerId: r.offerId, discount: r.discount },
    }],
  );

  await run(
    'credit_transactions',
    (a) => prisma.creditTransaction.findMany({ ...a, where: changed('createdAt'), select: { id: true, userId: true, type: true, amount: true, reason: true, orderId: true, createdAt: true } }),
    (t) => [{
      name: 'store_credit_changed', at: t.createdAt, key: t.id, actorType: 'SYSTEM', customerId: t.userId,
      entityType: 'credit', entityId: t.id, sourceModule: 'payments',
      // `reason` is a fixed code (e.g. VENDOR_REJECT_REFUND), never free text.
      properties: { type: t.type, amount: t.amount, reason: /^[A-Z_]{2,40}$/.test(t.reason) ? t.reason : 'OTHER', orderId: t.orderId },
    }],
  );

  await run(
    'earnings',
    (a) => prisma.earning.findMany({ ...a, where: changed('createdAt'), select: { id: true, riderId: true, orderId: true, grossAmount: true, platformCut: true, netAmount: true, createdAt: true } }),
    (e) => [{
      name: 'rider_earning_recorded', at: e.createdAt, key: e.id, actorType: 'SYSTEM', riderId: e.riderId, entityType: 'order', entityId: e.orderId,
      sourceModule: 'payments', properties: { gross: e.grossAmount, platformCut: e.platformCut, net: e.netAmount },
    }],
  );

  await run(
    'vendor_payouts',
    (a) => prisma.vendorPayout.findMany({ ...a, where: changed('createdAt'), select: { id: true, vendorId: true, orderId: true, subtotal: true, platformFee: true, netAmount: true, commissionTier: true, createdAt: true } }),
    (p) => [{
      name: 'vendor_payout_recorded', at: p.createdAt, key: p.id, actorType: 'SYSTEM', vendorId: p.vendorId, entityType: 'order', entityId: p.orderId,
      sourceModule: 'payments', properties: { subtotal: p.subtotal, commission: p.platformFee, net: p.netAmount, tier: p.commissionTier },
    }],
  );

  await run(
    'payout_batches',
    (a) => prisma.payoutBatch.findMany({ ...a, where: { processedAt: since ? { gte: since } : { not: null } }, select: { id: true, status: true, processedAt: true, totalRiderPayout: true, totalVendorPayout: true, totalPlatformRevenue: true } }),
    (b) => [{
      name: 'payout_batch_processed', at: b.processedAt, key: b.id, actorType: 'SYSTEM', entityType: 'payout_batch', entityId: b.id, sourceModule: 'payments', status: b.status,
      properties: { riders: b.totalRiderPayout, vendors: b.totalVendorPayout, platform: b.totalPlatformRevenue },
    }],
  );

  await run(
    'tickets',
    (a) => prisma.ticket.findMany({
      ...a,
      where: changed('updatedAt'),
      select: { id: true, requesterId: true, requesterRole: true, orderId: true, category: true, priority: true, channel: true, status: true, createdAt: true, updatedAt: true, firstResponseAt: true, slaBreachedAt: true, resolvedAt: true, csatScore: true },
    }),
    (t) => {
      const base = {
        actorType: t.requesterRole, actorId: t.requesterId, customerId: t.requesterRole === 'CUSTOMER' ? t.requesterId : null,
        entityType: 'ticket', entityId: t.id, sourceModule: 'support', status: t.status,
        properties: { category: t.category, priority: t.priority, channel: t.channel, orderId: t.orderId },
      };
      const ev: Ev[] = [{ ...base, name: 'ticket_opened', at: t.createdAt, key: t.id }];
      if (t.firstResponseAt) ev.push({ ...base, name: 'ticket_first_response', at: t.firstResponseAt, key: t.id, actorType: 'ADMIN', actorId: null });
      if (t.slaBreachedAt) ev.push({ ...base, name: 'ticket_sla_breached', at: t.slaBreachedAt, key: t.id, actorType: 'SYSTEM', actorId: null });
      if (t.resolvedAt) ev.push({ ...base, name: 'ticket_resolved', at: t.resolvedAt, key: t.id, actorType: 'ADMIN', actorId: null });
      if (t.csatScore != null) ev.push({ ...base, name: 'ticket_rated', at: t.resolvedAt ?? t.updatedAt, key: t.id, classification: 'ESTIMATED', properties: { ...base.properties, score: t.csatScore } });
      return ev;
    },
  );

  await collectPhase2({ since, backfilled, tally });
  return result;
}

/** Runs a pass and records it in data_collection_runs. */
export async function collectAndRecord(mode: 'live' | 'full', startedById?: string | null): Promise<CollectResult & { runId: string }> {
  const runRow = await prisma.dataCollectionRun.create({ data: { mode, startedById: startedById ?? null } });
  try {
    const r = await collect(mode);
    await prisma.dataCollectionRun.update({
      where: { id: runRow.id },
      data: { finishedAt: new Date(), scanned: r.scanned, inserted: r.inserted, bySource: r.bySource as Prisma.InputJsonValue },
    });
    return { ...r, runId: runRow.id };
  } catch (err) {
    await prisma.dataCollectionRun.update({
      where: { id: runRow.id },
      data: { finishedAt: new Date(), error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500) },
    });
    throw err;
  }
}
