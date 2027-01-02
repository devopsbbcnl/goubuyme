import { Prisma } from '@prisma/client';
import prisma from '../config/db';
import { recordError } from '../utils/recordError';
import { notifyUser } from './notification.service';

// Non-withdrawable, non-transferable store credit — redeemable only against a future
// GoBuyMe order. Mirrors the freeDeliveryCredits increment/decrement pattern in
// referral.service.ts, but tracks cash amounts with a full ledger for auditability.

export const issueCredit = async (
  userId: string,
  amount: number,
  reason: string,
  orderId?: string,
  opts: { throwOnError?: boolean; silent?: boolean } = {},
): Promise<void> => {
  if (amount <= 0) return;

  try {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: { storeCreditBalance: { increment: amount } },
      });
      await tx.creditTransaction.create({
        data: {
          userId,
          type: 'CREDIT',
          amount,
          balanceAfter: updated.storeCreditBalance,
          reason,
          orderId,
        },
      });
    });

    // `silent` lets callers send their own, more specific push instead of this generic one.
    if (!opts.silent) notifyUser(userId, {
      role: 'CUSTOMER',
      title: 'Store credit added 🎉',
      body: `₦${amount.toLocaleString()} in GoBuyMe credit has been added to your account and is ready to use on your next order.`,
      type: 'store_credit',
      data: { amount, orderId },
    }).catch(() => {});
  } catch (err) {
    recordError('storeCredit', 'issueCredit failed', err, { userId, amount, reason, orderId });
    if (opts.throwOnError) throw err;
  }
};

/** Thrown when the balance changed between reading and spending it (e.g. two checkouts at once). */
export class CreditChangedError extends Error {
  constructor() { super('CREDIT_CHANGED'); }
}

/**
 * Spend up to `requestedAmount` of the user's credit. Call it with the checkout's transaction
 * client so a failed order undoes the deduction too; on its own it would leave the customer
 * short. The decrement only succeeds while the balance still covers it, so the same credit
 * can't be spent twice by concurrent checkouts.
 */
export const applyCredit = async (
  userId: string,
  requestedAmount: number,
  db: Prisma.TransactionClient = prisma,
): Promise<{ amountApplied: number; remainingTotal: number; transactionId: string | null }> => {
  const none = { amountApplied: 0, remainingTotal: requestedAmount, transactionId: null };
  if (requestedAmount <= 0) return none;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { storeCreditBalance: true },
  });

  const amountApplied = Math.min(user?.storeCreditBalance ?? 0, requestedAmount);
  if (amountApplied <= 0) return none;

  const spent = await db.user.updateMany({
    where: { id: userId, storeCreditBalance: { gte: amountApplied } },
    data: { storeCreditBalance: { decrement: amountApplied } },
  });
  if (spent.count === 0) throw new CreditChangedError();

  const after = await db.user.findUnique({ where: { id: userId }, select: { storeCreditBalance: true } });
  const txn = await db.creditTransaction.create({
    data: {
      userId,
      type: 'DEBIT',
      amount: amountApplied,
      balanceAfter: after?.storeCreditBalance ?? 0,
      reason: 'CREDIT_APPLIED_AT_CHECKOUT',
    },
  });

  return { amountApplied, remainingTotal: requestedAmount - amountApplied, transactionId: txn.id };
};

/** Thrown when a removal asks for more than the customer currently holds. */
export class InsufficientCreditError extends Error {
  constructor(public balance: number) {
    super(`The customer only has ₦${balance.toLocaleString()} in store credit.`);
  }
}

/**
 * Take back credit that should no longer be there (e.g. the refund was also paid out directly).
 * All or nothing: the balance never goes below zero.
 */
export const removeCredit = async (userId: string, amount: number, reason: string): Promise<number> => {
  const balance = await prisma.$transaction(async (tx) => {
    const taken = await tx.user.updateMany({
      where: { id: userId, storeCreditBalance: { gte: amount } },
      data: { storeCreditBalance: { decrement: amount } },
    });
    const user = await tx.user.findUnique({ where: { id: userId }, select: { storeCreditBalance: true } });
    const balanceAfter = user?.storeCreditBalance ?? 0;
    if (taken.count === 0) throw new InsufficientCreditError(balanceAfter);
    await tx.creditTransaction.create({ data: { userId, type: 'DEBIT', amount, balanceAfter, reason } });
    return balanceAfter;
  });

  notifyUser(userId, {
    role: 'CUSTOMER',
    title: 'Store credit removed',
    body: `₦${amount.toLocaleString()} in GoBuyMe credit has been removed from your account. Contact support if you have a question about this.`,
    type: 'store_credit',
    data: { amount },
  }).catch(() => {});
  return balance;
};

// What the customer sees for each ledger entry. Admin and support credits carry the staff
// member's own wording after the prefix, which is internal: show only the kind of credit.
const REASON_LABELS: Record<string, string> = {
  CUSTOMER_CANCEL_REFUND: 'Refund: you cancelled an order',
  VENDOR_REJECT_REFUND: 'Refund: the store couldn’t take your order',
  ORDER_AUTO_CANCEL_REFUND: 'Refund: order cancelled (no response from the store)',
  ADMIN_CANCEL_REFUND: 'Refund: order cancelled by GoBuyMe',
  ADMIN_GOODWILL: 'Goodwill credit from GoBuyMe',
  LATE_PAYMENT_CREDIT: 'Payment arrived after the order closed',
  UNPAID_ORDER_CREDIT_RESTORE: 'Credit returned: order not paid',
  CREDIT_APPLIED_AT_CHECKOUT: 'Used on an order',
};

export const describeCreditReason = (reason: string): string => {
  if (REASON_LABELS[reason]) return REASON_LABELS[reason];
  const ticket = /^Support #(\d+):/.exec(reason);
  if (ticket) return `Credit from support request #${ticket[1]}`;
  if (reason.startsWith('Admin credit:')) return 'Credit from GoBuyMe';
  if (reason.startsWith('Admin removal:')) return 'Credit removed by GoBuyMe';
  return 'Store credit';
};
