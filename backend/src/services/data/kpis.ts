/**
 * Master KPIs. Every KPI carries its formula, denominator, source and how sure it is; one we
 * cannot compute from real records yet is listed with `value: null` and the reason, never a
 * guessed number. Period = [from, to); the previous period of the same length is used for
 * retention.
 */
import { Prisma, type DataClass } from '@prisma/client';
import prisma from '../../config/db';
import { utc } from './sqlTime';
import { median, pct, round } from './stats';
import { phase2Kpis } from './phase2Kpis';
import { marketKpis } from '../market/marketKpis';
import { forecastKpis } from '../forecast/forecastKpis';

export type KpiUnit = 'count' | 'naira' | 'percent' | 'minutes' | 'hours' | 'days' | 'ratio' | 'score';

export interface KpiValue {
  id: string;
  group: string;
  label: string;
  value: number | null;
  unit: KpiUnit;
  formula: string;
  denominator: string | null;
  source: string;
  classification: DataClass;
  /** Why there is no value, or a caveat about the one shown. */
  note?: string;
}

export interface KpiCtx {
  from: Date;
  to: Date;
  prevFrom: Date;
}

export type KpiDef = Omit<KpiValue, 'value'> & { compute?: (c: KpiCtx) => Promise<number | null> };

export const inP = (c: KpiCtx) => ({ gte: c.from, lt: c.to });
/** An order the customer paid for (card/transfer/USSD confirmed, or cash collected). */
export const PAID: Prisma.OrderWhereInput = { paymentStatus: 'PAID' };

const distinctCustomers = async (where: Prisma.OrderWhereInput) => (await prisma.order.groupBy({ by: ['customerId'], where })).length;

/**
 * Median minutes between two order events (same order), for orders whose later event fell in
 * the period. Estimated times (old orders without history) are left out.
 */
export async function medianGapMinutes(fromName: string, toName: string, c: KpiCtx): Promise<number | null> {
  const rows = await prisma.$queryRaw<Array<{ m: number | null }>>`
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (b."occurredAt" - a."occurredAt")) / 60) AS m
    FROM data_events a
    JOIN data_events b ON b."entityId" = a."entityId" AND b."entityType" = 'order' AND b.name = ${toName}
    WHERE a."entityType" = 'order' AND a.name = ${fromName}
      AND b."occurredAt" >= ${utc(c.from)} AND b."occurredAt" < ${utc(c.to)}
      AND b."occurredAt" >= a."occurredAt"
      AND a.classification <> 'ESTIMATED' AND b.classification <> 'ESTIMATED'`;
  return round(rows[0]?.m ?? null);
}

const eventPeople = async (name: string, c: KpiCtx) => {
  const r = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT COUNT(DISTINCT COALESCE("userId", "anonymousId"))::int AS n FROM app_events
    WHERE name = ${name} AND "occurredAt" >= ${utc(c.from)} AND "occurredAt" < ${utc(c.to)}`;
  return r[0]?.n ?? 0;
};

const BASE_DEFS: KpiDef[] = [
  // ── Customers ───────────────────────────────────────────────────────────────
  {
    id: 'customers_new', group: 'Customers', label: 'New customers', unit: 'count',
    formula: 'Accounts that signed up as customers in the period', denominator: null, source: 'users (role CUSTOMER)', classification: 'ACTUAL',
    compute: async (c) => prisma.user.count({ where: { role: 'CUSTOMER', createdAt: inP(c) } }),
  },
  {
    id: 'customers_ordering', group: 'Customers', label: 'Customers who ordered', unit: 'count',
    formula: 'Distinct customers with a paid order placed in the period', denominator: null, source: 'orders', classification: 'ACTUAL',
    note: 'Includes vendors and riders ordering as customers on the same login.',
    compute: async (c) => distinctCustomers({ ...PAID, createdAt: inP(c) }),
  },
  {
    id: 'customers_first_order', group: 'Customers', label: 'First-time buyers', unit: 'count',
    formula: 'Customers whose first paid order fell in the period', denominator: null, source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const r = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT COUNT(*)::int AS n FROM (
          SELECT "customerId", MIN("createdAt") AS first FROM orders WHERE "paymentStatus" = 'PAID' GROUP BY 1
        ) f WHERE f.first >= ${utc(c.from)} AND f.first < ${utc(c.to)}`;
      return r[0]?.n ?? 0;
    },
  },
  {
    id: 'customers_repeat_rate', group: 'Customers', label: 'Repeat customers', unit: 'percent',
    formula: 'Customers who ordered in the period and have 2+ paid orders by its end ÷ customers who ordered', denominator: 'Customers who ordered in the period', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const r = await prisma.$queryRaw<Array<{ buyers: number; repeat: number }>>`
        WITH buyers AS (SELECT DISTINCT "customerId" FROM orders WHERE "paymentStatus" = 'PAID' AND "createdAt" >= ${utc(c.from)} AND "createdAt" < ${utc(c.to)})
        SELECT COUNT(*)::int AS buyers,
               COUNT(*) FILTER (WHERE (SELECT COUNT(*) FROM orders o WHERE o."customerId" = b."customerId" AND o."paymentStatus" = 'PAID' AND o."createdAt" < ${utc(c.to)}) >= 2)::int AS repeat
        FROM buyers b`;
      return pct(r[0]?.repeat ?? 0, r[0]?.buyers ?? 0);
    },
  },
  {
    id: 'customers_retained', group: 'Customers', label: 'Retained from last period', unit: 'percent',
    formula: 'Customers who ordered in the previous period and ordered again in this one ÷ previous period\'s customers', denominator: 'Customers who ordered in the previous period of the same length', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const r = await prisma.$queryRaw<Array<{ prev: number; kept: number }>>`
        WITH prev AS (SELECT DISTINCT "customerId" FROM orders WHERE "paymentStatus" = 'PAID' AND "createdAt" >= ${utc(c.prevFrom)} AND "createdAt" < ${utc(c.from)}),
             cur AS (SELECT DISTINCT "customerId" FROM orders WHERE "paymentStatus" = 'PAID' AND "createdAt" >= ${utc(c.from)} AND "createdAt" < ${utc(c.to)})
        SELECT (SELECT COUNT(*) FROM prev)::int AS prev, (SELECT COUNT(*) FROM prev JOIN cur USING ("customerId"))::int AS kept`;
      return pct(r[0]?.kept ?? 0, r[0]?.prev ?? 0);
    },
  },
  {
    id: 'orders_per_customer', group: 'Customers', label: 'Orders per customer', unit: 'ratio',
    formula: 'Paid orders ÷ customers who ordered', denominator: 'Customers who ordered in the period', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const [orders, buyers] = await Promise.all([prisma.order.count({ where: { ...PAID, createdAt: inP(c) } }), distinctCustomers({ ...PAID, createdAt: inP(c) })]);
      return buyers > 0 ? round(orders / buyers, 2) : null;
    },
  },

  // ── Orders ──────────────────────────────────────────────────────────────────
  {
    id: 'orders_placed', group: 'Orders', label: 'Orders placed', unit: 'count',
    formula: 'Orders created in the period, paid or not', denominator: null, source: 'orders', classification: 'ACTUAL',
    compute: async (c) => prisma.order.count({ where: { createdAt: inP(c) } }),
  },
  {
    id: 'orders_paid', group: 'Orders', label: 'Paid orders', unit: 'count',
    formula: 'Orders created in the period with payment confirmed', denominator: null, source: 'orders.paymentStatus = PAID', classification: 'ACTUAL',
    compute: async (c) => prisma.order.count({ where: { ...PAID, createdAt: inP(c) } }),
  },
  {
    id: 'orders_delivered', group: 'Orders', label: 'Orders delivered', unit: 'count',
    formula: 'Orders created in the period that reached the customer', denominator: null, source: 'orders.status = DELIVERED', classification: 'ACTUAL',
    compute: async (c) => prisma.order.count({ where: { status: 'DELIVERED', createdAt: inP(c) } }),
  },
  {
    id: 'gmv', group: 'Orders', label: 'Gross order value', unit: 'naira',
    formula: 'Sum of order totals (items + delivery − discounts) of paid orders', denominator: null, source: 'orders.totalAmount', classification: 'ACTUAL',
    compute: async (c) => round((await prisma.order.aggregate({ where: { ...PAID, createdAt: inP(c) }, _sum: { totalAmount: true } }))._sum.totalAmount ?? 0, 0),
  },
  {
    id: 'aov', group: 'Orders', label: 'Average order value', unit: 'naira',
    formula: 'Gross order value ÷ paid orders', denominator: 'Paid orders', source: 'orders.totalAmount', classification: 'ACTUAL',
    compute: async (c) => round((await prisma.order.aggregate({ where: { ...PAID, createdAt: inP(c) }, _avg: { totalAmount: true } }))._avg.totalAmount ?? null, 0),
  },
  {
    id: 'cancellation_rate', group: 'Orders', label: 'Cancelled after payment', unit: 'percent',
    formula: 'Paid orders that ended CANCELLED ÷ paid orders (refunded counts as paid)', denominator: 'Paid or refunded orders placed in the period', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const where = { createdAt: inP(c), paymentStatus: { in: ['PAID', 'REFUNDED'] as const } } as Prisma.OrderWhereInput;
      const [all, cancelled] = await Promise.all([prisma.order.count({ where }), prisma.order.count({ where: { ...where, status: 'CANCELLED' } })]);
      return pct(cancelled, all);
    },
  },
  {
    id: 'payment_failure_rate', group: 'Orders', label: 'Payment failed or abandoned', unit: 'percent',
    formula: 'Orders whose payment FAILED ÷ orders placed', denominator: 'Orders placed in the period', source: 'orders.paymentStatus', classification: 'ACTUAL',
    compute: async (c) => {
      const [all, failed] = await Promise.all([prisma.order.count({ where: { createdAt: inP(c) } }), prisma.order.count({ where: { createdAt: inP(c), paymentStatus: 'FAILED' } })]);
      return pct(failed, all);
    },
  },
  {
    id: 'auto_cancel_rate', group: 'Orders', label: 'Vendor never answered', unit: 'percent',
    formula: 'Orders the system cancelled because the vendor did not respond ÷ paid orders', denominator: 'Paid or refunded orders placed in the period', source: 'orders.autoCancelledAt', classification: 'ACTUAL',
    compute: async (c) => {
      const where = { createdAt: inP(c), paymentStatus: { in: ['PAID', 'REFUNDED'] as const } } as Prisma.OrderWhereInput;
      const [all, auto] = await Promise.all([prisma.order.count({ where }), prisma.order.count({ where: { ...where, autoCancelledAt: { not: null } } })]);
      return pct(auto, all);
    },
  },
  {
    id: 'promo_share', group: 'Orders', label: 'Orders using a promo', unit: 'percent',
    formula: 'Paid orders with a promo discount or free delivery ÷ paid orders', denominator: 'Paid orders', source: 'orders.promoDiscount, freeDeliveryUsed', classification: 'ACTUAL',
    compute: async (c) => {
      const where = { ...PAID, createdAt: inP(c) };
      const [all, promo] = await Promise.all([prisma.order.count({ where }), prisma.order.count({ where: { ...where, OR: [{ promoDiscount: { gt: 0 } }, { freeDeliveryUsed: true }] } })]);
      return pct(promo, all);
    },
  },
  {
    id: 'order_rating', group: 'Orders', label: 'Average order rating', unit: 'score',
    formula: 'Mean of the 1–5 ratings customers gave orders placed in the period', denominator: 'Rated orders', source: 'orders.rating', classification: 'REPORTED',
    compute: async (c) => round((await prisma.order.aggregate({ where: { createdAt: inP(c), rating: { not: null } }, _avg: { rating: true } }))._avg.rating ?? null, 2),
  },

  // ── Vendors ─────────────────────────────────────────────────────────────────
  {
    id: 'vendors_live', group: 'Vendors', label: 'Approved vendor locations', unit: 'count',
    formula: 'Vendors and branches approved today', denominator: null, source: 'vendors.approvalStatus', classification: 'ACTUAL',
    note: 'A snapshot of today, not of the period.',
    compute: async () => prisma.vendor.count({ where: { approvalStatus: 'APPROVED' } }),
  },
  {
    id: 'vendors_selling', group: 'Vendors', label: 'Vendors with sales', unit: 'count',
    formula: 'Distinct vendor locations with a paid order in the period', denominator: null, source: 'orders', classification: 'ACTUAL',
    compute: async (c) => (await prisma.order.groupBy({ by: ['vendorId'], where: { ...PAID, createdAt: inP(c) } })).length,
  },
  {
    id: 'vendor_accept_minutes', group: 'Vendors', label: 'Time for vendor to accept', unit: 'minutes',
    formula: 'Median minutes from order confirmed (paid) to vendor accepted', denominator: 'Orders accepted in the period', source: 'data_events order_confirmed → order_accepted', classification: 'ACTUAL',
    note: 'Only orders with recorded history (order_events); older orders are left out.',
    compute: (c) => medianGapMinutes('order_confirmed', 'order_accepted', c),
  },
  {
    id: 'vendor_prep_minutes', group: 'Vendors', label: 'Preparation time', unit: 'minutes',
    formula: 'Median minutes from vendor accepted to marked ready', denominator: 'Orders marked ready in the period', source: 'data_events order_accepted → order_ready', classification: 'ACTUAL',
    compute: (c) => medianGapMinutes('order_accepted', 'order_ready', c),
  },
  {
    id: 'vendor_incidents', group: 'Vendors', label: 'Vendor incidents', unit: 'count',
    formula: 'Orders a vendor missed or rejected', denominator: null, source: 'vendor_incidents', classification: 'ACTUAL',
    compute: async (c) => prisma.vendorIncident.count({ where: { createdAt: inP(c) } }),
  },

  // ── Logistics ───────────────────────────────────────────────────────────────
  {
    id: 'riders_delivering', group: 'Logistics', label: 'Riders who delivered', unit: 'count',
    formula: 'Distinct riders on orders delivered in the period', denominator: null, source: 'orders.riderId (status DELIVERED)', classification: 'ACTUAL',
    compute: async (c) => (await prisma.order.groupBy({ by: ['riderId'], where: { status: 'DELIVERED', riderId: { not: null }, createdAt: inP(c) } })).length,
  },
  {
    id: 'deliveries_per_rider', group: 'Logistics', label: 'Deliveries per active rider', unit: 'ratio',
    formula: 'Delivered orders ÷ riders who delivered', denominator: 'Riders who delivered in the period', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const where = { status: 'DELIVERED' as const, riderId: { not: null }, createdAt: inP(c) };
      const [n, riders] = await Promise.all([prisma.order.count({ where }), prisma.order.groupBy({ by: ['riderId'], where })]);
      return riders.length ? round(n / riders.length, 1) : null;
    },
  },
  {
    id: 'rider_wait_minutes', group: 'Logistics', label: 'Wait for a rider', unit: 'minutes',
    formula: 'Median minutes from order ready to a rider taking it', denominator: 'Orders assigned in the period', source: 'data_events order_ready → rider_assigned', classification: 'ACTUAL',
    compute: (c) => medianGapMinutes('order_ready', 'rider_assigned', c),
  },
  {
    id: 'delivery_minutes', group: 'Logistics', label: 'Pickup to door', unit: 'minutes',
    formula: 'Median minutes from pickup to delivered', denominator: 'Orders delivered in the period', source: 'data_events order_picked_up → order_delivered', classification: 'ACTUAL',
    compute: (c) => medianGapMinutes('order_picked_up', 'order_delivered', c),
  },
  {
    id: 'order_to_door_minutes', group: 'Logistics', label: 'Paid to delivered', unit: 'minutes',
    formula: 'Median minutes from order confirmed (paid) to delivered', denominator: 'Orders delivered in the period', source: 'data_events order_confirmed → order_delivered', classification: 'ACTUAL',
    compute: (c) => medianGapMinutes('order_confirmed', 'order_delivered', c),
  },
  {
    id: 'delivery_distance_km', group: 'Logistics', label: 'Median delivery distance', unit: 'ratio',
    formula: 'Median km from vendor to delivery address of delivered orders', denominator: 'Delivered orders with a distance', source: 'orders.distanceKm', classification: 'ESTIMATED',
    note: 'Route distance worked out at checkout, in km.',
    compute: async (c) => {
      const rows = await prisma.order.findMany({ where: { status: 'DELIVERED', createdAt: inP(c), distanceKm: { not: null } }, select: { distanceKm: true } });
      return round(median(rows.map((r) => r.distanceKm as number)), 1);
    },
  },

  // ── Money ───────────────────────────────────────────────────────────────────
  {
    id: 'platform_revenue', group: 'Money', label: 'Platform revenue', unit: 'naira',
    formula: 'Vendor commission on paid orders + platform share of delivery fees on rider earnings', denominator: null, source: 'orders.platformFee, earnings.platformCut', classification: 'ACTUAL',
    note: 'Before payment-processor fees and promo costs.',
    compute: async (c) => {
      const [comm, cut] = await Promise.all([
        prisma.order.aggregate({ where: { ...PAID, status: { not: 'CANCELLED' }, createdAt: inP(c) }, _sum: { platformFee: true } }),
        prisma.earning.aggregate({ where: { createdAt: inP(c) }, _sum: { platformCut: true } }),
      ]);
      return round((comm._sum.platformFee ?? 0) + (cut._sum.platformCut ?? 0), 0);
    },
  },
  {
    id: 'take_rate', group: 'Money', label: 'Take rate', unit: 'percent',
    formula: 'Platform revenue ÷ gross order value', denominator: 'Gross order value of paid orders', source: 'orders, earnings', classification: 'ACTUAL',
    compute: async (c) => {
      const [comm, cut, gmv] = await Promise.all([
        prisma.order.aggregate({ where: { ...PAID, status: { not: 'CANCELLED' }, createdAt: inP(c) }, _sum: { platformFee: true } }),
        prisma.earning.aggregate({ where: { createdAt: inP(c) }, _sum: { platformCut: true } }),
        prisma.order.aggregate({ where: { ...PAID, createdAt: inP(c) }, _sum: { totalAmount: true } }),
      ]);
      return pct((comm._sum.platformFee ?? 0) + (cut._sum.platformCut ?? 0), gmv._sum.totalAmount ?? 0);
    },
  },
  {
    id: 'rider_pay', group: 'Money', label: 'Rider pay', unit: 'naira',
    formula: 'Net pay recorded for riders', denominator: null, source: 'earnings.netAmount', classification: 'ACTUAL',
    compute: async (c) => round((await prisma.earning.aggregate({ where: { createdAt: inP(c) }, _sum: { netAmount: true } }))._sum.netAmount ?? 0, 0),
  },
  {
    id: 'promo_cost', group: 'Money', label: 'Discounts given', unit: 'naira',
    formula: 'Promo discounts on paid orders', denominator: null, source: 'orders.promoDiscount', classification: 'ACTUAL',
    note: 'Free-delivery credits are not priced in here.',
    compute: async (c) => round((await prisma.order.aggregate({ where: { ...PAID, createdAt: inP(c) }, _sum: { promoDiscount: true } }))._sum.promoDiscount ?? 0, 0),
  },
  {
    id: 'credit_issued', group: 'Money', label: 'Store credit issued', unit: 'naira',
    formula: 'Credit added to customers (refunds, goodwill, late payments, referrals)', denominator: null, source: 'credit_transactions (type CREDIT)', classification: 'ACTUAL',
    compute: async (c) => round((await prisma.creditTransaction.aggregate({ where: { createdAt: inP(c), type: 'CREDIT' }, _sum: { amount: true } }))._sum.amount ?? 0, 0),
  },

  // ── Support ─────────────────────────────────────────────────────────────────
  {
    id: 'tickets_opened', group: 'Support', label: 'Tickets opened', unit: 'count',
    formula: 'Support tickets opened in the period', denominator: null, source: 'tickets', classification: 'ACTUAL',
    compute: async (c) => prisma.ticket.count({ where: { createdAt: inP(c) } }),
  },
  {
    id: 'tickets_per_100_orders', group: 'Support', label: 'Tickets per 100 orders', unit: 'ratio',
    formula: 'Tickets opened ÷ paid orders × 100', denominator: 'Paid orders in the period', source: 'tickets, orders', classification: 'ACTUAL',
    compute: async (c) => {
      const [t, o] = await Promise.all([prisma.ticket.count({ where: { createdAt: inP(c) } }), prisma.order.count({ where: { ...PAID, createdAt: inP(c) } })]);
      return o > 0 ? round((t / o) * 100, 1) : null;
    },
  },
  {
    id: 'first_response_hours', group: 'Support', label: 'First response', unit: 'hours',
    formula: 'Median hours from ticket opened to first reply', denominator: 'Tickets answered, opened in the period', source: 'tickets.firstResponseAt', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.ticket.findMany({ where: { createdAt: inP(c), firstResponseAt: { not: null } }, select: { createdAt: true, firstResponseAt: true } });
      return round(median(rows.map((r) => ((r.firstResponseAt as Date).getTime() - r.createdAt.getTime()) / 36e5)), 1);
    },
  },
  {
    id: 'sla_breach_rate', group: 'Support', label: 'Missed response target', unit: 'percent',
    formula: 'Tickets that missed their first-response target ÷ tickets opened', denominator: 'Tickets opened in the period', source: 'tickets.slaBreachedAt', classification: 'ACTUAL',
    compute: async (c) => {
      const [all, breached] = await Promise.all([prisma.ticket.count({ where: { createdAt: inP(c) } }), prisma.ticket.count({ where: { createdAt: inP(c), slaBreachedAt: { not: null } } })]);
      return pct(breached, all);
    },
  },
  {
    id: 'csat', group: 'Support', label: 'Support satisfaction', unit: 'score',
    formula: 'Mean of the 1–5 scores requesters gave tickets opened in the period', denominator: 'Rated tickets', source: 'tickets.csatScore', classification: 'REPORTED',
    compute: async (c) => round((await prisma.ticket.aggregate({ where: { createdAt: inP(c), csatScore: { not: null } }, _avg: { csatScore: true } }))._avg.csatScore ?? null, 2),
  },

  // ── Discovery (app analytics) ───────────────────────────────────────────────
  {
    id: 'checkout_conversion', group: 'Discovery', label: 'Checkout to order', unit: 'percent',
    formula: 'People who placed an order ÷ people who opened checkout', denominator: 'People who opened checkout in the period', source: 'app_events checkout_started, order_placed', classification: 'ACTUAL',
    note: 'Only people who allow analytics are counted.',
    compute: async (c) => pct(await eventPeople('order_placed', c), await eventPeople('checkout_started', c)),
  },
  {
    id: 'view_to_cart', group: 'Discovery', label: 'Vendor view to cart', unit: 'percent',
    formula: 'People who added to cart ÷ people who viewed a vendor', denominator: 'People who viewed a vendor in the period', source: 'app_events vendor_viewed, item_added_to_cart', classification: 'ACTUAL',
    note: 'Only people who allow analytics are counted.',
    compute: async (c) => pct(await eventPeople('item_added_to_cart', c), await eventPeople('vendor_viewed', c)),
  },
];

/** Every KPI for the period. Phase modules add theirs (or say why they have no value yet). */
export async function computeKpis(from: Date, to: Date): Promise<KpiValue[]> {
  const ctx: KpiCtx = { from, to, prevFrom: new Date(from.getTime() - (to.getTime() - from.getTime())) };
  const defs = [...BASE_DEFS, ...phase2Kpis, ...marketKpis, ...forecastKpis];
  return Promise.all(
    defs.map(async ({ compute, ...d }) => {
      if (!compute) return { ...d, value: null };
      try {
        const v = await compute(ctx);
        return { ...d, value: v == null || !Number.isFinite(v) ? null : v };
      } catch (err) {
        return { ...d, value: null, note: `Could not compute: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}` };
      }
    }),
  );
}
