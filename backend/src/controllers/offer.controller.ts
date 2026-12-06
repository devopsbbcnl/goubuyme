import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { verifyUploads } from '../services/uploadVerification.service';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { isReviewer, reviewVendorIds } from '../services/reviewAccess';
import { offerInputProblem } from '../services/offerRules';

const formatDiscount = (discount: number, isPercent: boolean): string => {
  if (discount === 0 && !isPercent) return 'Free Delivery';
  if (isPercent) return `${discount}% OFF`;
  return `₦${discount.toLocaleString()} OFF`;
};

const deriveType = (discount: number, isPercent: boolean): 'percent' | 'flat' | 'free_delivery' => {
  if (discount === 0 && !isPercent) return 'free_delivery';
  if (isPercent) return 'percent';
  return 'flat';
};

const liveWhere = (now: Date): Prisma.OfferWhereInput => ({
  isActive: true,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

// GET /api/v1/offers
export const getOffers = catchAsync(async (req: Request, res: Response) => {
  const now = new Date();
  // Offers tied to a review-only vendor are only shown to the reviewer accounts.
  const hiddenVendorIds = (await isReviewer((req as AuthRequest).user?.userId)) ? [] : await reviewVendorIds();
  const offers = await prisma.offer.findMany({
    where: {
      ...liveWhere(now),
      ...(hiddenVendorIds.length ? { AND: [{ OR: [{ vendorId: null }, { vendorId: { notIn: hiddenVendorIds } }] }] } : {}),
    },
    select: {
      id: true, title: true, description: true, code: true,
      discount: true, isPercent: true, expiresAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  const data = offers.map(o => ({
    id: o.id,
    code: o.code ?? '',
    title: o.title,
    description: o.description ?? '',
    discount: formatDiscount(o.discount, o.isPercent),
    expiry: o.expiresAt
      ? o.expiresAt.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
      : 'No expiry',
    used: false,
    type: deriveType(o.discount, o.isPercent),
  }));

  return apiResponse.success(res, 'Offers fetched.', data);
});

// GET /api/v1/offers/featured — public, no auth. The one offer the website advertises, or null.
// Only platform-wide offers with a code qualify, so the website never advertises something
// a visitor can't use.
export const getFeaturedOffer = catchAsync(async (_req: Request, res: Response) => {
  const offer = await prisma.offer.findFirst({
    where: { ...liveWhere(new Date()), isFeatured: true, vendorId: null, code: { not: null } },
    select: { code: true, title: true, description: true, discount: true, isPercent: true, minOrder: true, firstOrderOnly: true, expiresAt: true },
  });
  res.set('Cache-Control', 'public, max-age=60');
  if (!offer) return apiResponse.success(res, 'No featured offer.', null);
  return apiResponse.success(res, 'Featured offer.', {
    code: offer.code,
    title: offer.title,
    description: offer.description ?? '',
    discount: formatDiscount(offer.discount, offer.isPercent),
    type: deriveType(offer.discount, offer.isPercent),
    minOrder: offer.minOrder,
    firstOrderOnly: offer.firstOrderOnly,
    expiresAt: offer.expiresAt,
  });
});

// GET /api/v1/admin/offers
export const listAdminOffers = catchAsync(async (_req: AuthRequest, res: Response) => {
  const offers = await prisma.offer.findMany({
    orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
    include: { _count: { select: { redemptions: true } } },
  });
  const vendorIds = [...new Set(offers.map(o => o.vendorId).filter((v): v is string => !!v))];
  const vendors = vendorIds.length
    ? await prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, businessName: true } })
    : [];
  const vendorName = new Map(vendors.map(v => [v.id, v.businessName]));
  const data = offers.map(({ _count, ...o }) => ({
    ...o,
    vendorName: o.vendorId ? vendorName.get(o.vendorId) ?? null : null,
    redemptions: _count.redemptions,
    discountLabel: formatDiscount(o.discount, o.isPercent),
    type: deriveType(o.discount, o.isPercent),
  }));
  return apiResponse.success(res, 'Offers fetched.', data);
});

const audit = (userId: string, action: string, entityId: string, meta: Record<string, unknown>) =>
  prisma.auditLog.create({
    data: { userId, action, entity: 'Offer', entityId, meta: meta as Prisma.InputJsonValue },
  }).catch(() => {});

const isUniqueClash = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

// POST /api/v1/admin/offers
export const createOffer = catchAsync(async (req: AuthRequest, res: Response) => {
  const { title, description, imageUrl, code, discount, isPercent, minOrder, vendorId, expiresAt, isActive, firstOrderOnly, isFeatured } = req.body;
  { const bad = await verifyUploads([imageUrl]); if (bad) return apiResponse.error(res, bad, 400); }

  const problem = offerInputProblem({ title, code, discount, isPercent: isPercent ?? true, minOrder, vendorId, isFeatured }, true);
  if (problem) return apiResponse.error(res, problem, 400);

  try {
    const offer = await prisma.$transaction(async tx => {
      if (isFeatured === true) await tx.offer.updateMany({ where: { isFeatured: true }, data: { isFeatured: false } });
      return tx.offer.create({
        data: {
          title: String(title).trim(),
          description: description ? String(description).trim() : null,
          imageUrl,
          code: code ? String(code).trim().toUpperCase() : null,
          discount: Number(discount),
          isPercent: isPercent ?? true,
          minOrder: minOrder != null && minOrder !== '' ? Number(minOrder) : 0,
          vendorId: vendorId || null,
          expiresAt: expiresAt ? new Date(expiresAt) : null,
          isActive: isActive ?? true,
          firstOrderOnly: firstOrderOnly === true,
          isFeatured: isFeatured === true,
        },
      });
    });
    await audit(req.user!.userId, 'CREATE_OFFER', offer.id, { code: offer.code, title: offer.title });
    return apiResponse.success(res, 'Offer created.', offer, 201);
  } catch (e) {
    if (isUniqueClash(e)) return apiResponse.error(res, 'Another offer already uses this code.', 409);
    throw e;
  }
});

// PATCH /api/v1/admin/offers/:id
export const updateOffer = catchAsync(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { title, description, imageUrl, code, discount, isPercent, minOrder, vendorId, expiresAt, isActive, firstOrderOnly, isFeatured } = req.body;
  { const bad = await verifyUploads([imageUrl]); if (bad) return apiResponse.error(res, bad, 400); }

  const existing = await prisma.offer.findUnique({ where: { id } });
  if (!existing) return apiResponse.error(res, 'Offer not found.', 404);

  // Validate the offer as it will be after this change.
  const problem = offerInputProblem({
    title: title ?? existing.title,
    code: code !== undefined ? code : existing.code,
    discount: discount ?? existing.discount,
    isPercent: isPercent ?? existing.isPercent,
    minOrder: minOrder ?? existing.minOrder,
    vendorId: vendorId !== undefined ? vendorId : existing.vendorId,
    isFeatured: isFeatured ?? existing.isFeatured,
  }, false);
  if (problem) return apiResponse.error(res, problem, 400);

  try {
    const offer = await prisma.$transaction(async tx => {
      if (isFeatured === true) await tx.offer.updateMany({ where: { isFeatured: true, id: { not: id } }, data: { isFeatured: false } });
      return tx.offer.update({
        where: { id },
        data: {
          ...(title !== undefined && { title: String(title).trim() }),
          ...(description !== undefined && { description: description ? String(description).trim() : null }),
          ...(imageUrl !== undefined && { imageUrl }),
          ...(code !== undefined && { code: code ? String(code).trim().toUpperCase() : null }),
          ...(discount !== undefined && { discount: Number(discount) }),
          ...(isPercent !== undefined && { isPercent }),
          ...(minOrder !== undefined && { minOrder: minOrder === '' || minOrder === null ? 0 : Number(minOrder) }),
          ...(vendorId !== undefined && { vendorId: vendorId || null }),
          ...(expiresAt !== undefined && { expiresAt: expiresAt ? new Date(expiresAt) : null }),
          ...(isActive !== undefined && { isActive }),
          ...(firstOrderOnly !== undefined && { firstOrderOnly: firstOrderOnly === true }),
          ...(isFeatured !== undefined && { isFeatured: isFeatured === true }),
        },
      });
    });
    await audit(req.user!.userId, 'UPDATE_OFFER', offer.id, { changes: Object.keys(req.body ?? {}) });
    return apiResponse.success(res, 'Offer updated.', offer);
  } catch (e) {
    if (isUniqueClash(e)) return apiResponse.error(res, 'Another offer already uses this code.', 409);
    throw e;
  }
});
