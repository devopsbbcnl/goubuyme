/** Pure payout rules, unit-tested in __tests__/payout.test.ts. */

/**
 * Instant payouts move real money without anyone clicking, so they are off until the server
 * says otherwise (as in 4FG Monitor).
 */
export const instantPayoutsEnabled = (): boolean => process.env.INSTANT_PAYOUTS_ENABLED === 'true';

/**
 * Money is only sent automatically for an order GoBuyMe has actually been paid for. A cash order's
 * money is with the rider, so it waits for a person to release it.
 */
export const mayPayAutomatically = (order: { paymentStatus: string; paymentMethod: string }): boolean =>
  order.paymentStatus === 'PAID' && order.paymentMethod !== 'CASH_ON_DELIVERY';

export type TransferState = 'COMPLETED' | 'FAILED' | 'PROCESSING';

/** What a Paystack transfer status means. Anything not final counts as still in flight. */
export function transferState(paystackStatus: string): TransferState {
  if (paystackStatus === 'success') return 'COMPLETED';
  if (['failed', 'reversed', 'abandoned', 'rejected', 'blocked'].includes(paystackStatus)) return 'FAILED';
  return 'PROCESSING';
}
