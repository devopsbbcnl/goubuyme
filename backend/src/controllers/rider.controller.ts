import { Response } from 'express';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { verifyUploads } from '../services/uploadVerification.service';
import { encryptId, readId } from '../utils/crypto';
import { canonicalKycUrl, signKycFields, KYC_IMAGE_FIELDS } from '../services/kycStorage.service';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { reviewVendorFilter } from '../services/reviewAccess';
import { haversineDistance, estimateDeliveryMinutes } from '../services/distance.service';
import { calcRiderEarning } from '../services/payout.service';
import { companyForNewEarning, riderMayAddPayoutAccount, FLEET_RIDER_ACCOUNT_REFUSAL } from '../services/fleetPayout.rules';
import { OrderActorType, OrderEventType, OrderStatus } from '@prisma/client';
import { recordOrderEvent, transitionOrder } from '../services/orderLifecycle.service';
import { getIO } from '../config/socket';
import { isValidCoordinate, publishRiderLocation } from '../sockets/riderLocation';
import { notifyUser } from '../services/notification.service';
import { recordOnboardingEvent } from '../services/onboarding.service';
import { trackServerEvent } from '../services/analytics.service';
import { RIDER_APPROVAL_SELECT, claimFleetInvite, effectiveRiderApproval } from '../services/fleet.service';
import { newPickupPin } from '../services/pickupPin';
import { getPlatformSettings } from '../services/settings.service';
import { parsePoolPosition, rankJobPool } from '../services/jobPool';

const resolveRider = async (userId: string) =>
  prisma.rider.findUnique({ where: { userId }, select: { id: true, ...RIDER_APPROVAL_SELECT } });

/**
 * Where this rider's earnings are paid. A fleet rider is paid through their company's
 * bank account (the company pays them on its own arrangements); anyone else is paid
 * into their own account.
 */
const payoutViaFor = async (riderId: string) => {
  const r = await prisma.rider.findUnique({
    where: { id: riderId },
    select: { company: { select: { id: true, companyName: true, payoutAccount: { select: { id: true } } } } },
  });
  if (!r?.company) return { type: 'SELF' as const };
  return {
    type: 'COMPANY' as const,
    companyId: r.company.id,
    companyName: r.company.companyName,
    companyHasAccount: !!r.company.payoutAccount,
  };
};

function formatTimeAgo(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const h = Math.floor(diffMs / 3_600_000);
  const m = Math.floor(diffMs / 60_000);
  if (h >= 24) return `${Math.floor(h / 24)}d ago`;
  if (h >= 1)  return `${h}h ago`;
  if (m >= 1)  return `${m}m ago`;
  return 'Just now';
}

// GET /riders/me
export const getMyRiderProfile = catchAsync(async (req: AuthRequest, res: Response) => {
  // A rider invited to a fleet joins it the next time they open the app.
  const me = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { email: true } });
  if (me) await claimFleetInvite({ id: req.user!.userId, email: me.email });

  const rider = await prisma.rider.findUnique({
    where: { userId: req.user!.userId },
    include: {
      company: { select: { id: true, companyName: true, approvalStatus: true } },
      user: { select: { name: true, email: true, phone: true, avatar: true, avatarPosition: true, isPhoneVerified: true } },
      payoutAccount: { select: { bankName: true, accountNumber: true, accountName: true } },
      document: { select: { guarantorName: true, guarantorPhone: true, guarantorAddress: true, status: true } },
    },
  });
  if (!rider) return apiResponse.error(res, 'Rider profile not found.', 404);

  const totalDeliveries = await prisma.order.count({
    where: { riderId: rider.id, status: OrderStatus.DELIVERED },
  });

  return apiResponse.success(res, 'Rider profile fetched.', {
    ...rider,
    // A fleet rider is paid through the company's account, not one of their own.
    payoutAccount: rider.companyId ? null : rider.payoutAccount,
    approvalStatus: effectiveRiderApproval(rider),
    totalDeliveries,
  });
});

// PATCH /riders/me  — update vehicle type / plate number
export const updateMyRiderProfile = catchAsync(async (req: AuthRequest, res: Response) => {
  const { vehicleType, plateNumber } = req.body as { vehicleType?: string; plateNumber?: string };

  const data: Record<string, unknown> = {};
  if (vehicleType?.trim()) data.vehicleType = vehicleType.trim();
  if (plateNumber !== undefined) data.plateNumber = plateNumber.trim() || null;

  if (Object.keys(data).length === 0) {
    return apiResponse.error(res, 'No fields to update.', 400);
  }

  const rider = await prisma.rider.update({
    where: { userId: req.user!.userId },
    data,
    select: { id: true, vehicleType: true, plateNumber: true },
  });

  return apiResponse.success(res, 'Rider profile updated.', rider);
});

// PATCH /riders/me/online  — toggle isOnline + isAvailable
export const toggleOnlineStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const existing = await prisma.rider.findUnique({
    where: { userId: req.user!.userId },
    select: { isOnline: true, ...RIDER_APPROVAL_SELECT },
  });
  if (!existing) return apiResponse.error(res, 'Rider not found.', 404);
  if (!existing.isOnline && effectiveRiderApproval(existing) !== 'APPROVED') {
    return apiResponse.error(res, 'Your account must be approved before you can go online.', 403);
  }

  const rider = await prisma.rider.update({
    where: { userId: req.user!.userId },
    data: { isOnline: !existing.isOnline, isAvailable: !existing.isOnline },
    select: { id: true, isOnline: true, isAvailable: true },
  });
  return apiResponse.success(res, `Rider is now ${rider.isOnline ? 'online' : 'offline'}.`, rider);
});

// GET /riders/me/stats
export const getRiderDashboardStats = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await prisma.rider.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true, rating: true, isOnline: true },
  });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);
  const payoutVia = await payoutViaFor(rider.id);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const reviewFilter = await reviewVendorFilter(req.user);
  const [todayDeliveries, todayEarningsAgg, nearbyJobs] = await Promise.all([
    prisma.order.count({
      where: { riderId: rider.id, status: OrderStatus.DELIVERED, updatedAt: { gte: today, lt: tomorrow } },
    }),
    prisma.earning.aggregate({
      where: { riderId: rider.id, createdAt: { gte: today, lt: tomorrow } },
      _sum: { netAmount: true },
    }),
    prisma.order.count({ where: { status: OrderStatus.READY, riderId: null, vendor: reviewFilter } }),
  ]);

  // Weekly earnings — last 7 days oldest first
  const weeklyEarnings: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - i);
    const nextDay = new Date(day);
    nextDay.setDate(nextDay.getDate() + 1);
    const agg = await prisma.earning.aggregate({
      where: { riderId: rider.id, createdAt: { gte: day, lt: nextDay } },
      _sum: { netAmount: true },
    });
    weeklyEarnings.push(agg._sum.netAmount ?? 0);
  }

  return apiResponse.success(res, 'Stats fetched.', {
    todayDeliveries,
    todayEarnings: todayEarningsAgg._sum.netAmount ?? 0,
    rating: rider.rating,
    isOnline: rider.isOnline,
    nearbyJobs,
    weeklyEarnings,
    payoutVia,
  });
});

// GET /riders/me/available-jobs?lat=&lng=  — READY orders with no rider assigned.
// Nearest pickup first (see services/jobPool.ts). The app sends its live position; without it we
// use the rider's last saved one, and with none at all the list is oldest first.
export const getAvailableJobs = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await prisma.rider.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true, isOnline: true, latitude: true, longitude: true },
  });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);
  if (!rider.isOnline) return apiResponse.success(res, 'Rider is offline.', []);

  const live = parsePoolPosition(req.query.lat, req.query.lng);
  if (live) {
    rider.latitude = live.lat;
    rider.longitude = live.lng;
    await prisma.rider.update({ where: { id: rider.id }, data: { latitude: live.lat, longitude: live.lng } });
  }

  const orders = await prisma.order.findMany({
    where: {
      status: OrderStatus.READY, riderId: null,
      // One account can be customer / vendor / rider: never offer a rider their own order or their own store's.
      customer: { userId: { not: req.user!.userId } },
      vendor: { userId: { not: req.user!.userId }, ...(await reviewVendorFilter(req.user)) },
    },
    include: {
      vendor: { select: { businessName: true, address: true, coverImage: true, latitude: true, longitude: true } },
      customer: { include: { user: { select: { name: true, phone: true } } } },
      items: { select: { name: true, quantity: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  // An order can wait for a rider more than once (e.g. its rider was removed), so measure the
  // wait from the latest time it became ready or lost its rider (same rule as dispatchWatcher).
  const events = orders.length
    ? await prisma.orderEvent.findMany({
      where: {
        orderId: { in: orders.map((o) => o.id) },
        OR: [{ type: OrderEventType.STATUS_CHANGED, toStatus: OrderStatus.READY }, { type: OrderEventType.RIDER_UNASSIGNED }],
      },
      select: { orderId: true, createdAt: true },
    })
    : [];
  const latestWait = new Map<string, Date>();
  for (const e of events) {
    const prev = latestWait.get(e.orderId);
    if (!prev || e.createdAt > prev) latestWait.set(e.orderId, e.createdAt);
  }

  const { riderPoolWaitBoostMinutes } = await getPlatformSettings();

  const jobs = orders.map(o => {
    const distanceKm =
      rider.latitude != null && rider.longitude != null &&
      o.vendor.latitude != null && o.vendor.longitude != null
        ? Math.round(haversineDistance(rider.latitude!, rider.longitude!, o.vendor.latitude!, o.vendor.longitude!) * 10) / 10
        : null;

    return {
      waitingSince: latestWait.get(o.id) ?? o.statusChangedAt ?? o.updatedAt,
      orderId: o.id,
      orderNumber: o.orderNumber,
      vendor: o.vendor.businessName,
      vendorAddress: o.vendor.address,
      vendorImg: o.vendor.coverImage,
      vendorLat: o.vendor.latitude,
      vendorLng: o.vendor.longitude,
      customer: o.customer.user.name,
      // The customer's number is only shared once the rider has accepted the job.
      customerPhone: null,
      customerAddress: o.deliveryAddress,
      customerLat: o.deliveryLatitude,
      customerLng: o.deliveryLongitude,
      itemCount: o.items.length,
      fee: o.originalDeliveryFee,
      distanceKm,
      eta: distanceKm != null ? `${estimateDeliveryMinutes(distanceKm)} min` : null,
    };
  });

  // `waiting: true` = boosted to the top because it has waited past the threshold.
  const data = rankJobPool(jobs, new Date(), riderPoolWaitBoostMinutes)
    .map(({ waitingSince, ...job }) => ({ ...job, waitingMinutes: Math.floor((Date.now() - waitingSince.getTime()) / 60_000) }));

  return apiResponse.success(res, 'Available jobs fetched.', data);
});

// POST /riders/me/accept/:orderId
export const acceptJob = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);
  if (effectiveRiderApproval(rider) !== 'APPROVED') {
    return apiResponse.error(res, 'Your account must be approved before you can accept jobs.', 403);
  }

  const { orderId } = req.params;

  // Ensure no active delivery already
  const active = await prisma.order.findFirst({
    where: { riderId: rider.id, status: { in: [OrderStatus.READY, OrderStatus.PICKED_UP] } },
    select: { id: true },
  });
  if (active) return apiResponse.error(res, 'You already have an active delivery.', 400);

  const order = await prisma.order.findFirst({
    where: { id: orderId, status: OrderStatus.READY, riderId: null, vendor: await reviewVendorFilter(req.user) },
    include: {
      vendor: { select: { businessName: true, latitude: true, longitude: true, userId: true } },
      customer: { include: { user: { select: { id: true, name: true, phone: true } } } },
    },
  });
  if (!order) return apiResponse.error(res, 'Job no longer available.', 404);
  if (order.customer.user.id === req.user!.userId || order.vendor.userId === req.user!.userId) {
    return apiResponse.error(res, "You can't deliver your own order or one from your own business.", 403);
  }

  // Guarded on riderId: null so two riders tapping accept at once can't both get the job.
  const pickupPin = newPickupPin();
  const claimed = await prisma.$transaction(async (tx) => {
    const res = await tx.order.updateMany({
      where: { id: orderId, status: OrderStatus.READY, riderId: null },
      data: { riderId: rider.id, riderAssignedAt: new Date(), pickupPin },
    });
    if (res.count === 0) return false;
    await tx.rider.update({ where: { id: rider.id }, data: { isAvailable: false } });
    await recordOrderEvent(tx, {
      orderId,
      type: OrderEventType.RIDER_ASSIGNED,
      actor: { type: OrderActorType.RIDER, id: req.user!.userId },
      meta: { riderId: rider.id, selfAccepted: true },
    });
    return true;
  });
  if (!claimed) return apiResponse.error(res, 'Job no longer available.', 404);

  notifyUser(order.customer.user.id, {
    role: 'CUSTOMER',
    title: 'Rider assigned! 🏍️',
    body: `A rider has accepted your order ${order.orderNumber} and is heading to pick it up.`,
    type: 'order',
    data: { orderId: order.id },
  }).catch(() => {});

  try {
    getIO().of('/orders').to(`order:${orderId}`).emit('order:status', { orderId, status: 'ASSIGNED' });
  } catch { /* socket may not be connected */ }

  void trackServerEvent('job_accepted', req.user!.userId, 'RIDER', {
    orderId: order.id,
    fee: order.originalDeliveryFee,
    distanceKm: order.distanceKm,
  });

  return apiResponse.success(res, 'Job accepted.', {
    orderId: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customer.user.name,
    customerPhone: order.customer.user.phone ?? null,
    customerAddress: order.deliveryAddress,
    customerLat: order.deliveryLatitude,
    customerLng: order.deliveryLongitude,
    vendorName: order.vendor.businessName,
    vendorLat: order.vendor.latitude,
    vendorLng: order.vendor.longitude,
    fee: order.originalDeliveryFee,
    pickupPin,
    vendorConfirmsPickup: (await getPlatformSettings()).requirePickupPin,
  });
});

// GET /riders/me/active  — current in-progress delivery
export const getActiveDelivery = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const order = await prisma.order.findFirst({
    where: { riderId: rider.id, status: { in: [OrderStatus.READY, OrderStatus.PICKED_UP] } },
    select: {
      id: true, orderNumber: true, status: true, deliveryFee: true, originalDeliveryFee: true,
      deliveryAddress: true, deliveryLatitude: true, deliveryLongitude: true, pickupPin: true,
      vendor: { select: { businessName: true, latitude: true, longitude: true } },
      customer: { include: { user: { select: { name: true, phone: true } } } },
    },
  });

  if (!order) return apiResponse.success(res, 'No active delivery.', null);
  const settings = await getPlatformSettings();

  return apiResponse.success(res, 'Active delivery fetched.', {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    riderId: rider.id,
    fee: order.originalDeliveryFee,
    customerName: order.customer.user.name,
    customerPhone: order.customer.user.phone ?? null,
    customerAddress: order.deliveryAddress,
    customerLat: order.deliveryLatitude,
    customerLng: order.deliveryLongitude,
    vendorName: order.vendor.businessName,
    vendorLat: order.vendor.latitude,
    vendorLng: order.vendor.longitude,
    // Only while heading to the vendor: the rider shows this code at the counter.
    pickupPin: order.status === OrderStatus.READY ? order.pickupPin : null,
    // True when only the vendor can mark the order picked up (by entering the code).
    vendorConfirmsPickup: settings.requirePickupPin,
  });
});

// PATCH /riders/me/orders/:orderId/status  — READY→PICKED_UP, PICKED_UP→DELIVERED
export const updateDeliveryStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const { orderId } = req.params;
  const { status: requestedStatus, deliveryPin } = req.body as { status: 'PICKED_UP' | 'DELIVERED'; deliveryPin?: string };

  const validFrom: Partial<Record<string, OrderStatus>> = {
    PICKED_UP: OrderStatus.READY,
    DELIVERED: OrderStatus.PICKED_UP,
  };

  if (!validFrom[requestedStatus]) return apiResponse.error(res, 'Invalid status.', 400);

  const order = await prisma.order.findFirst({
    where: { id: orderId, riderId: rider.id },
    include: {
      customer: { include: { user: { select: { id: true } } } },
      vendor: { select: { commissionTier: true } },
    },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);
  if (order.status !== validFrom[requestedStatus]) {
    return apiResponse.error(res, `Cannot transition from ${order.status} to ${requestedStatus}.`, 400);
  }

  // With pickup codes required, only the vendor can mark the order picked up (they enter the
  // rider's code), so a rider can't claim a pickup that never happened at the counter.
  if (requestedStatus === 'PICKED_UP' && (await getPlatformSettings()).requirePickupPin) {
    return apiResponse.error(res, 'Show your pickup code to the vendor. They confirm the pickup in their app.', 400);
  }

  // The customer confirms receipt by giving the rider the order's delivery PIN. Require an exact
  // match before the order can be marked DELIVERED (and rider/vendor payouts are recorded).
  if (requestedStatus === 'DELIVERED') {
    const suppliedPin = String(deliveryPin ?? '').trim();
    if (!suppliedPin) return apiResponse.error(res, 'Delivery PIN is required to complete this delivery.', 400);
    if (!order.deliveryPin || suppliedPin !== order.deliveryPin) {
      return apiResponse.error(res, 'Incorrect delivery PIN.', 400);
    }
  }

  const targetStatus = OrderStatus[requestedStatus as keyof typeof OrderStatus];
  const previous = await transitionOrder(prisma, {
    orderId,
    from: [validFrom[requestedStatus]!],
    to: targetStatus,
    actor: { type: OrderActorType.RIDER, id: req.user!.userId },
    // An admin may have reassigned the job since this rider loaded it.
    where: { riderId: rider.id },
    ...(requestedStatus === 'PICKED_UP' ? { data: { pickupPin: null } } : {}),
  });
  if (!previous) return apiResponse.error(res, 'This delivery just changed. Refresh and try again.', 409);

  if (requestedStatus === 'DELIVERED') {
    // Pay the rider off the true (pre-discount) delivery cost. When delivery was free for the
    // customer (threshold or referral credit), the platform absorbs it — the rider still earns.
    const { grossAmount, platformCut, netAmount } = calcRiderEarning(order.originalDeliveryFee);
    await Promise.all([
      prisma.earning.create({
        // A fleet rider's earning is paid to their company, fixed now so leaving the fleet later doesn't move it.
        data: { riderId: rider.id, orderId, grossAmount, platformCut, netAmount, companyId: companyForNewEarning(rider) },
      }),
      prisma.vendorPayout.create({
        data: {
          vendorId: order.vendorId,
          orderId,
          subtotal: order.subtotal,
          platformFee: order.platformFee,
          netAmount: order.subtotal - order.platformFee,
          commissionTier: order.vendor.commissionTier,
        },
      }),
      prisma.rider.update({ where: { id: rider.id }, data: { isAvailable: true } }),
    ]);

    notifyUser(order.customer.user.id, {
      role: 'CUSTOMER',
      title: 'Order Delivered! 🎉',
      body: `Your order ${order.orderNumber} has been delivered. Enjoy your meal!`,
      type: 'order',
      data: { orderId: order.id },
    }).catch(() => {});

    void trackServerEvent('delivery_completed', req.user!.userId, 'RIDER', {
      orderId: order.id,
      fee: order.originalDeliveryFee,
      distanceKm: order.distanceKm,
      minutesSincePlaced: Math.round((Date.now() - order.createdAt.getTime()) / 60_000),
    });
  }

  try {
    getIO().of('/orders').to(`order:${orderId}`).emit('order:status', { orderId, status: requestedStatus });
  } catch { /* socket may not be connected */ }

  return apiResponse.success(res, 'Status updated.', { orderId, status: requestedStatus });
});

// GET /riders/me/deliveries  — recent completed deliveries
export const getRecentDeliveries = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const { limit = '10' } = req.query as Record<string, string>;
  const take = Math.min(50, parseInt(limit));

  const orders = await prisma.order.findMany({
    where: { riderId: rider.id, status: OrderStatus.DELIVERED },
    select: {
      id: true, orderNumber: true, deliveryFee: true, originalDeliveryFee: true, updatedAt: true, rating: true,
      vendor: { select: { businessName: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take,
  });

  const orderIds = orders.map(o => o.id);
  const earnings = await prisma.earning.findMany({
    where: { orderId: { in: orderIds } },
    select: { orderId: true, netAmount: true },
  });
  const earningMap = new Map(earnings.map(e => [e.orderId, e.netAmount]));

  const data = orders.map(o => ({
    id: o.orderNumber,
    vendor: o.vendor.businessName,
    amount: earningMap.get(o.id) ?? o.originalDeliveryFee,
    time: formatTimeAgo(o.updatedAt),
    rating: o.rating ?? 0,
  }));

  return apiResponse.success(res, 'Recent deliveries fetched.', data);
});

// GET /riders/me/earnings
export const getRiderEarnings = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const now        = new Date();
  const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
  const weekStart  = new Date(now); weekStart.setDate(now.getDate() - now.getDay()); weekStart.setHours(0, 0, 0, 0);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [today, week, month, pending, allTime, history] = await Promise.all([
    prisma.earning.aggregate({
      where: { riderId: rider.id, createdAt: { gte: todayStart } },
      _sum: { netAmount: true },
    }),
    prisma.earning.aggregate({
      where: { riderId: rider.id, createdAt: { gte: weekStart } },
      _sum: { netAmount: true },
    }),
    prisma.earning.aggregate({
      where: { riderId: rider.id, createdAt: { gte: monthStart } },
      _sum: { netAmount: true },
    }),
    prisma.earning.aggregate({
      where: { riderId: rider.id, payoutStatus: 'PENDING' },
      _sum: { netAmount: true },
    }),
    prisma.earning.aggregate({
      where: { riderId: rider.id },
      _sum: { netAmount: true },
    }),
    prisma.earning.findMany({
      where: { riderId: rider.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true, netAmount: true, createdAt: true,
        order: {
          select: {
            orderNumber: true, originalDeliveryFee: true,
            vendor: { select: { businessName: true } },
          },
        },
      },
    }),
  ]);

  return apiResponse.success(res, 'Earnings fetched.', {
    payoutVia:     await payoutViaFor(rider.id),
    today:         today._sum.netAmount ?? 0,
    week:          week._sum.netAmount ?? 0,
    month:         month._sum.netAmount ?? 0,
    allTime:       allTime._sum.netAmount ?? 0,
    pendingPayout: pending._sum.netAmount ?? 0,
    history: history.map(e => ({
      id:          e.id,
      amount:      e.netAmount,
      deliveryFee: e.order?.originalDeliveryFee ?? 0,
      orderNumber: e.order?.orderNumber ?? '',
      createdAt:   e.createdAt,
      vendor:      { businessName: e.order?.vendor?.businessName ?? '' },
    })),
  });
});

// PATCH /riders/me/location
export const updateLocation = catchAsync(async (req: AuthRequest, res: Response) => {
  const latitude = parseFloat(req.body?.latitude);
  const longitude = parseFloat(req.body?.longitude);
  if (!isValidCoordinate(latitude, longitude)) {
    return apiResponse.error(res, 'Valid latitude and longitude are required.', 400);
  }

  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  await publishRiderLocation(rider.id, latitude, longitude);

  return apiResponse.success(res, 'Location updated.');
});

// GET /riders/me/payout-account
export const getPayoutAccount = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await prisma.rider.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true, companyId: true, payoutAccount: true },
  });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  // A fleet rider is paid through the company's account. Any account they saved before
  // joining is kept (it is used again if they leave) but is not theirs to see or use now.
  if (!riderMayAddPayoutAccount(rider)) {
    return apiResponse.success(res, 'Paid through your logistics company.', null);
  }

  if (!rider.payoutAccount) {
    return apiResponse.success(res, 'No payout account registered.', null);
  }

  return apiResponse.success(res, 'Payout account fetched.', {
    id: rider.payoutAccount.id,
    bankName: rider.payoutAccount.bankName,
    accountNumber: `****${rider.payoutAccount.accountNumber.slice(-4)}`,
    accountName: rider.payoutAccount.accountName,
    isRegistered: !!rider.payoutAccount.paystackRecipientCode,
  });
});

// POST /riders/me/payout-account
export const savePayoutAccount = catchAsync(async (req: AuthRequest, res: Response) => {
  const { bankName, bankCode, accountNumber, accountName } = req.body;
  if (!bankName || !bankCode || !accountNumber || !accountName) {
    return apiResponse.error(res, 'bankName, bankCode, accountNumber and accountName are required.', 400);
  }

  const rider = await prisma.rider.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true, companyId: true, user: { select: { name: true } } },
  });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);
  if (!riderMayAddPayoutAccount(rider)) return apiResponse.error(res, FLEET_RIDER_ACCOUNT_REFUSAL, 403);

  const { createTransferRecipient } = await import('../services/paystack.service');
  const recipientCode = await createTransferRecipient(rider.user.name, accountNumber, bankCode);

  const account = await prisma.payoutAccount.upsert({
    where: { riderId: rider.id },
    create: {
      riderId: rider.id,
      bankName,
      accountNumber,
      accountName,
      paystackRecipientCode: recipientCode,
    },
    update: {
      bankName,
      accountNumber,
      accountName,
      paystackRecipientCode: recipientCode,
    },
  });

  return apiResponse.success(res, 'Payout account saved.', {
    id: account.id,
    bankName: account.bankName,
    accountNumber: `****${account.accountNumber.slice(-4)}`,
    accountName: account.accountName,
    isRegistered: true,
  });
});

// ── Rider Documents ───────────────────────────────────────────────────────────

// GET /riders/me/document
export const getMyRiderDocument = catchAsync(async (req: AuthRequest, res: Response) => {
  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const doc = await prisma.riderDocument.findUnique({ where: { riderId: rider.id } });
  // The owner sees their own number (to correct it); it is stored encrypted.
  return apiResponse.success(res, 'OK', doc ? { ...(await signKycFields(doc, KYC_IMAGE_FIELDS.riderDocument)), ninNumber: readId(doc.ninNumber) } : doc);
});

// POST /riders/me/document
export const submitRiderDocument = catchAsync(async (req: AuthRequest, res: Response) => {
  const {
    ninNumber, ninImageUrl, selfieUrl,
    vehicleImageUrl, guarantorName, guarantorPhone, guarantorAddress,
  } = req.body;

  if (!ninNumber?.trim()) return apiResponse.error(res, 'NIN number is required.', 400);
  if (!/^\d{11}$/.test(ninNumber.trim())) return apiResponse.error(res, 'Your NIN must be exactly 11 digits.', 400);
  if (!guarantorName?.trim()) return apiResponse.error(res, 'Guarantor full name is required.', 400);
  if (!guarantorPhone?.trim()) return apiResponse.error(res, 'Guarantor phone number is required.', 400);
  if (!guarantorAddress?.trim()) return apiResponse.error(res, 'Guarantor address is required.', 400);

  const rider = await resolveRider(req.user!.userId);
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  // Only our own private uploads (or already-stored legacy links) are accepted; signed links are stripped back to canonical.
  const uid = req.user!.userId;
  // A photo already on this rider's record is accepted even if staff uploaded it for them.
  const stored = await prisma.riderDocument.findUnique({ where: { riderId: rider.id } });
  const accept = (sent: unknown, kept: string | null | undefined) => {
    const unscoped = canonicalKycUrl(sent);
    return unscoped && unscoped === kept ? unscoped : canonicalKycUrl(sent, uid);
  };
  const ninImg = accept(ninImageUrl, stored?.ninImageUrl);
  const selfie = accept(selfieUrl, stored?.selfieUrl);
  const vehicleImg = accept(vehicleImageUrl, stored?.vehicleImageUrl);
  if ((ninImageUrl && !ninImg) || (selfieUrl && !selfie) || (vehicleImageUrl && !vehicleImg)) {
    return apiResponse.error(res, 'One of the photos was not uploaded correctly. Please upload it again.', 400);
  }

  { const bad = await verifyUploads([ninImg, selfie, vehicleImg]); if (bad) return apiResponse.error(res, bad, 400); }
  const doc = await prisma.riderDocument.upsert({
    where: { riderId: rider.id },
    create: {
      riderId: rider.id,
      ninNumber: encryptId(ninNumber.trim()),
      ninImageUrl: ninImg || null,
      selfieUrl: selfie || null,
      vehicleImageUrl: vehicleImg || null,
      guarantorName: guarantorName?.trim() || null,
      guarantorPhone: guarantorPhone?.trim() || null,
      guarantorAddress: guarantorAddress?.trim() || null,
    },
    update: {
      ninNumber: encryptId(ninNumber),
      ninImageUrl: ninImg || null,
      selfieUrl: selfie || null,
      vehicleImageUrl: vehicleImg || null,
      guarantorName: guarantorName?.trim() || null,
      guarantorPhone: guarantorPhone?.trim() || null,
      guarantorAddress: guarantorAddress?.trim() || null,
      status: 'PENDING',
      reviewNote: null,
    },
  });

  void recordOnboardingEvent(req.user!.userId, 'RIDER', 'DOCUMENTS_SUBMITTED');

  return apiResponse.success(res, 'Documents submitted for review.', {
    id: doc.id, status: doc.status,
  });
});
