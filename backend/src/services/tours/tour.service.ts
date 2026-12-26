import prisma from '../../config/db';
import {
  Checklist, TourState, TourStatus, findTour, riderChecklist, tourStates, vendorChecklist,
} from './rules';

/** The active role's tours and what each should do now. */
export async function getTourStates(userId: string, role: string): Promise<TourState[]> {
  const rows = await prisma.tourProgress.findMany({
    where: { userId },
    select: { tourId: true, version: true, status: true, step: true },
  });
  return tourStates(role, rows);
}

/** Saves progress. The caller has already checked the update with checkProgressUpdate. */
export async function saveTourProgress(
  userId: string,
  tourId: string,
  status: TourStatus,
  step: number | undefined,
): Promise<void> {
  const tour = findTour(tourId)!;
  const completedAt = status === 'COMPLETED' ? new Date() : null;
  await prisma.tourProgress.upsert({
    where: { userId_tourId: { userId, tourId } },
    create: { userId, tourId, version: tour.version, status, step: step ?? 0, completedAt },
    update: { version: tour.version, status, ...(step !== undefined ? { step } : {}), completedAt },
  });
}

/**
 * The getting-started checklist for the active role, from the account's real records.
 * Null for roles without one (customers, staff), for a vendor who has not created a store yet,
 * and for branch managers (payouts and documents belong to the owner).
 */
export async function getChecklist(userId: string, role: string): Promise<Checklist | null> {
  if (role === 'VENDOR') {
    const vendor = await prisma.vendor.findUnique({
      where: { mainOwnerId: userId },
      select: {
        logo: true,
        coverImage: true,
        openingTime: true,
        closingTime: true,
        payoutAccount: { select: { id: true } },
        document: { select: { status: true } },
        _count: { select: { menuItems: true, businessHours: true } },
      },
    });
    if (!vendor) return null;
    return vendorChecklist({
      hasLogo: !!vendor.logo,
      hasCover: !!vendor.coverImage,
      menuItemCount: vendor._count.menuItems,
      hasBusinessHours: vendor._count.businessHours > 0 || (!!vendor.openingTime && !!vendor.closingTime),
      hasPayoutAccount: !!vendor.payoutAccount,
      identityStatus: vendor.document?.status ?? null,
    });
  }

  if (role === 'RIDER') {
    const rider = await prisma.rider.findUnique({
      where: { userId },
      select: {
        isOnline: true,
        companyId: true,
        user: { select: { avatar: true } },
        payoutAccount: { select: { id: true } },
        document: { select: { status: true } },
        _count: { select: { deliveries: true } },
      },
    });
    if (!rider) return null;
    return riderChecklist({
      hasAvatar: !!rider.user.avatar,
      documentStatus: rider.document?.status ?? null,
      hasPayoutAccount: !!rider.payoutAccount,
      inFleet: !!rider.companyId,
      hasGoneOnline: rider.isOnline || rider._count.deliveries > 0,
    });
  }

  return null;
}
