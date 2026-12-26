import {
  FLEET_RIDER_ACCOUNT_REFUSAL,
  companyForNewEarning,
  earningPayee,
  fleetRiderTotals,
  groupEarningsByPayee,
  payeeKey,
  riderMayAddPayoutAccount,
} from '../fleetPayout.rules';

describe('who an earning is paid to', () => {
  it('pays an independent rider directly', () => {
    expect(earningPayee({ riderId: 'r1', companyId: null })).toEqual({ kind: 'RIDER', id: 'r1' });
  });

  it('pays a fleet earning to the company, never the rider', () => {
    expect(earningPayee({ riderId: 'r1', companyId: 'c1' })).toEqual({ kind: 'COMPANY', id: 'c1' });
  });

  it('uses the admin Payouts row ids', () => {
    expect(payeeKey({ kind: 'COMPANY', id: 'c1' })).toBe('c_c1');
    expect(payeeKey({ kind: 'RIDER', id: 'r1' })).toBe('r_r1');
  });
});

describe('groupEarningsByPayee', () => {
  it('makes one group per company (all its riders) and one per independent rider', () => {
    const groups = groupEarningsByPayee([
      { id: 'e1', riderId: 'r1', companyId: 'c1' },
      { id: 'e2', riderId: 'r2', companyId: 'c1' },
      { id: 'e3', riderId: 'r3', companyId: null },
      { id: 'e4', riderId: 'r3', companyId: null },
      { id: 'e5', riderId: 'r4', companyId: 'c2' },
    ]);
    expect([...groups.keys()].sort()).toEqual(['c_c1', 'c_c2', 'r_r3']);
    expect(groups.get('c_c1')!.earnings.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(groups.get('r_r3')!.earnings.map((e) => e.id)).toEqual(['e3', 'e4']);
  });

  it('keeps a rider who left a fleet split: old fleet earnings to the company, new ones to them', () => {
    const groups = groupEarningsByPayee([
      { id: 'old', riderId: 'r1', companyId: 'c1' },
      { id: 'new', riderId: 'r1', companyId: null },
    ]);
    expect(groups.get('c_c1')!.earnings.map((e) => e.id)).toEqual(['old']);
    expect(groups.get('r_r1')!.earnings.map((e) => e.id)).toEqual(['new']);
  });
});

describe('fleet riders and bank accounts', () => {
  it('a new earning belongs to the fleet the rider is in at delivery', () => {
    expect(companyForNewEarning({ companyId: 'c1' })).toBe('c1');
    expect(companyForNewEarning({ companyId: null })).toBeNull();
    expect(companyForNewEarning({})).toBeNull();
  });

  it('only a rider outside a fleet may add a bank account', () => {
    expect(riderMayAddPayoutAccount({ companyId: null })).toBe(true);
    expect(riderMayAddPayoutAccount({ companyId: 'c1' })).toBe(false);
    expect(FLEET_RIDER_ACCOUNT_REFUSAL).toMatch(/company/);
  });
});

describe('fleetRiderTotals', () => {
  it('splits each rider into owed and paid, biggest earner first', () => {
    const totals = fleetRiderTotals([
      { riderId: 'r1', riderName: 'Ada', netAmount: 425, payoutStatus: 'COMPLETED' },
      { riderId: 'r1', riderName: 'Ada', netAmount: 425, payoutStatus: 'PENDING' },
      { riderId: 'r2', riderName: 'Bayo', netAmount: 1275, payoutStatus: 'FAILED' },
      { riderId: 'r2', riderName: 'Bayo', netAmount: 0.1, payoutStatus: 'PROCESSING' },
      { riderId: 'r2', riderName: 'Bayo', netAmount: 0.2, payoutStatus: 'PROCESSING' },
    ]);
    expect(totals).toEqual([
      { riderId: 'r2', riderName: 'Bayo', deliveries: 3, owed: 1275.3, paid: 0, total: 1275.3 },
      { riderId: 'r1', riderName: 'Ada', deliveries: 2, owed: 425, paid: 425, total: 850 },
    ]);
  });

  it('is empty for a fleet with no deliveries', () => {
    expect(fleetRiderTotals([])).toEqual([]);
  });
});
