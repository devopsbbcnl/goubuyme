/**
 * Data intelligence, market intelligence and forecasts: the pure rules (no database).
 */
import { EVENT_CATALOG, EVENT_BY_NAME, STATUS_EVENT } from '../data/events';
import { orderEvents, toRows, type OrderForEvents } from '../data/collector';
import { onTime } from '../data/phase2';
import { cleanSearchTerm } from '../data/searchMiss';
import { toCsv } from '../data/csv';
import { sensitivityOf } from '../data/register';
import { check } from '../data/quality';
import { quantile, pct } from '../data/stats';
import { channelOf, cleanKey, parseOriginHeader, signupOrigin } from '../signupOrigin';
import { hhi, latestCountryModels, modelFigures, modelProblem, proratedSpend, SEGMENT_COUNT, signals, type StateFacts } from '../market/rules';
import { accuracy, churnProbability, demandForecast, reorderForecast, stockoutDays, STOCKOUT_HORIZON_DAYS } from '../forecast/rules';

const DAY = 864e5;
const d = (iso: string) => new Date(iso);

// ── Event catalogue and collector ─────────────────────────────────────────────

describe('event catalogue', () => {
  it('has unique lower_snake_case names', () => {
    const names = EVENT_CATALOG.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z][a-z0-9_]+$/);
  });
  it('says why for every event not collected', () => {
    for (const e of EVENT_CATALOG.filter((x) => x.source === 'not_collected')) expect(e.note.length).toBeGreaterThan(10);
  });
  it('maps every status event to a catalogued collector event', () => {
    for (const name of Object.values(STATUS_EVENT)) expect(EVENT_BY_NAME.get(name)?.source).toBe('collector');
  });
});

describe('toRows', () => {
  it('refuses a name the catalogue does not know', () => {
    expect(() => toRows([{ name: 'made_up', at: new Date(), key: 'x', actorType: 'SYSTEM', sourceModule: 'x' }], false)).toThrow(/not in the catalogue/);
  });
  it('refuses an event that lives in app_events', () => {
    expect(() => toRows([{ name: 'vendor_viewed', at: new Date(), key: 'x', actorType: 'SYSTEM', sourceModule: 'x' }], false)).toThrow(/not a collector event/);
  });
  it('drops events with no time and builds a deterministic dedupe key', () => {
    const rows = toRows([
      { name: 'order_placed', at: null, key: 'a', actorType: 'CUSTOMER', sourceModule: 'ordering' },
      { name: 'order_placed', at: d('2026-12-01T10:00:00Z'), key: 'b', actorType: 'CUSTOMER', sourceModule: 'ordering' },
    ], true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ dedupeKey: 'order_placed:b', backfilled: true, classification: 'ACTUAL', schemaVersion: 1 });
  });
});

const baseOrder = (over: Partial<OrderForEvents> = {}): OrderForEvents => ({
  id: 'o1', status: 'DELIVERED', paymentStatus: 'PAID', paymentMethod: 'CARD', subtotal: 3000, deliveryFee: 500, platformFee: 225,
  totalAmount: 3500, promoDiscount: 0, creditApplied: 0, freeDeliveryUsed: false, distanceKm: 2.5, riderId: 'r1', rating: null,
  createdAt: d('2026-12-01T10:00:00Z'), updatedAt: d('2026-12-01T11:00:00Z'), statusChangedAt: d('2026-12-01T10:50:00Z'),
  riderAssignedAt: null, vendorViewedAt: null, autoCancelledAt: null, vendorId: 'v1',
  customer: { userId: 'u1' }, vendor: { state: 'Imo', city: 'Owerri', category: 'RESTAURANT', parentVendorId: null },
  items: [{ quantity: 2 }, { quantity: 1 }], events: [], ...over,
});

describe('orderEvents', () => {
  it('uses the order history when it exists', () => {
    const ev = orderEvents(baseOrder({
      events: [
        { id: 'e1', type: 'STATUS_CHANGED', fromStatus: 'PENDING', toStatus: 'CONFIRMED', actorType: 'SYSTEM', actorId: null, createdAt: d('2026-12-01T10:01:00Z'), meta: null },
        { id: 'e2', type: 'STATUS_CHANGED', fromStatus: 'CONFIRMED', toStatus: 'PREPARING', actorType: 'VENDOR', actorId: 'vu', createdAt: d('2026-12-01T10:05:00Z'), meta: null },
        { id: 'e3', type: 'RIDER_ASSIGNED', fromStatus: null, toStatus: null, actorType: 'RIDER', actorId: 'ru', createdAt: d('2026-12-01T10:30:00Z'), meta: { riderId: 'r9' } },
        { id: 'e4', type: 'STATUS_CHANGED', fromStatus: 'IN_TRANSIT', toStatus: 'DELIVERED', actorType: 'RIDER', actorId: 'ru', createdAt: d('2026-12-01T10:50:00Z'), meta: null },
      ],
    }));
    const names = ev.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['order_placed', 'order_confirmed', 'order_accepted', 'rider_assigned', 'order_delivered']));
    expect(ev.find((e) => e.name === 'order_accepted')).toMatchObject({ actorType: 'VENDOR', actorId: 'vu' });
    expect(ev.find((e) => e.name === 'rider_assigned')).toMatchObject({ riderId: 'r9', key: 'ev:e3' });
    expect(ev.filter((e) => e.classification === 'ESTIMATED')).toHaveLength(0);
    expect(ev.find((e) => e.name === 'order_placed')?.properties).toMatchObject({ items: 3, vendorCategory: 'RESTAURANT' });
  });

  it('for an order with no history, records only its current status, as Estimated', () => {
    const ev = orderEvents(baseOrder({ riderAssignedAt: d('2026-12-01T10:30:00Z') }));
    const status = ev.filter((e) => Object.values(STATUS_EVENT).includes(e.name));
    expect(status).toHaveLength(1);
    expect(status[0]).toMatchObject({ name: 'order_delivered', classification: 'ESTIMATED', at: d('2026-12-01T10:50:00Z') });
    expect(ev.find((e) => e.name === 'rider_assigned')).toMatchObject({ key: 'order:o1', riderId: 'r1' });
  });

  it('records failures, ratings and auto-cancels with the right certainty', () => {
    const ev = orderEvents(baseOrder({ status: 'CANCELLED', paymentStatus: 'FAILED', rating: 4, autoCancelledAt: d('2026-12-01T10:12:00Z') }));
    expect(ev.find((e) => e.name === 'payment_failed')?.classification).toBe('ESTIMATED');
    expect(ev.find((e) => e.name === 'order_rated')).toMatchObject({ classification: 'ESTIMATED', properties: { rating: 4 } });
    expect(ev.find((e) => e.name === 'order_auto_cancelled')?.at).toEqual(d('2026-12-01T10:12:00Z'));
  });

  it('never copies personal details into events', () => {
    // Personal details on the record must not leak into any event.
    const order = { ...baseOrder({ rating: 5 }), deliveryAddress: '12 Wetheral Road', note: 'Call 08031234567', customer: { userId: 'u1', name: 'Ada Obi', email: 'ada@x.com' } } as OrderForEvents;
    const json = JSON.stringify(orderEvents(order));
    for (const secret of ['Wetheral', '0803', 'Ada Obi', 'ada@x.com']) expect(json).not.toContain(secret);
  });
});

// ── Phase 2 ───────────────────────────────────────────────────────────────────

describe('onTime', () => {
  const from = d('2026-12-10T00:00:00Z');
  const to = d('2026-12-11T00:00:00Z');
  it('counts open time only from the first known flip', () => {
    const r = onTime([{ isOn: true, at: d('2026-12-10T06:00:00Z') }, { isOn: false, at: d('2026-12-10T18:00:00Z') }], from, to);
    expect(r.onMs / 36e5).toBe(12);
    expect(r.trackedMs / 36e5).toBe(18);
  });
  it('carries a state that began before the window', () => {
    const r = onTime([{ isOn: true, at: d('2026-12-09T20:00:00Z') }, { isOn: false, at: d('2026-12-10T02:00:00Z') }], from, to);
    expect(r.onMs / 36e5).toBe(2);
    expect(r.trackedMs / 36e5).toBe(24);
  });
  it('knows nothing without flips', () => {
    expect(onTime([], from, to)).toEqual({ onMs: 0, trackedMs: 0 });
  });
});

describe('cleanSearchTerm', () => {
  it('keeps a normal search, cleaned', () => expect(cleanSearchTerm('  Jollof   RICE ')).toBe('jollof rice'));
  it('drops emails, phone numbers and links', () => {
    expect(cleanSearchTerm('me@example.com')).toBeNull();
    expect(cleanSearchTerm('call 0803 123 4567')).toBeNull();
    expect(cleanSearchTerm('www.shop.ng')).toBeNull();
    expect(cleanSearchTerm('https://x.y')).toBeNull();
  });
  it('drops too short or too long text', () => {
    expect(cleanSearchTerm('a')).toBeNull();
    expect(cleanSearchTerm('x'.repeat(61))).toBeNull();
    expect(cleanSearchTerm(42)).toBeNull();
  });
});

describe('signup origin', () => {
  it('cleans keys', () => {
    expect(cleanKey(' www.Instagram.com ')).toBe('instagram.com');
    expect(cleanKey('Black Friday 24!')).toBe('black-friday-24');
    expect(cleanKey('x')).toBeNull();
  });
  it('reads the header the website sends', () => {
    expect(parseOriginHeader('s=instagram&c=dec-promo')).toEqual({ source: 'instagram', campaign: 'dec-promo' });
    expect(parseOriginHeader(undefined)).toEqual({ source: null, campaign: null });
    expect(parseOriginHeader('s=' + 'a'.repeat(400))).toEqual({ source: null, campaign: null });
  });
  it('tells web, app and unknown apart', () => {
    expect(channelOf({ 'x-client': 'web' })).toBe('web');
    expect(channelOf({ 'user-agent': 'okhttp/4.12.0' })).toBe('app');
    expect(channelOf({ 'user-agent': 'GoBuyMe/12 CFNetwork/1494 Darwin/23.4.0' })).toBe('app');
    expect(channelOf({ 'user-agent': 'curl/8.0' })).toBe('unknown');
  });
  it('only takes a source from the website, and admin overrides the channel', () => {
    expect(signupOrigin({ headers: { 'x-client': 'web', 'x-signup-origin': 's=google' } })).toEqual({ signupChannel: 'web', signupSource: 'google', signupCampaign: null });
    expect(signupOrigin({ headers: { 'user-agent': 'okhttp/4', 'x-signup-origin': 's=google' } })).toEqual({ signupChannel: 'app', signupSource: null, signupCampaign: null });
    expect(signupOrigin({ headers: { 'x-client': 'web', 'x-signup-origin': 's=google' } }, 'admin').signupChannel).toBe('admin');
  });
});

// ── Shared helpers ────────────────────────────────────────────────────────────

describe('helpers', () => {
  it('csv escapes and defuses spreadsheet formulas', () => {
    expect(toCsv(['a', 'b'], [['=SUM(A1)', 'x,"y"']])).toBe('a,b\r\n\'=SUM(A1),"x,""y"""\r\n');
  });
  it('classifies field sensitivity', () => {
    expect(sensitivityOf('password')).toBe('restricted');
    expect(sensitivityOf('pickupPin')).toBe('restricted');
    expect(sensitivityOf('refreshToken')).toBe('restricted');
    expect(sensitivityOf('email')).toBe('personal');
    expect(sensitivityOf('openingTime')).toBe('internal');
    expect(sensitivityOf('ninImageUrl')).toBe('restricted');
  });
  it('scores quality checks', () => {
    expect(check({ id: 'x', dimension: 'Validity', area: 'a', label: 'l', problems: 1, total: 4, hint: '' }).score).toBe(75);
    expect(check({ id: 'x', dimension: 'Validity', area: 'a', label: 'l', problems: 0, total: 0, hint: '' }).score).toBeNull();
  });
  it('quantile and pct', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(1, 0)).toBeNull();
  });
});

// ── Market ────────────────────────────────────────────────────────────────────

describe('market models', () => {
  const ok = { units: 1000, unitsPointId: 'p1', valuePerUnit: 500, valueAssumption: 'avg basket × 12 × 3%', serviceableShare: 0.5, serviceableReason: 'Owerri + PH only', obtainableShare: 0.1, obtainableReason: 'Budget' };
  it('needs a source or an assumption for every input', () => {
    expect(modelProblem(ok)).toBeNull();
    expect(modelProblem({ ...ok, unitsPointId: null, unitsAssumption: ' ' })).toMatch(/units/);
    expect(modelProblem({ ...ok, valueAssumption: '' })).toMatch(/value per unit/);
    expect(modelProblem({ ...ok, serviceableReason: '' })).toMatch(/serviceable/);
    expect(modelProblem({ ...ok, obtainableShare: 1.2 })).toMatch(/between 0 and 1/);
  });
  it('works out TAM, SAM, SOM and the basis', () => {
    expect(modelFigures({ units: 1000, valuePerUnit: 500, serviceableShare: 0.5, obtainableShare: 0.1, unitsPointId: 'p', valuePointId: null }))
      .toEqual({ tam: 500000, sam: 250000, som: 25000, basis: 'PARTLY_ASSUMED' });
    expect(modelFigures({ units: 1, valuePerUnit: 1, serviceableShare: 1, obtainableShare: 1, unitsPointId: null, valuePointId: null }).basis).toBe('ASSUMED');
  });
  it('adds up country models only, latest year per segment and stream', () => {
    const used = latestCountryModels([
      { id: 'a', geoLevel: 'COUNTRY', segment: 'ALL_CONSUMERS', stream: 'VENDOR_COMMISSION', year: 2025 },
      { id: 'b', geoLevel: 'COUNTRY', segment: 'ALL_CONSUMERS', stream: 'VENDOR_COMMISSION', year: 2026 },
      { id: 'c', geoLevel: 'STATE', segment: 'ALL_CONSUMERS', stream: 'VENDOR_COMMISSION', year: 2027 },
      { id: 'd', geoLevel: 'COUNTRY', segment: 'ALL_CONSUMERS', stream: 'DELIVERY_FEES', year: 2025 },
    ]);
    expect(used.map((m) => m.id).sort()).toEqual(['b', 'd']);
  });
  it('never counts a customer type we do not record', () => {
    expect(SEGMENT_COUNT.STUDENTS.kind).toBe('none');
    expect(SEGMENT_COUNT.PHARMACIES).toEqual({ kind: 'vendors', categories: ['PHARMACY'] });
  });
  it('HHI', () => {
    expect(hhi([100])).toBe(10000);
    expect(hhi([50, 50])).toBe(5000);
    expect(hhi([])).toBeNull();
  });
  it('prorates spend by days of overlap', () => {
    expect(proratedSpend([{ periodStart: d('2026-01-01'), periodEnd: d('2026-01-11'), amountNaira: 1000 }], d('2026-01-06'), d('2026-02-01'))).toBe(500);
    expect(proratedSpend([{ periodStart: d('2026-03-01'), periodEnd: d('2026-03-01'), amountNaira: 700 }], d('2026-03-01'), d('2026-03-02'))).toBe(700);
  });
});

describe('market signals', () => {
  const state = (over: Partial<StateFacts>): StateFacts => ({ state: 'Imo', customers: 0, paidOrders: 0, vendorsByCategory: {}, riders: 1, topVendorShare: null, topVendorName: null, medianRiderWaitMinutes: null, ...over });
  it('flags a missing core vendor type where customers buy', () => {
    const s = signals([state({ customers: 6, paidOrders: 30, vendorsByCategory: { RESTAURANT: 4, EMART: 1 } })], [], []);
    expect(s.map((x) => x.key)).toContain('CATEGORY_GAP:Imo:PHARMACY');
    expect(s.map((x) => x.key)).not.toContain('CATEGORY_GAP:Imo:RESTAURANT');
  });
  it('flags orders with no rider, otherwise slow pickups', () => {
    expect(signals([state({ paidOrders: 5, riders: 0, medianRiderWaitMinutes: 40 })], [], []).map((x) => x.type)).toEqual(['NO_RIDERS']);
    expect(signals([state({ paidOrders: 5, medianRiderWaitMinutes: 20 })], [], []).map((x) => x.type)).toEqual(['RIDER_SHORTAGE']);
  });
  it('flags one dominant vendor, high prices and unmet searches', () => {
    const s = signals(
      [state({ paidOrders: 25, topVendorShare: 70, topVendorName: 'Mama Put' })],
      [{ state: 'Imo', category: 'RESTAURANT', items: 12, vsNationalPct: 20 }, { state: 'Imo', category: 'EMART', items: 3, vsNationalPct: 40 }],
      [{ term: 'shawarma', count: 3, states: ['Imo'] }, { term: 'sushi', count: 2, states: [] }],
    );
    const keys = s.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(['DOMINANT_VENDOR:Imo', 'HIGH_PRICES:Imo:RESTAURANT', 'UNMET_SEARCH:shawarma']));
    expect(keys).not.toContain('HIGH_PRICES:Imo:EMART');
    expect(keys).not.toContain('UNMET_SEARCH:sushi');
  });
});

// ── Forecasts ─────────────────────────────────────────────────────────────────

describe('forecast rules', () => {
  const asOf = d('2026-12-10T12:00:00Z');
  it('reorder: last order + own median gap, with a range', () => {
    const dates = [d('2026-11-10T12:00:00Z'), d('2026-11-17T12:00:00Z'), d('2026-11-24T12:00:00Z'), d('2026-12-08T12:00:00Z')];
    const r = reorderForecast(dates, [], asOf)!;
    expect(r.basis).toBe('own');
    expect(r.predictedDate).toEqual(d('2026-12-15T12:00:00Z'));
    expect(r.days).toBe(5);
    expect(r.low).toBeLessThanOrEqual(r.days);
    expect(r.high).toBeGreaterThanOrEqual(r.days);
  });
  it('reorder: falls back to everyone, and says nothing when already overdue', () => {
    expect(reorderForecast([d('2026-12-09T12:00:00Z')], [3, 4, 5], asOf)?.basis).toBe('everyone');
    expect(reorderForecast([d('2026-11-01T12:00:00Z')], [3, 4, 5], asOf)).toBeNull();
    expect(reorderForecast([d('2026-12-09T12:00:00Z')], [], asOf)).toBeNull();
  });
  it('churn rises with how overdue the customer is', () => {
    expect(churnProbability(5, 7)).toBe(0.1);
    expect(churnProbability(14, 7)).toBe(0.5);
    expect(churnProbability(30, 7)).toBe(0.9);
  });
  it('stockout at the recent rate, within the horizon only', () => {
    expect(stockoutDays(10, 28)).toEqual({ days: 10, low: 5, high: 15 });
    expect(stockoutDays(0, 28)).toBeNull();
    expect(stockoutDays(10, 0)).toBeNull();
    expect(stockoutDays(999, 1)).toBeNull();
    expect(STOCKOUT_HORIZON_DAYS).toBe(90);
  });
  it('demand needs four weeks', () => {
    expect(demandForecast([10, 12, 8])).toBeNull();
    expect(demandForecast([10, 12, 8, 14])).toEqual({ value: 11, low: 8, high: 14 });
  });
  it('accuracy: MAE, bias, range, Brier, hit rate, MAPE', () => {
    expect(accuracy('REORDER', [{ predictedValue: 5, actualValue: 7, lowValue: 3, highValue: 8 }, { predictedValue: 5, actualValue: 4, lowValue: 3, highValue: 8 }]))
      .toEqual({ n: 2, bias: 0.5, mae: 1.5, insideRange: 100 });
    expect(accuracy('CHURN', [{ predictedValue: 0.9, actualValue: 1, lowValue: null, highValue: null }, { predictedValue: 0.1, actualValue: 1, lowValue: null, highValue: null }]))
      .toMatchObject({ n: 2, brier: 0.41, hitRate: 50 });
    expect(accuracy('DEMAND_ORDERS', [{ predictedValue: 9, actualValue: 10, lowValue: 8, highValue: 12 }])).toMatchObject({ mape: 10 });
    expect(accuracy('REORDER', [])).toEqual({ n: 0 });
  });
});

// Keep the day constant referenced (readability of the fixtures above).
void DAY;
