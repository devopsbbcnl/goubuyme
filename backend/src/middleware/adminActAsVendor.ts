import { RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { AuthRequest } from './auth.middleware';
import { notifyUser } from '../services/notification.service';

/** Audit action for every change staff make to a store on the vendor's behalf. */
export const ADMIN_VENDOR_EDIT = 'ADMIN_VENDOR_EDIT';

/** The vendor hears about staff edits at most once in this window, however many changes are made. */
const NOTIFY_WINDOW_MS = 30 * 60 * 1000;

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Keeps the audit row small: long strings are cut, nested lists summarised. */
const summariseBody = (body: unknown): Prisma.InputJsonValue | undefined => {
  if (!body || typeof body !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value.length > 200 ? `${value.slice(0, 200)}…` : value;
    else if (Array.isArray(value)) out[key] = value.length > 20 ? `[${value.length} entries]` : value;
    else out[key] = value;
  }
  return out as Prisma.InputJsonValue;
};

/**
 * Lets staff run the vendor's own store controllers (menu, hours, open/close) on a store they name
 * in the URL. It sets `req.vendorId`, which `actingVendorWhere` already honours, so the vendor's
 * own validation runs unchanged. Every successful change is written to the audit log with the staff
 * member as actor, and the store owner (and branch manager, if any) is told that staff edited it.
 */
export const adminActAsVendor: RequestHandler = async (request, res, next) => {
  const req = request as AuthRequest;
  try {
    const vendorId = req.params.vendorId;
    const vendor = await prisma.vendor.findUnique({
      where: { id: vendorId },
      select: { id: true, userId: true, managerUserId: true, businessName: true },
    });
    if (!vendor) {
      apiResponse.error(res, 'Vendor not found.', 404);
      return;
    }
    req.vendorId = vendor.id;

    if (MUTATING.has(req.method)) {
      const adminId = req.user!.userId;
      const path = req.originalUrl.split('?')[0].replace(/^.*\/manage/, '') || '/';
      const body = summariseBody(req.body);
      res.on('finish', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return;
        void recordEdit(adminId, vendor, req.method, path, body).catch(() => {});
      });
    }
    next();
  } catch (err) {
    next(err);
  }
};

async function recordEdit(
  adminId: string,
  vendor: { id: string; userId: string; managerUserId: string | null; businessName: string },
  method: string,
  path: string,
  body: Prisma.InputJsonValue | undefined,
) {
  const recent = await prisma.auditLog.count({
    where: {
      action: ADMIN_VENDOR_EDIT,
      entity: 'Vendor',
      entityId: vendor.id,
      createdAt: { gte: new Date(Date.now() - NOTIFY_WINDOW_MS) },
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: adminId,
      action: ADMIN_VENDOR_EDIT,
      entity: 'Vendor',
      entityId: vendor.id,
      meta: { method, path, ...(body !== undefined ? { body } : {}) },
    },
  });

  if (recent > 0) return;
  const what = path.startsWith('/menu') ? 'menu' : 'store hours or open status';
  const payload = {
    title: 'GoBuyMe support updated your store',
    body: `Our team made changes to your ${what} for ${vendor.businessName}. Contact support if you have questions.`,
    type: 'ADMIN_STORE_UPDATE',
    data: { vendorId: vendor.id },
    role: 'VENDOR' as const,
  };
  const recipients = [vendor.userId, vendor.managerUserId].filter((id): id is string => !!id);
  await Promise.all(recipients.map((id) => notifyUser(id, payload).catch(() => {})));
}
