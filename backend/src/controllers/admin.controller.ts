import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import prisma from '../config/db';
import { signupOrigin } from '../services/signupOrigin';
import { apiResponse } from '../utils/apiResponse';
import { verifyUploads } from '../services/uploadVerification.service';
import { encryptId, readId, maskId } from '../utils/crypto';
import { canonicalKycUrl, signKycFields, deleteStoredImages, KYC_IMAGE_FIELDS } from '../services/kycStorage.service';
import { eraseAccountData, hashForAudit, lastFour } from '../services/accountErasure.service';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { holdsOtherLiveRole, REAL_CUSTOMER, OTHER_ROLES_SELECT, summarizeOtherRoles } from '../services/roles.service';
import { ApprovalStatus, CommissionTier, DocumentStatus, DocumentType, LicenseStatus, OrderStatus, PaymentStatus, PayoutStatus, Prisma, Role, VendorCategory } from '@prisma/client';
import { updateVendorBadge } from './vendor.controller';
import { notifyUser } from '../services/notification.service';
import { sendVendorApprovalEmail, sendRiderApprovalEmail } from '../services/email.service';
import { generateReferralCode } from '../utils/generateToken';
import { getPlatformSettings, updatePlatformSettings, normalizeWhatsappNumber, PlatformSettingsPatch } from '../services/settings.service';
import { RELEASE_NOTES_MAX_LENGTH, VERSION_PATTERN, compareVersions, parseReleaseNotes } from '../services/appVersion.service';
import { forwardGeocodeVendorAddress } from '../services/geocoding.service';
import { recordOnboardingEvent } from '../services/onboarding.service';
import { linkLeadForUser } from '../services/crm/lead.service';
import { recordError } from '../utils/recordError';
import { deletedVendorName } from '../utils/deletedVendorName';
import { activeHandoverCodes } from '../services/pickupPin';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { getVendorVocabulary } from '../config/vendorTerminology';
import { syncBranchesWithParent } from '../services/branch.service';

const LOG_DIR = path.join(__dirname, '../../logs');

// GET /admin/dashboard
export const getDashboardStats = catchAsync(async (_req: Request, res: Response) => {
  const [
    totalOrders,
    revenueAgg,
    activeVendors,
    onlineRiders,
    pendingVendors,
    recentOrders,
  ] = await Promise.all([
    prisma.order.count(),
    prisma.order.aggregate({
      _sum: { totalAmount: true },
      where: { paymentStatus: PaymentStatus.PAID },
    }),
    prisma.vendor.count({ where: { approvalStatus: ApprovalStatus.APPROVED } }),
    prisma.rider.count({ where: { isOnline: true } }),
    prisma.vendor.findMany({
      where: { approvalStatus: ApprovalStatus.PENDING },
      select: { id: true, businessName: true, category: true, city: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    prisma.order.findMany({
      take: 5,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, orderNumber: true, status: true, totalAmount: true, createdAt: true,
        customer: { select: { user: { select: { name: true } } } },
        vendor: { select: { businessName: true } },
        rider: { select: { user: { select: { name: true } } } },
      },
    }),
  ]);

  return apiResponse.success(res, 'Dashboard stats fetched.', {
    totalRevenue: revenueAgg._sum.totalAmount ?? 0,
    totalOrders,
    activeVendors,
    onlineRiders,
    pendingVendors,
    recentOrders: recentOrders.map(o => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      totalAmount: o.totalAmount,
      createdAt: o.createdAt,
      customerName: o.customer.user.name,
      vendorName: o.vendor.businessName,
      riderName: o.rider?.user.name ?? null,
    })),
  });
});

// GET /admin/settings
export const getAdminSettings = catchAsync(async (_req: Request, res: Response) => {
  const settings = await getPlatformSettings();
  return apiResponse.success(res, 'Settings fetched.', settings);
});

// PATCH /admin/settings
export const updateAdminSettings = catchAsync(async (req: AuthRequest, res: Response) => {
  const body = req.body as Record<string, unknown>;
  const patch: PlatformSettingsPatch = {};

  // Every setting is independent and optional: absent, empty, or null values leave the saved value unchanged.
  const platformName = String(body.platformName ?? '').trim();
  if (platformName) patch.platformName = platformName;

  const supportEmail = String(body.supportEmail ?? '').trim().toLowerCase();
  if (supportEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
      return apiResponse.error(res, 'Support email must be a valid email address.', 400);
    }
    patch.supportEmail = supportEmail;
  }

  if (typeof body.supportWhatsapp === 'string' && body.supportWhatsapp.trim()) {
    const number = normalizeWhatsappNumber(body.supportWhatsapp);
    if (!number) {
      return apiResponse.error(res, 'WhatsApp number must be a valid phone number, e.g. 0707 890 1075 or +234 707 890 1075.', 400);
    }
    patch.supportWhatsapp = number;
  }

  type NumericSettingKey =
    | 'deliveryBaseFee'
    | 'deliveryPerKmRate'
    | 'deliveryMaxFee'
    | 'maxDeliveryRadiusKm'
    | 'cancellationWindowMinutes'
    | 'customerCancellationWindowMinutes'
    | 'riderPoolWaitBoostMinutes'
    | 'tier1CommissionPercent'
    | 'tier2CommissionPercent';

  const numericFields: Array<[NumericSettingKey, string, number, number]> = [
    ['deliveryBaseFee', 'Delivery base fee', 0, 100_000],
    ['deliveryPerKmRate', 'Delivery per km rate', 0, 100_000],
    ['deliveryMaxFee', 'Delivery max fee', 0, 1_000_000],
    ['maxDeliveryRadiusKm', 'Max delivery radius', 1, 500],
    ['cancellationWindowMinutes', 'Cancellation window', 0, 240],
    ['customerCancellationWindowMinutes', 'Customer cancellation window', 0, 240],
    ['riderPoolWaitBoostMinutes', 'Job pool wait boost', 0, 240],
    ['tier1CommissionPercent', 'Tier 1 commission percent', 0, 50],
    ['tier2CommissionPercent', 'Tier 2 commission percent', 0, 50],
  ];

  for (const [key, label, min, max] of numericFields) {
    if (!(key in body) || body[key] === '' || body[key] === null || body[key] === undefined) continue;
    const value = asFiniteNumber(body[key]);
    if (value === null || value < min || value > max) {
      return apiResponse.error(res, `${label} must be between ${min} and ${max}.`, 400);
    }
    if (key === 'cancellationWindowMinutes' || key === 'customerCancellationWindowMinutes' || key === 'riderPoolWaitBoostMinutes') {
      patch[key] = Math.round(value);
    } else {
      patch[key] = value;
    }
  }

  if ('maintenanceMode' in body) {
    patch.maintenanceMode = Boolean(body.maintenanceMode);
  }

  // Turn on only once riders and vendors have an app version that shows and accepts the pickup code.
  if ('requirePickupPin' in body) {
    patch.requirePickupPin = Boolean(body.requirePickupPin);
  }

  // App version gate. Below `min` the app is blocked until updated; below `latest` it only asks.
  for (const [key, label] of [['minAppVersion', 'Minimum app version'], ['latestAppVersion', 'Latest app version']] as const) {
    const raw = String(body[key] ?? '').trim();
    if (!raw) continue;
    if (!VERSION_PATTERN.test(raw)) return apiResponse.error(res, `${label} must look like 1.2.0.`, 400);
    patch[key] = raw;
  }

  const storeUrlFields = [
    ['storeUrlAndroid', 'Play Store link', false],
    ['storeUrlIos', 'App Store link', true], // empty until the iOS app is published
  ] as const;
  for (const [key, label, mayBeEmpty] of storeUrlFields) {
    if (!(key in body) || body[key] === null || body[key] === undefined) continue;
    const raw = String(body[key]).trim();
    if (!raw && !mayBeEmpty) continue;
    if (raw && !/^https:\/\/\S+$/.test(raw)) return apiResponse.error(res, `${label} must be an https link.`, 400);
    patch[key] = raw;
  }

  // What changed in the latest version, one change per line. Shown in the app's update prompt.
  if (typeof body.appReleaseNotes === 'string') {
    const notes = body.appReleaseNotes.trim();
    if (notes.length > RELEASE_NOTES_MAX_LENGTH) {
      return apiResponse.error(res, `Release notes must be ${RELEASE_NOTES_MAX_LENGTH} characters or fewer.`, 400);
    }
    patch.appReleaseNotes = notes;
  }

  if (patch.minAppVersion || patch.latestAppVersion) {
    const current = await getPlatformSettings();
    const min = patch.minAppVersion ?? current.minAppVersion;
    const latest = patch.latestAppVersion ?? current.latestAppVersion;
    if (compareVersions(min, latest) > 0) {
      return apiResponse.error(res, 'Minimum app version cannot be higher than the latest version.', 400);
    }
    // A new latest version must come with its own notes: users are told what changed, never left with the last version's list.
    if (latest !== current.latestAppVersion) {
      const notes = patch.appReleaseNotes ?? '';
      if (parseReleaseNotes(notes).length === 0 || notes === current.appReleaseNotes) {
        return apiResponse.error(res, `Write what changed in version ${latest} (new features and bugs fixed) before setting it as the latest version.`, 400);
      }
    }
  }

  const settings = await updatePlatformSettings(patch);

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'UPDATE_SETTINGS',
      entity: 'PlatformSetting',
      entityId: settings.id,
      meta: patch,
    },
  }).catch(() => {});

  return apiResponse.success(res, 'Settings updated.', settings);
});

// GET /admin/vendors
export const getAdminVendors = catchAsync(async (req: Request, res: Response) => {
  const { status, search, category, tier, page = '1', limit = '20' } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const where: Record<string, unknown> = { user: { deletedAt: null } };
  if (status && status !== 'ALL') where.approvalStatus = status as ApprovalStatus;
  if (category && category !== '') where.category = category as VendorCategory;
  if (tier && (tier === 'TIER_1' || tier === 'TIER_2')) where.commissionTier = tier as CommissionTier;
  if (search) where.businessName = { contains: search, mode: 'insensitive' };

  const [vendors, total] = await Promise.all([
    prisma.vendor.findMany({
      where,
      select: {
        id: true, userId: true, businessName: true, category: true, city: true,
        rating: true, approvalStatus: true, verificationBadge: true,
        commissionTier: true, createdAt: true,
        parentVendorId: true, branchLabel: true,
        parent: { select: { id: true, businessName: true } },
        user: { select: { name: true, ...OTHER_ROLES_SELECT } },
        _count: { select: { orders: true, branches: true, menuItems: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.vendor.count({ where }),
  ]);

  const vendorIds = vendors.map(v => v.id);
  const revenueRows = vendorIds.length > 0
    ? await prisma.order.groupBy({
        by: ['vendorId'],
        where: { vendorId: { in: vendorIds }, paymentStatus: PaymentStatus.PAID },
        _sum: { totalAmount: true },
      })
    : [];
  const revenueMap = new Map(revenueRows.map(r => [r.vendorId, r._sum.totalAmount ?? 0]));

  const data = vendors.map(v => ({
    id: v.id,
    userId: v.userId,
    businessName: v.businessName,
    ownerName: v.user.name,
    // Roles the same account also holds (customer / rider), so staff can see one person, not two.
    otherRoles: summarizeOtherRoles(v.user, 'VENDOR'),
    category: v.category,
    city: v.city,
    rating: v.rating,
    approvalStatus: v.approvalStatus,
    verificationBadge: v.verificationBadge,
    commissionTier: v.commissionTier,
    createdAt: v.createdAt,
    totalOrders: v._count.orders,
    totalRevenue: revenueMap.get(v.id) ?? 0,
    totalMenuItems: v._count.menuItems,
    // Branch fields: a branch is a full vendor listing owned by a main business.
    isBranch: v.parentVendorId !== null,
    parentVendorId: v.parentVendorId,
    parentName: v.parent?.businessName ?? null,
    branchLabel: v.branchLabel,
    branchCount: v._count.branches,
  }));

  return apiResponse.paginated(res, 'Vendors fetched.', data, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// PATCH /admin/vendors/:id/status
export const updateVendorStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status } = req.body;

  const valid: string[] = ['APPROVED', 'REJECTED', 'SUSPENDED', 'PENDING'];
  if (!valid.includes(status)) return apiResponse.error(res, 'Invalid status.', 400);

  const vendor = await prisma.vendor.update({
    where: { id },
    data: { approvalStatus: status as ApprovalStatus },
    select: { id: true, userId: true, parentVendorId: true, businessName: true, category: true, approvalStatus: true, user: { select: { email: true, name: true } } },
  });

  // A decision on a main business covers its branches too. A decision on one branch stays on
  // that branch, so an admin can still act on a single location.
  if (!vendor.parentVendorId) {
    await syncBranchesWithParent(vendor.id, { approvalStatus: status as ApprovalStatus });
  }

  if (status === 'APPROVED' && !vendor.parentVendorId) {
    void recordOnboardingEvent(vendor.userId, 'VENDOR', 'APPROVED');
  }

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: `VENDOR_${status}`,
      entity: 'Vendor',
      entityId: id,
    },
  });

  if (['APPROVED', 'REJECTED', 'SUSPENDED'].includes(status)) {
    sendVendorApprovalEmail(
      vendor.user.email,
      vendor.user.name,
      vendor.businessName,
      status as 'APPROVED' | 'REJECTED' | 'SUSPENDED',
      vendor.category,
    ).catch(err => recordError('admin', 'Vendor approval email failed', err, { vendorId: id, status }));
  }

  return apiResponse.success(res, `Vendor ${status.toLowerCase()}.`, { id: vendor.id, businessName: vendor.businessName, approvalStatus: vendor.approvalStatus });
});

// GET /admin/riders
export const getAdminRiders = catchAsync(async (req: Request, res: Response) => {
  const { status, search, page = '1', limit = '20' } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const where: Record<string, unknown> = {};
  if (status && status !== 'ALL') where.approvalStatus = status as ApprovalStatus;
  where.user = search
    ? { name: { contains: search, mode: 'insensitive' }, deletedAt: null }
    : { deletedAt: null };

  const [riders, total] = await Promise.all([
    prisma.rider.findMany({
      where,
      select: {
        id: true, userId: true, vehicleType: true, plateNumber: true,
        isOnline: true, approvalStatus: true, rating: true, createdAt: true,
        user: { select: { name: true, phone: true, ...OTHER_ROLES_SELECT } },
        company: { select: { companyName: true } },
        _count: { select: { deliveries: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.rider.count({ where }),
  ]);

  const riderIds = riders.map(r => r.id);
  const earningRows = riderIds.length > 0
    ? await prisma.earning.groupBy({
        by: ['riderId'],
        where: { riderId: { in: riderIds } },
        _sum: { netAmount: true },
      })
    : [];
  const earningsMap = new Map(earningRows.map(e => [e.riderId, e._sum.netAmount ?? 0]));

  const data = riders.map(r => ({
    id: r.id,
    userId: r.userId,
    name: r.user.name,
    phone: r.user.phone,
    otherRoles: summarizeOtherRoles(r.user, 'RIDER'),
    vehicleType: r.vehicleType,
    plateNumber: r.plateNumber,
    isOnline: r.isOnline,
    approvalStatus: r.approvalStatus,
    fleetName: r.company?.companyName ?? null,
    rating: r.rating,
    createdAt: r.createdAt,
    totalDeliveries: r._count.deliveries,
    totalEarnings: earningsMap.get(r.id) ?? 0,
  }));

  return apiResponse.paginated(res, 'Riders fetched.', data, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// GET /admin/riders/:id
export const getAdminRiderDetail = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;

  const rider = await prisma.rider.findUnique({
    where: { id },
    select: {
      id: true, userId: true, vehicleType: true, plateNumber: true,
      isOnline: true, isAvailable: true, approvalStatus: true,
      rating: true, totalRatings: true,
      latitude: true, longitude: true,
      createdAt: true, updatedAt: true,
      user: {
        select: {
          name: true, email: true, phone: true, avatar: true,
          isEmailVerified: true, isPhoneVerified: true, isActive: true, createdAt: true,
        },
      },
      document: {
        select: {
          id: true, ninNumber: true, ninImageUrl: true, selfieUrl: true,
          vehicleImageUrl: true, guarantorName: true, guarantorPhone: true,
          guarantorAddress: true, status: true, reviewNote: true,
          createdAt: true, updatedAt: true,
        },
      },
      _count: { select: { deliveries: true } },
    },
  });

  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const earningAgg = await prisma.earning.aggregate({
    where: { riderId: id },
    _sum: { netAmount: true },
  });

  const riderAccount = await prisma.user.findUnique({ where: { id: rider.userId }, select: OTHER_ROLES_SELECT });

  return apiResponse.success(res, 'Rider detail fetched.', {
    ...rider,
    // The NIN is stored encrypted and shown masked; the full number needs a logged reveal (POST /admin/kyc/reveal).
    document: rider.document
      ? { ...(await signKycFields(rider.document, KYC_IMAGE_FIELDS.riderDocument)), ninNumber: maskId(readId(rider.document.ninNumber)) }
      : rider.document,
    otherRoles: riderAccount ? summarizeOtherRoles(riderAccount, 'RIDER') : [],
    totalDeliveries: rider._count.deliveries,
    totalEarnings: earningAgg._sum.netAmount ?? 0,
  });
});

// PATCH /admin/riders/:id/status
export const updateRiderStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status } = req.body;

  const valid: string[] = ['APPROVED', 'REJECTED', 'SUSPENDED', 'PENDING'];
  if (!valid.includes(status)) return apiResponse.error(res, 'Invalid status.', 400);

  const rider = await prisma.rider.update({
    where: { id },
    data: { approvalStatus: status as ApprovalStatus },
    select: { id: true, userId: true, approvalStatus: true, user: { select: { email: true, name: true } } },
  });

  if (status === 'APPROVED') {
    void recordOnboardingEvent(rider.userId, 'RIDER', 'APPROVED');
  }

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: `RIDER_${status}`,
      entity: 'Rider',
      entityId: id,
    },
  });

  if (['APPROVED', 'REJECTED', 'SUSPENDED'].includes(status)) {
    sendRiderApprovalEmail(
      rider.user.email,
      rider.user.name,
      status as 'APPROVED' | 'REJECTED' | 'SUSPENDED',
    ).catch(err => recordError('admin', 'Rider approval email failed', err, { riderId: id, status }));
  }

  return apiResponse.success(res, `Rider ${status.toLowerCase()}.`, { id: rider.id, approvalStatus: rider.approvalStatus });
});

// GET /admin/customers
export const getAdminCustomers = catchAsync(async (req: Request, res: Response) => {
  const { search, isActive, page = '1', limit = '20' } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const userWhere: Record<string, unknown> = { deletedAt: null };
  if (search) {
    userWhere.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
    ];
  }
  if (isActive !== undefined && isActive !== '') {
    userWhere.isActive = isActive === 'true';
  }
  const where = { AND: [{ user: userWhere }, REAL_CUSTOMER] } as Prisma.CustomerWhereInput;

  const [customers, total] = await Promise.all([
    prisma.customer.findMany({
      where,
      select: {
        id: true, userId: true, createdAt: true,
        user: { select: { name: true, email: true, phone: true, isActive: true, ...OTHER_ROLES_SELECT } },
        _count: { select: { orders: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.customer.count({ where }),
  ]);

  const customerIds = customers.map(c => c.id);
  const spentRows = customerIds.length > 0
    ? await prisma.order.groupBy({
        by: ['customerId'],
        where: { customerId: { in: customerIds }, paymentStatus: PaymentStatus.PAID },
        _sum: { totalAmount: true },
      })
    : [];
  const spentMap = new Map(spentRows.map(r => [r.customerId, r._sum.totalAmount ?? 0]));

  const data = customers.map(c => ({
    id: c.id,
    userId: c.userId,
    name: c.user.name,
    email: c.user.email,
    phone: c.user.phone,
    otherRoles: summarizeOtherRoles(c.user, 'CUSTOMER'),
    isActive: c.user.isActive,
    createdAt: c.createdAt,
    totalOrders: c._count.orders,
    totalSpent: spentMap.get(c.id) ?? 0,
  }));

  return apiResponse.paginated(res, 'Customers fetched.', data, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// GET /admin/customers/:id/addresses
export const getCustomerAddresses = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const addresses = await prisma.address.findMany({
    where: { customerId: id },
    select: { id: true, label: true, address: true, city: true, state: true, isDefault: true },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  return apiResponse.success(res, 'Addresses fetched.', addresses);
});

// GET /admin/audit
export const getAuditLogs = catchAsync(async (req: Request, res: Response) => {
  const { action, entity, page = '1', limit = '20' } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const where: Record<string, unknown> = {};
  if (action) where.action = { contains: action, mode: 'insensitive' };
  if (entity) where.entity = entity;

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      select: {
        id: true, action: true, entity: true, entityId: true,
        meta: true, ip: true, createdAt: true, actorType: true, agentKey: true,
        user: { select: { id: true, name: true, email: true, role: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return apiResponse.paginated(res, 'Audit logs fetched.', logs, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// GET /admin/logs/files — lists which dated log files exist on disk
export const getLogFiles = catchAsync(async (_req: Request, res: Response) => {
  const files = fs.existsSync(LOG_DIR) ? fs.readdirSync(LOG_DIR) : [];

  const parsed = files
    .map((filename) => {
      const match = filename.match(/^(error|combined)-(\d{4}-\d{2}-\d{2})\.log$/);
      return match ? { filename, type: match[1], date: match[2] } : null;
    })
    .filter((f): f is { filename: string; type: string; date: string } => f !== null)
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  return apiResponse.success(res, 'Log files fetched.', parsed);
});

// GET /admin/logs — reads a single day's Winston log file, newest entries first
export const getServerLogs = catchAsync(async (req: Request, res: Response) => {
  const {
    type = 'combined',
    date,
    page = '1',
    limit = '50',
    search,
  } = req.query as Record<string, string>;

  if (type !== 'error' && type !== 'combined') {
    return apiResponse.error(res, 'Invalid log type. Use "error" or "combined".', 400);
  }

  const targetDate = date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return apiResponse.error(res, 'Invalid date format. Use YYYY-MM-DD.', 400);
  }

  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(200, parseInt(limit));

  const filePath = path.join(LOG_DIR, `${type}-${targetDate}.log`);
  if (!fs.existsSync(filePath)) {
    return apiResponse.paginated(res, 'No logs found for this date.', [], {
      page: pageNum, limit: limitNum, total: 0, totalPages: 0,
    });
  }

  const entries: Record<string, unknown>[] = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath),
    crlfDelay: Infinity,
  });

  const needle = search?.toLowerCase();
  for await (const line of rl) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line);
    } catch {
      entry = { message: line, level: 'unknown', timestamp: null };
    }
    if (needle && !JSON.stringify(entry).toLowerCase().includes(needle)) continue;
    entries.push(entry);
  }

  entries.reverse();

  const total = entries.length;
  const start = (pageNum - 1) * limitNum;
  const pageItems = entries.slice(start, start + limitNum);

  return apiResponse.paginated(res, 'Server logs fetched.', pageItems, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// GET /admin/orders
export const getAdminOrders = catchAsync(async (req: Request, res: Response) => {
  const { status, search, customerId, page = '1', limit = '20' } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, parseInt(limit));

  const where: Record<string, unknown> = {};
  if (status && status !== 'ALL') where.status = status as OrderStatus;
  if (customerId) where.customerId = customerId;
  if (search) {
    where.OR = [
      { orderNumber: { contains: search, mode: 'insensitive' } },
      { customer: { user: { name: { contains: search, mode: 'insensitive' } } } },
    ];
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      select: {
        id: true, orderNumber: true, status: true, totalAmount: true, createdAt: true,
        customer: { select: { user: { select: { name: true } } } },
        vendor: { select: { businessName: true } },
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
    status: o.status,
    totalAmount: o.totalAmount,
    createdAt: o.createdAt,
    customerName: o.customer.user.name,
    vendorName: o.vendor.businessName,
    riderName: o.rider?.user.name ?? null,
  }));

  return apiResponse.paginated(res, 'Orders fetched.', data, {
    page: pageNum, limit: limitNum, total,
    totalPages: Math.ceil(total / limitNum),
  });
});

// GET /admin/orders/:id
export const getAdminOrderDetail = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;

  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      subtotal: true,
      deliveryFee: true,
      originalDeliveryFee: true,
      platformFee: true,
      totalAmount: true,
      freeDeliveryUsed: true,
      deliveryAddress: true,
      deliveryLatitude: true,
      deliveryLongitude: true,
      distanceKm: true,
      paystackRef: true,
      paystackVerified: true,
      note: true,
      estimatedTime: true,
      cancelReason: true,
      rating: true,
      review: true,
      createdAt: true,
      updatedAt: true,
      customer: {
        select: {
          id: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              avatar: true,
              isEmailVerified: true,
              isPhoneVerified: true,
              isActive: true,
              createdAt: true,
            },
          },
        },
      },
      vendor: {
        select: {
          id: true,
          businessName: true,
          slug: true,
          category: true,
          address: true,
          city: true,
          state: true,
          latitude: true,
          longitude: true,
          isOpen: true,
          approvalStatus: true,
          commissionTier: true,
          rating: true,
          totalRatings: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              isActive: true,
            },
          },
        },
      },
      rider: {
        select: {
          id: true,
          vehicleType: true,
          plateNumber: true,
          isAvailable: true,
          isOnline: true,
          latitude: true,
          longitude: true,
          approvalStatus: true,
          rating: true,
          totalRatings: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              avatar: true,
              isActive: true,
            },
          },
        },
      },
      items: {
        select: {
          id: true,
          menuItemId: true,
          name: true,
          price: true,
          quantity: true,
          selections: true,
          menuItem: {
            select: {
              image: true,
              category: true,
              isAvailable: true,
            },
          },
        },
      },
      creditIssued: true,
      statusChangedAt: true,
      riderAssignedAt: true,
      riderId: true,
      deliveryPin: true,
      pickupPin: true,
      events: {
        select: {
          id: true, type: true, fromStatus: true, toStatus: true,
          actorType: true, actorId: true, note: true, meta: true, createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  const actorIds = [...new Set(order.events.map((e) => e.actorId).filter((x): x is string => !!x))];
  const actors = actorIds.length
    ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
    : [];
  const actorName = new Map(actors.map((a) => [a.id, a.name]));
  const events = order.events.map((e) => ({ ...e, actorName: e.actorId ? actorName.get(e.actorId) ?? null : null }));

  // Whoever holds the delivery PIN can get the order marked delivered, so support staff
  // (read-only) never receive the codes.
  const { deliveryPin, pickupPin, riderId, ...rest } = order;
  const role = (req as AuthRequest).user?.role;
  const handoverCodes = role === 'SUPER_ADMIN' || role === 'OPERATIONS_ADMIN'
    ? activeHandoverCodes({ status: order.status, riderId, pickupPin, deliveryPin })
    : null;

  return apiResponse.success(res, 'Order detail fetched.', { ...rest, events, handoverCodes });
});

// GET /admin/payouts
export const getAdminPayouts = catchAsync(async (_req: Request, res: Response) => {
  // Earnings made in a fleet are paid to the company, so they get a company row, not a rider row.
  const [vendorPending, vendorCompleted, riderPending, riderCompleted, companyPending, companyCompleted] = await Promise.all([
    prisma.vendorPayout.groupBy({
      by: ['vendorId'],
      where: { payoutStatus: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] } },
      _sum: { netAmount: true },
    }),
    prisma.vendorPayout.groupBy({
      by: ['vendorId'],
      where: { payoutStatus: PayoutStatus.COMPLETED },
      _max: { createdAt: true },
    }),
    prisma.earning.groupBy({
      by: ['riderId'],
      where: { companyId: null, payoutStatus: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] } },
      _sum: { netAmount: true },
    }),
    prisma.earning.groupBy({
      by: ['riderId'],
      where: { companyId: null, payoutStatus: PayoutStatus.COMPLETED },
      _max: { createdAt: true },
    }),
    prisma.earning.groupBy({
      by: ['companyId'],
      where: { companyId: { not: null }, payoutStatus: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] } },
      _sum: { netAmount: true },
    }),
    prisma.earning.groupBy({
      by: ['companyId'],
      where: { companyId: { not: null }, payoutStatus: PayoutStatus.COMPLETED },
      _max: { createdAt: true },
    }),
  ]);
  const allCompanyIds = [...new Set([
    ...companyPending.map(c => c.companyId!),
    ...companyCompleted.map(c => c.companyId!),
  ])];

  const allVendorIds = [...new Set([
    ...vendorPending.map(v => v.vendorId),
    ...vendorCompleted.map(v => v.vendorId),
  ])];
  const allRiderIds = [...new Set([
    ...riderPending.map(r => r.riderId),
    ...riderCompleted.map(r => r.riderId),
  ])];

  const [vendors, riders, companies] = await Promise.all([
    prisma.vendor.findMany({
      where: { id: { in: allVendorIds } },
      select: { id: true, businessName: true },
    }),
    prisma.rider.findMany({
      where: { id: { in: allRiderIds } },
      select: { id: true, user: { select: { name: true } } },
    }),
    prisma.logisticsCompany.findMany({
      where: { id: { in: allCompanyIds } },
      select: { id: true, companyName: true },
    }),
  ]);
  const companyNameMap      = new Map(companies.map(c => [c.id, c.companyName]));
  const companyPendingMap   = new Map(companyPending.map(c => [c.companyId!, c._sum.netAmount ?? 0]));
  const companyCompletedMap = new Map(companyCompleted.map(c => [c.companyId!, c._max.createdAt ?? null]));

  const vendorNameMap      = new Map(vendors.map(v => [v.id, v.businessName]));
  const riderNameMap       = new Map(riders.map(r => [r.id, r.user.name]));
  const vendorPendingMap   = new Map(vendorPending.map(v => [v.vendorId, v._sum.netAmount ?? 0]));
  const vendorCompletedMap = new Map(vendorCompleted.map(v => [v.vendorId, v._max.createdAt ?? null]));
  const riderPendingMap    = new Map(riderPending.map(r => [r.riderId, r._sum.netAmount ?? 0]));
  const riderCompletedMap  = new Map(riderCompleted.map(r => [r.riderId, r._max.createdAt ?? null]));

  const vendorRows = allVendorIds.map(id => {
    const pending = vendorPendingMap.get(id) ?? 0;
    return {
      id: `v_${id}`,
      name: vendorNameMap.get(id) ?? 'Unknown Vendor',
      type: 'Vendor',
      amountDue: pending,
      lastPaidAt: vendorCompletedMap.get(id) ?? null,
      status: pending > 0 ? 'PENDING' : 'PAID',
    };
  });

  const riderRows = allRiderIds.map(id => {
    const pending = riderPendingMap.get(id) ?? 0;
    return {
      id: `r_${id}`,
      name: riderNameMap.get(id) ?? 'Unknown Rider',
      type: 'Rider',
      amountDue: pending,
      lastPaidAt: riderCompletedMap.get(id) ?? null,
      status: pending > 0 ? 'PENDING' : 'PAID',
    };
  });

  const companyRows = allCompanyIds.map(id => {
    const pending = companyPendingMap.get(id) ?? 0;
    return {
      id: `c_${id}`,
      name: companyNameMap.get(id) ?? 'Unknown Company',
      type: 'Company',
      amountDue: pending,
      lastPaidAt: companyCompletedMap.get(id) ?? null,
      status: pending > 0 ? 'PENDING' : 'PAID',
    };
  });

  return apiResponse.success(res, 'Payouts fetched.', [...vendorRows, ...riderRows, ...companyRows]);
});

// PATCH /admin/payouts/:id/pay
export const processManualPayout = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params; // "v_{vendorId}", "r_{riderId}" or "c_{companyId}"
  const { initiateTransfer } = await import('../services/paystack.service');

  const isVendor  = id.startsWith('v_');
  const isRider   = id.startsWith('r_');
  const isCompany = id.startsWith('c_');
  if (!isVendor && !isRider && !isCompany) return apiResponse.error(res, 'Invalid payout ID.', 400);

  const entityId = id.slice(2);

  if (isCompany) {
    // A fleet's earnings go to the company's account; the company pays its riders.
    const company = await prisma.logisticsCompany.findUnique({
      where: { id: entityId },
      select: { id: true, companyName: true, userId: true, payoutAccount: true },
    });
    if (!company) return apiResponse.error(res, 'Company not found.', 404);
    if (!company.payoutAccount?.paystackRecipientCode) {
      return apiResponse.error(res, 'Company has no payout account registered.', 400);
    }

    const pendingRecords = await prisma.earning.findMany({
      where: { companyId: entityId, payoutStatus: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] } },
      select: { id: true, netAmount: true },
    });
    if (!pendingRecords.length) return apiResponse.error(res, 'No pending payout for this company.', 400);

    const amount = Math.round(pendingRecords.reduce((s, r) => s + r.netAmount, 0) * 100) / 100;

    const batch = await prisma.payoutBatch.create({
      data: { batchDate: new Date(), totalRiderPayout: amount, status: PayoutStatus.PROCESSING, companyId: entityId },
    });

    await prisma.earning.updateMany({
      where: { id: { in: pendingRecords.map(r => r.id) } },
      data: { payoutStatus: PayoutStatus.PROCESSING, payoutBatchId: batch.id },
    });

    const { transferCode } = await initiateTransfer(
      company.payoutAccount.paystackRecipientCode,
      amount,
      `GoBuyMe Fleet Payout — ${company.companyName}`,
    );

    await prisma.payoutBatch.update({ where: { id: batch.id }, data: { paystackBatchRef: transferCode } });

    await prisma.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'COMPANY_PAYOUT_INITIATED',
        entity: 'LogisticsCompany',
        entityId,
        meta: { amount, transferCode, batchId: batch.id, deliveries: pendingRecords.length },
      },
    });

    notifyUser(company.userId, {
      title: 'Fleet payout initiated 💸',
      body: `₦${amount.toLocaleString()} for your riders' deliveries has been initiated and will arrive in your bank account shortly.`,
      type: 'payout',
      data: { amount, transferCode },
    }).catch(() => {});

    return apiResponse.success(res, 'Company payout initiated.', { id, amount, transferCode });
  }

  if (isVendor) {
    const vendor = await prisma.vendor.findUnique({
      where: { id: entityId },
      select: { id: true, businessName: true, userId: true, payoutAccount: true, parent: { select: { payoutAccount: true } } },
    });
    if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
    // A branch is paid into its main business's account.
    const account = vendor.payoutAccount ?? vendor.parent?.payoutAccount;
    if (!account?.paystackRecipientCode) {
      return apiResponse.error(res, 'Vendor has no payout account registered.', 400);
    }

    const pendingRecords = await prisma.vendorPayout.findMany({
      where: { vendorId: entityId, payoutStatus: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] } },
      select: { id: true, netAmount: true },
    });
    if (!pendingRecords.length) return apiResponse.error(res, 'No pending payout for this vendor.', 400);

    const amount = pendingRecords.reduce((s, r) => s + r.netAmount, 0);

    const batch = await prisma.payoutBatch.create({
      data: {
        batchDate: new Date(),
        totalVendorPayout: amount,
        status: PayoutStatus.PROCESSING,
      },
    });

    await prisma.vendorPayout.updateMany({
      where: { id: { in: pendingRecords.map(r => r.id) } },
      data: { payoutStatus: PayoutStatus.PROCESSING, payoutBatchId: batch.id },
    });

    const { transferCode } = await initiateTransfer(
      account.paystackRecipientCode,
      amount,
      `GoBuyMe Vendor Payout — ${vendor.businessName}`,
    );

    await prisma.payoutBatch.update({
      where: { id: batch.id },
      data: { paystackBatchRef: transferCode },
    });

    await prisma.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'VENDOR_PAYOUT_INITIATED',
        entity: 'Vendor',
        entityId,
        meta: { amount, transferCode, batchId: batch.id },
      },
    });

    notifyUser(vendor.userId, {
      role: 'VENDOR',
      title: 'Payout Initiated 💸',
      body: `Your payout of ₦${amount.toLocaleString()} has been initiated and will arrive in your bank account shortly.`,
      type: 'payout',
      data: { amount, transferCode },
    }).catch(() => {});

    return apiResponse.success(res, 'Vendor payout initiated.', { id, amount, transferCode });
  }

  // Rider path
  const rider = await prisma.rider.findUnique({
    where: { id: entityId },
    select: { id: true, userId: true, payoutAccount: true },
  });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);
  if (!rider.payoutAccount?.paystackRecipientCode) {
    return apiResponse.error(res, 'Rider has no payout account registered.', 400);
  }

  const pendingRecords = await prisma.earning.findMany({
    // Fleet earnings belong to the company and are paid from its row, never to the rider.
    where: { riderId: entityId, companyId: null, payoutStatus: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] } },
    select: { id: true, netAmount: true },
  });
  if (!pendingRecords.length) return apiResponse.error(res, 'No pending payout for this rider.', 400);

  const amount = pendingRecords.reduce((s, r) => s + r.netAmount, 0);

  const batch = await prisma.payoutBatch.create({
    data: {
      batchDate: new Date(),
      totalRiderPayout: amount,
      status: PayoutStatus.PROCESSING,
    },
  });

  await prisma.earning.updateMany({
    where: { id: { in: pendingRecords.map(r => r.id) } },
    data: { payoutStatus: PayoutStatus.PROCESSING, payoutBatchId: batch.id },
  });

  const riderName = await prisma.user.findUnique({
    where: { id: rider.userId },
    select: { name: true },
  });

  const { transferCode } = await initiateTransfer(
    rider.payoutAccount.paystackRecipientCode,
    amount,
    `GoBuyMe Rider Payout — ${riderName?.name ?? entityId}`,
  );

  await prisma.payoutBatch.update({
    where: { id: batch.id },
    data: { paystackBatchRef: transferCode },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'RIDER_PAYOUT_INITIATED',
      entity: 'Rider',
      entityId,
      meta: { amount, transferCode, batchId: batch.id },
    },
  });

  notifyUser(rider.userId, {
    role: 'RIDER',
    title: 'Payout Initiated 💸',
    body: `Your earnings of ₦${amount.toLocaleString()} have been initiated and will arrive in your bank account shortly.`,
    type: 'payout',
    data: { amount, transferCode },
  }).catch(() => {});

  return apiResponse.success(res, 'Rider payout initiated.', { id, amount, transferCode });
});

// POST /admin/payouts/run-batch  — fires the cron payout job immediately (for testing)
export const triggerPayoutBatch = catchAsync(async (_req: AuthRequest, res: Response) => {
  const { runPayoutBatch } = await import('../services/payout.service');
  runPayoutBatch().catch(err => recordError('admin', 'Manual payout batch error', err));
  return apiResponse.success(res, 'Payout batch triggered. Check server logs for progress.');
});

const TIER_COOLDOWN_DAYS = 14;

const tierRateLabel = async (tier: CommissionTier): Promise<string> => {
  const settings = await getPlatformSettings();
  const percent = tier === CommissionTier.TIER_1
    ? settings.tier1CommissionPercent
    : settings.tier2CommissionPercent;
  return `${percent}%`;
};

const asFiniteNumber = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
};

// PATCH /admin/vendors/:id/tier
export const updateVendorTier = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { tier } = req.body;

  if (!Object.values(CommissionTier).includes(tier)) {
    return apiResponse.error(res, 'Invalid tier. Must be TIER_1 or TIER_2.', 400);
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, businessName: true, userId: true, commissionTier: true, tierChangedAt: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  if (vendor.commissionTier === tier) {
    return apiResponse.error(res, `Vendor is already on ${tier}.`, 400);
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
      where: { id },
      data: { commissionTier: tier as CommissionTier, tierChangedAt: new Date() },
      select: { id: true, businessName: true, commissionTier: true, tierChangedAt: true },
    }),
    prisma.vendorPlanChange.create({
      data: {
        vendorId: id,
        fromTier: previousTier,
        toTier: tier as CommissionTier,
        initiatedBy: 'ADMIN',
        actorUserId: req.user!.userId,
      },
    }),
    prisma.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'VENDOR_TIER_CHANGED',
        entity: 'Vendor',
        entityId: id,
        meta: { from: previousTier, to: tier },
      },
    }),
  ]);

  const rateLabel = await tierRateLabel(tier as CommissionTier);
  notifyUser(vendor.userId, {
    role: 'VENDOR',
    title: 'Commission Tier Updated',
    body: `Your commission tier has been changed to ${tier} (${rateLabel} platform fee). This applies to all future orders.`,
    type: 'account',
    data: { from: previousTier, to: tier },
  }).catch(() => {});

  return apiResponse.success(res, 'Vendor tier updated.', updated);
});

// PATCH /admin/vendors/:id/category
export const updateVendorCategory = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { category } = req.body;

  if (!category || !Object.values(VendorCategory).includes(category as VendorCategory)) {
    return apiResponse.error(
      res,
      `Invalid category. Must be one of: ${Object.values(VendorCategory).join(', ')}.`,
      400,
    );
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, businessName: true, userId: true, category: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  if (vendor.category === category) {
    return apiResponse.error(res, `Vendor is already categorised as ${category}.`, 400);
  }

  const previousCategory = vendor.category;

  const updated = await prisma.vendor.update({
    where: { id },
    // Keep the pharmacy compliance flag in lockstep with the category so a
    // reclassification into/out of PHARMACY re-evaluates verification handling.
    data: { category: category as VendorCategory, isPharmacyFlagged: category === 'PHARMACY' },
    select: { id: true, businessName: true, category: true, isPharmacyFlagged: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'VENDOR_CATEGORY_CHANGED',
      entity: 'Vendor',
      entityId: id,
      meta: { from: previousCategory, to: category },
    },
  });

  notifyUser(vendor.userId, {
    role: 'VENDOR',
    title: 'Store Category Updated',
    body: `Your store category has been changed to ${category}. Your available product categories will update to match.`,
    type: 'account',
    data: { from: previousCategory, to: category },
  }).catch(() => {});

  return apiResponse.success(res, 'Vendor category updated.', updated);
});

// GET /admin/vendors/:id
export const getVendorDetail = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: {
      id: true, businessName: true, slug: true, description: true,
      logo: true, logoPosition: true, coverImage: true, coverPosition: true, category: true, subcategory: true,
      address: true, city: true, state: true,
      latitude: true, longitude: true,
      timezone: true, availabilityOverride: true, autoApprove: true, isPharmacyFlagged: true,
      isFeatured: true, featuredUntil: true, displayOrder: true, tierChangedAt: true,
      parentVendorId: true, branchLabel: true, contactPhone: true, notifyOwnerOfOrders: true,
      manager: { select: { id: true, name: true, email: true, phone: true, isActive: true, createdAt: true } },
      parent: { select: { id: true, businessName: true, approvalStatus: true } },
      branches: {
        select: {
          id: true, businessName: true, branchLabel: true, address: true, city: true,
          approvalStatus: true, isOpen: true, rating: true,
          manager: { select: { name: true, email: true, isActive: true } },
          _count: { select: { orders: true, menuItems: true } },
        },
        orderBy: { createdAt: 'asc' as const },
      },
      businessHours: {
        select: { id: true, dayOfWeek: true, openTime: true, closeTime: true },
        orderBy: [{ dayOfWeek: 'asc' as const }, { openTime: 'asc' as const }],
      },
      temporaryClosures: {
        select: { id: true, startAt: true, endAt: true, reason: true },
        orderBy: { startAt: 'desc' as const },
        take: 20,
      },
      vendorPromotions: {
        select: { id: true, title: true, imageUrl: true, code: true, isActive: true, approvalStatus: true, rejectionReason: true, createdAt: true },
        orderBy: { createdAt: 'desc' as const },
        take: 20,
      },
      payoutAccount: { select: { bankName: true, accountNumber: true, accountName: true, paystackRecipientCode: true } },
      isOpen: true, approvalStatus: true, commissionTier: true, verificationBadge: true,
      rating: true, totalRatings: true,
      openingTime: true, closingTime: true, avgDeliveryTime: true,
      createdAt: true, updatedAt: true,
      userId: true,
      user: {
        select: {
          name: true, email: true, phone: true,
          isEmailVerified: true, isPhoneVerified: true, isActive: true, createdAt: true,
        },
      },
      document: {
        select: {
          id: true, type: true, number: true,
          imageUrl: true, imageUrlBack: true, selfieUrl: true,
          status: true, reviewNote: true,
          createdAt: true, updatedAt: true,
        },
      },
      businessVerification: {
        select: {
          id: true, cacNumber: true, cacImageUrl: true, tin: true,
          status: true, reviewNote: true, createdAt: true, updatedAt: true,
        },
      },
      licenses: {
        select: {
          id: true, type: true, licenseNumber: true, imageUrl: true, expiresAt: true,
          status: true, reviewNote: true, createdAt: true, updatedAt: true,
        },
        orderBy: { createdAt: 'desc' as const },
      },
      planChanges: {
        select: {
          id: true, fromTier: true, toTier: true, initiatedBy: true, createdAt: true,
          actor: { select: { name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' as const },
        take: 50,
      },
      _count: { select: { orders: true, menuItems: true } },
    },
  });

  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const revenueAgg = await prisma.order.aggregate({
    where: { vendorId: id, paymentStatus: PaymentStatus.PAID },
    _sum: { totalAmount: true },
  });

  // Response-rate: confirmed orders vs. orders that timed out for no vendor response,
  // over the trailing 30 days. Used to flag vendors for reduced algorithm priority.
  const responseWindowStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [confirmedCount, incidentCount] = await Promise.all([
    prisma.order.count({
      where: { vendorId: id, createdAt: { gte: responseWindowStart }, status: { not: OrderStatus.CANCELLED } },
    }),
    prisma.vendorIncident.count({
      where: { vendorId: id, createdAt: { gte: responseWindowStart } },
    }),
  ]);
  const responseRateTotal = confirmedCount + incidentCount;
  const responseRate = responseRateTotal > 0 ? confirmedCount / responseRateTotal : null;

  const [recentOrders, payoutRows, incidents, menuAgg] = await Promise.all([
    prisma.order.findMany({
      where: { vendorId: id },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true, orderNumber: true, status: true, paymentStatus: true, subtotal: true, totalAmount: true, createdAt: true,
        customer: { select: { user: { select: { name: true } } } },
      },
    }),
    prisma.vendorPayout.groupBy({ by: ['payoutStatus'], where: { vendorId: id }, _sum: { netAmount: true }, _count: { _all: true } }),
    prisma.vendorIncident.findMany({ where: { vendorId: id }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.menuItem.aggregate({ where: { vendorId: id }, _count: { _all: true }, _sum: { stockQuantity: true } }),
  ]);
  const [availableItems, outOfStockItems] = await Promise.all([
    prisma.menuItem.count({ where: { vendorId: id, isAvailable: true, stockQuantity: { gt: 0 } } }),
    prisma.menuItem.count({ where: { vendorId: id, stockQuantity: { lte: 0 } } }),
  ]);

  // The bank account number is masked: staff need to recognise it, not to be able to copy it.
  const payoutAccount = vendor.payoutAccount
    ? {
        bankName: vendor.payoutAccount.bankName,
        accountName: vendor.payoutAccount.accountName,
        accountNumberMasked: `******${vendor.payoutAccount.accountNumber.slice(-4)}`,
        hasTransferRecipient: !!vendor.payoutAccount.paystackRecipientCode,
      }
    : null;

  const vendorAccount = await prisma.user.findUnique({ where: { id: vendor.userId }, select: OTHER_ROLES_SELECT });

  return apiResponse.success(res, 'Vendor detail fetched.', {
    ...vendor,
    // Identity and verification images are private: staff get short-lived links, never the stored address.
    document: vendor.document
      ? { ...(await signKycFields(vendor.document, KYC_IMAGE_FIELDS.vendorDocument)), number: maskId(readId(vendor.document.number)) }
      : vendor.document,
    businessVerification: vendor.businessVerification
      ? await signKycFields(vendor.businessVerification, KYC_IMAGE_FIELDS.vendorBusiness) : vendor.businessVerification,
    licenses: await Promise.all(vendor.licenses.map((l) => signKycFields(l, KYC_IMAGE_FIELDS.vendorLicense))),
    otherRoles: vendorAccount ? summarizeOtherRoles(vendorAccount, 'VENDOR') : [],
    payoutAccount,
    isBranch: vendor.parentVendorId !== null,
    recentOrders: recentOrders.map((o) => ({
      id: o.id, orderNumber: o.orderNumber, status: o.status, paymentStatus: o.paymentStatus,
      subtotal: o.subtotal, totalAmount: o.totalAmount, createdAt: o.createdAt, customer: o.customer.user.name,
    })),
    payoutSummary: payoutRows.map((r) => ({ status: r.payoutStatus, count: r._count._all, netAmount: r._sum.netAmount ?? 0 })),
    incidents,
    menuSummary: {
      total: menuAgg._count._all,
      available: availableItems,
      outOfStock: outOfStockItems,
      totalStockUnits: menuAgg._sum.stockQuantity ?? 0,
    },
    totalOrders: vendor._count.orders,
    totalMenuItems: vendor._count.menuItems,
    terminology: getVendorVocabulary(vendor.category).terminology,
    totalRevenue: revenueAgg._sum.totalAmount ?? 0,
    responseRate30d: responseRate,
    noResponseIncidents30d: incidentCount,
  });
});

// PATCH /admin/vendors/:id/document/status
const VENDOR_DOCUMENT_ITEMS: Record<string, string> = {
  ID_FRONT: 'ID document (front)',
  ID_BACK: 'ID document (back)',
  SELFIE: 'Selfie photo',
};

export const updateVendorDocumentStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status, reviewNote, rejectedItem } = req.body;

  const validStatuses: string[] = ['VERIFIED', 'REJECTED'];
  if (!validStatuses.includes(status)) {
    return apiResponse.error(res, 'Invalid document status. Must be VERIFIED or REJECTED.', 400);
  }
  if (status === 'REJECTED' && rejectedItem && !VENDOR_DOCUMENT_ITEMS[rejectedItem]) {
    return apiResponse.error(res, 'Invalid rejectedItem.', 400);
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, userId: true, businessName: true, document: { select: { id: true } } },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!vendor.document) return apiResponse.error(res, 'Vendor has no document on file.', 404);

  const appliedRejectedItem = status === 'REJECTED' ? (rejectedItem ?? null) : null;

  const updated = await prisma.vendorDocument.update({
    where: { vendorId: id },
    data: {
      status: status as DocumentStatus,
      reviewNote: reviewNote ?? null,
      rejectedItem: appliedRejectedItem,
    },
    select: { id: true, type: true, status: true, reviewNote: true, rejectedItem: true, updatedAt: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: `DOCUMENT_${status}`,
      entity: 'VendorDocument',
      entityId: updated.id,
      meta: { vendorId: id, reviewNote: reviewNote ?? null, rejectedItem: appliedRejectedItem },
    },
  });

  const rejectedItemLabel = appliedRejectedItem ? VENDOR_DOCUMENT_ITEMS[appliedRejectedItem] : null;

  notifyUser(vendor.userId, {
    role: 'VENDOR',
    title: status === 'VERIFIED' ? 'Document Verified ✅' : `${rejectedItemLabel ?? 'Document'} Rejected`,
    body: status === 'VERIFIED'
      ? 'Your identity document has been verified by the GoBuyMe team.'
      : `Your ${rejectedItemLabel ? rejectedItemLabel.toLowerCase() : 'identity document'} was rejected. ${reviewNote ? `Reason: ${reviewNote}` : 'Please resubmit a clear photo.'}`,
    type: 'account',
    data: { documentStatus: status, rejectedItem: appliedRejectedItem },
  }).catch(() => {});

  await updateVendorBadge(id);

  return apiResponse.success(res, `Document ${status.toLowerCase()}.`, updated);
});

// PATCH /admin/vendors/:id/business-verification/status
export const updateVendorBusinessVerifStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status, reviewNote } = req.body;

  const validStatuses: string[] = ['VERIFIED', 'REJECTED'];
  if (!validStatuses.includes(status)) {
    return apiResponse.error(res, 'Invalid status. Must be VERIFIED or REJECTED.', 400);
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, userId: true, businessVerification: { select: { id: true } } },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  if (!vendor.businessVerification) return apiResponse.error(res, 'No business verification on file.', 404);

  const updated = await prisma.vendorBusinessVerification.update({
    where: { vendorId: id },
    data: { status: status as DocumentStatus, reviewNote: reviewNote ?? null },
    select: { id: true, status: true, reviewNote: true, updatedAt: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: `BUSINESS_VERIFICATION_${status}`,
      entity: 'VendorBusinessVerification',
      entityId: updated.id,
      meta: { vendorId: id, reviewNote: reviewNote ?? null },
    },
  });

  notifyUser(vendor.userId, {
    role: 'VENDOR',
    title: status === 'VERIFIED' ? 'Business Verified ✅' : 'Business Verification Rejected',
    body: status === 'VERIFIED'
      ? 'Your business (CAC) has been verified. Your profile now shows a Business Verified badge.'
      : `Your business verification was rejected. ${reviewNote ? `Reason: ${reviewNote}` : 'Please resubmit accurate information.'}`,
    type: 'account',
    data: { businessVerifStatus: status },
  }).catch(() => {});

  await updateVendorBadge(id);

  return apiResponse.success(res, `Business verification ${status.toLowerCase()}.`, updated);
});

// PATCH /admin/vendors/:id/licenses/:licenseId/status
export const updateVendorLicenseStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id, licenseId } = req.params;
  const { status, reviewNote } = req.body;

  const validStatuses: string[] = ['VERIFIED', 'REJECTED', 'EXPIRED'];
  if (!validStatuses.includes(status)) {
    return apiResponse.error(res, 'Invalid status. Must be VERIFIED, REJECTED, or EXPIRED.', 400);
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, userId: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const license = await prisma.vendorLicense.findFirst({
    where: { id: licenseId, vendorId: id },
  });
  if (!license) return apiResponse.error(res, 'License not found.', 404);

  const updated = await prisma.vendorLicense.update({
    where: { id: licenseId },
    data: { status: status as LicenseStatus, reviewNote: reviewNote ?? null },
    select: { id: true, type: true, status: true, reviewNote: true, updatedAt: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: `LICENSE_${status}`,
      entity: 'VendorLicense',
      entityId: licenseId,
      meta: { vendorId: id, type: license.type, reviewNote: reviewNote ?? null },
    },
  });

  notifyUser(vendor.userId, {
    role: 'VENDOR',
    title: status === 'VERIFIED' ? 'License Verified ✅' : `License ${status === 'EXPIRED' ? 'Expired' : 'Rejected'}`,
    body: status === 'VERIFIED'
      ? `Your ${license.type} license has been verified. Your profile now shows a Premium Verified badge.`
      : `Your ${license.type} license was ${status.toLowerCase()}. ${reviewNote ? `Reason: ${reviewNote}` : 'Please resubmit if needed.'}`,
    type: 'account',
    data: { licenseStatus: status, licenseType: license.type },
  }).catch(() => {});

  await updateVendorBadge(id);

  return apiResponse.success(res, `License ${status.toLowerCase()}.`, updated);
});

// PATCH /admin/riders/:id/document/status
const RIDER_DOCUMENT_ITEMS: Record<string, string> = {
  NIN: 'NIN photo',
  SELFIE: 'Selfie photo',
  VEHICLE: 'Vehicle photo',
  GUARANTOR: 'Guarantor information',
};

export const updateRiderDocumentStatus = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status, reviewNote, rejectedItem } = req.body;

  const validStatuses: string[] = ['VERIFIED', 'REJECTED'];
  if (!validStatuses.includes(status)) {
    return apiResponse.error(res, 'Invalid status. Must be VERIFIED or REJECTED.', 400);
  }
  if (status === 'REJECTED' && rejectedItem && !RIDER_DOCUMENT_ITEMS[rejectedItem]) {
    return apiResponse.error(res, 'Invalid rejectedItem.', 400);
  }

  const rider = await prisma.rider.findUnique({
    where: { id },
    select: { id: true, userId: true, document: { select: { id: true } } },
  });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);
  if (!rider.document) return apiResponse.error(res, 'Rider has no document on file.', 404);

  const appliedRejectedItem = status === 'REJECTED' ? (rejectedItem ?? null) : null;

  const updated = await prisma.riderDocument.update({
    where: { riderId: id },
    data: { status: status as DocumentStatus, reviewNote: reviewNote ?? null, rejectedItem: appliedRejectedItem },
    select: { id: true, status: true, reviewNote: true, rejectedItem: true, updatedAt: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: `RIDER_DOCUMENT_${status}`,
      entity: 'RiderDocument',
      entityId: updated.id,
      meta: { riderId: id, reviewNote: reviewNote ?? null, rejectedItem: appliedRejectedItem },
    },
  });

  const rejectedItemLabel = appliedRejectedItem ? RIDER_DOCUMENT_ITEMS[appliedRejectedItem] : null;

  notifyUser(rider.userId, {
    role: 'RIDER',
    title: status === 'VERIFIED' ? 'Documents Verified ✅' : `${rejectedItemLabel ?? 'Documents'} Rejected`,
    body: status === 'VERIFIED'
      ? 'Your identity documents have been verified by the GoBuyMe team.'
      : `Your ${rejectedItemLabel ? rejectedItemLabel.toLowerCase() : 'documents'} ${rejectedItemLabel ? 'was' : 'were'} rejected. ${reviewNote ? `Reason: ${reviewNote}` : 'Please resubmit clear photos.'}`,
    type: 'account',
    data: { documentStatus: status, rejectedItem: appliedRejectedItem },
  }).catch(() => {});

  return apiResponse.success(res, `Rider document ${status.toLowerCase()}.`, updated);
});

// POST /admin/vendors/create
export const adminCreateVendor = catchAsync(async (req: AuthRequest, res: Response) => {
  const {
    name, email, phone, password,
    businessName, category, address, city, state,
    description, logo, coverImage, openingTime, closingTime, tier,
    docType, docNumber, docImageUrl, docImageUrlBack, selfieUrl,
  } = req.body;

  if (!name?.trim() || !email?.trim() || !password || !businessName?.trim() || !category || !address?.trim() || !city?.trim()) {
    return apiResponse.error(res, 'Name, email, password, business name, category, address, and city are required.', 400);
  }
  // Vendors are not asked for NIN/BVN (data minimisation) — see vendor.controller VALID_DOC_TYPES.
  if (docType && !['DRIVERS_LICENSE', 'PASSPORT'].includes(docType)) {
    return apiResponse.error(res, 'Document type must be DRIVERS_LICENSE or PASSPORT.', 400);
  }
  if (!['RESTAURANT', 'EMART', 'PHARMACY', 'BAKERY', 'DRINKS', 'BUTCHER', 'GAS'].includes(category)) {
    return apiResponse.error(res, 'Category must be RESTAURANT, EMART, PHARMACY, BAKERY, DRINKS, BUTCHER, or GAS.', 400);
  }

  const existing = await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });
  if (existing) return apiResponse.error(res, 'Email already registered.', 409);

  const existingVendor = await prisma.vendor.findFirst({
    where: { businessName: { equals: businessName.trim(), mode: 'insensitive' } },
    select: { id: true },
  });
  if (existingVendor) return apiResponse.error(res, 'A store with this business name already exists. Please choose a different name.', 409);

  const docFront = canonicalKycUrl(docImageUrl);
  const docBack = canonicalKycUrl(docImageUrlBack);
  const docSelfie = canonicalKycUrl(selfieUrl);
  if ((docImageUrl && !docFront) || (docImageUrlBack && !docBack) || (selfieUrl && !docSelfie)) {
    return apiResponse.error(res, 'A document photo was not uploaded correctly. Please upload it again.', 400);
  }

  { const bad = await verifyUploads([logo, coverImage, docFront, docBack, docSelfie]); if (bad) return apiResponse.error(res, bad, 400); }
  const hashed = await bcrypt.hash(password, 10);
  const referralCode = generateReferralCode();
  const slug = businessName.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

  const result = await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password: hashed,
        role: 'VENDOR',
        referralCode,
        isEmailVerified: true,
        isActive: true,
        ...signupOrigin(req, 'admin'),
        ...(phone?.trim() ? { phone: phone.trim() } : {}),
      },
    });

    const vendorCoords = await forwardGeocodeVendorAddress(address.trim(), city.trim(), state?.trim());

    const newVendor = await tx.vendor.create({
      data: {
        userId: newUser.id,
        businessName: businessName.trim(),
        slug: `${slug}-${newUser.id.slice(0, 6)}`,
        category: category as VendorCategory,
        address: address.trim(),
        city: city.trim(),
        ...(state?.trim() ? { state: state.trim() } : {}),
        ...(vendorCoords ? { latitude: vendorCoords.lat, longitude: vendorCoords.lng } : {}),
        commissionTier: (tier ?? 'TIER_2') as CommissionTier,
        isPharmacyFlagged: category === 'PHARMACY',
        ...(description?.trim() ? { description: description.trim() } : {}),
        ...(logo ? { logo } : {}),
        ...(coverImage ? { coverImage } : {}),
        ...(openingTime?.trim() ? { openingTime: openingTime.trim() } : {}),
        ...(closingTime?.trim() ? { closingTime: closingTime.trim() } : {}),
      },
    });

    if (docType && docNumber?.trim() && docImageUrl) {
      await tx.vendorDocument.create({
        data: {
          vendorId: newVendor.id,
          type: docType as DocumentType,
          number: encryptId(docNumber),
          imageUrl: docFront!,
          ...(docBack ? { imageUrlBack: docBack } : {}),
          ...(docSelfie ? { selfieUrl: docSelfie } : {}),
        },
      });
    }

    await tx.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'VENDOR_CREATED',
        entity: 'Vendor',
        entityId: newVendor.id,
        meta: { createdBy: 'admin', vendorEmail: email },
      },
    });

    return { vendorId: newVendor.id, userId: newUser.id, businessName: newVendor.businessName };
  });

  // Admin-created accounts skip self sign-up, so link any matching pipeline lead here.
  void linkLeadForUser(result.userId);
  return apiResponse.success(res, 'Vendor account created successfully.', result, 201);
});

// GET /admin/admins
export const listAdminUsers = catchAsync(async (_req: Request, res: Response) => {
  const adminRoles = ['SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN'] as unknown as Role[];
  const admins = await prisma.user.findMany({
    where: { role: { in: adminRoles } },
    select: { id: true, name: true, email: true, role: true, isActive: true, mfaEnabled: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  return apiResponse.success(res, 'Admin users fetched.', admins);
});

// POST /admin/admins/:id/reset-mfa — for a lost phone. Clears the authenticator and ends the
// person's session; at their next sign-in they set 2FA up again (password + emailed code).
export const resetAdminMfa = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  if (id === req.user!.userId) {
    return apiResponse.error(res, 'You cannot reset your own two-factor sign-in. Ask another super admin.', 400);
  }
  const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
  if (!target) return apiResponse.error(res, 'User not found.', 404);

  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { mfaEnabled: false, mfaSecret: null, refreshToken: null } }),
    prisma.auditLog.create({
      data: { userId: req.user!.userId, action: 'MFA_RESET', entity: 'User', entityId: id },
    }),
  ]);
  return apiResponse.success(res, 'Two-factor sign-in reset. They will set it up again at their next sign-in.');
});

// POST /admin/admins
export const createAdminUser = catchAsync(async (req: AuthRequest, res: Response) => {
  const { name, email, password, role } = req.body;

  const ADMIN_ROLES = ['OPERATIONS_ADMIN', 'SUPPORT_ADMIN'];
  if (!name?.trim() || !email?.trim() || !password) {
    return apiResponse.error(res, 'Name, email, and password are required.', 400);
  }
  if (!ADMIN_ROLES.includes(role)) {
    return apiResponse.error(res, 'Role must be OPERATIONS_ADMIN or SUPPORT_ADMIN.', 400);
  }

  const existing = await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });
  if (existing) return apiResponse.error(res, 'Email already registered.', 409);

  const hashed = await bcrypt.hash(password, 10);
  const referralCode = generateReferralCode();

  const newUser = await prisma.user.create({
    data: {
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password: hashed,
      role: role as unknown as Role,
      referralCode,
      isEmailVerified: true,
      isActive: true,
      ...signupOrigin(req, 'admin'),
    },
    select: { id: true, name: true, email: true, role: true, createdAt: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'ADMIN_CREATED',
      entity: 'User',
      entityId: newUser.id,
      meta: { role, createdEmail: email },
    },
  });

  return apiResponse.success(res, 'Admin user created.', newUser, 201);
});

// PATCH /admin/admins/:id/role
export const updateAdminRole = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { role } = req.body;

  const ADMIN_ROLES = ['OPERATIONS_ADMIN', 'SUPPORT_ADMIN'];
  if (!ADMIN_ROLES.includes(role)) {
    return apiResponse.error(res, 'Role must be OPERATIONS_ADMIN or SUPPORT_ADMIN.', 400);
  }

  const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
  if (!target) return apiResponse.error(res, 'User not found.', 404);
  if (target.role === Role.SUPER_ADMIN) {
    return apiResponse.error(res, 'Super admin role cannot be modified.', 403);
  }

  const updated = await prisma.user.update({
    where: { id },
    data: { role: role as unknown as Role },
    select: { id: true, name: true, email: true, role: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'ADMIN_ROLE_CHANGED',
      entity: 'User',
      entityId: id,
      meta: { from: target.role, to: role },
    },
  });

  return apiResponse.success(res, 'Admin role updated.', updated);
});

// DELETE /admin/admins/:id
export const deactivateAdminUser = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  if (id === req.user!.userId) {
    return apiResponse.error(res, 'You cannot deactivate your own account.', 400);
  }

  const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
  if (!target) return apiResponse.error(res, 'User not found.', 404);
  if (target.role === Role.SUPER_ADMIN) {
    return apiResponse.error(res, 'Super admin accounts cannot be deactivated.', 403);
  }

  await prisma.user.update({ where: { id }, data: { isActive: false } });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'ADMIN_DEACTIVATED',
      entity: 'User',
      entityId: id,
    },
  });

  return apiResponse.success(res, 'Admin user deactivated.');
});

// POST /admin/kyc/reveal { kind: 'RIDER_NIN' | 'VENDOR_ID', id, reason }
// The full identity number is never listed. Revealing it needs a reason and is written to the audit log
// (the number itself is not).
export const revealKycNumber = catchAsync(async (req: AuthRequest, res: Response) => {
  const { kind, id, reason } = req.body as { kind?: string; id?: string; reason?: string };
  if ((kind !== 'RIDER_NIN' && kind !== 'VENDOR_ID') || !id) return apiResponse.error(res, 'kind and id are required.', 400);
  if (!reason || reason.trim().length < 10) return apiResponse.error(res, 'Give a reason of at least 10 characters.', 400);

  const stored = kind === 'RIDER_NIN'
    ? (await prisma.riderDocument.findUnique({ where: { riderId: id }, select: { ninNumber: true } }))?.ninNumber
    : (await prisma.vendorDocument.findUnique({ where: { vendorId: id }, select: { number: true } }))?.number;
  if (!stored) return apiResponse.error(res, 'No identity number on file.', 404);

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'KYC_NUMBER_REVEALED',
      entity: kind === 'RIDER_NIN' ? 'RiderDocument' : 'VendorDocument',
      entityId: id,
      meta: { kind, reason: reason.trim().slice(0, 300) },
    },
  });
  return apiResponse.success(res, 'Revealed.', { value: readId(stored) });
});

// POST /admin/riders/create
export const adminCreateRider = catchAsync(async (req: AuthRequest, res: Response) => {
  const {
    name, email, phone, password, vehicleType, plateNumber,
    ninNumber, ninImageUrl, selfieUrl, vehicleImageUrl,
    guarantorName, guarantorPhone, guarantorAddress,
  } = req.body;

  if (!name?.trim() || !email?.trim() || !password || !vehicleType?.trim()) {
    return apiResponse.error(res, 'Name, email, password, and vehicle type are required.', 400);
  }
  if (ninNumber?.trim() && !/^\d{11}$/.test(ninNumber.trim())) return apiResponse.error(res, 'The NIN must be exactly 11 digits.', 400);

  const existing = await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });
  if (existing) return apiResponse.error(res, 'Email already registered.', 409);

  const ninImg = canonicalKycUrl(ninImageUrl);
  const riderSelfie = canonicalKycUrl(selfieUrl);
  const vehicleImg = canonicalKycUrl(vehicleImageUrl);
  if ((ninImageUrl && !ninImg) || (selfieUrl && !riderSelfie) || (vehicleImageUrl && !vehicleImg)) {
    return apiResponse.error(res, 'A document photo was not uploaded correctly. Please upload it again.', 400);
  }

  { const bad = await verifyUploads([ninImg, riderSelfie, vehicleImg]); if (bad) return apiResponse.error(res, bad, 400); }
  const hashed = await bcrypt.hash(password, 10);
  const referralCode = generateReferralCode();

  const result = await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password: hashed,
        role: 'RIDER',
        referralCode,
        isEmailVerified: true,
        isActive: true,
        ...signupOrigin(req, 'admin'),
        ...(phone?.trim() ? { phone: phone.trim() } : {}),
      },
    });

    const newRider = await tx.rider.create({
      data: {
        userId: newUser.id,
        vehicleType: vehicleType.trim(),
        ...(plateNumber?.trim() ? { plateNumber: plateNumber.trim().toUpperCase() } : {}),
      },
    });

    // Keep whatever was collected, even before the rider has their NIN to hand.
    if ([ninNumber, ninImg, riderSelfie, vehicleImg, guarantorName, guarantorPhone, guarantorAddress].some(v => v?.trim())) {
      await tx.riderDocument.create({
        data: {
          riderId: newRider.id,
          ninNumber: ninNumber?.trim() ? encryptId(ninNumber.trim()) : '',
          ...(ninImg          ? { ninImageUrl: ninImg }                      : {}),
          ...(riderSelfie      ? { selfieUrl: riderSelfie }                   : {}),
          ...(vehicleImg       ? { vehicleImageUrl: vehicleImg }              : {}),
          ...(guarantorName?.trim()    ? { guarantorName: guarantorName.trim() }       : {}),
          ...(guarantorPhone?.trim()   ? { guarantorPhone: guarantorPhone.trim() }     : {}),
          ...(guarantorAddress?.trim() ? { guarantorAddress: guarantorAddress.trim() } : {}),
        },
      });
    }

    await tx.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'RIDER_CREATED',
        entity: 'Rider',
        entityId: newRider.id,
        meta: { createdBy: 'admin', riderEmail: email },
      },
    });

    return { riderId: newRider.id, userId: newUser.id, name: newUser.name };
  });

  void linkLeadForUser(result.userId);
  return apiResponse.success(res, 'Rider account created successfully.', result, 201);
});

const TERMINAL_ORDER_STATUSES: OrderStatus[] = ['DELIVERED', 'CANCELLED'];

async function softDeleteUser(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  target: { userId: string; email: string; phone: string | null },
  entity: 'Customer' | 'Vendor' | 'Rider',
  entityId: string,
  action: string,
  extraMeta: Record<string, unknown> = {},
): Promise<string[]> {
  await tx.user.update({
    where: { id: target.userId },
    data: {
      isActive: false,
      deletedAt: new Date(),
      email: `deleted-${target.userId}@deleted.gobuyme.local`,
      googleId: null,
      appleId: null,
      appleRefreshToken: null,
      phone: null,
      refreshToken: null,
      pushToken: null,
      analyticsOptIn: false,
    },
  });
  await tx.appEvent.deleteMany({ where: { userId: target.userId } });
  // Same erasure as self-deletion: name, avatar, addresses, carts, notifications, chat text, identity documents.
  const erased = await eraseAccountData(tx, target.userId);

  await tx.auditLog.create({
    data: {
      userId: actorUserId,
      action,
      entity,
      entityId,
      // The audit log is permanent, so it keeps only a hash of the email and the last digits of the phone.
      meta: { emailHash: hashForAudit(target.email), phoneLast4: lastFour(target.phone), ...extraMeta },
    },
  });
  return erased.imageUrls;
}

// DELETE /admin/vendors/:id
export const deleteVendor = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, businessName: true, userId: true, user: { select: { email: true, phone: true } } },
  });

  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const activeOrder = await prisma.order.findFirst({
    where: { vendorId: vendor.id, status: { notIn: TERMINAL_ORDER_STATUSES } },
  });
  if (activeOrder) {
    return apiResponse.error(res, 'This vendor has an order in progress and cannot be deleted yet.', 409);
  }

  let erasedImages: string[] = [];
  await prisma.$transaction(async (tx) => {
    if (await holdsOtherLiveRole(tx, vendor.userId, 'VENDOR')) {
      // The person is also a rider/customer: remove only the business, keep the account.
      await tx.auditLog.create({
        data: { userId: req.user!.userId, action: 'VENDOR_ADMIN_DELETED', entity: 'Vendor', entityId: id, meta: { businessName: vendor.businessName, accountKept: true } },
      });
    } else {
      erasedImages = await softDeleteUser(
        tx, req.user!.userId,
        { userId: vendor.userId, email: vendor.user.email, phone: vendor.user.phone },
        'Vendor', id, 'VENDOR_ADMIN_DELETED', { businessName: vendor.businessName },
      );
    }
    await tx.vendor.update({
      where: { id: vendor.id },
      data: { approvalStatus: 'SUSPENDED', businessName: deletedVendorName(vendor.businessName, vendor.id) },
    });
  });

  void deleteStoredImages(erasedImages);
  return apiResponse.success(res, 'Vendor deleted successfully.', { id, businessName: vendor.businessName });
});

// DELETE /admin/customers/:id
export const deleteCustomer = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const customer = await prisma.customer.findUnique({
    where: { id },
    select: { id: true, userId: true, user: { select: { name: true, email: true, phone: true } } },
  });

  if (!customer) return apiResponse.error(res, 'Customer not found.', 404);

  const activeOrder = await prisma.order.findFirst({
    where: { customerId: customer.id, status: { notIn: TERMINAL_ORDER_STATUSES } },
  });
  if (activeOrder) {
    return apiResponse.error(res, 'This customer has an order in progress and cannot be deleted yet.', 409);
  }

  const holdsBusinessRole = await prisma.$transaction((tx) => holdsOtherLiveRole(tx, customer.userId, 'CUSTOMER'));
  if (holdsBusinessRole) {
    return apiResponse.error(res, 'This account is also a vendor or rider. Delete that role first.', 409);
  }

  let erasedImages: string[] = [];
  await prisma.$transaction(async (tx) => {
    erasedImages = await softDeleteUser(
      tx, req.user!.userId,
      { userId: customer.userId, email: customer.user.email, phone: customer.user.phone },
      'Customer', id, 'CUSTOMER_ADMIN_DELETED', { customerName: customer.user.name },
    );
  });

  void deleteStoredImages(erasedImages);
  return apiResponse.success(res, 'Customer deleted successfully.', { id, name: customer.user.name });
});

// DELETE /admin/riders/:id
export const deleteRider = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const rider = await prisma.rider.findUnique({
    where: { id },
    select: { id: true, userId: true, user: { select: { name: true, email: true, phone: true } } },
  });

  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const activeOrder = await prisma.order.findFirst({
    where: { riderId: rider.id, status: { notIn: TERMINAL_ORDER_STATUSES } },
  });
  if (activeOrder) {
    return apiResponse.error(res, 'This rider has a delivery in progress and cannot be deleted yet.', 409);
  }

  let erasedImages: string[] = [];
  await prisma.$transaction(async (tx) => {
    if (await holdsOtherLiveRole(tx, rider.userId, 'RIDER')) {
      // The person is also a vendor/customer: remove only the rider role, keep the account.
      await tx.auditLog.create({
        data: { userId: req.user!.userId, action: 'RIDER_ADMIN_DELETED', entity: 'Rider', entityId: id, meta: { riderName: rider.user.name, accountKept: true } },
      });
    } else {
      erasedImages = await softDeleteUser(
        tx, req.user!.userId,
        { userId: rider.userId, email: rider.user.email, phone: rider.user.phone },
        'Rider', id, 'RIDER_ADMIN_DELETED', { riderName: rider.user.name },
      );
    }
    await tx.rider.update({ where: { id: rider.id }, data: { approvalStatus: 'SUSPENDED' } });
  });

  void deleteStoredImages(erasedImages);
  return apiResponse.success(res, 'Rider deleted successfully.', { id, name: rider.user.name });
});

// DELETE /admin/orders/:id
export const deleteAdminOrder = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, orderNumber: true, status: true },
  });

  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  // Admin can hard-delete an order in any status. Related financial and
  // messaging records are removed alongside it so nothing is left orphaned.
  await prisma.$transaction(async (tx) => {
    // These reference the order without a cascade rule, so clear them first.
    await tx.vendorIncident.deleteMany({ where: { orderId: id } });
    await tx.earning.deleteMany({ where: { orderId: id } });
    await tx.vendorPayout.deleteMany({ where: { orderId: id } });
    // CreditTransaction rows are an immutable ledger — leave them, their
    // orderId reference is unconstrained and harmless once the order is gone.

    // OrderItem, Conversation (+ Message) and OfferRedemption cascade on delete.
    await tx.order.delete({ where: { id } });

    await tx.auditLog.create({
      data: {
        userId: req.user!.userId,
        action: 'ORDER_ADMIN_DELETED',
        entity: 'Order',
        entityId: id,
        meta: { orderNumber: order.orderNumber, status: order.status },
      },
    });
  });

  return apiResponse.success(res, 'Order deleted successfully.', { id, orderNumber: order.orderNumber });
});

// PATCH /admin/vendors/:id/feature
export const featureVendor = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { isFeatured, featuredUntil, displayOrder } = req.body as {
    isFeatured?: boolean;
    featuredUntil?: string | null;
    displayOrder?: number;
  };

  const vendor = await prisma.vendor.findUnique({ where: { id }, select: { id: true, businessName: true } });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const data: Prisma.VendorUpdateInput = {};
  if (typeof isFeatured === 'boolean') data.isFeatured = isFeatured;
  if (featuredUntil !== undefined) {
    data.featuredUntil = featuredUntil ? new Date(featuredUntil) : null;
  }
  if (typeof displayOrder === 'number') data.displayOrder = Math.max(0, Math.round(displayOrder));

  const updated = await prisma.vendor.update({
    where: { id },
    data,
    select: { id: true, businessName: true, isFeatured: true, featuredUntil: true, displayOrder: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'VENDOR_FEATURE_UPDATED',
      entity: 'Vendor',
      entityId: id,
      meta: { businessName: vendor.businessName, isFeatured: updated.isFeatured, displayOrder: updated.displayOrder },
    },
  });

  return apiResponse.success(res, 'Vendor feature settings updated.', updated);
});

// POST /admin/vendors/:id/regeocode
// Vendor coordinates normally self-heal the next time the vendor edits their own profile
// (updateMyVendorProfile retries the geocode whenever latitude/longitude is null). But a
// vendor who never touches their profile again after a failed initial geocode stays stuck
// with no coordinates indefinitely, silently blocking delivery-fee calculation for every
// customer trying to order from them. This gives ops a way to retry it directly.
export const regeocodeVendor = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const vendor = await prisma.vendor.findUnique({
    where: { id },
    select: { id: true, businessName: true, address: true, city: true, state: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const coords = await forwardGeocodeVendorAddress(vendor.address, vendor.city, vendor.state);
  if (!coords) {
    return apiResponse.error(
      res,
      'Could not resolve coordinates for this vendor\'s address. Check that address/city/state are correct.',
      400,
    );
  }

  const updated = await prisma.vendor.update({
    where: { id },
    data: { latitude: coords.lat, longitude: coords.lng },
    select: { id: true, latitude: true, longitude: true },
  });

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'VENDOR_REGEOCODED',
      entity: 'Vendor',
      entityId: id,
      meta: { businessName: vendor.businessName, latitude: updated.latitude, longitude: updated.longitude },
    },
  });

  return apiResponse.success(res, 'Vendor coordinates updated.', updated);
});

// GET /admin/security/blocked-ips
export const listBlockedIps = catchAsync(async (_req: AuthRequest, res: Response) => {
  const { getBlockedIps } = await import('../services/ip-blocker.service');
  const blocked = await getBlockedIps();
  return apiResponse.success(res, 'Blocked IPs retrieved.', blocked);
});

// POST /admin/security/block-ip
export const blockIpManually = catchAsync(async (req: AuthRequest, res: Response) => {
  const { ip, reason } = req.body;

  if (!ip || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    return apiResponse.error(res, 'Invalid IP address.', 400);
  }
  if (!reason || typeof reason !== 'string' || reason.length < 5) {
    return apiResponse.error(res, 'Reason must be at least 5 characters.', 400);
  }

  const { blockIpAddress } = await import('../services/ip-blocker.service');
  const blocked = await blockIpAddress(ip, reason, req.user!.userId);

  if (!blocked) {
    return apiResponse.error(res, 'Failed to block IP.', 500);
  }

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'IP_BLOCKED_MANUAL',
      entity: 'SecurityIP',
      entityId: ip,
      meta: { reason },
    },
  });

  return apiResponse.success(res, 'IP blocked successfully.', { ip, reason });
});

// DELETE /admin/security/unblock-ip/:ip
export const unblockIpManually = catchAsync(async (req: AuthRequest, res: Response) => {
  const { ip } = req.params;

  if (!ip || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    return apiResponse.error(res, 'Invalid IP address.', 400);
  }

  const { unblockIpAddress } = await import('../services/ip-blocker.service');
  const unblocked = await unblockIpAddress(ip);

  if (!unblocked) {
    return apiResponse.error(res, 'Failed to unblock IP. IP may not be in blocklist.', 500);
  }

  await prisma.auditLog.create({
    data: {
      userId: req.user!.userId,
      action: 'IP_UNBLOCKED_MANUAL',
      entity: 'SecurityIP',
      entityId: ip,
      meta: {},
    },
  });

  return apiResponse.success(res, 'IP unblocked successfully.', { ip });
});
