/**
 * Who a rider's earnings are paid to (2026-12-25 owner decision).
 *
 * A logistics company owns the bank account for its fleet. While a rider is in a
 * fleet they cannot add a bank account of their own: what they earn is paid into
 * the company's account, and the company pays them on its own arrangements.
 *
 * The payee is fixed on each earning when the delivery is made (`Earning.companyId`),
 * so joining or leaving a fleet never moves money that was already earned.
 * Pure rules only, unit-tested in __tests__/fleetPayout.test.ts.
 */

export type Payee =
  | { kind: 'COMPANY'; id: string }
  | { kind: 'RIDER'; id: string };

export interface EarningPayeeInput {
  riderId: string;
  companyId: string | null;
}

/** Who this earning is paid to. */
export function earningPayee(e: EarningPayeeInput): Payee {
  return e.companyId ? { kind: 'COMPANY', id: e.companyId } : { kind: 'RIDER', id: e.riderId };
}

/** Stable key for a payee, also used as the admin Payouts row id (`c_…` / `r_…`). */
export function payeeKey(p: Payee): string {
  return `${p.kind === 'COMPANY' ? 'c' : 'r'}_${p.id}`;
}

/** Group earnings by who gets the money: one transfer per company, one per independent rider. */
export function groupEarningsByPayee<T extends EarningPayeeInput>(earnings: T[]): Map<string, { payee: Payee; earnings: T[] }> {
  const groups = new Map<string, { payee: Payee; earnings: T[] }>();
  for (const e of earnings) {
    const payee = earningPayee(e);
    const key = payeeKey(payee);
    const group = groups.get(key);
    if (group) group.earnings.push(e);
    else groups.set(key, { payee, earnings: [e] });
  }
  return groups;
}

/** The fleet a new earning belongs to: the rider's company at the moment of delivery. */
export function companyForNewEarning(rider: { companyId?: string | null }): string | null {
  return rider.companyId ?? null;
}

/** A rider in a fleet cannot hold a payout account of their own. */
export function riderMayAddPayoutAccount(rider: { companyId?: string | null }): boolean {
  return !rider.companyId;
}

export const FLEET_RIDER_ACCOUNT_REFUSAL =
  'You ride for a logistics company, so your earnings are paid into its bank account and it pays you. Ask your company about your pay.';

/** Two decimal places, the way every other money figure here is kept. */
export const roundMoney = (n: number): number => Math.round(n * 100) / 100;

export interface FleetEarningRow {
  riderId: string;
  riderName: string;
  netAmount: number;
  payoutStatus: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
}

export interface FleetRiderTotal {
  riderId: string;
  riderName: string;
  deliveries: number;
  /** Earned and not yet received by the company (pending, processing or failed). */
  owed: number;
  /** Already paid into the company's account. */
  paid: number;
  total: number;
}

/**
 * What each rider earned the company over a period, so the company can settle with
 * its riders. Riders with the most earned come first.
 */
export function fleetRiderTotals(rows: FleetEarningRow[]): FleetRiderTotal[] {
  const byRider = new Map<string, FleetRiderTotal>();
  for (const r of rows) {
    const t = byRider.get(r.riderId) ?? { riderId: r.riderId, riderName: r.riderName, deliveries: 0, owed: 0, paid: 0, total: 0 };
    t.deliveries += 1;
    if (r.payoutStatus === 'COMPLETED') t.paid += r.netAmount;
    else t.owed += r.netAmount;
    t.total += r.netAmount;
    byRider.set(r.riderId, t);
  }
  return [...byRider.values()]
    .map((t) => ({ ...t, owed: roundMoney(t.owed), paid: roundMoney(t.paid), total: roundMoney(t.total) }))
    .sort((a, b) => b.total - a.total || a.riderName.localeCompare(b.riderName));
}
