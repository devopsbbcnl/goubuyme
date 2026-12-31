import { randomUUID } from 'crypto';
import { PayoutStatus, Prisma } from '@prisma/client';
import prisma from '../config/db';
import logger from '../utils/logger';
import { recordError } from '../utils/recordError';
import { notifyUser } from './notification.service';
import { getNgnBalance } from './paystack.service';
import { findTransfer, findTransferByCode, PaystackError, sendTransfer } from './paystack.transfers';
import { sendTelegramAlert } from './telegram.service';
import { companyForNewEarning, groupEarningsByPayee, roundMoney } from './fleetPayout.rules';
import { instantPayoutsEnabled, mayPayAutomatically, transferState } from './payout.rules';

// Every transfer, whether instant or an admin's click, goes through here:
// claim the records, write the batch with its reference, then send. Records that are claimed can't
// be claimed again, and a reference can't be paid twice.

const RIDER_NET_CUT = parseFloat(process.env.RIDER_NET_CUT || '0.85');
const RIDER_PLATFORM_CUT = parseFloat(process.env.RIDER_PLATFORM_CUT || '0.15');

export const calcRiderEarning = (deliveryFee: number) => ({
  grossAmount: deliveryFee,
  platformCut: Math.round(deliveryFee * RIDER_PLATFORM_CUT * 100) / 100,
  netAmount: Math.round(deliveryFee * RIDER_NET_CUT * 100) / 100,
});

/** Money not yet sent. PROCESSING is deliberately absent: it is already on its way. */
const UNSENT: PayoutStatus[] = [PayoutStatus.PENDING, PayoutStatus.FAILED];

/** What a delivered order owes the vendor and rider. Safe to call again: both are unique per order. */
export async function recordDeliveryPayables(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { vendor: { select: { commissionTier: true } }, rider: { select: { id: true, companyId: true } } },
  });
  if (!order || order.status !== 'DELIVERED') return;

  // The rider is paid off the true (pre-discount) delivery cost. When delivery was free for the
  // customer, the platform absorbs it: the rider still earns.
  if (order.rider) {
    await prisma.earning.upsert({
      where: { orderId },
      update: {},
      // A fleet rider's earning is paid to their company, fixed now so leaving the fleet later doesn't move it.
      create: { riderId: order.rider.id, orderId, ...calcRiderEarning(order.originalDeliveryFee), companyId: companyForNewEarning(order.rider) },
    });
  }
  await prisma.vendorPayout.upsert({
    where: { orderId },
    update: {},
    create: {
      vendorId: order.vendorId,
      orderId,
      subtotal: order.subtotal,
      platformFee: order.platformFee,
      netAmount: order.subtotal - order.platformFee,
      commissionTier: order.vendor.commissionTier,
    },
  });
}

export interface PayoutOptions {
  /** Only this order's money. */
  orderId?: string;
  /** Only this payee: `v_<vendorId>`, `r_<riderId>` or `c_<companyId>`. */
  payee?: string;
  /** Set when a person asked for it. A person may release cash orders; nothing automatic does. */
  actorId?: string;
  /** For showing balances: count cash-order money too, without sending anything. */
  includeCash?: boolean;
}

export interface PayoutAccountSummary {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface PayoutResult {
  payee: string;
  name: string;
  amount: number;
  outcome: 'SENT' | 'COMPLETED' | 'FAILED' | 'UNCONFIRMED' | 'NO_ACCOUNT';
  reason?: string;
}

interface Due {
  payee: string;
  name: string;
  recipientCode: string | null;
  companyId: string | null;
  /** The account to tell when there's nowhere to send the money. */
  userId: string;
  earningIds: string[];
  vendorPayoutIds: string[];
  amount: number;
  platform: number;
  account: PayoutAccountSummary | null;
  orderCount: number;
  /** The part of `amount` from cash orders, which only a person can release. */
  cashAmount: number;
}

const accountSummary = (a?: PayoutAccountSummary | null): PayoutAccountSummary | null =>
  a ? { bankName: a.bankName, accountNumber: a.accountNumber, accountName: a.accountName } : null;

export async function findDue(opts: PayoutOptions): Promise<Due[]> {
  const where = { payoutStatus: { in: UNSENT }, netAmount: { gt: 0 }, ...(opts.orderId ? { orderId: opts.orderId } : {}) };
  const [allEarnings, allVendorPayouts] = await Promise.all([
    prisma.earning.findMany({
      where,
      include: {
        rider: { include: { payoutAccount: true, user: { select: { name: true } } } },
        company: { include: { payoutAccount: true } },
      },
    }),
    prisma.vendorPayout.findMany({
      where,
      include: { vendor: { include: { payoutAccount: true, parent: { include: { payoutAccount: true } } } } },
    }),
  ]);
  const orders = await prisma.order.findMany({
    where: { id: { in: [...allEarnings, ...allVendorPayouts].map((r) => r.orderId) } },
    select: { id: true, paymentStatus: true, paymentMethod: true },
  });
  const paid = new Set(orders.filter(mayPayAutomatically).map((o) => o.id));
  const allowed = (r: { orderId: string }) => !!opts.actorId || !!opts.includeCash || paid.has(r.orderId);
  const cashOf = (records: { orderId: string; netAmount: number }[]) =>
    roundMoney(records.filter((r) => !paid.has(r.orderId)).reduce((s, r) => s + r.netAmount, 0));

  const due: Due[] = [];
  for (const [key, { payee, earnings }] of groupEarningsByPayee(allEarnings.filter(allowed))) {
    const first = earnings[0];
    const company = payee.kind === 'COMPANY' ? first.company! : null;
    due.push({
      payee: key,
      name: company ? company.companyName : first.rider.user.name,
      recipientCode: (company ? company.payoutAccount : first.rider.payoutAccount)?.paystackRecipientCode ?? null,
      companyId: company?.id ?? null,
      userId: company ? company.userId : first.rider.userId,
      earningIds: earnings.map((e) => e.id),
      vendorPayoutIds: [],
      amount: roundMoney(earnings.reduce((s, e) => s + e.netAmount, 0)),
      platform: roundMoney(earnings.reduce((s, e) => s + e.platformCut, 0)),
      account: accountSummary(company ? company.payoutAccount : first.rider.payoutAccount),
      orderCount: earnings.length,
      cashAmount: cashOf(earnings),
    });
  }

  const byVendor = new Map<string, typeof allVendorPayouts>();
  for (const vp of allVendorPayouts.filter(allowed)) byVendor.set(vp.vendorId, [...(byVendor.get(vp.vendorId) ?? []), vp]);
  for (const [vendorId, payouts] of byVendor) {
    const { vendor } = payouts[0];
    due.push({
      payee: `v_${vendorId}`,
      name: vendor.businessName,
      // A branch is paid into its main business's account.
      recipientCode: (vendor.payoutAccount ?? vendor.parent?.payoutAccount)?.paystackRecipientCode ?? null,
      companyId: null,
      userId: vendor.userId,
      earningIds: [],
      vendorPayoutIds: payouts.map((p) => p.id),
      amount: roundMoney(payouts.reduce((s, p) => s + p.netAmount, 0)),
      platform: roundMoney(payouts.reduce((s, p) => s + p.platformFee, 0)),
      account: accountSummary(vendor.payoutAccount ?? vendor.parent?.payoutAccount),
      orderCount: payouts.length,
      cashAmount: cashOf(payouts),
    });
  }
  return opts.payee ? due.filter((d) => d.payee === opts.payee) : due;
}

class ClaimLost extends Error {}

/**
 * Lock the records into a batch. Null when someone else claimed any of them first.
 * With `settledNote` the batch is recorded as already paid and will never be sent.
 */
async function claim(due: Due, actorId?: string, settledNote?: string): Promise<string | null> {
  const offline = settledNote !== undefined;
  try {
    return await prisma.$transaction(async (tx) => {
      const isVendor = due.vendorPayoutIds.length > 0;
      const batch = await tx.payoutBatch.create({
        data: {
          batchDate: new Date(),
          status: offline ? PayoutStatus.COMPLETED : PayoutStatus.PENDING,
          ...(offline
            ? { processedAt: new Date(), failureReason: settledNote }
            : { reference: `po_${randomUUID().replace(/-/g, '')}`, recipientCode: due.recipientCode }),
          initiatedById: actorId ?? null,
          payeeKey: due.payee,
          payeeName: due.name,
          ...(due.account ?? {}),
          companyId: due.companyId,
          totalRiderPayout: isVendor ? 0 : due.amount,
          totalVendorPayout: isVendor ? due.amount : 0,
          totalPlatformRevenue: due.platform,
        },
      });
      const ids = isVendor ? due.vendorPayoutIds : due.earningIds;
      const args = {
        where: { id: { in: ids }, payoutStatus: { in: UNSENT } },
        data: { payoutStatus: offline ? PayoutStatus.COMPLETED : PayoutStatus.PROCESSING, payoutBatchId: batch.id },
      };
      const { count } = isVendor ? await tx.vendorPayout.updateMany(args) : await tx.earning.updateMany(args);
      if (count !== ids.length) throw new ClaimLost();
      return batch.id;
    });
  } catch (err) {
    if (err instanceof ClaimLost) return null;
    throw err;
  }
}

export type OfflineResult = { ok: true; amount: number; name: string; userId: string } | { ok: false; reason: string };

/**
 * Record money a person settled outside Paystack. Nothing is sent. Only unsent money can be settled,
 * so a transfer in flight is never marked, and `expected` stops an amount that has since grown.
 */
export async function markPaidOffline(input: { payee: string; orderId?: string; actorId: string; note: string; expected: number }): Promise<OfflineResult> {
  const [due] = await findDue({ payee: input.payee, orderId: input.orderId, actorId: input.actorId });
  if (!due) return { ok: false, reason: 'Nothing is owed here. It is already paid or a transfer is in progress.' };
  if (due.amount !== input.expected) {
    return { ok: false, reason: `The amount owed is now ₦${due.amount.toLocaleString()}. Reload and check before marking it paid.` };
  }
  const batchId = await claim(due, input.actorId, `Paid by hand: ${input.note}`);
  return batchId
    ? { ok: true, amount: due.amount, name: due.name, userId: due.userId }
    : { ok: false, reason: 'This money changed while you were saving. Reload and try again.' };
}

/** Claim and send everything due that matches. One transfer per payee. */
export async function payOut(opts: PayoutOptions = {}): Promise<PayoutResult[]> {
  const results: PayoutResult[] = [];
  for (const due of await findDue(opts)) {
    const base = { payee: due.payee, name: due.name, amount: due.amount };
    if (!due.recipientCode) {
      results.push({ ...base, outcome: 'NO_ACCOUNT', reason: 'No bank account saved' });
      if (!opts.actorId) {
        notifyUser(due.userId, {
          title: 'Add a bank account to get paid',
          body: `₦${due.amount.toLocaleString()} is waiting. Add your bank account and it will be sent.`,
          type: 'payout',
          data: { amount: due.amount },
        }).catch(() => {});
      }
      continue;
    }
    try {
      const batchId = await claim(due, opts.actorId);
      if (batchId) results.push({ ...base, ...(await sendBatch(batchId)) });
    } catch (err) {
      // One payee's problem must not stop the others being paid.
      recordError('payout', `Payout to ${due.name} failed`, err, { payee: due.payee, amount: due.amount });
      results.push({ ...base, outcome: 'UNCONFIRMED', reason: 'Something went wrong. It will be checked again.' });
    }
  }
  return results;
}

type SendOutcome = Pick<PayoutResult, 'outcome' | 'reason'>;

/**
 * Send (or re-send) one batch. It asks Paystack whether the reference exists before sending, and
 * only calls a transfer failed once Paystack has refused it and has no record of it.
 */
export async function sendBatch(batchId: string): Promise<SendOutcome> {
  const batch = await prisma.payoutBatch.findUniqueOrThrow({ where: { id: batchId } });
  if (!batch.reference || !batch.recipientCode || batch.status === PayoutStatus.COMPLETED || batch.status === PayoutStatus.FAILED) {
    return { outcome: batch.status === PayoutStatus.COMPLETED ? 'COMPLETED' : 'UNCONFIRMED' };
  }
  const unconfirmed = async (reason: string): Promise<SendOutcome> => {
    await prisma.payoutBatch.update({ where: { id: batchId }, data: { failureReason: reason.slice(0, 500) } });
    return { outcome: 'UNCONFIRMED', reason };
  };

  let existing;
  try {
    existing = await findTransfer(batch.reference);
  } catch (err) {
    return unconfirmed(`Could not check with Paystack: ${(err as Error).message}`);
  }
  if (existing) return applyTransferStatus(batchId, existing.status, existing.transfer_code);

  try {
    const transfer = await sendTransfer({
      recipientCode: batch.recipientCode,
      amountNaira: roundMoney(batch.totalRiderPayout + batch.totalVendorPayout),
      reference: batch.reference,
      reason: 'GoBuyMe payout',
    });
    return applyTransferStatus(batchId, transfer.status, transfer.transfer_code);
  } catch (err) {
    const refused = err instanceof PaystackError && !err.indeterminate;
    const message = (err as Error).message;
    if (!refused || (await findTransfer(batch.reference).catch(() => undefined)) !== null) return unconfirmed(message);
    recordError('payout', 'Paystack refused a payout', err, { batchId });
    return applyTransferStatus(batchId, 'failed', undefined, message);
  }
}

/**
 * Record what Paystack says about a batch. The webhook, the reconciler and the sender can all
 * report the same thing, so each change is guarded and notifies once.
 */
export async function applyTransferStatus(batchId: string, paystackStatus: string, transferCode?: string, reason?: string): Promise<SendOutcome> {
  const state = transferState(paystackStatus);
  const code = transferCode ? { paystackBatchRef: transferCode } : {};

  if (state === 'PROCESSING') {
    const note = paystackStatus === 'otp'
      ? 'Paystack is asking for an OTP. Turn off transfer OTP in the Paystack dashboard.'
      : null;
    const { count } = await prisma.payoutBatch.updateMany({
      where: { id: batchId, status: PayoutStatus.PENDING },
      data: { status: PayoutStatus.PROCESSING, failureReason: note, ...code },
    });
    if (count) await notifyPayees(batchId, 'SENT');
    return { outcome: 'SENT', ...(note ? { reason: note } : {}) };
  }

  if (state === 'COMPLETED') {
    const { count } = await prisma.payoutBatch.updateMany({
      where: { id: batchId, status: { not: PayoutStatus.COMPLETED } },
      data: { status: PayoutStatus.COMPLETED, processedAt: new Date(), failureReason: null, ...code },
    });
    if (count) {
      await setRecords(batchId, PayoutStatus.COMPLETED);
      await notifyPayees(batchId, 'COMPLETED');
    }
    return { outcome: 'COMPLETED' };
  }

  const why = reason ?? `Transfer ${paystackStatus} by Paystack`;
  // Only a reversal can undo a completed transfer; a late "failed" report cannot.
  const notFrom = paystackStatus === 'reversed' ? [PayoutStatus.FAILED] : [PayoutStatus.FAILED, PayoutStatus.COMPLETED];
  const { count } = await prisma.payoutBatch.updateMany({
    where: { id: batchId, status: { notIn: notFrom } },
    data: { status: PayoutStatus.FAILED, failureReason: why.slice(0, 500), ...code },
  });
  if (count) await setRecords(batchId, PayoutStatus.FAILED);
  return { outcome: 'FAILED', reason: why };
}

const setRecords = (batchId: string, payoutStatus: PayoutStatus) =>
  Promise.all([
    prisma.earning.updateMany({ where: { payoutBatchId: batchId }, data: { payoutStatus } }),
    prisma.vendorPayout.updateMany({ where: { payoutBatchId: batchId }, data: { payoutStatus } }),
  ]);

async function notifyPayees(batchId: string, stage: 'SENT' | 'COMPLETED'): Promise<void> {
  try {
    const batch = await prisma.payoutBatch.findUniqueOrThrow({
      where: { id: batchId },
      include: {
        riderEarnings: { include: { rider: { select: { userId: true } } } },
        vendorPayouts: { include: { vendor: { select: { userId: true } } } },
        company: { select: { userId: true, companyName: true } },
      },
    });
    const amount = roundMoney(batch.totalRiderPayout + batch.totalVendorPayout);
    const money = `₦${amount.toLocaleString()}`;
    const title = stage === 'SENT' ? 'Payout on its way 💸' : 'Payout Received! 🎉';
    const body = stage === 'SENT' ? `${money} is on its way to your bank account.` : `${money} has landed in your bank account.`;
    const tell = (userId: string, payload: Omit<Parameters<typeof notifyUser>[1], 'type' | 'data'>) =>
      notifyUser(userId, { ...payload, type: 'payout', data: { batchId, amount } }).catch(() => {});

    if (batch.company) {
      void tell(batch.company.userId, { title, body });
      if (stage === 'SENT') {
        for (const userId of new Set(batch.riderEarnings.map((e) => e.rider.userId))) {
          const own = roundMoney(batch.riderEarnings.filter((e) => e.rider.userId === userId).reduce((s, e) => s + e.netAmount, 0));
          void tell(userId, {
            role: 'RIDER',
            title: 'Earnings sent to your company',
            body: `₦${own.toLocaleString()} from your deliveries was paid to ${batch.company.companyName}. Your company pays you on its own arrangements.`,
          });
        }
      }
      return;
    }
    if (batch.vendorPayouts.length) void tell(batch.vendorPayouts[0].vendor.userId, { role: 'VENDOR', title, body });
    if (batch.riderEarnings.length) void tell(batch.riderEarnings[0].rider.userId, { role: 'RIDER', title, body });
  } catch (err) {
    recordError('payout', 'Could not notify a payee', err, { batchId });
  }
}

/** Paystack's transfer.success / transfer.failed / transfer.reversed webhooks. */
export async function handleTransferEvent(event: string, data: { reference?: string; transfer_code?: string; reason?: string }): Promise<void> {
  const or: Prisma.PayoutBatchWhereInput[] = [];
  if (data.reference) or.push({ reference: data.reference });
  if (data.transfer_code) or.push({ paystackBatchRef: data.transfer_code });
  if (!or.length) return;
  const batch = await prisma.payoutBatch.findFirst({ where: { OR: or }, select: { id: true } });
  if (!batch) return;
  // `reason` on the webhook is the narration we sent, not why it failed.
  await applyTransferStatus(batch.id, event.replace('transfer.', ''), data.transfer_code);
}

/** Ask Paystack about one open batch, sending it if Paystack has never seen it. */
export async function settleBatch(b: { id: string; status: PayoutStatus; reference: string | null; paystackBatchRef: string | null }): Promise<void> {
  if (b.status === PayoutStatus.PENDING) {
    await sendBatch(b.id);
    return;
  }
  const transfer = b.reference
    ? await findTransfer(b.reference)
    : b.paystackBatchRef ? await findTransferByCode(b.paystackBatchRef) : null;
  if (transfer) await applyTransferStatus(b.id, transfer.status, transfer.transfer_code);
}

/** Settle anything Paystack hasn't reported back on. */
export async function reconcilePayouts(limit = 100): Promise<void> {
  const open = await prisma.payoutBatch.findMany({
    // The age limit keeps this from racing the request that is sending the batch right now.
    where: { status: { in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING] }, createdAt: { lt: new Date(Date.now() - 2 * 60_000) } },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  for (const b of open) {
    try {
      await settleBatch(b);
    } catch (err) {
      logger.warn(`Payout reconcile: could not check batch ${b.id}: ${(err as Error).message}`);
    }
  }
}

/** Called when an order is delivered. Never fails the delivery. */
export function payOrderInstantly(orderId: string): void {
  if (!instantPayoutsEnabled()) return;
  payOut({ orderId }).catch((err) => recordError('payout', 'Instant payout failed', err, { orderId }));
}

/** Send what was waiting for a payee who has just saved a bank account. */
export function payWaitingInstantly(payee: string): void {
  if (!instantPayoutsEnabled()) return;
  payOut({ payee }).catch((err) => recordError('payout', 'Payout after saving a bank account failed', err, { payee }));
}

/** Warn when the Paystack balance can't cover what is owed. The payouts still run. */
const checkBalance = async (): Promise<void> => {
  try {
    const sum = { where: { payoutStatus: { in: UNSENT } }, _sum: { netAmount: true } } as const;
    const [riders, vendors, balance] = await Promise.all([
      prisma.earning.aggregate(sum), prisma.vendorPayout.aggregate(sum), getNgnBalance(),
    ]);
    const owed = (riders._sum.netAmount ?? 0) + (vendors._sum.netAmount ?? 0);
    if (owed <= balance) return;
    void sendTelegramAlert(
      `⚠️ <b>Payouts may be short</b>\nOwed: ₦${owed.toLocaleString()}\nPaystack balance: ₦${balance.toLocaleString()}\nTop up the balance; send failed transfers again from admin Payouts.`,
    );
  } catch (err) {
    recordError('payout', 'Balance check before payouts failed', err);
  }
};

/**
 * Sends everything still owed for paid orders. Nothing runs this on a timer (owner decision
 * 2026-12-30): a super admin starts it.
 */
export const runPayoutBatch = async (): Promise<void> => {
  logger.info('Payout batch started');
  await checkBalance();
  try {
    const results = await payOut();
    for (const r of results.filter((x) => x.outcome === 'NO_ACCOUNT')) {
      recordError('payout', `${r.name} has no payout account — skipping`, undefined, { payee: r.payee });
    }
    logger.info(`Payout batch completed: ${results.length} payee(s)`);
  } catch (err) {
    recordError('payout', 'Payout batch failed', err);
  }
};
