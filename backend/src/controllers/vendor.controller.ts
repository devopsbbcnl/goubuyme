import { Request, Response } from 'express';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { verifyUploads } from '../services/uploadVerification.service';
import { encryptId, readId } from '../utils/crypto';
import { customerPhoneForVendor } from '../services/contactVisibility';
import { canonicalKycUrl, signKycFields, KYC_IMAGE_FIELDS } from '../services/kycStorage.service';
import { catchAsync } from '../utils/catchAsync';
import { haversineDistance, estimateDeliveryMinutes } from '../services/distance.service';
import { vendorVisibleOrders } from '../services/vendorOrderVisibility';
import { forwardGeocodeVendorAddress } from '../services/geocoding.service';
import { vendorStateFilter } from '../utils/nigeriaStates';
import { ApprovalStatus, CommissionTier, LicenseType, OrderActorType, OrderStatus, Prisma, PromotionStatus, VendorCategory, VerificationBadge } from '@prisma/client';
import { cancelOrderWithRefund, transitionOrder, OrderActionError } from '../services/orderLifecycle.service';
import { notifyUser } from '../services/notification.service';
import { AuthRequest } from '../middleware/auth.middleware';
import { nextImagePosition, parseImagePosition } from '../utils/imagePosition';
import { getPlatformSettings } from '../services/settings.service';
import { handoverError } from '../services/pickupPin';
import { getIO } from '../config/socket';
import { recordOnboardingEvent } from '../services/onboarding.service';
import { trackServerEvent } from '../services/analytics.service';
import {
  availabilityInclude,
  computeAvailability,
  getVendorAvailability,
  refreshVendorIsOpen,
  AvailabilityInput,
} from '../services/availability.service';
import { reviewVendorFilter } from '../services/reviewAccess';

// Who is asking (set by optionalAuth on the public routes); used to hide the review-only demo vendor.
const viewer = (req: Request) => (req as AuthRequest).user;
import { parseTimeToMinutes } from '../services/storeHours.service';
import { recordSearchMiss } from '../services/data/searchMiss';
import { getVendorVocabulary } from '../config/vendorTerminology';
import { payWaitingInstantly } from '../services/payout.service';
import { actingVendorWhere } from '../middleware/vendorContext';
import { itemLine } from '../services/orderItems';
import { branchBusinessName, syncBranchesWithParent } from '../services/branch.service';
import { pushSubscriptionProblem } from '../services/webPushRules';

// GET /vendors/commission-rates (public) — live tier rates for client display
export const getPublicCommissionRates = catchAsync(async (_req: Request, res: Response) => {
  const settings = await getPlatformSettings();
  return apiResponse.success(res, 'Commission rates fetched.', {
    TIER_1: {
      platformPercent: settings.tier1CommissionPercent,
      vendorPercent: Math.round((100 - settings.tier1CommissionPercent) * 100) / 100,
    },
    TIER_2: {
      platformPercent: settings.tier2CommissionPercent,
      vendorPercent: Math.round((100 - settings.tier2CommissionPercent) * 100) / 100,
    },
  });
});

// GET /vendors/support-contact (public) — support WhatsApp number shown by web + mobile
export const getPublicSupportContact = catchAsync(async (_req: Request, res: Response) => {
  const settings = await getPlatformSettings();
  return apiResponse.success(res, 'Support contact fetched.', { whatsapp: settings.supportWhatsapp });
});

// ── Badge recomputation ───────────────────────────────────────────────────────
export async function updateVendorBadge(vendorId: string): Promise<void> {
  const [doc, biz, licenses] = await Promise.all([
    prisma.vendorDocument.findUnique({ where: { vendorId }, select: { status: true } }),
    prisma.vendorBusinessVerification.findUnique({ where: { vendorId }, select: { status: true } }),
    prisma.vendorLicense.findMany({ where: { vendorId, status: 'VERIFIED' }, select: { id: true }, take: 1 }),
  ]);

  let badge: VerificationBadge = VerificationBadge.UNVERIFIED;
  if (doc?.status === 'VERIFIED') badge = VerificationBadge.ID_VERIFIED;
  if (biz?.status === 'VERIFIED')  badge = VerificationBadge.BUSINESS_VERIFIED;
  if (licenses.length > 0)         badge = VerificationBadge.PREMIUM_VERIFIED;

  await prisma.vendor.update({ where: { id: vendorId }, data: { verificationBadge: badge } });
}

const DEFAULT_RADIUS = parseFloat(process.env.DEFAULT_VENDOR_RADIUS_KM || '10');

const vendorSelect = {
  id: true, businessName: true, slug: true, description: true,
  logo: true, logoPosition: true, coverImage: true, coverPosition: true, category: true, city: true, state: true,
  latitude: true, longitude: true, isOpen: true, rating: true,
  totalRatings: true, openingTime: true, closingTime: true,
  avgDeliveryTime: true, commissionTier: true, verificationBadge: true,
  isFeatured: true, featuredUntil: true, displayOrder: true,
  parentVendorId: true, branchLabel: true, contactPhone: true,
};

export const getVendors = catchAsync(async (req: Request, res: Response) => {
  const {
    lat, lng, radius, category, search, city, state,
    page = '1', limit = '20',
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));
  const radiusKm = parseFloat(radius || String(DEFAULT_RADIUS));

  const where: Prisma.VendorWhereInput = { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) };
  if (category && category !== 'ALL') where.category = category as VendorCategory;
  if (search) {
    where.OR = [
      { businessName: { contains: search, mode: 'insensitive' } },
      { menuItems: { some: { name: { contains: search, mode: 'insensitive' } } } },
    ];
  }
  if (city) where.city = city;
  if (state) where.AND = [vendorStateFilter(state)];

  const vendors = await prisma.vendor.findMany({
    where,
    select: {
      ...vendorSelect,
      user: { select: { isPhoneVerified: true } },
      menuItems: { select: { price: true }, where: { isAvailable: true, stockQuantity: { gt: 0 } }, take: 1, orderBy: { price: 'asc' } },
    },
    orderBy: [
      { isOpen: 'desc' },
      { displayOrder: 'desc' },
      { isFeatured: 'desc' },
      { verificationBadge: 'desc' },
      { rating: 'desc' },
      { totalRatings: 'desc' },
      { createdAt: 'desc' },
    ],
  });

  const userLat = parseFloat(lat);
  const userLng = parseFloat(lng);
  const hasLocation = !isNaN(userLat) && !isNaN(userLng);

  const now = new Date();
  const enriched = vendors
    .map((v) => {
      const distanceKm =
        hasLocation && v.latitude && v.longitude
          ? haversineDistance(userLat, userLng, v.latitude, v.longitude)
          : null;
      return {
        ...v,
        user: undefined,
        phoneVerified: v.user.isPhoneVerified,
        latitude: undefined,
        longitude: undefined,
        distanceKm: distanceKm ? Math.round(distanceKm * 10) / 10 : null,
        estimatedMinutes: distanceKm ? estimateDeliveryMinutes(distanceKm) : null,
        minOrderPrice: v.menuItems[0]?.price ?? 0,
        menuItems: undefined,
        isFeatured: v.isFeatured && (!v.featuredUntil || v.featuredUntil > now),
      };
    })
    .filter((v) => !hasLocation || v.distanceKm === null || v.distanceKm <= radiusKm)
    .sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));

  const total = enriched.length;
  const paginated = enriched.slice((pageNum - 1) * limitNum, pageNum * limitNum);

  return apiResponse.paginated(res, 'Vendors fetched.', paginated, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

export const getVendorById = catchAsync(async (req: Request, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: { id: req.params.id, approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) },
    select: { ...vendorSelect, ...availabilityInclude, address: true, user: { select: { isPhoneVerified: true } } },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  const availability = computeAvailability(vendor as unknown as AvailabilityInput);

  // Every location is its own store with its own menu and hours; this just lets customers hop
  // between them. Only approved siblings (and the main business) are listed.
  const rootId = vendor.parentVendorId ?? vendor.id;
  const otherLocations = await prisma.vendor.findMany({
    where: {
      OR: [{ id: rootId }, { parentVendorId: rootId }],
      id: { not: vendor.id },
      approvalStatus: ApprovalStatus.APPROVED,
    },
    select: { id: true, businessName: true, branchLabel: true, address: true, city: true, isOpen: true, parentVendorId: true },
    orderBy: [{ parentVendorId: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
  });

  // Flattened so the public payload exposes only the badge, never owner details.
  const { user, ...publicVendor } = vendor;
  return apiResponse.success(res, 'Vendor fetched.', {
    ...publicVendor, phoneVerified: user.isPhoneVerified, availability, otherLocations,
    ...getVendorVocabulary(publicVendor.category),
  });
});

export const getVendorMenu = catchAsync(async (req: Request, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: { id: req.params.id, approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) },
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const items = await prisma.menuItem.findMany({
    where: { vendorId: req.params.id, isAvailable: true, stockQuantity: { gt: 0 } },
    select: {
      id: true, name: true, description: true, price: true,
      image: true, imagePosition: true, category: true, isAvailable: true, isFeatured: true, stockQuantity: true,
      drinkOptions: {
        where: { isAvailable: true },
        select: drinkOptionSelect,
        orderBy: { price: 'asc' },
      },
      optionGroups: {
        select: optionGroupSelect,
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: [{ isFeatured: 'desc' }, { category: 'asc' }, { name: 'asc' }],
  });

  return apiResponse.success(res, 'Items fetched.', items);
});

// ─── Protected vendor-only handlers ───────────────────────────────────────────

export const getMyVendorProfile = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    include: {
      user: { select: { name: true, email: true, phone: true, avatar: true, avatarPosition: true, isPhoneVerified: true } },
      payoutAccount: { select: { bankName: true, accountNumber: true, accountName: true } },
      businessHours: {
        select: { id: true, dayOfWeek: true, openTime: true, closeTime: true },
        orderBy: [{ dayOfWeek: 'asc' }, { openTime: 'asc' }],
      },
      temporaryClosures: {
        where: { OR: [{ endAt: null }, { endAt: { gt: new Date() } }] },
        select: { id: true, startAt: true, endAt: true, reason: true },
        orderBy: { startAt: 'asc' },
      },
    },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor profile not found.', 404);
  const availability = computeAvailability(vendor as unknown as AvailabilityInput);

  // A branch's `user` is the owner who runs the whole business. A branch manager must see their
  // own details there, never the owner's email or phone.
  let user = vendor.user;
  if (req.isBranchManager) {
    const me = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { name: true, email: true, phone: true, avatar: true, avatarPosition: true, isPhoneVerified: true },
    });
    if (me) user = me;
  }

  return apiResponse.success(res, 'Vendor profile fetched.', {
    ...vendor,
    user,
    // The apps hide owner-only areas (locations, payouts, plan, verification) for branch managers.
    accessLevel: req.isBranchManager ? 'BRANCH_MANAGER' : 'OWNER',
    availability,
    ...getVendorVocabulary(vendor.category),
  });
});

export const updateMyVendorProfile = catchAsync(async (req: AuthRequest, res: Response) => {
  const { businessName, description, logo, coverImage, address, city, state, openingTime, closingTime, avgDeliveryTime } = req.body;
  const logoPosition = parseImagePosition(req.body.logoPosition);
  const coverPosition = parseImagePosition(req.body.coverPosition);
  if (logoPosition === false || coverPosition === false) {
    return apiResponse.error(res, 'Image position must look like "50% 30%".', 400);
  }
  if (businessName && req.isBranchManager) {
    return apiResponse.error(res, 'Only the business owner can rename a branch.', 403);
  }
  { const bad = await verifyUploads([logo, coverImage]); if (bad) return apiResponse.error(res, bad, 400); }
  if (businessName) {
    const conflict = await prisma.vendor.findFirst({
      where: { businessName: { equals: businessName.trim(), mode: 'insensitive' }, NOT: actingVendorWhere(req) },
      select: { id: true },
    });
    if (conflict) return apiResponse.error(res, 'A store with this business name already exists. Please choose a different name.', 409);
  }

  const currentVendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { address: true, city: true, state: true, latitude: true, longitude: true, logo: true, coverImage: true },
  });
  if (!currentVendor) return apiResponse.error(res, 'Vendor profile not found.', 404);
  const logoPos = nextImagePosition(logoPosition, logo, currentVendor.logo);
  const coverPos = nextImagePosition(coverPosition, coverImage, currentVendor.coverImage);

  const newAddress = address?.trim() ?? currentVendor.address;
  const newCity = city?.trim() ?? currentVendor.city;
  const newState = state?.trim() ?? currentVendor.state;
  const addressUpdated = Boolean(address || city || state);

  const data: Record<string, unknown> = {
    ...(businessName      && { businessName }),
    ...(description       !== undefined && { description }),
    ...(logo              !== undefined && { logo }),
    ...(coverImage        !== undefined && { coverImage }),
    ...(logoPos.set  && { logoPosition: logoPos.value }),
    ...(coverPos.set && { coverPosition: coverPos.value }),
    ...(address           && { address: newAddress }),
    ...(city              && { city: newCity }),
    ...(state             && { state: newState }),
    ...(openingTime       !== undefined && { openingTime }),
    ...(closingTime       !== undefined && { closingTime }),
    ...(avgDeliveryTime   !== undefined && { avgDeliveryTime: avgDeliveryTime !== null ? Number(avgDeliveryTime) : null }),
  };

  if (newAddress && (addressUpdated || currentVendor.latitude == null || currentVendor.longitude == null)) {
    const coords = await forwardGeocodeVendorAddress(newAddress, newCity, newState);
    if (coords) {
      data.latitude = coords.lat;
      data.longitude = coords.lng;
    } else if (addressUpdated) {
      data.latitude = null;
      data.longitude = null;
    }
  }

  const targetId = await resolveVendorId(req);
  if (!targetId) return apiResponse.error(res, 'Vendor not found.', 404);
  const vendor = await prisma.vendor.update({
    where: { id: targetId },
    data,
    select: vendorSelect,
  });

  if (businessName && !vendor.parentVendorId) {
    const branches = await prisma.vendor.findMany({
      where: { parentVendorId: vendor.id, branchLabel: { not: null } },
      select: { id: true, branchLabel: true },
    });
    for (const b of branches) {
      await prisma.vendor.update({
        where: { id: b.id },
        data: { businessName: branchBusinessName(vendor.businessName, b.branchLabel!) },
      });
    }
  }

  // The auto open/close cron only ever reads VendorBusinessHours, not these legacy
  // scalar fields — mirror a valid opening/closing pair into an every-day schedule so
  // vendors who've only ever used this simple opening/closing form still auto-toggle.
  // Skipped once a vendor has a real weekly schedule (PUT /vendors/me/business-hours),
  // since that's a deliberate, more specific configuration we shouldn't clobber.
  if (openingTime !== undefined && closingTime !== undefined
    && parseTimeToMinutes(openingTime) !== null && parseTimeToMinutes(closingTime) !== null) {
    const existingHours = await prisma.vendorBusinessHours.findMany({
      where: { vendorId: vendor.id },
      select: { id: true, dayOfWeek: true },
    });
    const isEveryDaySchedule = existingHours.length === 0
      || (existingHours.length === 7 && new Set(existingHours.map(h => h.dayOfWeek)).size === 7);
    if (isEveryDaySchedule) {
      await prisma.$transaction([
        prisma.vendorBusinessHours.deleteMany({ where: { vendorId: vendor.id } }),
        prisma.vendorBusinessHours.createMany({
          data: Array.from({ length: 7 }, (_, dayOfWeek) => ({
            vendorId: vendor.id,
            dayOfWeek,
            openTime: openingTime,
            closeTime: closingTime,
          })),
        }),
      ]);
      await refreshVendorIsOpen(vendor.id);
    }
  }

  // Mark profile complete once both storefront images are in place.
  const imgCheck = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { logo: true, coverImage: true },
  });
  if (imgCheck?.logo && imgCheck?.coverImage) {
    void recordOnboardingEvent(req.user!.userId, 'VENDOR', 'VENDOR_PROFILE_COMPLETED');
  }

  return apiResponse.success(res, 'Vendor profile updated.', vendor);
});

// PATCH /vendors/me/status — quick manual open/close. Flips the store to the
// opposite of its current state by setting a manual override (FORCE_OPEN /
// FORCE_CLOSED). To go back to schedule-driven behaviour the vendor picks the
// AUTO mode via PATCH /vendors/me/availability.
export const toggleStoreStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const existing = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, isOpen: true },
  });
  if (!existing) return apiResponse.error(res, 'Vendor not found.', 404);

  const override = existing.isOpen ? 'FORCE_CLOSED' : 'FORCE_OPEN';
  await prisma.vendor.update({
    where: { id: existing.id },
    data: { availabilityOverride: override },
  });
  const availability = await refreshVendorIsOpen(existing.id);
  return apiResponse.success(
    res,
    `Store is now ${availability?.isOpen ? 'open' : 'closed'}.`,
    { id: existing.id, isOpen: availability?.isOpen ?? false, availabilityOverride: override, availability },
  );
});

// ─── Availability: mode, timezone, weekly hours, temporary closures ───────────

const OVERRIDE_VALUES = ['AUTO', 'FORCE_OPEN', 'FORCE_CLOSED'] as const;

// GET /vendors/me/availability — current status + config for the vendor UI.
export const getMyAvailability = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: {
      id: true,
      ...availabilityInclude,
      businessHours: {
        select: { id: true, dayOfWeek: true, openTime: true, closeTime: true },
        orderBy: [{ dayOfWeek: 'asc' }, { openTime: 'asc' }],
      },
    },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  const availability = computeAvailability(vendor as unknown as AvailabilityInput);
  return apiResponse.success(res, 'Availability fetched.', {
    timezone: vendor.timezone,
    availabilityOverride: vendor.availabilityOverride,
    businessHours: vendor.businessHours,
    temporaryClosures: vendor.temporaryClosures,
    availability,
  });
});

// PATCH /vendors/me/availability — set override mode and/or timezone.
export const updateAvailabilityMode = catchAsync(async (req: AuthRequest, res: Response) => {
  const { mode, timezone } = req.body as { mode?: string; timezone?: string };

  const data: Record<string, unknown> = {};
  if (mode !== undefined) {
    if (!OVERRIDE_VALUES.includes(mode as typeof OVERRIDE_VALUES[number])) {
      return apiResponse.error(res, `mode must be one of ${OVERRIDE_VALUES.join(', ')}.`, 400);
    }
    data.availabilityOverride = mode;
  }
  if (timezone !== undefined) {
    // Validate the IANA zone by attempting to use it.
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      return apiResponse.error(res, 'Invalid timezone.', 400);
    }
    data.timezone = timezone;
  }
  if (Object.keys(data).length === 0) {
    return apiResponse.error(res, 'Provide mode and/or timezone.', 400);
  }

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  await prisma.vendor.update({ where: { id: vendor.id }, data });
  const availability = await refreshVendorIsOpen(vendor.id);
  return apiResponse.success(res, 'Availability settings updated.', { availability });
});

// PUT /vendors/me/business-hours — replace the full weekly schedule.
// Body: { hours: [{ dayOfWeek: 0-6, openTime: "HH:MM", closeTime: "HH:MM" }] }
export const setBusinessHours = catchAsync(async (req: AuthRequest, res: Response) => {
  const { hours } = req.body as {
    hours?: { dayOfWeek: number; openTime: string; closeTime: string }[];
  };
  if (!Array.isArray(hours)) {
    return apiResponse.error(res, 'hours must be an array.', 400);
  }

  for (const [i, h] of hours.entries()) {
    if (
      typeof h?.dayOfWeek !== 'number' ||
      h.dayOfWeek < 0 || h.dayOfWeek > 6 || !Number.isInteger(h.dayOfWeek)
    ) {
      return apiResponse.error(res, `hours[${i}].dayOfWeek must be an integer 0-6.`, 400);
    }
    if (parseTimeToMinutes(h.openTime) === null || parseTimeToMinutes(h.closeTime) === null) {
      return apiResponse.error(res, `hours[${i}] openTime/closeTime must be "HH:MM".`, 400);
    }
  }

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  await prisma.$transaction([
    prisma.vendorBusinessHours.deleteMany({ where: { vendorId: vendor.id } }),
    ...(hours.length
      ? [prisma.vendorBusinessHours.createMany({
          data: hours.map(h => ({
            vendorId: vendor.id,
            dayOfWeek: h.dayOfWeek,
            openTime: h.openTime,
            closeTime: h.closeTime,
          })),
        })]
      : []),
  ]);

  const availability = await refreshVendorIsOpen(vendor.id);
  const saved = await prisma.vendorBusinessHours.findMany({
    where: { vendorId: vendor.id },
    select: { id: true, dayOfWeek: true, openTime: true, closeTime: true },
    orderBy: [{ dayOfWeek: 'asc' }, { openTime: 'asc' }],
  });
  return apiResponse.success(res, 'Business hours updated.', { businessHours: saved, availability });
});

// GET /vendors/me/temporary-closures — active + upcoming closures.
export const listTemporaryClosures = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  const closures = await prisma.vendorTemporaryClosure.findMany({
    where: { vendorId: vendor.id, OR: [{ endAt: null }, { endAt: { gt: new Date() } }] },
    select: { id: true, startAt: true, endAt: true, reason: true },
    orderBy: { startAt: 'asc' },
  });
  return apiResponse.success(res, 'Temporary closures fetched.', closures);
});

// POST /vendors/me/temporary-closures — start a temporary closure.
// Body: { startAt?, endAt?, reason? }. endAt null = closed until reopened.
export const createTemporaryClosure = catchAsync(async (req: AuthRequest, res: Response) => {
  const { startAt, endAt, reason } = req.body as {
    startAt?: string; endAt?: string; reason?: string;
  };

  const start = startAt ? new Date(startAt) : new Date();
  if (Number.isNaN(start.getTime())) return apiResponse.error(res, 'Invalid startAt.', 400);
  let end: Date | null = null;
  if (endAt !== undefined && endAt !== null) {
    end = new Date(endAt);
    if (Number.isNaN(end.getTime())) return apiResponse.error(res, 'Invalid endAt.', 400);
    if (end.getTime() <= start.getTime()) {
      return apiResponse.error(res, 'endAt must be after startAt.', 400);
    }
  }
  if (reason !== undefined && typeof reason !== 'string') {
    return apiResponse.error(res, 'reason must be a string.', 400);
  }

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const closure = await prisma.vendorTemporaryClosure.create({
    data: { vendorId: vendor.id, startAt: start, endAt: end, reason: reason?.trim() || null },
    select: { id: true, startAt: true, endAt: true, reason: true },
  });
  const availability = await refreshVendorIsOpen(vendor.id);
  return apiResponse.success(res, 'Temporary closure created.', { closure, availability }, 201);
});

// DELETE /vendors/me/temporary-closures/:id — cancel a closure early.
export const deleteTemporaryClosure = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const { count } = await prisma.vendorTemporaryClosure.deleteMany({
    where: { id: req.params.id, vendorId: vendor.id },
  });
  if (count === 0) return apiResponse.error(res, 'Closure not found.', 404);

  const availability = await refreshVendorIsOpen(vendor.id);
  return apiResponse.success(res, 'Temporary closure removed.', { availability });
});

export const getVendorDashboardStats = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, rating: true, isOpen: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const [todayOrders, pendingOrders, todayRevenue] = await Promise.all([
    prisma.order.count({ where: { vendorId: vendor.id, ...vendorVisibleOrders, createdAt: { gte: today, lt: tomorrow } } }),
    prisma.order.count({ where: { vendorId: vendor.id, ...vendorVisibleOrders, status: OrderStatus.PENDING } }),
    prisma.order.aggregate({
      where: { vendorId: vendor.id, createdAt: { gte: today, lt: tomorrow }, paymentStatus: 'PAID' },
      _sum: { subtotal: true },
    }),
  ]);

  const weeklyOrders: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - i);
    const nextDay = new Date(day);
    nextDay.setDate(nextDay.getDate() + 1);
    weeklyOrders.push(
      await prisma.order.count({ where: { vendorId: vendor.id, ...vendorVisibleOrders, createdAt: { gte: day, lt: nextDay } } }),
    );
  }

  return apiResponse.success(res, 'Stats fetched.', {
    todayOrders,
    pendingOrders,
    todayRevenue: todayRevenue._sum.subtotal ?? 0,
    rating: vendor.rating,
    weeklyOrders,
    isOpen: vendor.isOpen,
  });
});

export const getMyOrders = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, commissionTier: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const { status, page = '1', limit = '50' } = req.query as Record<string, string>;
  const pageNum  = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const where: Record<string, unknown> = { vendorId: vendor.id, ...vendorVisibleOrders };
  if (!status || status === 'ACTIVE') {
    where.status = { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] };
  } else if (status !== 'ALL') {
    where.status = status;
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: {
        customer: { include: { user: { select: { name: true, phone: true } } } },
        items: { select: { name: true, quantity: true, selections: true } },
        rider: { select: { user: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.order.count({ where }),
  ]);

  const data = orders.map(o => ({
    id: o.id,
    orderNumber: o.orderNumber,
    customer: o.customer.user.name,
    customerPhone: customerPhoneForVendor(o.status, o.customer.user.phone),
    items: o.items.map(itemLine),
    subtotal: o.subtotal,
    platformFee: o.platformFee,
    netAmount: Math.round((o.subtotal - o.platformFee) * 100) / 100,
    commissionTier: vendor.commissionTier,
    status: o.status,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    note: o.note,
    createdAt: o.createdAt,
    riderName: o.rider?.user.name ?? null,
    canConfirmPickup: o.status === OrderStatus.READY && !!o.riderId && !!o.pickupPin,
  }));

  return apiResponse.paginated(res, 'Orders fetched.', data, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

export const getMyOrderById = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, commissionTier: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const order = await prisma.order.findFirst({
    where: { id: req.params.orderId, vendorId: vendor.id, ...vendorVisibleOrders },
    include: {
      customer: { include: { user: { select: { name: true, phone: true } } } },
      items: { select: { id: true, name: true, quantity: true, price: true, selections: true } },
      rider: { select: { vehicleType: true, plateNumber: true, user: { select: { name: true } } } },
    },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  return apiResponse.success(res, 'Order fetched.', {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    customer: order.customer.user.name,
    customerPhone: customerPhoneForVendor(order.status, order.customer.user.phone),
    deliveryAddress: order.deliveryAddress,
    items: order.items.map(i => ({
      id: i.id,
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.price,
      lineTotal: i.price * i.quantity,
      selections: (i.selections as { label: string; price: number }[] | null) ?? [],
    })),
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    totalAmount: order.totalAmount,
    platformFee: order.platformFee,
    netAmount: Math.round((order.subtotal - order.platformFee) * 100) / 100,
    commissionTier: vendor.commissionTier,
    note: order.note ?? null,
    estimatedTime: order.estimatedTime ?? null,
    cancelReason: order.cancelReason ?? null,
    createdAt: order.createdAt,
    // Who is coming to collect, so staff can match the person at the counter. Never the pickup code itself.
    rider: order.rider
      ? { name: order.rider.user.name, vehicleType: order.rider.vehicleType, plateNumber: order.rider.plateNumber ?? null }
      : null,
    canConfirmPickup: order.status === OrderStatus.READY && !!order.riderId && !!order.pickupPin,
  });
});

// POST /vendors/me/orders/:orderId/handover  { pickupPin }
// The vendor enters the code shown in the assigned rider's app before handing the order over.
// A match moves the order READY → PICKED_UP. Wrong codes are capped by pinAttemptLimiter.
export const confirmPickupHandover = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({ where: actingVendorWhere(req), select: { id: true } });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const order = await prisma.order.findFirst({
    where: { id: req.params.orderId, vendorId: vendor.id, ...vendorVisibleOrders },
    select: {
      id: true, orderNumber: true, status: true, riderId: true, pickupPin: true,
      customer: { select: { userId: true } },
      rider: { select: { userId: true } },
    },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  const problem = handoverError(order, (req.body as { pickupPin?: unknown })?.pickupPin);
  if (problem) return apiResponse.error(res, problem, 400);

  try {
    const previous = await transitionOrder(prisma, {
      orderId: order.id,
      from: [OrderStatus.READY],
      to: OrderStatus.PICKED_UP,
      actor: { type: OrderActorType.VENDOR, id: req.user!.userId },
      note: 'Pickup code confirmed by vendor',
      // The code must still belong to the same rider: an admin may have reassigned meanwhile.
      where: { riderId: order.riderId, pickupPin: order.pickupPin },
      data: { pickupPin: null },
    });
    if (!previous) return apiResponse.error(res, 'This order just changed. Refresh and try again.', 409);
  } catch (err) {
    if (err instanceof OrderActionError) return apiResponse.error(res, err.message, err.status);
    throw err;
  }

  if (order.rider) {
    notifyUser(order.rider.userId, {
      role: 'RIDER',
      title: 'Pickup confirmed ✅',
      body: `The vendor handed over order #${order.orderNumber}. Head to the customer.`,
      type: 'order',
      data: { orderId: order.id },
    }).catch(() => {});
  }

  try {
    getIO().of('/orders').to(`order:${order.id}`).emit('order:status', { orderId: order.id, status: OrderStatus.PICKED_UP });
  } catch { /* socket may not be connected */ }

  return apiResponse.success(res, 'Pickup confirmed. The rider can head to the customer.', {
    orderId: order.id, status: OrderStatus.PICKED_UP,
  });
});

export const updateMyOrderStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const { orderId } = req.params;
  const { action, reason } = req.body as { action: string; reason?: string };

  // An unpaid card/transfer order isn't the vendor's yet — to them it doesn't exist, so it can
  // be neither accepted nor rejected until Paystack has confirmed the money.
  const order = await prisma.order.findFirst({
    where: { id: orderId, vendorId: vendor.id, ...vendorVisibleOrders },
    include: {
      items: { select: { menuItemId: true, quantity: true } },
      customer: { select: { userId: true } },
    },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  const validFrom: Record<string, OrderStatus[]> = {
    accept: [OrderStatus.PENDING, OrderStatus.CONFIRMED],
    ready:  [OrderStatus.PREPARING],
    reject: [OrderStatus.PENDING, OrderStatus.CONFIRMED],
  };
  const transitionTo: Record<string, OrderStatus> = {
    accept: OrderStatus.PREPARING,
    ready:  OrderStatus.READY,
    reject: OrderStatus.CANCELLED,
  };

  if (!validFrom[action]) return apiResponse.error(res, 'Invalid action.', 400);
  if (!validFrom[action].includes(order.status as OrderStatus)) {
    return apiResponse.error(res, `Cannot ${action} order with status ${order.status}.`, 400);
  }

  const actor = { type: OrderActorType.VENDOR, id: req.user!.userId };
  let wasPaid = false;
  try {
    if (action === 'reject') {
      ({ wasPaid } = await cancelOrderWithRefund({
        orderId,
        from: validFrom.reject,
        actor,
        ...(reason ? { cancelReason: reason } : {}),
        creditReason: 'VENDOR_REJECT_REFUND',
      }));
    } else {
      const previous = await transitionOrder(prisma, { orderId, from: validFrom[action], to: transitionTo[action], actor });
      if (!previous) return apiResponse.error(res, 'This order just changed status. Refresh and try again.', 409);
    }
  } catch (err) {
    if (err instanceof OrderActionError) return apiResponse.error(res, err.message, err.status);
    throw err;
  }
  const updated = { id: order.id, orderNumber: order.orderNumber, status: transitionTo[action] };

  if (action === 'reject') {
    const vendorReason = reason?.trim() ? ` Reason: ${reason.trim().slice(0, 200)}` : '';
    notifyUser(order.customer.userId, {
      role: 'CUSTOMER',
      title: 'Order declined',
      body: wasPaid
        ? `The vendor couldn't take order #${order.orderNumber}, so it's been cancelled. ₦${order.totalAmount.toLocaleString()} was added to your GoBuyMe store credit.${vendorReason}`
        : `The vendor couldn't take order #${order.orderNumber}, so it's been cancelled.${vendorReason}`,
      type: 'order',
      data: { orderId: order.id },
    }).catch(() => {});
  }

  const vendorEvent = ({ accept: 'order_accepted', reject: 'order_rejected', ready: 'order_ready' } as const)[action as 'accept' | 'reject' | 'ready'];
  void trackServerEvent(vendorEvent, req.user!.userId, 'VENDOR', {
    orderId: order.id,
    vendorId: vendor.id,
    minutesSincePlaced: Math.round((Date.now() - order.createdAt.getTime()) / 60_000),
    ...(action === 'reject' ? { wasPaid } : {}),
  });

  return apiResponse.success(res, 'Order status updated.', updated);
});

// Marks the moment a vendor actually opens an order — the escalation cron uses this to stop
// sending reminders (a vendor who's looked at the order isn't "unresponsive" anymore, even if
// they haven't accepted/rejected it yet).
export const markOrderViewed = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const order = await prisma.order.findFirst({
    where: { id: req.params.orderId, vendorId: vendor.id, ...vendorVisibleOrders },
    select: { id: true, vendorViewedAt: true },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  if (!order.vendorViewedAt) {
    await prisma.order.update({
      where: { id: order.id },
      data: { vendorViewedAt: new Date() },
    });
  }

  return apiResponse.success(res, 'Order marked as viewed.');
});

export const registerPushSubscription = catchAsync(async (req: AuthRequest, res: Response) => {
  const { endpoint, keys } = req.body as { endpoint: string; keys: { p256dh: string; auth: string } };
  // Only a real browser push service with well-formed keys: we POST to this address later.
  const problem = pushSubscriptionProblem({ endpoint, keys });
  if (problem) return apiResponse.error(res, problem, 400);

  await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { userId: req.user!.userId, p256dh: keys.p256dh, auth: keys.auth },
    create: { userId: req.user!.userId, endpoint, p256dh: keys.p256dh, auth: keys.auth },
  });

  return apiResponse.success(res, 'Push subscription registered.');
});

export const getMyEarnings = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const now        = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [thisMonth, pending, allTime] = await Promise.all([
    prisma.vendorPayout.aggregate({
      where: { vendorId: vendor.id, createdAt: { gte: monthStart } },
      _sum: { netAmount: true }, _count: true,
    }),
    prisma.vendorPayout.aggregate({
      where: { vendorId: vendor.id, payoutStatus: 'PENDING' },
      _sum: { netAmount: true },
    }),
    prisma.vendorPayout.aggregate({
      where: { vendorId: vendor.id },
      _sum: { netAmount: true }, _count: true,
    }),
  ]);

  return apiResponse.success(res, 'Earnings fetched.', {
    thisMonth:    { amount: thisMonth._sum.netAmount ?? 0, orders: thisMonth._count },
    pendingPayout: pending._sum.netAmount ?? 0,
    allTime:      { amount: allTime._sum.netAmount ?? 0, orders: allTime._count },
  });
});

// ─── Menu management ──────────────────────────────────────────────────────────

const drinkOptionSelect = { id: true, name: true, price: true, isAvailable: true };

const optionItemSelect = { id: true, name: true, extraPrice: true, isAvailable: true };
const optionGroupSelect = {
  id: true, name: true, required: true,
  items: { select: optionItemSelect },
};

const menuItemSelect = {
  id: true, name: true, description: true, price: true,
  image: true, imagePosition: true, category: true, isAvailable: true, isFeatured: true, stockQuantity: true,
  drinkOptions: { select: drinkOptionSelect, orderBy: { price: 'asc' as const } },
  optionGroups: { select: optionGroupSelect, orderBy: { createdAt: 'asc' as const } },
};

const resolveVendorId = async (req: AuthRequest): Promise<string | null> => {
  const v = await prisma.vendor.findFirst({ where: actingVendorWhere(req), select: { id: true } });
  return v?.id ?? null;
};

export const getMyMenuItems = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);

  const items = await prisma.menuItem.findMany({
    where: { vendorId },
    select: menuItemSelect,
    orderBy: [{ isFeatured: 'desc' }, { category: 'asc' }, { name: 'asc' }],
  });
  return apiResponse.success(res, 'Items fetched.', items);
});

export const createMenuItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);

  const { name, description, price, image, category, isAvailable, isFeatured, stockQuantity, optionGroups } = req.body as {
    name?: string; description?: string; price?: number; image?: string;
    category?: string; isAvailable?: boolean; isFeatured?: boolean; stockQuantity?: number;
    optionGroups?: { name?: string; required?: boolean; options?: { name?: string; extraPrice?: number }[] }[];
  };

  const imagePosition = parseImagePosition(req.body.imagePosition);
  if (imagePosition === false) return apiResponse.error(res, 'Image position must look like "50% 30%".', 400);

  { const bad = await verifyUploads([image]); if (bad) return apiResponse.error(res, bad, 400); }
  if (!name?.trim())                    return apiResponse.error(res, 'Item name is required.', 400);
  if (price === undefined || price <= 0) return apiResponse.error(res, 'Valid price is required.', 400);
  if (stockQuantity !== undefined && (!Number.isInteger(Number(stockQuantity)) || Number(stockQuantity) < 0)) {
    return apiResponse.error(res, 'Stock quantity must be 0 or more.', 400);
  }

  const item = await prisma.menuItem.create({
    data: {
      vendorId,
      name:        name.trim(),
      description: description?.trim() || null,
      price:       Number(price),
      image:       image        || null,
      imagePosition: imagePosition ?? null,
      category:    category?.trim() || null,
      isAvailable: isAvailable  ?? true,
      isFeatured:  isFeatured   ?? false,
      stockQuantity: stockQuantity !== undefined ? Number(stockQuantity) : 0,
      ...(Array.isArray(optionGroups) && {
        optionGroups: {
          create: optionGroups
            .filter((group) => group.name?.trim())
            .map((group) => ({
              name: group.name!.trim(),
              required: group.required ?? false,
              items: {
                create: (group.options ?? [])
                  .filter((option) => option.name?.trim())
                  .map((option) => ({
                    name: option.name!.trim(),
                    extraPrice: Number(option.extraPrice) || 0,
                  })),
              },
            })),
        },
      }),
    },
    select: menuItemSelect,
  });
  return apiResponse.success(res, 'Item created.', item, 201);
});

export const updateMenuItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);

  const exists = await prisma.menuItem.findFirst({
    where: { id: req.params.itemId, vendorId },
    select: { id: true, image: true },
  });
  if (!exists) return apiResponse.error(res, 'Item not found.', 404);

  const { name, description, price, image, category, isAvailable, isFeatured, stockQuantity } = req.body as {
    name?: string; description?: string | null; price?: number; image?: string | null;
    category?: string | null; isAvailable?: boolean; isFeatured?: boolean; stockQuantity?: number;
  };
  if (stockQuantity !== undefined && (!Number.isInteger(Number(stockQuantity)) || Number(stockQuantity) < 0)) {
    return apiResponse.error(res, 'Stock quantity must be 0 or more.', 400);
  }
  const imagePosition = parseImagePosition(req.body.imagePosition);
  if (imagePosition === false) return apiResponse.error(res, 'Image position must look like "50% 30%".', 400);
  { const bad = await verifyUploads([image]); if (bad) return apiResponse.error(res, bad, 400); }
  const imagePos = nextImagePosition(imagePosition, image, exists.image);

  const item = await prisma.menuItem.update({
    where: { id: req.params.itemId },
    data: {
      ...(name?.trim()             !== undefined && { name: name!.trim() }),
      ...(description              !== undefined && { description: description?.trim() || null }),
      ...(price                    !== undefined && { price: Number(price) }),
      ...(image                    !== undefined && { image: image || null }),
      ...(imagePos.set             && { imagePosition: imagePos.value }),
      ...(category                !== undefined && { category: category?.trim() || null }),
      ...(isAvailable              !== undefined && { isAvailable }),
      ...(isFeatured               !== undefined && { isFeatured }),
      ...(stockQuantity            !== undefined && { stockQuantity: Number(stockQuantity) }),
    },
    select: menuItemSelect,
  });
  return apiResponse.success(res, 'Item updated.', item);
});

export const deleteMenuItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);

  const exists = await prisma.menuItem.findFirst({
    where: { id: req.params.itemId, vendorId },
    select: { id: true },
  });
  if (!exists) return apiResponse.error(res, 'Item not found.', 404);

  const inOrders = await prisma.orderItem.count({ where: { menuItemId: req.params.itemId } });
  if (inOrders > 0) {
    return apiResponse.error(res, 'Item has existing orders. Mark it unavailable instead.', 409);
  }

  await prisma.menuItem.delete({ where: { id: req.params.itemId } });
  return apiResponse.success(res, 'Item deleted.');
});

// ─── Drink options ────────────────────────────────────────────────────────────

const ownsItem = async (vendorId: string, itemId: string) =>
  prisma.menuItem.findFirst({ where: { id: itemId, vendorId }, select: { id: true } });

export const getMenuItemDrinkOptions = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const options = await prisma.menuItemDrinkOption.findMany({
    where: { menuItemId: req.params.itemId },
    select: drinkOptionSelect,
    orderBy: { price: 'asc' },
  });
  return apiResponse.success(res, 'Drink options fetched.', options);
});

export const createMenuItemDrinkOption = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const { name, price } = req.body as { name?: string; price?: number };
  if (!name?.trim()) return apiResponse.error(res, 'Drink name is required.', 400);
  if (price === undefined || Number(price) < 0) return apiResponse.error(res, 'Valid price is required.', 400);

  const option = await prisma.menuItemDrinkOption.create({
    data: { menuItemId: req.params.itemId, name: name.trim(), price: Number(price) },
    select: drinkOptionSelect,
  });
  return apiResponse.success(res, 'Drink option created.', option, 201);
});

export const updateMenuItemDrinkOption = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const exists = await prisma.menuItemDrinkOption.findFirst({
    where: { id: req.params.optionId, menuItemId: req.params.itemId },
    select: { id: true },
  });
  if (!exists) return apiResponse.error(res, 'Drink option not found.', 404);

  const { name, price, isAvailable } = req.body as { name?: string; price?: number; isAvailable?: boolean };
  const option = await prisma.menuItemDrinkOption.update({
    where: { id: req.params.optionId },
    data: {
      ...(name?.trim()      && { name: name.trim() }),
      ...(price !== undefined && { price: Number(price) }),
      ...(isAvailable !== undefined && { isAvailable }),
    },
    select: drinkOptionSelect,
  });
  return apiResponse.success(res, 'Drink option updated.', option);
});

export const deleteMenuItemDrinkOption = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const exists = await prisma.menuItemDrinkOption.findFirst({
    where: { id: req.params.optionId, menuItemId: req.params.itemId },
    select: { id: true },
  });
  if (!exists) return apiResponse.error(res, 'Drink option not found.', 404);

  await prisma.menuItemDrinkOption.delete({ where: { id: req.params.optionId } });
  return apiResponse.success(res, 'Drink option deleted.');
});

// ─── Option groups ─────────────────────────────────────────────────────────────

export const getMenuItemOptionGroups = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const groups = await prisma.menuItemOptionGroup.findMany({
    where: { menuItemId: req.params.itemId },
    select: optionGroupSelect,
    orderBy: { createdAt: 'asc' },
  });
  return apiResponse.success(res, 'Option groups fetched.', groups);
});

export const createMenuItemOptionGroup = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const { name, required } = req.body as { name?: string; required?: boolean };
  if (!name?.trim()) return apiResponse.error(res, 'Group name is required.', 400);

  const group = await prisma.menuItemOptionGroup.create({
    data: { menuItemId: req.params.itemId, name: name.trim(), required: required ?? false },
    select: optionGroupSelect,
  });
  return apiResponse.success(res, 'Option group created.', group, 201);
});

export const deleteMenuItemOptionGroup = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const exists = await prisma.menuItemOptionGroup.findFirst({
    where: { id: req.params.groupId, menuItemId: req.params.itemId },
    select: { id: true },
  });
  if (!exists) return apiResponse.error(res, 'Option group not found.', 404);

  await prisma.menuItemOptionGroup.delete({ where: { id: req.params.groupId } });
  return apiResponse.success(res, 'Option group deleted.');
});

export const createMenuItemOptionItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const group = await prisma.menuItemOptionGroup.findFirst({
    where: { id: req.params.groupId, menuItemId: req.params.itemId },
    select: { id: true },
  });
  if (!group) return apiResponse.error(res, 'Option group not found.', 404);

  const { name, extraPrice } = req.body as { name?: string; extraPrice?: number };
  if (!name?.trim()) return apiResponse.error(res, 'Option name is required.', 400);

  const item = await prisma.menuItemOptionItem.create({
    data: { optionGroupId: req.params.groupId, name: name.trim(), extraPrice: Number(extraPrice) || 0 },
    select: optionItemSelect,
  });
  return apiResponse.success(res, 'Option item created.', item, 201);
});

export const updateMenuItemOptionItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const exists = await prisma.menuItemOptionItem.findFirst({
    where: { id: req.params.optItemId, optionGroupId: req.params.groupId },
    select: { id: true },
  });
  if (!exists) return apiResponse.error(res, 'Option item not found.', 404);

  const { isAvailable } = req.body as { isAvailable?: boolean };
  const updated = await prisma.menuItemOptionItem.update({
    where: { id: req.params.optItemId },
    data: { ...(isAvailable !== undefined && { isAvailable }) },
    select: optionItemSelect,
  });
  return apiResponse.success(res, 'Option item updated.', updated);
});

export const deleteMenuItemOptionItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendorId = await resolveVendorId(req);
  if (!vendorId) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!await ownsItem(vendorId, req.params.itemId)) return apiResponse.error(res, 'Item not found.', 404);

  const exists = await prisma.menuItemOptionItem.findFirst({
    where: { id: req.params.optItemId, optionGroupId: req.params.groupId },
    select: { id: true },
  });
  if (!exists) return apiResponse.error(res, 'Option item not found.', 404);

  await prisma.menuItemOptionItem.delete({ where: { id: req.params.optItemId } });
  return apiResponse.success(res, 'Option item deleted.');
});

// GET /vendors/me/payout-account
export const getPayoutAccount = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, payoutAccount: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  if (!vendor.payoutAccount) {
    return apiResponse.success(res, 'No payout account registered.', null);
  }

  return apiResponse.success(res, 'Payout account fetched.', {
    id: vendor.payoutAccount.id,
    bankName: vendor.payoutAccount.bankName,
    accountNumber: `****${vendor.payoutAccount.accountNumber.slice(-4)}`,
    accountName: vendor.payoutAccount.accountName,
    isRegistered: !!vendor.payoutAccount.paystackRecipientCode,
  });
});

// PATCH /vendors/me/tier
const TIER_COOLDOWN_DAYS = 14;

export const switchMyTier = catchAsync(async (req: AuthRequest, res: Response) => {
  const { tier } = req.body;

  if (!Object.values(CommissionTier).includes(tier)) {
    return apiResponse.error(res, 'Invalid tier. Must be TIER_1 or TIER_2.', 400);
  }

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, commissionTier: true, tierChangedAt: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  if (vendor.commissionTier === tier) {
    return apiResponse.error(res, `You are already on ${tier}.`, 400);
  }

  if (vendor.tierChangedAt) {
    const daysSince = (Date.now() - vendor.tierChangedAt.getTime()) / 86_400_000;
    if (daysSince < TIER_COOLDOWN_DAYS) {
      const daysLeft = Math.ceil(TIER_COOLDOWN_DAYS - daysSince);
      return apiResponse.error(
        res,
        `Tier can only be changed every ${TIER_COOLDOWN_DAYS} days. ${daysLeft} day(s) remaining.`,
        400,
      );
    }
  }

  const previousTier = vendor.commissionTier;

  const [updated] = await prisma.$transaction([
    prisma.vendor.update({
      where: { id: vendor.id },
      data: { commissionTier: tier as CommissionTier, tierChangedAt: new Date() },
      select: { id: true, commissionTier: true, tierChangedAt: true },
    }),
    prisma.vendorPlanChange.create({
      data: {
        vendorId: vendor.id,
        fromTier: previousTier,
        toTier: tier as CommissionTier,
        initiatedBy: 'VENDOR',
        actorUserId: req.user!.userId,
      },
    }),
    // Deactivate all promotions when downgrading to TIER_1
    ...(tier === CommissionTier.TIER_1
      ? [prisma.vendorPromotion.updateMany({
          where: { OR: [{ vendorId: vendor.id }, { vendor: { parentVendorId: vendor.id } }], isActive: true },
          data: { isActive: false },
        })]
      : []),
    prisma.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'VENDOR_TIER_SELF_SWITCH',
        entity: 'Vendor',
        entityId: vendor.id,
        meta: { from: previousTier, to: tier },
      },
    }),
  ]);
  await syncBranchesWithParent(vendor.id, { commissionTier: tier as CommissionTier });

  return apiResponse.success(res, 'Commission tier updated.', updated);
});

// POST /vendors/me/payout-account
export const savePayoutAccount = catchAsync(async (req: AuthRequest, res: Response) => {
  const { bankName, bankCode, accountNumber, accountName } = req.body;
  if (!bankName || !bankCode || !accountNumber || !accountName) {
    return apiResponse.error(res, 'bankName, bankCode, accountNumber and accountName are required.', 400);
  }

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, businessName: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const { createTransferRecipient } = await import('../services/paystack.service');
  const recipientCode = await createTransferRecipient(vendor.businessName, accountNumber, bankCode);

  const account = await prisma.payoutAccount.upsert({
    where: { vendorId: vendor.id },
    create: {
      vendorId: vendor.id,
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

  // Branches are paid into the main business's account, so send theirs too.
  const locations = await prisma.vendor.findMany({ where: { OR: [{ id: vendor.id }, { parentVendorId: vendor.id }] }, select: { id: true } });
  for (const l of locations) payWaitingInstantly(`v_${l.id}`);
  return apiResponse.success(res, 'Payout account saved.', {
    id: account.id,
    bankName: account.bankName,
    accountNumber: `****${account.accountNumber.slice(-4)}`,
    accountName: account.accountName,
    isRegistered: true,
  });
});

// ── Vendor Documents ──────────────────────────────────────────────────────────

// NIN and BVN are deliberately not collected from vendors (NDPA data minimisation):
// a raw national identifier is not needed to list a business. Identity assurance
// for vendors, if required later, goes through a NIMC verification partner that
// returns a result rather than us storing the number.
const VALID_DOC_TYPES = ['DRIVERS_LICENSE', 'PASSPORT'] as const;

// GET /vendors/me/document
export const getMyDocument = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const doc = await prisma.vendorDocument.findUnique({ where: { vendorId: vendor.id } });
  return apiResponse.success(res, 'OK', doc ? { ...(await signKycFields(doc, KYC_IMAGE_FIELDS.vendorDocument)), number: readId(doc.number) } : doc);
});

// POST /vendors/me/document
export const submitDocument = catchAsync(async (req: AuthRequest, res: Response) => {
  const { type, number, imageUrl, imageUrlBack, selfieUrl } = req.body;

  if (!VALID_DOC_TYPES.includes(type)) {
    return apiResponse.error(res, 'Invalid document type. Must be DRIVERS_LICENSE or PASSPORT.', 400);
  }
  if (!number?.trim()) return apiResponse.error(res, 'Document number is required.', 400);
  if (!imageUrl?.trim()) return apiResponse.error(res, 'Document image URL is required.', 400);

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const uid = req.user!.userId;
  const imgFront = canonicalKycUrl(imageUrl, uid);
  const imgBack = canonicalKycUrl(imageUrlBack, uid);
  const selfie = canonicalKycUrl(selfieUrl, uid);
  if (!imgFront || (imageUrlBack && !imgBack) || (selfieUrl && !selfie)) {
    return apiResponse.error(res, 'One of the photos was not uploaded correctly. Please upload it again.', 400);
  }

  { const bad = await verifyUploads([imgFront, imgBack, selfie]); if (bad) return apiResponse.error(res, bad, 400); }
  const doc = await prisma.vendorDocument.upsert({
    where: { vendorId: vendor.id },
    create: {
      vendorId: vendor.id,
      type,
      number: encryptId(number),
      imageUrl: imgFront,
      imageUrlBack: imgBack || null,
      selfieUrl: selfie || null,
    },
    update: {
      type,
      number: encryptId(number),
      imageUrl: imgFront,
      imageUrlBack: imgBack || null,
      selfieUrl: selfie || null,
      status: 'PENDING',
      reviewNote: null,
    },
  });

  // The ID is optional (it only earns the ID-verified badge), so uploading one
  // must not pull a live store off the app, or lift an admin suspension.
  await prisma.vendor.updateMany({
    where: { id: vendor.id, approvalStatus: { notIn: ['APPROVED', 'SUSPENDED'] } },
    data: { approvalStatus: 'PENDING' },
  });

  void recordOnboardingEvent(req.user!.userId, 'VENDOR', 'DOCUMENTS_SUBMITTED');

  return apiResponse.success(res, 'Document submitted for review.', {
    id: doc.id, type: doc.type, status: doc.status,
  });
});

// ── Vendor Promotions ─────────────────────────────────────────────────────────

// GET /vendors/me/promotions
export const getMyPromotions = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const promos = await prisma.vendorPromotion.findMany({
    where: { vendorId: vendor.id },
    orderBy: { createdAt: 'desc' },
  });
  return apiResponse.success(res, 'OK', promos);
});

// POST /vendors/me/promotions
export const createPromotion = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, commissionTier: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  if (vendor.commissionTier !== CommissionTier.TIER_2) {
    return apiResponse.error(res, 'Promotions require the Growth Plan (Tier 2).', 403);
  }

  const { title, imageUrl, code } = req.body;
  if (!title || !imageUrl) {
    return apiResponse.error(res, 'title and imageUrl are required.', 400);
  }
  { const bad = await verifyUploads([imageUrl]); if (bad) return apiResponse.error(res, bad, 400); }

  const imagePosition = parseImagePosition(req.body.imagePosition);
  if (imagePosition === false) return apiResponse.error(res, 'Image position must look like "50% 30%".', 400);

  const promo = await prisma.vendorPromotion.create({
    data: { vendorId: vendor.id, title, imageUrl, imagePosition: imagePosition ?? null, code: code || null, isActive: false, approvalStatus: PromotionStatus.PENDING },
  });
  return apiResponse.success(res, 'Promotion submitted for review. It goes live once an admin approves it.', promo, 201);
});

// PATCH /vendors/me/promotions/:id
// Edit a card. Any change to what customers would see (title, image, code), and any edit of a
// rejected card, sends it back to review and takes it off the carousel until an admin approves it.
export const updatePromotion = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, commissionTier: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  if (vendor.commissionTier !== CommissionTier.TIER_2) {
    return apiResponse.error(res, 'Promotions require the Growth Plan (Tier 2).', 403);
  }

  const promo = await prisma.vendorPromotion.findFirst({ where: { id: req.params.id, vendorId: vendor.id } });
  if (!promo) return apiResponse.error(res, 'Promotion not found.', 404);

  const data: Prisma.VendorPromotionUpdateInput = {};
  let material = false;

  if (req.body.title !== undefined) {
    const title = String(req.body.title).trim();
    if (!title) return apiResponse.error(res, 'title cannot be empty.', 400);
    if (title !== promo.title) { data.title = title; material = true; }
  }
  if (req.body.imageUrl !== undefined) {
    const imageUrl = String(req.body.imageUrl).trim();
    if (!imageUrl) return apiResponse.error(res, 'imageUrl cannot be empty.', 400);
    { const bad = await verifyUploads([imageUrl]); if (bad) return apiResponse.error(res, bad, 400); }
    if (imageUrl !== promo.imageUrl) { data.imageUrl = imageUrl; material = true; }
  }
  if (req.body.code !== undefined) {
    const code = String(req.body.code || '').trim().toUpperCase() || null;
    if (code !== promo.code) { data.code = code; material = true; }
  }
  if (req.body.imagePosition !== undefined) {
    const imagePosition = parseImagePosition(req.body.imagePosition);
    if (imagePosition === false) return apiResponse.error(res, 'Image position must look like "50% 30%".', 400);
    data.imagePosition = imagePosition ?? null;
  }

  const resubmit = promo.approvalStatus === PromotionStatus.REJECTED;
  if (material || resubmit) {
    data.approvalStatus = PromotionStatus.PENDING;
    data.isActive = false;
    data.rejectionReason = null;
    data.reviewedAt = null;
    data.reviewedById = null;
  }

  const updated = await prisma.vendorPromotion.update({ where: { id: promo.id }, data });
  const message = material || resubmit
    ? 'Promotion sent for review. It goes live once an admin approves it.'
    : 'Promotion updated.';
  return apiResponse.success(res, message, updated);
});

// PATCH /vendors/me/promotions/:id/position
export const updatePromotionPosition = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const imagePosition = parseImagePosition(req.body.imagePosition);
  if (imagePosition === false) return apiResponse.error(res, 'Image position must look like "50% 30%".', 400);
  if (imagePosition === undefined) return apiResponse.error(res, 'imagePosition is required.', 400);

  const promo = await prisma.vendorPromotion.findFirst({
    where: { id: req.params.id, vendorId: vendor.id },
    select: { id: true },
  });
  if (!promo) return apiResponse.error(res, 'Promotion not found.', 404);

  const updated = await prisma.vendorPromotion.update({
    where: { id: promo.id },
    data: { imagePosition },
  });
  return apiResponse.success(res, 'Promotion position updated.', updated);
});

// PATCH /vendors/me/promotions/:id/toggle
export const togglePromotion = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true, commissionTier: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  if (vendor.commissionTier !== CommissionTier.TIER_2) {
    return apiResponse.error(res, 'Promotions require the Growth Plan (Tier 2).', 403);
  }

  const promo = await prisma.vendorPromotion.findFirst({
    where: { id: req.params.id, vendorId: vendor.id },
  });
  if (!promo) return apiResponse.error(res, 'Promotion not found.', 404);

  if (!promo.isActive && promo.approvalStatus !== PromotionStatus.APPROVED) {
    return apiResponse.error(
      res,
      promo.approvalStatus === PromotionStatus.REJECTED
        ? 'This promotion was rejected. Edit it and resubmit for review.'
        : 'This promotion is awaiting admin approval.',
      409,
    );
  }

  // Activating: deactivate any currently active promo first (only one active at a time)
  if (!promo.isActive) {
    await prisma.vendorPromotion.updateMany({
      where: { vendorId: vendor.id, isActive: true },
      data: { isActive: false },
    });
  }

  const updated = await prisma.vendorPromotion.update({
    where: { id: promo.id },
    data: { isActive: !promo.isActive },
  });
  return apiResponse.success(res, 'Promotion updated.', updated);
});

// DELETE /vendors/me/promotions/:id
export const deletePromotion = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const promo = await prisma.vendorPromotion.findFirst({
    where: { id: req.params.id, vendorId: vendor.id },
  });
  if (!promo) return apiResponse.error(res, 'Promotion not found.', 404);

  await prisma.vendorPromotion.delete({ where: { id: promo.id } });
  return apiResponse.success(res, 'Promotion deleted.');
});

// ── Business Verification (Level 2) ──────────────────────────────────────────

// GET /vendors/me/business-verification
export const getMyBusinessVerification = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const biz = await prisma.vendorBusinessVerification.findUnique({ where: { vendorId: vendor.id } });
  return apiResponse.success(res, 'OK', biz ? await signKycFields(biz, KYC_IMAGE_FIELDS.vendorBusiness) : biz);
});

// POST /vendors/me/business-verification
export const submitBusinessVerification = catchAsync(async (req: AuthRequest, res: Response) => {
  const { cacNumber, cacImageUrl, tin } = req.body;

  if (!cacNumber?.trim() && !cacImageUrl?.trim()) {
    return apiResponse.error(res, 'At least cacNumber or cacImageUrl is required.', 400);
  }

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const cacImg = canonicalKycUrl(cacImageUrl, req.user!.userId);
  if (cacImageUrl && !cacImg) {
    return apiResponse.error(res, 'The certificate photo was not uploaded correctly. Please upload it again.', 400);
  }

  { const bad = await verifyUploads([cacImg]); if (bad) return apiResponse.error(res, bad, 400); }
  const biz = await prisma.vendorBusinessVerification.upsert({
    where: { vendorId: vendor.id },
    create: {
      vendorId: vendor.id,
      cacNumber: cacNumber?.trim() || null,
      cacImageUrl: cacImg || null,
      tin: tin?.trim() || null,
    },
    update: {
      cacNumber: cacNumber?.trim() || null,
      cacImageUrl: cacImg || null,
      tin: tin?.trim() || null,
      status: 'PENDING',
      reviewNote: null,
    },
  });

  await prisma.vendor.update({ where: { id: vendor.id }, data: { approvalStatus: 'PENDING' } });

  return apiResponse.success(res, 'Business verification submitted for review.', {
    id: biz.id, status: biz.status,
  });
});

// ── Vendor Licenses (Level 3) ─────────────────────────────────────────────────

const VALID_LICENSE_TYPES = Object.values(LicenseType);

// GET /vendors/me/licenses
export const getMyLicenses = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const licenses = await prisma.vendorLicense.findMany({
    where: { vendorId: vendor.id },
    orderBy: { createdAt: 'desc' },
  });
  return apiResponse.success(res, 'OK', await Promise.all(licenses.map((l) => signKycFields(l, KYC_IMAGE_FIELDS.vendorLicense))));
});

// POST /vendors/me/licenses
export const submitLicense = catchAsync(async (req: AuthRequest, res: Response) => {
  const { type, licenseNumber, imageUrl, expiresAt } = req.body;

  if (!VALID_LICENSE_TYPES.includes(type)) {
    return apiResponse.error(res, `Invalid license type. Must be one of: ${VALID_LICENSE_TYPES.join(', ')}.`, 400);
  }
  if (!licenseNumber?.trim()) return apiResponse.error(res, 'License number is required.', 400);
  if (!imageUrl?.trim()) return apiResponse.error(res, 'License image URL is required.', 400);

  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const licenseImg = canonicalKycUrl(imageUrl, req.user!.userId);
  if (!licenseImg) return apiResponse.error(res, 'The licence photo was not uploaded correctly. Please upload it again.', 400);

  { const bad = await verifyUploads([licenseImg]); if (bad) return apiResponse.error(res, bad, 400); }
  const license = await prisma.vendorLicense.create({
    data: {
      vendorId: vendor.id,
      type,
      licenseNumber: licenseNumber.trim(),
      imageUrl: licenseImg,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    },
  });

  await prisma.vendor.update({ where: { id: vendor.id }, data: { approvalStatus: 'PENDING' } });

  return apiResponse.success(res, 'License submitted for review.', {
    id: license.id, type: license.type, status: license.status,
  }, 201);
});

// DELETE /vendors/me/licenses/:id
export const deleteLicense = catchAsync(async (req: AuthRequest, res: Response) => {
  const vendor = await prisma.vendor.findFirst({
    where: actingVendorWhere(req),
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const license = await prisma.vendorLicense.findFirst({
    where: { id: req.params.id, vendorId: vendor.id },
  });
  if (!license) return apiResponse.error(res, 'License not found.', 404);

  await prisma.vendorLicense.delete({ where: { id: license.id } });
  await updateVendorBadge(vendor.id);

  return apiResponse.success(res, 'License deleted.');
});

// GET /vendors/search  (public — unified search: vendors and/or menu items)
export const unifiedSearch = catchAsync(async (req: Request, res: Response) => {
  const { q, type = 'all', city, state, category } = req.query as Record<string, string>;

  if (!q?.trim()) return apiResponse.error(res, 'q query parameter is required.', 400);

  const searchTerm = q.trim();
  const searchType = ['vendors', 'menu_items', 'all'].includes(type) ? type : 'all';

  const vendorFilter: Prisma.VendorWhereInput = { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) };
  if (city) vendorFilter.city = city;
  if (state) vendorFilter.AND = [vendorStateFilter(state)];
  if (category && category !== 'ALL') vendorFilter.category = category as VendorCategory;

  const [vendors, menuItems] = await Promise.all([
    searchType !== 'menu_items'
      ? prisma.vendor.findMany({
          where: {
            ...vendorFilter,
            OR: [
              { businessName: { contains: searchTerm, mode: 'insensitive' } },
              { menuItems: { some: { OR: [{ name: { contains: searchTerm, mode: 'insensitive' } }, { description: { contains: searchTerm, mode: 'insensitive' } }], isAvailable: true } } },
            ],
          },
          select: { ...vendorSelect, user: { select: { isPhoneVerified: true } } },
          orderBy: [
            { isOpen: 'desc' },
            { displayOrder: 'desc' },
            { isFeatured: 'desc' },
            { verificationBadge: 'desc' },
            { rating: 'desc' },
            { totalRatings: 'desc' },
          ],
          take: 30,
        }).then((rows) => rows.map(({ user, ...v }) => ({ ...v, phoneVerified: user.isPhoneVerified })))
      : Promise.resolve([]),

    searchType !== 'vendors'
      ? prisma.menuItem.findMany({
          where: {
            OR: [
              { name: { contains: searchTerm, mode: 'insensitive' } },
              { description: { contains: searchTerm, mode: 'insensitive' } },
            ],
            isAvailable: true,
            stockQuantity: { gt: 0 },
            vendor: vendorFilter,
          },
          select: {
            id: true, name: true, description: true, price: true, image: true, imagePosition: true, category: true,
            vendor: { select: { id: true, businessName: true, logo: true, logoPosition: true, city: true, isOpen: true } },
          },
          orderBy: { name: 'asc' },
          take: 60,
        })
      : Promise.resolve([]),
  ]);

  if (vendors.length === 0 && menuItems.length === 0) {
    recordSearchMiss({ term: searchTerm, state, category, searchType, userId: viewer(req)?.userId });
  }
  return apiResponse.success(res, 'Search results fetched.', { vendors, menuItems });
});

// GET /vendors/menu-items/search  (public — searches menu items across approved vendors)
export const searchMenuItems = catchAsync(async (req: Request, res: Response) => {
  const { search, city, state, category } = req.query as Record<string, string>;

  if (!search?.trim()) return apiResponse.error(res, 'search query is required.', 400);

  const vendorWhere: Prisma.VendorWhereInput = { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) };
  if (city) vendorWhere.city = city;
  if (state) vendorWhere.AND = [vendorStateFilter(state)];
  if (category && category !== 'ALL') vendorWhere.category = category as VendorCategory;

  const items = await prisma.menuItem.findMany({
    where: {
      OR: [
        { name: { contains: search.trim(), mode: 'insensitive' } },
        { description: { contains: search.trim(), mode: 'insensitive' } },
      ],
      isAvailable: true,
      stockQuantity: { gt: 0 },
      vendor: vendorWhere,
    },
    select: {
      id: true,
      name: true,
      description: true,
      price: true,
      image: true,
      imagePosition: true,
      category: true,
      vendor: {
        select: {
          id: true,
          businessName: true,
          logo: true, logoPosition: true,
          city: true,
          isOpen: true,
        },
      },
    },
    orderBy: { name: 'asc' },
    take: 60,
  });

  if (items.length === 0) {
    recordSearchMiss({ term: search, state, category, searchType: 'menu_items', userId: viewer(req)?.userId });
  }
  return apiResponse.success(res, 'Items fetched.', items);
});

// GET /vendors/menu-items/:id  (public — single menu item detail with vendor info)
export const getMenuItemById = catchAsync(async (req: Request, res: Response) => {
  const item = await prisma.menuItem.findFirst({
    where: { id: req.params.id, vendor: { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) } },
    select: {
      id: true, name: true, description: true, price: true, image: true, imagePosition: true,
      category: true, isAvailable: true, stockQuantity: true, isFeatured: true,
      drinkOptions: {
        where: { isAvailable: true },
        select: { id: true, name: true, price: true, isAvailable: true },
      },
      optionGroups: {
        select: {
          id: true, name: true, required: true,
          items: {
            where: { isAvailable: true },
            select: { id: true, name: true, extraPrice: true, isAvailable: true },
          },
        },
      },
      vendor: {
        select: {
          id: true, businessName: true, logo: true, logoPosition: true, coverImage: true, coverPosition: true,
          category: true, city: true, rating: true, totalRatings: true,
          isOpen: true, avgDeliveryTime: true, verificationBadge: true,
        },
      },
    },
  });
  if (!item) return apiResponse.error(res, 'Item not found.', 404);
  return apiResponse.success(res, 'Item fetched.', item);
});

// GET /vendors/menu-items/:id/similar  (public — featured vendors, same city, keyword-matched)
export const getSimilarMenuItems = catchAsync(async (req: Request, res: Response) => {
  const source = await prisma.menuItem.findFirst({
    where: { id: req.params.id, vendor: { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) } },
    select: { id: true, name: true, description: true, category: true, vendor: { select: { id: true, city: true } } },
  });
  if (!source) return apiResponse.success(res, 'Similar items fetched.', []);

  // Extract meaningful keywords: split on spaces/punctuation, drop short/common words
  const stopWords = new Set(['and', 'or', 'the', 'a', 'an', 'of', 'in', 'with', 'for', 'to', 'is', 'on', 'at', 'by', 'as']);
  const raw = `${source.name} ${source.description ?? ''} ${source.category ?? ''}`;
  const keywords = [...new Set(
    raw.toLowerCase().split(/[\s,.\-\/()]+/).filter(w => w.length >= 3 && !stopWords.has(w))
  )].slice(0, 8);

  if (!keywords.length) return apiResponse.success(res, 'Similar items fetched.', []);

  const keywordConditions: Prisma.MenuItemWhereInput[] = keywords.map(kw => ({
    OR: [
      { name:        { contains: kw, mode: 'insensitive' } },
      { description: { contains: kw, mode: 'insensitive' } },
      { category:    { contains: kw, mode: 'insensitive' } },
    ],
  }));

  const now = new Date();
  const items = await prisma.menuItem.findMany({
    where: {
      isAvailable: true,
      id: { not: source.id },
      vendor: {
        id:             { not: source.vendor.id },
        approvalStatus: ApprovalStatus.APPROVED,
        ...(await reviewVendorFilter(viewer(req))),
        city:           source.vendor.city,
        isFeatured:     true,
        featuredUntil:  { gte: now },
      },
      OR: keywordConditions,
    },
    select: {
      id: true, name: true, price: true, image: true, imagePosition: true, category: true,
      vendor: { select: { id: true, businessName: true, logo: true, logoPosition: true, city: true, isOpen: true, isFeatured: true } },
    },
    orderBy: [{ isFeatured: 'desc' }, { name: 'asc' }],
    take: 12,
  });

  return apiResponse.success(res, 'Similar items fetched.', items);
});

// GET /vendors/browse-items  (public — cross-vendor product category browse)
export const browseItems = catchAsync(async (req: Request, res: Response) => {
  const {
    vendorCategory, itemCategory, city, state,
    page = '1', limit = '20',
  } = req.query as Record<string, string>;

  const pageNum  = Math.max(1, parseInt(page));
  const limitNum = Math.min(60, parseInt(limit));

  const vendorWhere: Prisma.VendorWhereInput = { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))) };
  if (vendorCategory && vendorCategory !== 'ALL') {
    vendorWhere.category = vendorCategory as VendorCategory;
  }
  if (city) vendorWhere.city = city;
  if (state) vendorWhere.AND = [vendorStateFilter(state)];

  const itemWhere: Prisma.MenuItemWhereInput = {
    isAvailable: true,
    stockQuantity: { gt: 0 },
    vendor: vendorWhere,
  };
  if (itemCategory) {
    itemWhere.category = { equals: itemCategory, mode: 'insensitive' };
  }

  const [items, total] = await Promise.all([
    prisma.menuItem.findMany({
      where: itemWhere,
      select: {
        id: true, name: true, description: true, price: true, image: true, imagePosition: true, category: true,
        vendor: { select: { id: true, businessName: true, logo: true, logoPosition: true, city: true, isOpen: true } },
      },
      orderBy: [{ isFeatured: 'desc' }, { name: 'asc' }],
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.menuItem.count({ where: itemWhere }),
  ]);

  return apiResponse.paginated(res, 'Items fetched.', items, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// GET /vendors/active-promotions  (public — feeds the customer homescreen carousel and deals page)
export const getActiveVendorPromotions = catchAsync(async (req: Request, res: Response) => {
  const { city, state, limit = '50' } = req.query as Record<string, string>;

  // Only cards an admin approved, from vendors that are themselves approved. The city filter is optional.
  const where: Prisma.VendorPromotionWhereInput = {
    isActive: true,
    approvalStatus: PromotionStatus.APPROVED,
    vendor: { approvalStatus: ApprovalStatus.APPROVED, ...(await reviewVendorFilter(viewer(req))), ...(city ? { city: { equals: city, mode: 'insensitive' } } : {}), ...(state ? { AND: [vendorStateFilter(state)] } : {}) },
  };

  const promos = await prisma.vendorPromotion.findMany({
    where,
    select: {
      id: true, title: true, imageUrl: true, imagePosition: true, code: true,
      vendor: {
        select: {
          id: true, businessName: true, logo: true, logoPosition: true, coverImage: true, coverPosition: true,
          category: true, city: true, rating: true, isOpen: true,
          verificationBadge: true,
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: Math.min(100, parseInt(limit) || 50),
  });
  return apiResponse.success(res, 'OK', promos);
});
