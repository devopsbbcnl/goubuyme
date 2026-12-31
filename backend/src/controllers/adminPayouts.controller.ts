import { Response } from 'express';
import { PayoutStatus, Prisma } from '@prisma/client';
import axios from 'axios';
import prisma from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';
import { catchAsync } from '../utils/catchAsync';
import { apiResponse } from '../utils/apiResponse';
import { notifyUser } from '../services/notification.service';
import { createTransferRecipient, resolveAccountNumber } from '../services/paystack.service';
import { findTransfer } from '../services/paystack.transfers';
import { findDue, markPaidOffline, payOut, recordDeliveryPayables, settleBatch } from '../services/payout.service';
import { instantPayoutsEnabled, transferState } from '../services/payout.rules';
import { riderMayAddPayoutAccount, roundMoney } from '../services/fleetPayout.rules';

// The admin Payouts page (balances, transfers, ledger, rider pay). Super admin only.
// Money is only ever sent through services/payout.service.ts.

const UNSENT: PayoutStatus[] = [PayoutStatus.PENDING, PayoutStatus.FAILED];
const OPEN: PayoutStatus[] = [PayoutStatus.PENDING, PayoutStatus.PROCESSING];
/** Failed transfers whose money is still waiting on them (a retry moves it to a new transfer). */
const failedAndWaiting: Prisma.PayoutBatchWhereInput = {
  status: PayoutStatus.FAILED,
  OR: [{ riderEarnings: { some: {} } }, { vendorPayouts: { some: {} } }],
};

const pageOf = (req: AuthRequest) => {
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '20'), 10) || 20));
  return { page, limit, skip: (page - 1) * limit, take: limit };
};
const statusOf = (req: AuthRequest): PayoutStatus | undefined =>
  Object.values(PayoutStatus).find((s) => s === req.query.status);
const searchOf = (req: AuthRequest) => String(req.query.q ?? '').trim();

const audit = (req: AuthRequest, action: string, entity: string, entityId: string, meta: Prisma.InputJsonValue) =>
  prisma.auditLog.create({ data: { userId: req.user!.userId, action, entity, entityId, meta } });

// GET /admin/payouts/summary
export const getPayoutSummary = catchAsync(async (_req: AuthRequest, res: Response) => {
  const [vendors, riders, openBatches, failedBatches] = await Promise.all([
    prisma.vendorPayout.groupBy({ by: ['payoutStatus'], _sum: { netAmount: true, platformFee: true }, _count: { _all: true } }),
    prisma.earning.groupBy({ by: ['payoutStatus'], _sum: { netAmount: true, platformCut: true }, _count: { _all: true } }),
    prisma.payoutBatch.count({ where: { status: { in: OPEN } } }),
    prisma.payoutBatch.count({ where: failedAndWaiting }),
  ]);
  const net = (rows: { payoutStatus: PayoutStatus; _sum: { netAmount: number | null } }[], statuses: PayoutStatus[]) =>
    roundMoney(rows.filter((r) => statuses.includes(r.payoutStatus)).reduce((s, r) => s + (r._sum.netAmount ?? 0), 0));

  return apiResponse.success(res, 'Payout summary fetched.', {
    owedVendors: net(vendors, UNSENT),
    owedRiders: net(riders, UNSENT),
    inFlight: roundMoney(net(vendors, [PayoutStatus.PROCESSING]) + net(riders, [PayoutStatus.PROCESSING])),
    paidOut: roundMoney(net(vendors, [PayoutStatus.COMPLETED]) + net(riders, [PayoutStatus.COMPLETED])),
    vendorCommission: roundMoney(vendors.reduce((s, r) => s + (r._sum.platformFee ?? 0), 0)),
    riderCommission: roundMoney(riders.reduce((s, r) => s + (r._sum.platformCut ?? 0), 0)),
    needsAttention: openBatches + failedBatches,
    instantPayouts: instantPayoutsEnabled(),
  });
});

// GET /admin/payouts/balances — everyone with unsent money, largest first
export const getPayoutBalances = catchAsync(async (_req: AuthRequest, res: Response) => {
  const due = await findDue({ includeCash: true });
  const rows = due
    .map((d) => ({
      payee: d.payee,
      name: d.name,
      type: d.payee.startsWith('v_') ? 'Vendor' : d.payee.startsWith('r_') ? 'Rider' : 'Company',
      amount: d.amount,
      cashAmount: d.cashAmount,
      orderCount: d.orderCount,
      account: d.account,
      payable: !!d.recipientCode,
    }))
    .sort((a, b) => b.amount - a.amount);
  return apiResponse.success(res, 'Balances fetched.', rows);
});

// GET /admin/payouts/transfers?status=&q=&page=&limit=
export const getPayoutTransfers = catchAsync(async (req: AuthRequest, res: Response) => {
  const { page, limit, skip, take } = pageOf(req);
  const status = statusOf(req);
  const q = searchOf(req);
  const where: Prisma.PayoutBatchWhereInput = {
    ...(status ? { status } : {}),
    ...(q ? { OR: [
      { payeeName: { contains: q, mode: 'insensitive' } },
      { accountName: { contains: q, mode: 'insensitive' } },
      { reference: { contains: q, mode: 'insensitive' } },
    ] } : {}),
  };
  const [batches, total] = await Promise.all([
    prisma.payoutBatch.findMany({
      where, skip, take, orderBy: { createdAt: 'desc' },
      include: { _count: { select: { riderEarnings: true, vendorPayouts: true } } },
    }),
    prisma.payoutBatch.count({ where }),
  ]);
  const actorIds = batches.map((b) => b.initiatedById).filter((id): id is string => !!id);
  const actors = await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } });
  const actorName = new Map(actors.map((a) => [a.id, a.name]));

  const rows = batches.map((b) => ({
    id: b.id,
    payeeName: b.payeeName,
    amount: roundMoney(b.totalRiderPayout + b.totalVendorPayout),
    status: b.status,
    orderCount: b._count.riderEarnings + b._count.vendorPayouts,
    bankName: b.bankName,
    accountNumber: b.accountNumber,
    reference: b.reference,
    failureReason: b.failureReason,
    sentBy: b.initiatedById ? actorName.get(b.initiatedById) ?? 'Staff' : 'Automatic',
    createdAt: b.createdAt,
    paidAt: b.processedAt,
  }));
  return apiResponse.success(res, 'Transfers fetched.', { rows, total, page, limit });
});

// GET /admin/payouts/earnings — one row per delivered order: what each party gets
export const getPayoutLedger = catchAsync(async (req: AuthRequest, res: Response) => {
  const { page, limit, skip, take } = pageOf(req);
  const status = statusOf(req);
  const q = searchOf(req);
  const where: Prisma.VendorPayoutWhereInput = {
    ...(status ? { payoutStatus: status } : {}),
    ...(q ? { OR: [{ orderId: { contains: q, mode: 'insensitive' } }, { vendor: { businessName: { contains: q, mode: 'insensitive' } } }] } : {}),
  };
  const [records, total] = await Promise.all([
    prisma.vendorPayout.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, include: { vendor: { select: { businessName: true } } } }),
    prisma.vendorPayout.count({ where }),
  ]);
  const earnings = await prisma.earning.findMany({ where: { orderId: { in: records.map((r) => r.orderId) } } });
  const byOrder = new Map(earnings.map((e) => [e.orderId, e]));

  const rows = records.map((r) => {
    const rider = byOrder.get(r.orderId);
    return {
      id: r.id,
      orderId: r.orderId,
      vendorName: r.vendor.businessName,
      subtotal: r.subtotal,
      vendorCommission: r.platformFee,
      vendorEarns: r.netAmount,
      riderEarns: rider?.netAmount ?? null,
      riderCommission: rider?.platformCut ?? null,
      totalCommission: roundMoney(r.platformFee + (rider?.platformCut ?? 0)),
      status: r.payoutStatus,
      createdAt: r.createdAt,
    };
  });
  return apiResponse.success(res, 'Earnings fetched.', { rows, total, page, limit });
});

// GET /admin/payouts/rider-pay
export const getRiderPay = catchAsync(async (req: AuthRequest, res: Response) => {
  const { page, limit, skip, take } = pageOf(req);
  const status = statusOf(req);
  const q = searchOf(req);
  const where: Prisma.EarningWhereInput = {
    ...(status ? { payoutStatus: status } : {}),
    ...(q ? { OR: [{ orderId: { contains: q, mode: 'insensitive' } }, { rider: { user: { name: { contains: q, mode: 'insensitive' } } } }] } : {}),
  };
  const [records, total] = await Promise.all([
    prisma.earning.findMany({
      where, skip, take, orderBy: { createdAt: 'desc' },
      include: {
        rider: { include: { user: { select: { name: true, phone: true } }, payoutAccount: { select: { paystackRecipientCode: true } } } },
        company: { select: { companyName: true, payoutAccount: { select: { paystackRecipientCode: true } } } },
        payoutBatch: { select: { failureReason: true } },
      },
    }),
    prisma.earning.count({ where }),
  ]);
  const rows = records.map((e) => ({
    id: e.id,
    orderId: e.orderId,
    payee: e.companyId ? `c_${e.companyId}` : `r_${e.riderId}`,
    riderName: e.rider.user.name,
    riderPhone: e.rider.user.phone,
    companyName: e.company?.companyName ?? null,
    amount: e.netAmount,
    deliveryFee: e.grossAmount,
    status: e.payoutStatus,
    payable: !!(e.companyId ? e.company?.payoutAccount : e.rider.payoutAccount)?.paystackRecipientCode,
    failureReason: e.payoutBatch?.failureReason ?? null,
    createdAt: e.createdAt,
  }));
  return apiResponse.success(res, 'Rider pay fetched.', { rows, total, page, limit });
});

// POST /admin/payouts/rider-pay/:id/send
export const sendRiderPay = catchAsync(async (req: AuthRequest, res: Response) => {
  const earning = await prisma.earning.findUnique({ where: { id: req.params.id } });
  if (!earning) return apiResponse.error(res, 'Earning not found.', 404);
  const payee = earning.companyId ? `c_${earning.companyId}` : `r_${earning.riderId}`;
  const [result] = await payOut({ orderId: earning.orderId, payee, actorId: req.user!.userId });
  if (!result) return apiResponse.error(res, 'Nothing to send. It is already paid or a transfer is in progress.', 400);
  await audit(req, 'MANUAL_PAYOUT', 'Earning', earning.id, { ...result });
  return apiResponse.success(res, 'Rider pay processed.', result);
});

// POST /admin/payouts/sync-earnings — record what delivered orders owe, where nothing was recorded. Sends nothing.
export const syncEarnings = catchAsync(async (req: AuthRequest, res: Response) => {
  const [orders, vendorDone, riderDone] = await Promise.all([
    prisma.order.findMany({ where: { status: 'DELIVERED' }, select: { id: true, riderId: true } }),
    prisma.vendorPayout.findMany({ select: { orderId: true } }),
    prisma.earning.findMany({ select: { orderId: true } }),
  ]);
  const vendorIds = new Set(vendorDone.map((r) => r.orderId));
  const riderIds = new Set(riderDone.map((r) => r.orderId));
  const missing = orders.filter((o) => !vendorIds.has(o.id) || (o.riderId && !riderIds.has(o.id)));
  for (const o of missing) await recordDeliveryPayables(o.id);
  await audit(req, 'EARNINGS_SYNCED', 'Earning', 'all', { orders: missing.length });
  return apiResponse.success(res, 'Earnings synced.', { created: missing.length });
});

// POST /admin/payouts/transfers/:id/check — ask Paystack what happened
export const checkTransfer = catchAsync(async (req: AuthRequest, res: Response) => {
  const batch = await prisma.payoutBatch.findUnique({ where: { id: req.params.id } });
  if (!batch) return apiResponse.error(res, 'Transfer not found.', 404);
  if (!OPEN.includes(batch.status)) return apiResponse.error(res, 'This transfer is already settled.', 409);
  // A batch just created may still be being sent by the request that made it.
  if (batch.createdAt.getTime() > Date.now() - 2 * 60_000) return apiResponse.error(res, 'It was only just sent. Try again in two minutes.', 409);
  try {
    await settleBatch(batch);
  } catch (err) {
    return apiResponse.error(res, `Could not check with Paystack: ${(err as Error).message}`, 502);
  }
  const after = await prisma.payoutBatch.findUniqueOrThrow({ where: { id: batch.id } });
  await audit(req, 'PAYOUT_CHECKED', 'PayoutBatch', batch.id, { status: after.status });
  return apiResponse.success(res, 'Transfer checked.', { status: after.status, failureReason: after.failureReason });
});

// POST /admin/payouts/transfers/:id/retry — send a failed transfer's money again, as a new transfer
export const retryTransfer = catchAsync(async (req: AuthRequest, res: Response) => {
  const batch = await prisma.payoutBatch.findFirst({ where: { id: req.params.id, ...failedAndWaiting } });
  if (!batch?.payeeKey) return apiResponse.error(res, 'Nothing to retry here. Use Pay out on the Balances tab.', 409);
  const [result] = await payOut({ payee: batch.payeeKey, actorId: req.user!.userId });
  if (!result) return apiResponse.error(res, 'Nothing to pay. It is already paid or a transfer is in progress.', 400);
  await audit(req, 'PAYOUT_RETRIED', 'PayoutBatch', batch.id, { ...result });
  return apiResponse.success(res, 'Payout retried.', result);
});

class Moved extends Error {}

// POST /admin/payouts/transfers/:id/mark-paid { note } — it was paid outside Paystack
export const markTransferPaid = catchAsync(async (req: AuthRequest, res: Response) => {
  const note = String(req.body?.note ?? '').trim();
  if (note.length < 3 || note.length > 300) return apiResponse.error(res, 'Say how it was paid (3 to 300 characters).', 400);
  const batch = await prisma.payoutBatch.findUnique({ where: { id: req.params.id } });
  if (!batch) return apiResponse.error(res, 'Transfer not found.', 404);
  if (!UNSENT.includes(batch.status)) return apiResponse.error(res, 'Only a failed or unconfirmed transfer can be marked paid.', 409);
  if (batch.status === PayoutStatus.PENDING && batch.createdAt.getTime() > Date.now() - 2 * 60_000) {
    return apiResponse.error(res, 'It was only just sent. Try again in two minutes.', 409);
  }

  // If Paystack is holding or has paid this transfer, paying by hand as well would pay twice.
  if (batch.reference) {
    let live;
    try {
      live = await findTransfer(batch.reference);
    } catch {
      return apiResponse.error(res, 'Could not confirm the transfer with Paystack. Try again shortly.', 502);
    }
    if (live && transferState(live.status) !== 'FAILED') {
      return apiResponse.error(res, `Paystack has this transfer as "${live.status}". Use Check status instead.`, 409);
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      const args = { where: { payoutBatchId: batch.id }, data: { payoutStatus: PayoutStatus.COMPLETED } };
      const moved = (await tx.earning.updateMany(args)).count + (await tx.vendorPayout.updateMany(args)).count;
      const { count } = await tx.payoutBatch.updateMany({
        where: { id: batch.id, status: batch.status },
        data: { status: PayoutStatus.COMPLETED, processedAt: new Date(), failureReason: `Paid by hand: ${note}` },
      });
      if (!moved || !count) throw new Moved();
    });
  } catch (err) {
    if (err instanceof Moved) return apiResponse.error(res, 'This money is now on a newer transfer or has changed. Reload the page.', 409);
    throw err;
  }
  await audit(req, 'PAYOUT_MARKED_PAID', 'PayoutBatch', batch.id, { note, amount: batch.totalRiderPayout + batch.totalVendorPayout });
  return apiResponse.success(res, 'Marked as paid.');
});

// POST /admin/payouts/mark-paid { payee, orderId?, amount, note } — owed money that was settled outside Paystack
export const markOwedPaid = catchAsync(async (req: AuthRequest, res: Response) => {
  const payee = String(req.body?.payee ?? '');
  const orderId = req.body?.orderId ? String(req.body.orderId) : undefined;
  const note = String(req.body?.note ?? '').trim();
  const expected = Number(req.body?.amount);
  if (!/^[vrc]_./.test(payee) || !Number.isFinite(expected)) return apiResponse.error(res, 'Payee and amount are required.', 400);
  if (note.length < 3 || note.length > 300) return apiResponse.error(res, 'Say how it was paid (3 to 300 characters).', 400);
  if (orderId) await recordDeliveryPayables(orderId);

  const result = await markPaidOffline({ payee, orderId, actorId: req.user!.userId, note, expected });
  if (!result.ok) return apiResponse.error(res, result.reason, 409);

  const entity = payee.startsWith('v_') ? 'Vendor' : payee.startsWith('r_') ? 'Rider' : 'LogisticsCompany';
  await audit(req, 'PAYOUT_MARKED_PAID', entity, payee.slice(2), { note, amount: result.amount, orderId: orderId ?? null });
  notifyUser(result.userId, {
    ...(entity === 'Vendor' ? { role: 'VENDOR' as const } : entity === 'Rider' ? { role: 'RIDER' as const } : {}),
    title: 'Payment recorded',
    body: `GoBuyMe recorded ₦${result.amount.toLocaleString()} as paid to you. Contact us if you have not received it.`,
    type: 'payout',
    data: { amount: result.amount },
  }).catch(() => {});
  return apiResponse.success(res, `₦${result.amount.toLocaleString()} to ${result.name} marked as paid. No money was sent.`);
});

// GET /admin/payouts/banks
export const getPayoutBanks = catchAsync(async (_req: AuthRequest, res: Response) => {
  const { data } = await axios.get('https://api.paystack.co/bank?currency=NGN&perPage=100', {
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
    timeout: 20_000,
  });
  const banks = (data.data as { name: string; code: string }[]).map((b) => ({ name: b.name, code: b.code }));
  return apiResponse.success(res, 'Banks fetched.', banks);
});

/** Who a payee key is, for saving their account. A branch is paid into its main business's account. */
const payeeOwner = async (payee: string) => {
  const id = payee.slice(2);
  if (payee.startsWith('v_')) {
    const vendor = await prisma.vendor.findUnique({ where: { id }, include: { parent: true } });
    const main = vendor?.parent ?? vendor;
    return main ? { where: { vendorId: main.id }, name: main.businessName, userId: main.userId, entity: 'Vendor', entityId: main.id } : null;
  }
  if (payee.startsWith('r_')) {
    const rider = await prisma.rider.findUnique({ where: { id }, include: { user: { select: { name: true } } } });
    if (!rider) return null;
    if (!riderMayAddPayoutAccount(rider)) return { refusal: 'This rider is in a fleet. Their company owns the payout account.' };
    return { where: { riderId: id }, name: rider.user.name, userId: rider.userId, entity: 'Rider', entityId: id };
  }
  if (payee.startsWith('c_')) {
    const company = await prisma.logisticsCompany.findUnique({ where: { id } });
    return company ? { where: { companyId: id }, name: company.companyName, userId: company.userId, entity: 'LogisticsCompany', entityId: id } : null;
  }
  return null;
};

// PUT /admin/payouts/accounts/:payee { bankCode, bankName, accountNumber }
export const savePayeeAccount = catchAsync(async (req: AuthRequest, res: Response) => {
  const { bankCode, bankName, accountNumber } = req.body ?? {};
  if (!/^\d{2,10}$/.test(String(bankCode)) || !bankName || !/^\d{10}$/.test(String(accountNumber))) {
    return apiResponse.error(res, 'Choose a bank and enter a 10-digit account number.', 400);
  }
  const owner = await payeeOwner(req.params.payee);
  if (!owner) return apiResponse.error(res, 'Payee not found.', 404);
  if ('refusal' in owner) return apiResponse.error(res, owner.refusal!, 403);

  // The account name comes from the bank, never from what staff typed.
  let accountName: string;
  try {
    ({ accountName } = await resolveAccountNumber(accountNumber, bankCode));
  } catch {
    return apiResponse.error(res, 'Account not found. Check the account number and bank.', 422);
  }
  const details = {
    bankName: String(bankName),
    accountNumber: String(accountNumber),
    accountName,
    paystackRecipientCode: await createTransferRecipient(owner.name, accountNumber, bankCode),
  };
  await prisma.payoutAccount.upsert({ where: owner.where, create: { ...owner.where, ...details }, update: details });

  const last4 = details.accountNumber.slice(-4);
  await audit(req, 'PAYOUT_ACCOUNT_SET', owner.entity, owner.entityId, { bankName: details.bankName, last4, accountName });
  // The owner hears about it, so a wrong or unwanted change is noticed.
  notifyUser(owner.userId, {
    title: 'Your payout account was changed',
    ...(owner.entity === 'Vendor' ? { role: 'VENDOR' as const } : owner.entity === 'Rider' ? { role: 'RIDER' as const } : {}),
    body: `GoBuyMe support set it to ${details.bankName} ••${last4}. Contact us if you did not ask for this.`,
    type: 'payout',
  }).catch(() => {});
  return apiResponse.success(res, `Payout account saved: ${accountName}.`, { accountName });
});
