/**
 * The data event catalogue: every event name we record, what it means, where it comes from and
 * how sure it is. The admin Data intelligence page shows this list with live counts, so a name
 * that is not collected yet says so (and why) rather than silently showing zero.
 *
 * Rules:
 *  - Names are lower_snake_case, past tense, and never renamed: a change of meaning gets a new
 *    `version` (stored on each row as schemaVersion).
 *  - `source` says where the rows come from:
 *      collector      → rows in data_events written by services/data/collector.ts
 *      app_events     → kept in app_events (the product analytics stream), counted, not copied
 *      not_collected  → nothing records it yet (`note` says why)
 *  - A new event is added here first: the collector refuses names it does not know.
 */
import type { DataClass } from '@prisma/client';

export type EventDomain = 'accounts' | 'vendors' | 'riders' | 'menu' | 'discovery' | 'ordering' | 'logistics' | 'payments' | 'support' | 'marketing';

export interface EventDef {
  name: string;
  domain: EventDomain;
  description: string;
  version: number;
  source: 'collector' | 'app_events' | 'not_collected';
  classification: DataClass;
  /** Where the time comes from, or why it cannot be collected yet. */
  note: string;
  /** Phase that adds it, for ones not collected yet. */
  phase?: 2 | 3 | 4 | 'later';
}

const def = (
  name: string,
  domain: EventDomain,
  description: string,
  source: EventDef['source'],
  note: string,
  opts: { classification?: DataClass; version?: number; phase?: EventDef['phase'] } = {},
): EventDef => ({
  name,
  domain,
  description,
  version: opts.version ?? 1,
  source,
  classification: opts.classification ?? 'ACTUAL',
  note,
  ...(opts.phase ? { phase: opts.phase } : {}),
});

export const EVENT_CATALOG: EventDef[] = [
  // Accounts (any role: the role is in actorType)
  def('account_registered', 'accounts', 'An account was created.', 'collector', 'users.createdAt (role = the role it signed up as)'),
  def('email_verified', 'accounts', 'The account proved its email address.', 'collector', 'onboarding_events EMAIL_VERIFIED'),
  def('phone_verified', 'accounts', 'The account proved its phone number by SMS.', 'collector', 'users.phoneVerifiedAt (the latest proof only)'),
  def('account_referred', 'accounts', 'An account signed up with someone\'s referral code.', 'collector', 'users.referredById, at users.createdAt'),
  def('account_deleted', 'accounts', 'The person deleted their account.', 'collector', 'users.deletedAt'),
  def('customer_first_order', 'accounts', 'A customer placed their first order.', 'collector', 'onboarding_events FIRST_ORDER'),

  // Vendors
  def('vendor_registered', 'vendors', 'A vendor business or branch was created.', 'collector', 'vendors.createdAt (branch = true for a branch)'),
  def('vendor_profile_completed', 'vendors', 'A vendor finished the complete-profile flow.', 'collector', 'onboarding_events VENDOR_PROFILE_COMPLETED'),
  def('vendor_documents_submitted', 'vendors', 'A vendor submitted KYC documents.', 'collector', 'onboarding_events DOCUMENTS_SUBMITTED (role VENDOR)'),
  def('vendor_approved', 'vendors', 'An admin approved the vendor.', 'collector', 'onboarding_events APPROVED (role VENDOR)'),
  def('vendor_plan_changed', 'vendors', 'A vendor moved between commission tiers.', 'collector', 'vendor_plan_changes'),
  def('vendor_incident_recorded', 'vendors', 'A vendor missed or rejected an order (incident).', 'collector', 'vendor_incidents'),
  def('vendor_opened', 'vendors', 'A vendor store went from closed to open.', 'collector', 'availability_changes (trigger on vendors.isOpen); the first row for a store is where its history starts, not an event', { classification: 'MEASURED' }),
  def('vendor_closed', 'vendors', 'A vendor store went from open to closed.', 'collector', 'availability_changes (trigger on vendors.isOpen)', { classification: 'MEASURED' }),

  // Riders
  def('rider_registered', 'riders', 'A rider profile was created.', 'collector', 'riders.createdAt'),
  def('rider_documents_submitted', 'riders', 'A rider submitted KYC documents.', 'collector', 'onboarding_events DOCUMENTS_SUBMITTED (role RIDER)'),
  def('rider_approved', 'riders', 'An admin (or their fleet) approved the rider.', 'collector', 'onboarding_events APPROVED (role RIDER)'),
  def('rider_went_online', 'riders', 'A rider started taking jobs.', 'collector', 'availability_changes (trigger on riders.isOnline); the first row for a rider is where their history starts', { classification: 'MEASURED' }),
  def('rider_went_offline', 'riders', 'A rider stopped taking jobs.', 'collector', 'availability_changes (trigger on riders.isOnline)', { classification: 'MEASURED' }),

  // Menu
  def('menu_item_created', 'menu', 'A vendor added an item to their menu.', 'collector', 'menu_items.createdAt'),
  def('menu_price_changed', 'menu', 'A vendor changed the price of an item.', 'collector', 'menu_item_changes kind price (trigger on menu_items: every code path, no actor)'),
  def('menu_item_sold_out', 'menu', 'The stock of an item reached zero.', 'collector', 'menu_item_changes kind stock_qty going from above 0 to 0 or below', { classification: 'MEASURED' }),

  // Discovery (product analytics, from the apps; dropped for accounts with analytics off)
  def('app_opened', 'discovery', 'The app or website was opened.', 'app_events', 'app_events app_opened'),
  def('vendor_viewed', 'discovery', 'Someone opened a vendor\'s page.', 'app_events', 'app_events vendor_viewed'),
  def('search_performed', 'discovery', 'Someone searched.', 'app_events', 'app_events search_performed (no search text)'),
  def('item_added_to_cart', 'discovery', 'An item went into a cart.', 'app_events', 'app_events item_added_to_cart'),
  def('checkout_started', 'discovery', 'Someone opened checkout.', 'app_events', 'app_events checkout_started'),
  def('search_found_nothing', 'discovery', 'A search found no vendor or item (unmet demand).', 'collector', 'search_misses (server search with no results; the text stays there, never in the event)'),

  // Ordering
  def('order_placed', 'ordering', 'An order was placed (before payment).', 'collector', 'orders.createdAt'),
  def('order_confirmed', 'ordering', 'The order was paid (or a cash order was sent to the vendor).', 'collector', 'order_events → CONFIRMED; older orders: statusChangedAt (Estimated)'),
  def('order_accepted', 'ordering', 'The vendor accepted the order and started preparing it.', 'collector', 'order_events → PREPARING; older orders: statusChangedAt (Estimated)'),
  def('order_ready', 'ordering', 'The vendor marked the order ready for pickup.', 'collector', 'order_events → READY; older orders: statusChangedAt (Estimated)'),
  def('order_seen_by_vendor', 'ordering', 'The vendor first opened the order.', 'collector', 'orders.vendorViewedAt'),
  def('order_cancelled', 'ordering', 'The order was cancelled (by the customer, vendor, admin or system).', 'collector', 'order_events → CANCELLED; older orders: statusChangedAt (Estimated)'),
  def('order_auto_cancelled', 'ordering', 'The system cancelled an order the vendor never answered.', 'collector', 'orders.autoCancelledAt'),
  def('order_rated', 'ordering', 'The customer rated the order.', 'collector', 'orders.rating; time from orders.updatedAt (Estimated)', { classification: 'REPORTED' }),
  def('offer_redeemed', 'ordering', 'A promo code or offer was used on an order.', 'collector', 'offer_redemptions'),

  // Logistics
  def('rider_assigned', 'logistics', 'A rider took (or was given) the delivery.', 'collector', 'order_events RIDER_ASSIGNED; older orders: orders.riderAssignedAt'),
  def('rider_unassigned', 'logistics', 'A rider was taken off the delivery.', 'collector', 'order_events RIDER_UNASSIGNED'),
  def('order_picked_up', 'logistics', 'The rider collected the order from the vendor.', 'collector', 'order_events → PICKED_UP; older orders: statusChangedAt (Estimated)'),
  def('order_in_transit', 'logistics', 'The rider is on the way to the customer.', 'collector', 'order_events → IN_TRANSIT; older orders: statusChangedAt (Estimated)'),
  def('order_delivered', 'logistics', 'The order reached the customer.', 'collector', 'order_events → DELIVERED; older orders: statusChangedAt (Estimated)'),
  def('rider_location_updated', 'logistics', 'A rider\'s GPS position during a delivery.', 'not_collected', 'Positions are streamed live over the socket and not stored', { classification: 'MEASURED', phase: 'later' }),

  // Payments and money
  def('payment_failed', 'payments', 'A payment failed or was abandoned.', 'collector', 'orders.paymentStatus FAILED; time from statusChangedAt/updatedAt (Estimated)', { classification: 'ESTIMATED' }),
  def('order_credit_issued', 'payments', 'Store credit was issued against an order (refund, goodwill, late payment).', 'collector', 'order_events CREDIT_ISSUED'),
  def('store_credit_changed', 'payments', 'A customer\'s store credit went up or down.', 'collector', 'credit_transactions'),
  def('rider_earning_recorded', 'payments', 'A rider\'s pay for a delivery was recorded.', 'collector', 'earnings.createdAt'),
  def('vendor_payout_recorded', 'payments', 'A vendor\'s share of an order was recorded for payout.', 'collector', 'vendor_payouts.createdAt'),
  def('payout_batch_processed', 'payments', 'The daily payout batch finished.', 'collector', 'payout_batches.processedAt'),

  // Support
  def('ticket_opened', 'support', 'A support ticket was opened.', 'collector', 'tickets.createdAt'),
  def('ticket_first_response', 'support', 'Support first replied to a ticket.', 'collector', 'tickets.firstResponseAt'),
  def('ticket_sla_breached', 'support', 'A ticket missed its first-response target.', 'collector', 'tickets.slaBreachedAt'),
  def('ticket_resolved', 'support', 'A ticket was resolved.', 'collector', 'tickets.resolvedAt'),
  def('ticket_rated', 'support', 'The requester rated the support they got.', 'collector', 'tickets.csatScore; time from resolvedAt/updatedAt (Estimated)', { classification: 'REPORTED' }),

  // Marketing
  def('signup_attributed', 'marketing', 'Where a sign-up came from (channel, source, campaign).', 'collector', 'users.signupChannel, signupSource, signupCampaign (set once at creation; website source from the first landing)'),
];

export const EVENT_BY_NAME = new Map(EVENT_CATALOG.map((e) => [e.name, e]));

/** Order status → the event a move into it records. */
export const STATUS_EVENT: Record<string, string> = {
  CONFIRMED: 'order_confirmed',
  PREPARING: 'order_accepted',
  READY: 'order_ready',
  PICKED_UP: 'order_picked_up',
  IN_TRANSIT: 'order_in_transit',
  DELIVERED: 'order_delivered',
  CANCELLED: 'order_cancelled',
};
