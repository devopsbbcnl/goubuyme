/**
 * Data quality checks: completeness, consistency, validity, uniqueness and timeliness, each as
 * "N problem records out of M", with what to do about it. Read-only.
 */
import prisma from '../../config/db';
import { NIGERIA_STATES } from '../../utils/nigeriaStates';
import { DAY_MS } from './stats';

export interface QualityCheck {
  id: string;
  dimension: 'Completeness' | 'Consistency' | 'Validity' | 'Uniqueness' | 'Timeliness';
  area: string;
  label: string;
  problems: number;
  total: number;
  /** Share of records that pass, 0–100 (null when there is nothing to check). */
  score: number | null;
  hint: string;
}

export const check = (d: Omit<QualityCheck, 'score'>): QualityCheck => ({
  ...d,
  score: d.total > 0 ? Math.round(((d.total - Math.min(d.problems, d.total)) / d.total) * 1000) / 10 : null,
});

// Nigeria with a margin: a point outside this box is almost certainly a typo or a 0,0 default.
const NG = { minLat: 4.0, maxLat: 14.0, minLng: 2.5, maxLng: 14.8 };
const ACTIVE_STATUSES = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'PICKED_UP', 'IN_TRANSIT'] as const;

export async function qualityChecks(now = new Date()): Promise<QualityCheck[]> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const states = [...NIGERIA_STATES] as string[];
  const outsideNg = (lat: 'latitude' | 'deliveryLatitude', lng: 'longitude' | 'deliveryLongitude') => ({
    OR: [{ [lat]: { lt: NG.minLat } }, { [lat]: { gt: NG.maxLat } }, { [lng]: { lt: NG.minLng } }, { [lng]: { gt: NG.maxLng } }],
  });

  const [
    vendorsApproved, vendorsNoCoords, vendorsBadState, vendorsNoMenu, vendorsOutside,
    addresses, addressesNoCoords,
    customers, customersNoPhone,
    riders, ridersNoState,
    items, itemsNoCategory, itemsNoImage, itemsBadPrice, itemsStale,
    delivered, deliveredNoRider, deliveredUnpaid, deliveredNoDistance, deliveredNoEarning,
    ordersWithCoords, ordersOutside,
    rated, badRatings,
    activeOrders, stuckOrders,
    dupItems,
    lastRun,
  ] = await Promise.all([
    prisma.vendor.count({ where: { approvalStatus: 'APPROVED' } }),
    prisma.vendor.count({ where: { approvalStatus: 'APPROVED', OR: [{ latitude: null }, { longitude: null }] } }),
    prisma.vendor.count({ where: { approvalStatus: 'APPROVED', state: { notIn: states } } }),
    prisma.vendor.count({ where: { approvalStatus: 'APPROVED', menuItems: { none: {} } } }),
    prisma.vendor.count({ where: { approvalStatus: 'APPROVED', latitude: { not: null }, longitude: { not: null }, ...outsideNg('latitude', 'longitude') } }),
    prisma.address.count(),
    prisma.address.count({ where: { OR: [{ latitude: null }, { longitude: null }] } }),
    prisma.user.count({ where: { role: 'CUSTOMER', isActive: true, deletedAt: null } }),
    prisma.user.count({ where: { role: 'CUSTOMER', isActive: true, deletedAt: null, OR: [{ phone: null }, { phone: '' }] } }),
    prisma.rider.count({ where: { approvalStatus: 'APPROVED' } }),
    prisma.rider.count({ where: { approvalStatus: 'APPROVED', OR: [{ state: null }, { state: '' }] } }),
    prisma.menuItem.count(),
    prisma.menuItem.count({ where: { OR: [{ category: null }, { category: '' }] } }),
    prisma.menuItem.count({ where: { OR: [{ image: null }, { image: '' }] } }),
    prisma.menuItem.count({ where: { price: { lte: 0 } } }),
    prisma.menuItem.count({ where: { isAvailable: true, updatedAt: { lt: ago(120) }, vendor: { approvalStatus: 'APPROVED' } } }),
    prisma.order.count({ where: { status: 'DELIVERED' } }),
    prisma.order.count({ where: { status: 'DELIVERED', riderId: null } }),
    prisma.order.count({ where: { status: 'DELIVERED', paymentStatus: { not: 'PAID' } } }),
    prisma.order.count({ where: { status: 'DELIVERED', distanceKm: null } }),
    prisma.order.count({ where: { status: 'DELIVERED', riderId: { not: null }, earning: null } }),
    prisma.order.count({ where: { deliveryLatitude: { not: null }, deliveryLongitude: { not: null } } }),
    prisma.order.count({ where: { deliveryLatitude: { not: null }, deliveryLongitude: { not: null }, ...outsideNg('deliveryLatitude', 'deliveryLongitude') } }),
    prisma.order.count({ where: { rating: { not: null } } }),
    prisma.order.count({ where: { rating: { not: null }, OR: [{ rating: { lt: 1 } }, { rating: { gt: 5 } }] } }),
    prisma.order.count({ where: { status: { in: [...ACTIVE_STATUSES] } } }),
    prisma.order.count({ where: { status: { in: [...ACTIVE_STATUSES] }, createdAt: { lt: ago(1) } } }),
    prisma.$queryRaw<Array<{ n: number }>>`
      SELECT COALESCE(SUM(c), 0)::int AS n FROM (
        SELECT COUNT(*) AS c FROM menu_items GROUP BY "vendorId", lower(trim(name)) HAVING COUNT(*) > 1
      ) d`,
    prisma.dataCollectionRun.findFirst({ where: { mode: 'live', error: null, finishedAt: { not: null } }, orderBy: { startedAt: 'desc' }, select: { finishedAt: true } }),
  ]);

  const minutesSinceRun = lastRun?.finishedAt ? (now.getTime() - lastRun.finishedAt.getTime()) / 60000 : null;

  return [
    check({ id: 'vendor_coords', dimension: 'Completeness', area: 'Vendors', label: 'Approved vendors without map coordinates', problems: vendorsNoCoords, total: vendorsApproved, hint: 'Delivery fees and distance need them. Ask the vendor to pin their location, or set it from the admin vendor page.' }),
    check({ id: 'vendor_menu', dimension: 'Completeness', area: 'Vendors', label: 'Approved vendors with no menu items', problems: vendorsNoMenu, total: vendorsApproved, hint: 'They show up in browsing with nothing to buy. Follow up or pause them.' }),
    check({ id: 'address_coords', dimension: 'Completeness', area: 'Customers', label: 'Saved addresses without coordinates', problems: addressesNoCoords, total: addresses, hint: 'Typed addresses that never resolved on the map; the delivery fee falls back to the base fee.' }),
    check({ id: 'customer_phone', dimension: 'Completeness', area: 'Customers', label: 'Active customers without a phone number', problems: customersNoPhone, total: customers, hint: 'Riders cannot call them. Google/Apple sign-ups add a phone at checkout.' }),
    check({ id: 'rider_state', dimension: 'Completeness', area: 'Riders', label: 'Approved riders without a state', problems: ridersNoState, total: riders, hint: 'Rider supply by state cannot count them.' }),
    check({ id: 'item_category', dimension: 'Completeness', area: 'Menu', label: 'Menu items without a category', problems: itemsNoCategory, total: items, hint: 'Menu tabs and price comparisons by category leave them out.' }),
    check({ id: 'item_image', dimension: 'Completeness', area: 'Menu', label: 'Menu items without a photo', problems: itemsNoImage, total: items, hint: 'Items with photos sell better; nudge the vendor.' }),
    check({ id: 'delivered_distance', dimension: 'Completeness', area: 'Orders', label: 'Delivered orders without a distance', problems: deliveredNoDistance, total: delivered, hint: 'Older orders or addresses without coordinates.' }),
    check({ id: 'delivered_rider', dimension: 'Consistency', area: 'Orders', label: 'Delivered orders with no rider', problems: deliveredNoRider, total: delivered, hint: 'Should not happen: check how the order was marked delivered (admin override?).' }),
    check({ id: 'delivered_unpaid', dimension: 'Consistency', area: 'Orders', label: 'Delivered orders not marked paid', problems: deliveredUnpaid, total: delivered, hint: 'Cash orders should be marked paid on delivery; card orders should already be. Reconcile with Paystack.' }),
    check({ id: 'delivered_earning', dimension: 'Consistency', area: 'Money', label: 'Delivered orders with a rider but no rider earning', problems: deliveredNoEarning, total: delivered, hint: 'The rider was not credited for the delivery. Check the payout records.' }),
    check({ id: 'vendor_state', dimension: 'Validity', area: 'Vendors', label: 'Approved vendors whose state is not a Nigerian state', problems: vendorsBadState, total: vendorsApproved, hint: 'Same-state ordering and state reports miss them. Fix the spelling (e.g. "Abuja" → "FCT").' }),
    check({ id: 'vendor_outside', dimension: 'Validity', area: 'Vendors', label: 'Vendor coordinates outside Nigeria', problems: vendorsOutside, total: vendorsApproved, hint: 'Usually swapped latitude/longitude or a 0,0 default.' }),
    check({ id: 'order_outside', dimension: 'Validity', area: 'Orders', label: 'Delivery points outside Nigeria', problems: ordersOutside, total: ordersWithCoords, hint: 'A bad geocode; the distance and fee for these orders are wrong.' }),
    check({ id: 'item_price', dimension: 'Validity', area: 'Menu', label: 'Menu items priced at ₦0 or less', problems: itemsBadPrice, total: items, hint: 'Except the review-only demo vendor, an item should have a price.' }),
    check({ id: 'rating_range', dimension: 'Validity', area: 'Orders', label: 'Ratings outside 1–5', problems: badRatings, total: rated, hint: 'The rating input should prevent this.' }),
    check({ id: 'dup_items', dimension: 'Uniqueness', area: 'Menu', label: 'Menu items repeated at the same vendor (same name)', problems: dupItems[0]?.n ?? 0, total: items, hint: 'Duplicates split sales and confuse customers; merge or rename them.' }),
    check({ id: 'stuck_orders', dimension: 'Timeliness', area: 'Orders', label: 'Open orders older than 24 hours', problems: stuckOrders, total: activeOrders, hint: 'An order still open after a day is stuck: cancel or complete it from Orders.' }),
    check({ id: 'stale_items', dimension: 'Timeliness', area: 'Menu', label: 'Available items not updated in 120 days', problems: itemsStale, total: items, hint: 'Prices may be out of date; ask the vendor to review their menu.' }),
    check({
      id: 'collector_fresh', dimension: 'Timeliness', area: 'Data events', label: 'Event collector ran in the last 30 minutes',
      problems: minutesSinceRun == null || minutesSinceRun > 30 ? 1 : 0, total: 1,
      hint: minutesSinceRun == null ? 'It has not run yet. Run a full collection once, then it runs every 10 minutes.' : `Last live run ${Math.round(minutesSinceRun)} minutes ago. Check DATA_EVENTS_ENABLED and the server logs if this fails.`,
    }),
  ];
}
