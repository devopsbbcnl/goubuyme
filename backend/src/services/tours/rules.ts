/**
 * Guided tours and the getting-started checklist: pure rules (no database), unit-tested in
 * services/__tests__/tours.test.ts.
 *
 * A tour's steps live in each app (they point at that app's own screens); the backend only knows
 * which tours exist, who they are for, and their version. One tour id is shared by mobile and web,
 * so finishing a tour on one is remembered on the other.
 */

export type TourStatus = 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';

export interface TourDefinition {
  id: string;
  /** Active roles (the token's role) the tour is for. */
  roles: string[];
  /**
   * Raise this when a tour changes enough that people who finished or skipped it should be offered
   * it again. Never lower it, and never rename an id.
   */
  version: number;
  title: string;
}

const ADMIN_ROLES = ['SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN'];

export const TOURS: TourDefinition[] = [
  { id: 'customer.home', roles: ['CUSTOMER'], version: 1, title: 'Getting around GoBuyMe' },
  { id: 'customer.store', roles: ['CUSTOMER'], version: 1, title: 'Ordering from a store' },
  { id: 'customer.checkout', roles: ['CUSTOMER'], version: 1, title: 'Checking out' },
  { id: 'customer.tracking', roles: ['CUSTOMER'], version: 1, title: 'Tracking your order' },
  { id: 'vendor.dashboard', roles: ['VENDOR'], version: 1, title: 'Your store dashboard' },
  { id: 'vendor.menu', roles: ['VENDOR'], version: 1, title: 'Setting up your menu' },
  { id: 'vendor.orders', roles: ['VENDOR'], version: 1, title: 'Handling orders' },
  { id: 'vendor.earnings', roles: ['VENDOR'], version: 1, title: 'Earnings and payouts' },
  { id: 'vendor.promotions', roles: ['VENDOR'], version: 1, title: 'Promo cards' },
  { id: 'vendor.hours', roles: ['VENDOR'], version: 1, title: 'Opening hours' },
  { id: 'rider.dashboard', roles: ['RIDER'], version: 1, title: 'Your rider dashboard' },
  { id: 'rider.jobs', roles: ['RIDER'], version: 1, title: 'Finding jobs' },
  { id: 'rider.delivery', roles: ['RIDER'], version: 1, title: 'Making a delivery' },
  { id: 'rider.earnings', roles: ['RIDER'], version: 1, title: 'Earnings and payouts' },
  { id: 'admin.console', roles: ADMIN_ROLES, version: 1, title: 'The admin console' },
  { id: 'admin.vendors', roles: ADMIN_ROLES, version: 1, title: 'Approving vendors' },
  { id: 'admin.riders', roles: ADMIN_ROLES, version: 1, title: 'Approving riders' },
  { id: 'admin.orders', roles: ADMIN_ROLES, version: 1, title: 'Handling orders' },
  { id: 'admin.payouts', roles: ADMIN_ROLES, version: 2, title: 'Payouts' },
  { id: 'admin.settings', roles: ADMIN_ROLES, version: 1, title: 'Platform settings' },
];

export function findTour(tourId: string): TourDefinition | undefined {
  return TOURS.find((t) => t.id === tourId);
}

export function toursForRole(role: string): TourDefinition[] {
  return TOURS.filter((t) => t.roles.includes(role));
}

export interface StoredProgress {
  tourId: string;
  version: number;
  status: TourStatus;
  step: number;
}

export interface TourState {
  tourId: string;
  title: string;
  version: number;
  /** NEW = never started, or the tour has changed since it was finished or skipped. */
  status: 'NEW' | TourStatus;
  /** Step to open at: the saved step when resuming, otherwise 0. */
  step: number;
  /** True when the app should open the tour by itself (new, changed, or left half-way). */
  autoStart: boolean;
}

/** What each of the role's tours should do now, given what the person has already done. */
export function tourStates(role: string, progress: StoredProgress[]): TourState[] {
  const byId = new Map(progress.map((p) => [p.tourId, p]));
  return toursForRole(role).map((tour) => {
    const row = byId.get(tour.id);
    const base = { tourId: tour.id, title: tour.title, version: tour.version };
    if (!row || row.version < tour.version) {
      return { ...base, status: 'NEW' as const, step: 0, autoStart: true };
    }
    if (row.status === 'IN_PROGRESS') {
      return { ...base, status: row.status, step: Math.max(0, row.step), autoStart: true };
    }
    return { ...base, status: row.status, step: 0, autoStart: false };
  });
}

export const MAX_TOUR_STEP = 50;

/** Validates a progress update from an app. Returns an error message, or null when it is fine. */
export function checkProgressUpdate(
  role: string,
  tourId: string,
  body: { status?: unknown; step?: unknown },
): string | null {
  const tour = findTour(tourId);
  if (!tour) return 'Unknown tour.';
  if (!tour.roles.includes(role)) return 'This tour is not for your current role.';
  if (body.status !== 'IN_PROGRESS' && body.status !== 'COMPLETED' && body.status !== 'SKIPPED') {
    return 'status must be IN_PROGRESS, COMPLETED or SKIPPED.';
  }
  if (body.step !== undefined) {
    if (typeof body.step !== 'number' || !Number.isInteger(body.step) || body.step < 0 || body.step > MAX_TOUR_STEP) {
      return `step must be a whole number from 0 to ${MAX_TOUR_STEP}.`;
    }
  }
  return null;
}

// ── Getting-started checklist ────────────────────────────────────────────────────────────────────
// Worked out from the account's real records each time, never stored, so it cannot drift from what
// the person has actually done.

/**
 * Where an item sends the person. Each app maps these keys to its own screen, so the backend never
 * hard-codes a route.
 */
export type ChecklistTarget =
  | 'vendor.profile'
  | 'vendor.menu'
  | 'vendor.hours'
  | 'vendor.payout'
  | 'vendor.identity'
  | 'rider.profile'
  | 'rider.documents'
  | 'rider.payout'
  | 'rider.dashboard';

export interface ChecklistItem {
  key: string;
  title: string;
  hint: string;
  done: boolean;
  target: ChecklistTarget;
}

export interface Checklist {
  role: 'VENDOR' | 'RIDER';
  items: ChecklistItem[];
  doneCount: number;
  total: number;
  complete: boolean;
}

export interface VendorFacts {
  hasLogo: boolean;
  hasCover: boolean;
  menuItemCount: number;
  hasBusinessHours: boolean;
  hasPayoutAccount: boolean;
  /** Status of the identity document, or null when none has been uploaded. */
  identityStatus: 'PENDING' | 'VERIFIED' | 'REJECTED' | null;
}

export interface RiderFacts {
  hasAvatar: boolean;
  /** Status of the rider's documents, or null when none have been uploaded. */
  documentStatus: 'PENDING' | 'VERIFIED' | 'REJECTED' | null;
  hasPayoutAccount: boolean;
  /** In a logistics company's fleet: paid through the company's account, so no bank account step. */
  inFleet?: boolean;
  /** Online now, or has ever been given a delivery. */
  hasGoneOnline: boolean;
}

function finish(role: Checklist['role'], items: ChecklistItem[]): Checklist {
  const doneCount = items.filter((i) => i.done).length;
  return { role, items, doneCount, total: items.length, complete: doneCount === items.length };
}

export function vendorChecklist(f: VendorFacts): Checklist {
  const idRejected = f.identityStatus === 'REJECTED';
  return finish('VENDOR', [
    {
      key: 'branding',
      title: 'Add your logo and cover photo',
      hint: 'Stores with photos get more orders.',
      done: f.hasLogo && f.hasCover,
      target: 'vendor.profile',
    },
    {
      key: 'menu',
      title: 'Add your first menu item',
      hint: 'Customers can only order what is on your menu.',
      done: f.menuItemCount > 0,
      target: 'vendor.menu',
    },
    {
      key: 'hours',
      title: 'Set your opening hours',
      hint: 'Your store opens and closes on its own at these times.',
      done: f.hasBusinessHours,
      target: 'vendor.hours',
    },
    {
      key: 'payout',
      title: 'Add a bank account for payouts',
      hint: 'Your earnings are paid here when orders are delivered.',
      done: f.hasPayoutAccount,
      target: 'vendor.payout',
    },
    {
      key: 'identity',
      title: idRejected ? 'Upload your ID again' : 'Upload your ID',
      hint: idRejected ? 'Your last upload was not accepted. Check the note and try again.' : 'We need it to approve your store.',
      done: f.identityStatus !== null && !idRejected,
      target: 'vendor.identity',
    },
  ]);
}

export function riderChecklist(f: RiderFacts): Checklist {
  const docsRejected = f.documentStatus === 'REJECTED';
  return finish('RIDER', [
    {
      key: 'photo',
      title: 'Add a profile photo',
      hint: 'Customers and vendors see it when you pick up and deliver.',
      done: f.hasAvatar,
      target: 'rider.profile',
    },
    {
      key: 'documents',
      title: docsRejected ? 'Upload your documents again' : 'Upload your documents',
      hint: docsRejected ? 'Your last upload was not accepted. Check the note and try again.' : 'Your ID, a selfie and your vehicle. We need them to approve you.',
      done: f.documentStatus !== null && !docsRejected,
      target: 'rider.documents',
    },
    ...(f.inFleet ? [] : [<ChecklistItem>{
      key: 'payout',
      title: 'Add a bank account for payouts',
      hint: 'Your earnings are paid here when orders are delivered.',
      done: f.hasPayoutAccount,
      target: 'rider.payout',
    }]),
    {
      key: 'online',
      title: 'Go online for the first time',
      hint: 'Delivery jobs only reach you while you are online.',
      done: f.hasGoneOnline,
      target: 'rider.dashboard',
    },
  ]);
}
