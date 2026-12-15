/**
 * Pure market-intelligence rules (no database), unit-tested: model validation and figures,
 * concentration, which of our records a segment counts, and the live opportunity signals.
 */
import type { MarketSegment, VendorCategory } from '@prisma/client';

export interface ModelInput {
  units?: number;
  unitsPointId?: string | null;
  unitsAssumption?: string | null;
  valuePerUnit?: number;
  valuePointId?: string | null;
  valueAssumption?: string | null;
  serviceableShare?: number;
  serviceableReason?: string | null;
  obtainableShare?: number;
  obtainableReason?: string | null;
}

/** Why a model cannot be saved, or null. Every figure needs its source or its reason. */
export function modelProblem(m: ModelInput): string | null {
  if (!(typeof m.units === 'number' && m.units >= 0 && Number.isFinite(m.units))) return 'Enter the number of units (0 or more).';
  if (!(typeof m.valuePerUnit === 'number' && m.valuePerUnit >= 0 && Number.isFinite(m.valuePerUnit))) return 'Enter the annual ₦ per unit (0 or more).';
  if (!m.unitsPointId && !m.unitsAssumption?.trim()) return 'Say where the number of units comes from: pick a recorded data point, or write the assumption.';
  if (!m.valuePointId && !m.valueAssumption?.trim()) return 'Say where the value per unit comes from: pick a recorded data point, or write the assumption.';
  if (!m.serviceableReason?.trim()) return 'Explain the serviceable share (which cities we serve, delivery radius, vendor coverage…).';
  if (!m.obtainableReason?.trim()) return 'Explain the obtainable share (marketing budget, rider capacity, competition…).';
  for (const [k, v] of [['serviceable', m.serviceableShare], ['obtainable', m.obtainableShare]] as const) {
    if (v == null || !(v >= 0 && v <= 1)) return `The ${k} share must be between 0 and 1 (0 % to 100 %).`;
  }
  return null;
}

export type Basis = 'EXTERNAL' | 'PARTLY_ASSUMED' | 'ASSUMED';

/** TAM, SAM and SOM in naira a year, and whether the inputs rest on data or on assumptions. */
export function modelFigures(m: { units: number; valuePerUnit: number; serviceableShare: number; obtainableShare: number; unitsPointId: string | null; valuePointId: string | null }) {
  const tam = m.units * m.valuePerUnit;
  const sam = tam * m.serviceableShare;
  const som = sam * m.obtainableShare;
  const basis: Basis = m.unitsPointId && m.valuePointId ? 'EXTERNAL' : m.unitsPointId || m.valuePointId ? 'PARTLY_ASSUMED' : 'ASSUMED';
  return { tam: Math.round(tam), sam: Math.round(sam), som: Math.round(som), basis };
}

/**
 * Country-level models only, the latest year for each segment × stream, so a state model or an
 * older year is never added on top of the same market.
 */
export function latestCountryModels<T extends { geoLevel: string; segment: string; stream: string; year: number }>(models: T[]): T[] {
  const best = new Map<string, T>();
  for (const m of models) {
    if (m.geoLevel !== 'COUNTRY') continue;
    const k = `${m.segment}|${m.stream}`;
    const cur = best.get(k);
    if (!cur || m.year > cur.year) best.set(k, m);
  }
  return [...best.values()];
}

/** Herfindahl–Hirschman index (0–10 000) from market shares. > 2 500 = highly concentrated. */
export function hhi(values: number[]): number | null {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return Math.round(values.reduce((s, v) => s + ((v / total) * 100) ** 2, 0));
}

/** What a segment counts among our own records. */
export type SegmentCount =
  | { kind: 'customers' }
  | { kind: 'vendors'; categories: VendorCategory[] }
  | { kind: 'riders' }
  | { kind: 'none'; reason: string };

const NOT_RECORDED = 'We do not record customer type (decided 2026-12-14 not to ask at sign-up), so our share of this segment cannot be counted.';

export const SEGMENT_COUNT: Record<MarketSegment, SegmentCount> = {
  ALL_CONSUMERS: { kind: 'customers' },
  URBAN_HOUSEHOLDS: { kind: 'customers' },
  STUDENTS: { kind: 'none', reason: NOT_RECORDED },
  WORKING_PROFESSIONALS: { kind: 'none', reason: NOT_RECORDED },
  OFFICES: { kind: 'none', reason: NOT_RECORDED },
  RESTAURANTS: { kind: 'vendors', categories: ['RESTAURANT'] },
  SUPERMARKETS: { kind: 'vendors', categories: ['EMART'] },
  PHARMACIES: { kind: 'vendors', categories: ['PHARMACY'] },
  BAKERIES: { kind: 'vendors', categories: ['BAKERY'] },
  DRINKS_SELLERS: { kind: 'vendors', categories: ['DRINKS'] },
  BUTCHERS: { kind: 'vendors', categories: ['BUTCHER'] },
  GAS_RETAILERS: { kind: 'vendors', categories: ['GAS'] },
  DELIVERY_RIDERS: { kind: 'riders' },
};

// ── Signals ────────────────────────────────────────────────────────────────────

export interface StateFacts {
  state: string;
  customers: number;
  paidOrders: number;
  vendorsByCategory: Partial<Record<VendorCategory, number>>;
  riders: number;
  topVendorShare: number | null;
  topVendorName: string | null;
  medianRiderWaitMinutes: number | null;
}

export interface PriceFact { state: string; category: string; items: number; vsNationalPct: number | null }
export interface MissFact { term: string; count: number; states: string[] }

export interface Signal {
  key: string;
  type: 'CATEGORY_GAP' | 'UNMET_SEARCH' | 'DOMINANT_VENDOR' | 'HIGH_PRICES' | 'RIDER_SHORTAGE' | 'NO_RIDERS';
  title: string;
  state: string | null;
  supportingData: string;
  recommendedAction: string;
  team: string;
  strength: number;
}

/** Vendor types people expect in any city we serve. */
export const CORE_CATEGORIES: VendorCategory[] = ['RESTAURANT', 'EMART', 'PHARMACY'];
const CAT_LABEL: Record<string, string> = { RESTAURANT: 'restaurant', EMART: 'supermarket', PHARMACY: 'pharmacy', BAKERY: 'bakery', DRINKS: 'drinks seller', BUTCHER: 'butcher', GAS: 'gas retailer' };

export const SIGNAL_RULES = {
  gapMinCustomers: 5,
  dominantShare: 50,
  dominantMinOrders: 20,
  highPricePct: 15,
  highPriceMinItems: 10,
  unmetMinCount: 3,
  riderWaitMinutes: 15,
};

/** Rule-based signals from our own records. Flags to look at, not findings. Pure. */
export function signals(states: StateFacts[], prices: PriceFact[], misses: MissFact[], r = SIGNAL_RULES): Signal[] {
  const out: Signal[] = [];
  for (const s of states) {
    if (s.customers >= r.gapMinCustomers) {
      for (const c of CORE_CATEGORIES) {
        if (!s.vendorsByCategory[c]) {
          out.push({
            key: `CATEGORY_GAP:${s.state}:${c}`, type: 'CATEGORY_GAP', state: s.state, strength: s.customers,
            title: `No ${CAT_LABEL[c]} in ${s.state}`,
            supportingData: `${s.customers} customers ordered from vendors in ${s.state} in the period, but no approved ${CAT_LABEL[c]} is listed there.`,
            recommendedAction: `Recruit ${CAT_LABEL[c]}s in ${s.state} (Lead finder).`, team: 'Vendor acquisition',
          });
        }
      }
    }
    if (s.paidOrders > 0 && s.riders === 0) {
      out.push({
        key: `NO_RIDERS:${s.state}`, type: 'NO_RIDERS', state: s.state, strength: s.paidOrders,
        title: `Orders in ${s.state} but no approved rider there`,
        supportingData: `${s.paidOrders} paid orders from vendors in ${s.state}; no approved rider lists ${s.state} as their state.`,
        recommendedAction: `Recruit riders or a logistics company in ${s.state}.`, team: 'Operations',
      });
    } else if (s.medianRiderWaitMinutes != null && s.medianRiderWaitMinutes >= r.riderWaitMinutes) {
      out.push({
        key: `RIDER_SHORTAGE:${s.state}`, type: 'RIDER_SHORTAGE', state: s.state, strength: s.medianRiderWaitMinutes,
        title: `Food waits for riders in ${s.state}`,
        supportingData: `Median ${s.medianRiderWaitMinutes} minutes from "ready" to a rider taking the order.`,
        recommendedAction: `Add riders in ${s.state} at busy hours, or review the job pool settings.`, team: 'Operations',
      });
    }
    if (s.topVendorShare != null && s.topVendorShare >= r.dominantShare && s.paidOrders >= r.dominantMinOrders) {
      out.push({
        key: `DOMINANT_VENDOR:${s.state}`, type: 'DOMINANT_VENDOR', state: s.state, strength: s.topVendorShare,
        title: `One vendor has ${s.topVendorShare}% of sales in ${s.state}`,
        supportingData: `${s.topVendorName ?? 'One vendor'} takes ${s.topVendorShare}% of order value from ${s.paidOrders} paid orders.`,
        recommendedAction: `Add competing vendors in ${s.state} to reduce the dependency.`, team: 'Vendor acquisition',
      });
    }
  }
  for (const p of prices) {
    if (p.vsNationalPct != null && p.vsNationalPct >= r.highPricePct && p.items >= r.highPriceMinItems) {
      out.push({
        key: `HIGH_PRICES:${p.state}:${p.category}`, type: 'HIGH_PRICES', state: p.state, strength: p.vsNationalPct,
        title: `${CAT_LABEL[p.category] ?? p.category} prices ${p.vsNationalPct}% above national in ${p.state}`,
        supportingData: `Median listed price of ${p.items} items is ${p.vsNationalPct}% above the national median for the same vendor type.`,
        recommendedAction: `Recruit lower-priced ${CAT_LABEL[p.category] ?? 'vendor'}s in ${p.state}, or check whether delivery costs explain it.`, team: 'Vendor acquisition',
      });
    }
  }
  for (const m of misses) {
    if (m.count >= r.unmetMinCount) {
      out.push({
        key: `UNMET_SEARCH:${m.term}`, type: 'UNMET_SEARCH', state: m.states.length === 1 ? m.states[0] : null, strength: m.count,
        title: `People search for "${m.term}" and find nothing`,
        supportingData: `${m.count} searches with no results${m.states.length ? ` (${m.states.join(', ')})` : ''}.`,
        recommendedAction: `Find vendors who sell "${m.term}" or ask existing vendors to list it.`, team: 'Vendor acquisition',
      });
    }
  }
  return out.sort((a, b) => b.strength - a.strength);
}

/** Spend that falls inside [from, to), prorated by days of overlap. Pure. */
export function proratedSpend(rows: { periodStart: Date; periodEnd: Date; amountNaira: number }[], from: Date, to: Date): number {
  let total = 0;
  for (const r of rows) {
    const len = r.periodEnd.getTime() - r.periodStart.getTime();
    if (len <= 0) {
      if (r.periodStart >= from && r.periodStart < to) total += r.amountNaira;
      continue;
    }
    const overlap = Math.min(r.periodEnd.getTime(), to.getTime()) - Math.max(r.periodStart.getTime(), from.getTime());
    if (overlap > 0) total += r.amountNaira * (overlap / len);
  }
  return Math.round(total);
}
