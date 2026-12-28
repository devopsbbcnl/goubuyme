/**
 * The data collection matrix: for each data domain, what we collect, where it lives, and what is
 * still missing and in which phase it comes. Kept by hand next to the code it describes: when a
 * phase adds a record, update its rows here. Live record counts come from the database. Also:
 * the data dictionary, generated from the Prisma schema, so it can never drift from the tables.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export type Coverage = 'COLLECTED' | 'PARTIAL' | 'MISSING';
export type Phase = 2 | 3 | 4 | 'later' | 'not_planned';

export interface RegisterItem {
  item: string;
  status: Coverage;
  /** table.column(s), or where it would come from. */
  where: string;
  note?: string;
  /** For PARTIAL / MISSING: the phase that adds it, 'later' when no phase covers it yet, 'not_planned' when we decided not to. */
  phase?: Phase;
}

export interface RegisterDomain {
  id: string;
  domain: string;
  source: string;
  owner: string;
  items: RegisterItem[];
  count: () => Promise<number>;
  countLabel: string;
}

const c = (item: string, where: string, note?: string): RegisterItem => ({ item, status: 'COLLECTED', where, ...(note ? { note } : {}) });
const p = (item: string, where: string, note: string, phase: Phase): RegisterItem => ({ item, status: 'PARTIAL', where, note, phase });
const m = (item: string, note: string, phase: Phase): RegisterItem => ({ item, status: 'MISSING', where: '—', note, phase });

export const REGISTER: RegisterDomain[] = [
  {
    id: 'customers', domain: 'Customers', source: 'Apps and website: sign-up, profile, activity', owner: 'Product',
    count: () => prisma.user.count({ where: { role: 'CUSTOMER' } }), countLabel: 'customer accounts',
    items: [
      c('ID, name, email, phone, created date, status', 'users'),
      c('Verification (email, phone)', 'users.isEmailVerified, phoneVerifiedAt'),
      c('Consent and privacy choices', 'users.marketingConsentAt, analyticsOptIn, termsAcceptedAt, ageConfirmedAt'),
      c('Referral (who invited them)', 'users.referredById'),
      c('Last active', 'users.lastActiveAt, lastActiveRole'),
      p('Location (state, city)', 'addresses.state, city', 'Only for customers who saved an address; orders keep the delivery point, not the state', 'later'),
      c('Registration channel, source and campaign', 'users.signupChannel, signupSource, signupCampaign', 'Set once at creation; source/campaign from the first landing on the website (utm, src or referring site). App sign-ups have a channel only'),
      m('Customer type (household, student, office…)', 'Decided 2026-12-14 not to add sign-up questions', 'not_planned'),
      p('Lifecycle dates (first order, last order…)', 'orders, onboarding_events, data_events', 'Derived from events; no lifecycle table', 'later'),
    ],
  },
  {
    id: 'vendors', domain: 'Vendors and branches', source: 'Vendor sign-up and dashboard, admin approval', owner: 'Operations',
    count: () => prisma.vendor.count(), countLabel: 'vendor locations',
    items: [
      c('Business profile, category, subcategory', 'vendors'),
      c('Location (address, city, state, coordinates)', 'vendors.address, city, state, latitude, longitude'),
      c('Opening hours, temporary closures', 'vendor_business_hours, vendor_temporary_closures'),
      c('Approval, KYC documents, licences, verification badge', 'vendors.approvalStatus, vendor_documents, vendor_licenses'),
      c('Commission tier and tier history', 'vendors.commissionTier, vendor_plan_changes'),
      c('Branches and branch managers', 'vendors.parentVendorId, managerUserId'),
      c('Ratings', 'vendors.rating, totalRatings, orders.rating'),
      c('Missed and rejected orders', 'vendor_incidents'),
      c('Open/closed history (store availability)', 'availability_changes (trigger on vendors.isOpen)', 'From 2026-12-14; earlier history is unknown'),
    ],
  },
  {
    id: 'menu', domain: 'Menu, prices and stock', source: 'Vendor menu screens, admin menu tools', owner: 'Operations',
    count: () => prisma.menuItem.count(), countLabel: 'menu items',
    items: [
      c('Items, categories, options, images', 'menu_items, menu_item_option_groups'),
      c('Current price, availability and stock', 'menu_items.price, isAvailable, stockQuantity'),
      c('Price history', 'menu_item_changes (trigger on menu_items)', 'From 2026-12-14 (baseline rows); earlier prices are unknown'),
      c('Stock, availability and sold-out history', 'menu_item_changes kinds stock_qty, availability', 'From 2026-12-14'),
    ],
  },
  {
    id: 'discovery', domain: 'Browsing and search', source: 'Apps and website (product analytics)', owner: 'Product',
    count: () => prisma.appEvent.count(), countLabel: 'app events',
    items: [
      c('App opens, screens, vendor views', 'app_events', 'Only for people who allow analytics'),
      c('Searches (that one happened)', 'app_events search_performed', 'No search text'),
      c('Cart and checkout steps', 'app_events item_added_to_cart, checkout_started'),
      c('Help centre searches and assistant questions', 'help_searches, help_questions', 'No account; emails and phone numbers dropped; deleted after 90 days'),
      c('What people searched for and could not find', 'search_misses', 'Only searches with no results; no account; not for people with analytics off; emails/phones/links dropped'),
      m('Item views', 'Only vendor views are tracked', 'later'),
    ],
  },
  {
    id: 'orders', domain: 'Orders', source: 'Checkout, vendor and rider apps', owner: 'Operations',
    count: () => prisma.order.count(), countLabel: 'orders',
    items: [
      c('Order, items, amounts, fees, discounts', 'orders, order_items'),
      c('Status history with who and when', 'order_events', 'Orders before Oct 2026 have no history (times Estimated)'),
      c('Payment method and status', 'orders.paymentMethod, paymentStatus, paystackRef'),
      c('Cancellations (who, why), auto-cancels', 'order_events, orders.cancelReason, autoCancelledAt'),
      c('Ratings and reviews', 'orders.rating, review'),
      c('Promo codes and offers used', 'offer_redemptions, orders.promoDiscount'),
      p('Delivery location', 'orders.deliveryLatitude, deliveryLongitude', 'Coordinates, no state field; state is taken from the vendor', 'later'),
    ],
  },
  {
    id: 'logistics', domain: 'Delivery and riders', source: 'Rider app, dispatch', owner: 'Operations',
    count: () => prisma.rider.count(), countLabel: 'riders',
    items: [
      c('Rider profile, vehicle, state, fleet', 'riders, logistics_companies'),
      c('KYC documents and approval', 'rider_documents, riders.approvalStatus'),
      c('Assignment, pickup and delivery times', 'order_events, orders.riderAssignedAt'),
      c('Distance and delivery fee', 'orders.distanceKm, deliveryFee'),
      c('Pickup and delivery PIN checks', 'orders.pickupPin, deliveryPin'),
      c('Online/offline history (rider supply)', 'availability_changes (trigger on riders.isOnline)', 'From 2026-12-14'),
      m('GPS track of a delivery', 'Streamed live, not stored (privacy and cost)', 'later'),
    ],
  },
  {
    id: 'money', domain: 'Payments, payouts and credit', source: 'Paystack, payout job, credit ledger', owner: 'Finance',
    count: () => prisma.earning.count(), countLabel: 'rider earnings',
    items: [
      c('Payments and Paystack references', 'orders.paystackRef, paystackVerified'),
      c('Vendor commission per order (frozen at the tier)', 'vendor_payouts'),
      c('Rider pay and platform cut', 'earnings'),
      c('Daily payout batches', 'payout_batches'),
      c('Store credit ledger (refunds, goodwill, referrals)', 'credit_transactions'),
      p('Refunds', 'orders.paymentStatus REFUNDED, credit_transactions', 'Refunds go to store credit; no separate refund record with a time', 'later'),
      m('Payment processor fees', 'Not recorded per transaction', 'later'),
    ],
  },
  {
    id: 'support', domain: 'Support', source: 'Support inbox, apps', owner: 'Customer success',
    count: () => prisma.ticket.count(), countLabel: 'tickets',
    items: [
      c('Tickets, categories, priorities, channels', 'tickets'),
      c('Response target, first response, breaches', 'tickets.slaDueAt, firstResponseAt, slaBreachedAt'),
      c('Resolution and satisfaction', 'tickets.resolvedAt, csatScore'),
      c('AI triage suggestions', 'tickets.aiTriage'),
    ],
  },
  {
    id: 'marketing', domain: 'Marketing and acquisition', source: 'CRM, offers, referrals', owner: 'Marketing',
    count: () => prisma.offerRedemption.count(), countLabel: 'offer redemptions',
    items: [
      c('Campaigns, broadcasts and recipients', 'campaigns, campaign_recipients, broadcasts'),
      c('Offers and redemptions', 'offers, offer_redemptions'),
      c('Referrals', 'users.referredById, referral credits'),
      c('Lead pipeline (vendor prospecting)', 'leads, prospects'),
      c('Sign-up attribution (channel, source, campaign)', 'users.signupChannel, signupSource, signupCampaign'),
      c('Marketing spend by channel and campaign', 'marketing_spend', 'Entered by Operations'),
      c('Customer acquisition cost', 'Computed: spend ÷ new paying customers; per source for website sign-ups', 'App sign-ups are unattributed'),
    ],
  },
  {
    id: 'market', domain: 'Market intelligence', source: 'Published datasets, our own records', owner: 'Strategy',
    count: () => prisma.externalDataset.count(), countLabel: 'datasets',
    items: [
      c('Published datasets (population, households, food spend…) with provenance', 'external_datasets, market_data_points', 'Recorded by Operations; always External'),
      c('Market size models (TAM, SAM, SOM)', 'market_models', 'Each input cites a figure or a written assumption'),
      c('Coverage and competition by state', 'Computed from vendors, orders, riders (top-vendor share, HHI)'),
      c('Price levels by state and category', 'Computed from menu_items and menu_item_changes'),
      c('Opportunities (gaps, unmet demand)', 'Live rule-based signals + market_opportunities'),
      p('Competitor observations', 'smois competitor observations', 'Social media only', 'later'),
      p('Penetration by customer type', 'market_models + orders', 'Customer type is not recorded (decided 2026-12-14), so only all-consumer, vendor and rider segments get a share', 'not_planned'),
      p('Affordability', 'Computed from paid orders', 'Behaviour only (basket, fee share, promo use, time between orders); no income is inferred', 'not_planned'),
    ],
  },
  {
    id: 'forecasts', domain: 'Forecasts', source: 'Rules on our own records', owner: 'Strategy',
    count: () => prisma.prediction.count(), countLabel: 'forecasts',
    items: [
      c('Reorder and churn risk per customer', 'predictions REORDER, CHURN', 'Daily from 04:00 Lagos; rules, not machine learning'),
      c('Sell-out risk per menu item', 'predictions STOCKOUT', 'Items selling within 90 days at the last 28 days’ rate'),
      c('Order demand per state', 'predictions DEMAND_ORDERS', 'Needs 4 weeks of order history'),
      c('Accuracy of each forecast rule', 'predictions (resolved), by model version'),
      m('Customer lifetime value, market growth, rider demand by hour', 'Not built', 'later'),
    ],
  },
  {
    id: 'events', domain: 'Data events', source: 'services/data/collector.ts', owner: 'Engineering',
    count: () => prisma.dataEvent.count(), countLabel: 'data events',
    items: [
      c('Common event log (name, when, who, what, where, how sure)', 'data_events'),
      c('Collector runs', 'data_collection_runs'),
    ],
  },
];

export async function coverage() {
  return Promise.all(
    REGISTER.map(async ({ count, ...d }) => {
      let records: number | null = null;
      try {
        records = await count();
      } catch {
        records = null;
      }
      const tally = { COLLECTED: 0, PARTIAL: 0, MISSING: 0 } as Record<Coverage, number>;
      for (const i of d.items) tally[i.status]++;
      return { ...d, records, tally };
    }),
  );
}

// ── Data dictionary ────────────────────────────────────────────────────────────
const RESTRICTED = /(password|secret|token|hash|otp|pin$|authorization|bankAccount|accountNumber|^nin|^bvn|iban)/i;
const PERSONAL = /^(email|phone|name|address|deliveryAddress|avatar|latitude|longitude|deliveryLatitude|deliveryLongitude|ip|contactPhone|plateNumber|review|note|content|csatComment|dateOfBirth)$/i;

export type Sensitivity = 'restricted' | 'personal' | 'internal';

export function sensitivityOf(field: string): Sensitivity {
  return RESTRICTED.test(field) ? 'restricted' : PERSONAL.test(field) ? 'personal' : 'internal';
}

export function dictionary() {
  return Prisma.dmmf.datamodel.models.map((model) => ({
    model: model.name,
    table: model.dbName ?? model.name,
    description: model.documentation ?? null,
    fields: model.fields
      .filter((f) => f.kind !== 'object')
      .map((f) => ({
        name: f.name,
        type: f.isList ? `${f.type}[]` : f.type,
        required: f.isRequired,
        unique: f.isUnique || f.isId,
        description: f.documentation ?? null,
        sensitivity: sensitivityOf(f.name),
      })),
  }));
}
