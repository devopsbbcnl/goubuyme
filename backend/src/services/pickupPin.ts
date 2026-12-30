import crypto from 'crypto';

// Rider-to-vendor pickup code. The assigned rider sees it in their app and shows it at the
// counter; the vendor enters it to hand the order over. Someone who walks in claiming to be the
// rider has no code, so they get nothing. A fresh code is drawn on every (re)assignment, so a
// rider who was taken off the order can't use the old one.

/** Uniformly random 4-digit code from the CSPRNG. */
export const newPickupPin = (): string => String(crypto.randomInt(1000, 10000));

export interface HandoverOrder {
  status: string;
  riderId: string | null;
  pickupPin: string | null;
}

/**
 * The codes on an order that can still be used, for staff helping with a handover. A spent or
 * irrelevant code is null: the delivery PIN stays on the row after delivery, so status decides.
 */
export function activeHandoverCodes(order: HandoverOrder & { deliveryPin: string | null }) {
  const closed = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  const collected = order.status === 'PICKED_UP' || order.status === 'IN_TRANSIT';
  return {
    deliveryPin: closed ? null : order.deliveryPin,
    pickupPin: closed || collected || !order.riderId ? null : order.pickupPin,
  };
}

/** Why the vendor can't hand this order over with the code given, or null when they can. */
export function handoverError(order: HandoverOrder, supplied: unknown): string | null {
  if (order.status !== 'READY') return `This order can't be handed over (it is ${order.status}).`;
  if (!order.riderId || !order.pickupPin) return 'No rider is assigned to this order yet. Do not hand it to anyone.';
  const code = String(supplied ?? '').trim();
  if (!/^\d{4}$/.test(code)) return "Enter the 4-digit pickup code from the rider's app.";
  const a = Buffer.from(code);
  const b = Buffer.from(order.pickupPin);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return 'Incorrect pickup code. Do not hand the order over: check the code on the rider\'s app.';
  }
  return null;
}
