import { Response } from 'express';
import prisma from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';
import { canonicalKycUrl, KYC_IMAGE_FIELDS } from '../services/kycStorage.service';
import { parseRiderDocument, parseRiderProfile } from '../services/riderEdit.rules';
import { verifyUploads } from '../services/uploadVerification.service';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { encryptId } from '../utils/crypto';

// Staff filling in or correcting a rider's details, e.g. on site or when the rider sends them in.
// Email and password are not editable here: they are how the rider signs in.

const audit = (actorId: string, riderId: string, action: string, fields: string[]) =>
  // Field names only: the values are personal data.
  prisma.auditLog.create({ data: { userId: actorId, action, entity: 'Rider', entityId: riderId, meta: { fields } } });

// PATCH /admin/riders/:id
export const adminUpdateRider = catchAsync(async (req: AuthRequest, res: Response) => {
  const parsed = parseRiderProfile(req.body ?? {});
  if (parsed.error !== undefined) return apiResponse.error(res, parsed.error, 400);
  const { name, phone, vehicleType, plateNumber } = parsed.data;

  const rider = await prisma.rider.findUnique({ where: { id: req.params.id }, select: { id: true, userId: true, user: { select: { phone: true } } } });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const phoneChanged = phone !== undefined && phone !== rider.user.phone;
  if (phoneChanged && phone) {
    const taken = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (taken && taken.id !== rider.userId) return apiResponse.error(res, 'This phone number is already linked to another account.', 409);
  }

  await prisma.$transaction([
    // A new number has not been proved by SMS.
    prisma.user.update({ where: { id: rider.userId }, data: { name, ...(phoneChanged ? { phone, isPhoneVerified: false } : {}) } }),
    prisma.rider.update({ where: { id: rider.id }, data: { vehicleType, plateNumber } }),
  ]);
  await audit(req.user!.userId, rider.id, 'RIDER_UPDATED', Object.keys(parsed.data));
  return apiResponse.success(res, 'Rider updated.');
});

// PATCH /admin/riders/:id/document
export const adminSaveRiderDocument = catchAsync(async (req: AuthRequest, res: Response) => {
  const parsed = parseRiderDocument(req.body ?? {});
  if (parsed.error !== undefined) return apiResponse.error(res, parsed.error, 400);
  const { ninNumber, ...guarantor } = parsed.data;

  const images: Partial<Record<(typeof KYC_IMAGE_FIELDS.riderDocument)[number], string | null>> = {};
  for (const field of KYC_IMAGE_FIELDS.riderDocument) {
    const sent = req.body?.[field];
    if (sent === undefined) continue;
    const reference = canonicalKycUrl(sent);
    if (sent && !reference) return apiResponse.error(res, 'A document photo was not uploaded correctly. Please upload it again.', 400);
    images[field] = reference ?? null;
  }
  const bad = await verifyUploads(Object.values(images));
  if (bad) return apiResponse.error(res, bad, 400);

  const rider = await prisma.rider.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!rider) return apiResponse.error(res, 'Rider not found.', 404);

  const changes = { ...guarantor, ...images, ...(ninNumber ? { ninNumber: encryptId(ninNumber) } : {}) };
  const fields = Object.keys(changes);
  if (!fields.length) return apiResponse.error(res, 'Nothing to save.', 400);

  await prisma.riderDocument.upsert({
    where: { riderId: rider.id },
    // The NIN can follow later: staff may only have the guarantor details so far.
    create: { riderId: rider.id, ...changes, ninNumber: ninNumber ? encryptId(ninNumber) : '' },
    // Changed details have not been reviewed.
    update: { ...changes, status: 'PENDING', reviewNote: null, rejectedItem: null },
  });
  await audit(req.user!.userId, rider.id, 'RIDER_DOCUMENT_EDITED', fields);
  return apiResponse.success(res, 'Documents saved.');
});
