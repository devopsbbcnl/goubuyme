import prisma from '../../config/db';
import type { KpiDef } from './kpis';
import { availability, stockouts } from './phase2';
import { pct } from './stats';

const TRACKING = 'Tracked from 2026-12-14; earlier history is unknown.';

/** KPIs that rest on the records phase 2 added. */
export const phase2Kpis: KpiDef[] = [
  {
    id: 'store_open_share', group: 'Vendors', label: 'Stores open', unit: 'percent',
    formula: 'Hours approved stores were open ÷ hours tracked', denominator: 'Hours tracked across approved stores in the period', source: 'availability_changes (vendors.isOpen)', classification: 'MEASURED',
    note: `Open around the clock = 100%. ${TRACKING}`,
    compute: async (c) => (await availability(c.from, c.to)).vendorOpenShare,
  },
  {
    id: 'rider_online_hours', group: 'Logistics', label: 'Rider online hours', unit: 'hours',
    formula: 'Total hours approved riders were online', denominator: null, source: 'availability_changes (riders.isOnline)', classification: 'MEASURED',
    note: TRACKING,
    compute: async (c) => (await availability(c.from, c.to)).riderOnlineHours,
  },
  {
    id: 'menu_price_changes', group: 'Vendors', label: 'Menu price changes', unit: 'count',
    formula: 'Times a vendor changed an item\'s price', denominator: null, source: 'menu_item_changes kind price', classification: 'ACTUAL',
    note: TRACKING,
    compute: async (c) => prisma.menuItemChange.count({ where: { kind: 'price', changedAt: { gte: c.from, lt: c.to } } }),
  },
  {
    id: 'items_sold_out', group: 'Vendors', label: 'Items that sold out', unit: 'count',
    formula: 'Times an item\'s stock went from above 0 to 0', denominator: null, source: 'menu_item_changes kind stock_qty', classification: 'MEASURED',
    note: TRACKING,
    compute: async (c) => (await stockouts(c.from, c.to)).soldOut,
  },
  {
    id: 'out_of_stock_now', group: 'Vendors', label: 'Listed items out of stock', unit: 'percent',
    formula: 'Available items with stock 0 or less ÷ available items, at approved vendors', denominator: 'Available items at approved vendors (today)', source: 'menu_items.stockQuantity', classification: 'ACTUAL',
    note: 'A snapshot of today. These items do not show in search.',
    compute: async (c) => {
      const s = await stockouts(c.from, c.to);
      return pct(s.outNow, s.available);
    },
  },
  {
    id: 'searches_found_nothing', group: 'Discovery', label: 'Searches that found nothing', unit: 'count',
    formula: 'Server searches with no vendor and no item', denominator: null, source: 'search_misses', classification: 'ACTUAL',
    note: 'Not counted for people who switched analytics off.',
    compute: async (c) => prisma.searchMiss.count({ where: { createdAt: { gte: c.from, lt: c.to } } }),
  },
  {
    id: 'signups_attributed', group: 'Customers', label: 'Web sign-ups with a known source', unit: 'percent',
    formula: 'Website sign-ups with a source (utm, src or referring site) ÷ website sign-ups', denominator: 'Accounts created on the website in the period', source: 'users.signupChannel, signupSource', classification: 'ACTUAL',
    note: 'App sign-ups have a channel only: app stores do not pass the source.',
    compute: async (c) => {
      const [web, sourced] = await Promise.all([
        prisma.user.count({ where: { signupChannel: 'web', createdAt: { gte: c.from, lt: c.to } } }),
        prisma.user.count({ where: { signupChannel: 'web', signupSource: { not: null }, createdAt: { gte: c.from, lt: c.to } } }),
      ]);
      return pct(sourced, web);
    },
  },
];
