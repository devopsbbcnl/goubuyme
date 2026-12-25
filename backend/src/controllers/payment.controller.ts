import { Request, Response } from 'express';
import axios from 'axios';
import crypto from 'crypto';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { activateReferral } from '../services/referral.service';
import { notifyUser } from '../services/notification.service';
import { releaseUnpaidOrder } from './order.controller';
import { PaymentStatus } from '@prisma/client';
import { settleSuccessfulPayment, latePaymentMessage } from '../services/paymentSettlement.service';
import { orderIdFromMetadata } from '../services/paymentRules';
import { recordError } from '../utils/recordError';
import { trackServerEvent } from '../services/analytics.service';
import { getPrimaryClientUrl } from '../utils/clientUrl';

const PAYSTACK_BASE = 'https://api.paystack.co';
const secret = () => process.env.PAYSTACK_SECRET_KEY as string;


/**
 * Naira paid towards the order, from a Paystack transaction. With "pass fees to customer" on,
 * `amount` includes Paystack's fee, which GoBuyMe never receives; `requested_amount` is the
 * order amount before it. Using that keeps late-payment store credit to what GoBuyMe got.
 */
const orderAmountPaid = (tx: { amount?: unknown; requested_amount?: unknown }): number | null => {
  const kobo = typeof tx.requested_amount === 'number' && tx.requested_amount > 0 ? tx.requested_amount : tx.amount;
  return typeof kobo === 'number' ? kobo / 100 : null;
};

export const initializePayment = catchAsync(async (req: AuthRequest, res: Response) => {
  const { orderId, email, amount, callback_url, metadata } = req.body;

  let payloadEmail: string;
  let payloadAmount: number;
  let payloadMeta: object;
  let existingOrderId: string | undefined;

  if (orderId) {
    // ── DB-order flow: look up existing order ──────────────────────────────
    const order = await prisma.order.findFirst({
      where: { id: orderId },
      include: { customer: { include: { user: { select: { email: true } } } } },
    });
    if (!order) return apiResponse.error(res, 'Order not found.', 404);
    if (order.paymentStatus === PaymentStatus.PAID)
      return apiResponse.error(res, 'Order already paid.', 400);

    payloadEmail  = order.customer.user.email;
    payloadAmount = Math.round((order.totalAmount - order.creditApplied) * 100);
    payloadMeta   = { orderId: order.id, orderNumber: order.orderNumber };
    existingOrderId = order.id;
  } else {
    // ── Direct mobile-checkout flow: accept amount + email directly ────────
    if (!amount || !email)
      return apiResponse.error(res, 'amount and email are required for direct checkout.', 400);

    payloadEmail  = email as string;
    payloadAmount = Number(amount);
    payloadMeta   = (metadata as object) ?? {};
  }

  const reference  = `GBM-${existingOrderId ?? 'MOBILE'}-${Date.now()}`;
  const callbackUrl = callback_url ?? `${getPrimaryClientUrl()}/payment/verify`;

  const paystackPayload = {
    email:        payloadEmail,
    amount:       payloadAmount,
    reference,
    callback_url: callbackUrl,
    metadata:     payloadMeta,
  };

  const { data } = await axios.post(
    `${PAYSTACK_BASE}/transaction/initialize`,
    paystackPayload,
    { headers: { Authorization: `Bearer ${secret()}` } },
  );

  // Persist reference on DB order when one exists
  if (existingOrderId) {
    await prisma.order.update({
      where: { id: existingOrderId },
      data:  { paystackRef: reference },
    });
  }

  return apiResponse.success(res, 'Payment initialized.', {
    authorizationUrl: data.data.authorization_url,
    reference,
    accessCode: data.data.access_code,
  });
});

export const verifyPayment = catchAsync(async (req: AuthRequest, res: Response) => {
  const { reference, orderId } = req.body;

  const { data } = await axios.get(
    `${PAYSTACK_BASE}/transaction/verify/${reference}`,
    { headers: { Authorization: `Bearer ${secret()}` } },
  );

  if (data.data.status !== 'success') {
    // Web's hosted-checkout callback only has `reference` (no orderId) — the order's paystackRef
    // was already saved at /payments/initialize, so fall back to looking it up that way.
    const failedOrderId = orderId ?? (await prisma.order.findFirst({
      where: { paystackRef: reference },
      select: { id: true },
    }))?.id;
    if (failedOrderId) {
      await releaseUnpaidOrder(failedOrderId as string, `Payment ${data.data.status || 'failed'} on Paystack`).catch(() => {});
    }
    return apiResponse.error(res, 'Payment not successful.', 400);
  }

  // Locate the DB order: first by saved reference, then by explicit orderId.
  // The mobile-side flow generates the reference locally and passes orderId
  // directly, so paystackRef is not pre-saved on the order at this point.
  let order = await prisma.order.findFirst({
    where: { paystackRef: reference, paymentStatus: { not: PaymentStatus.PAID } },
  });

  if (!order && orderId) {
    order = await prisma.order.findFirst({
      where: { id: orderId as string, paymentStatus: { not: PaymentStatus.PAID } },
    });
  }

  if (order) {
    const amountPaid = orderAmountPaid(data.data);
    const outcome = await settleSuccessfulPayment({ orderId: order.id, reference, amountPaid, via: 'verify' });

    if (outcome === 'amount_mismatch' || outcome === 'reference_in_use') {
      recordError('payments', `Payment rejected at verify: ${outcome}`, undefined, { orderId: order.id, reference, amountPaid });
      return apiResponse.error(res, 'This payment does not match the order, so it was not applied. Please contact support with your payment reference.', 400);
    }
    if (outcome === 'late_credited' || outcome === 'already_credited') {
      return apiResponse.error(res, latePaymentMessage(amountPaid), 409);
    }
    if (outcome !== 'confirmed') {
      return apiResponse.success(res, 'Payment verified.', { status: 'success', orderId: order.id, vendorId: order.vendorId });
    }

    const updatedOrder = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { customer: { select: { userId: true } } },
    });

    notifyUser(updatedOrder.customer.userId, {
      role: 'CUSTOMER',
      title: 'Payment Confirmed ✅',
      body:  `Payment for order #${updatedOrder.orderNumber} was successful. Your order is being prepared!`,
      type:  'payment',
      data:  { orderId: updatedOrder.id },
    }).catch(() => {});

    activateReferral(updatedOrder.customer.userId).catch(() => {});
    void trackServerEvent('payment_succeeded', updatedOrder.customer.userId, 'CUSTOMER', {
      orderId: updatedOrder.id, amount: updatedOrder.totalAmount, via: 'verify',
    });

    return apiResponse.success(res, 'Payment verified.', {
      status:  'success',
      orderId: order.id,
      vendorId: updatedOrder.vendorId,
    });
  }

  // Paystack confirmed but no matching DB order found
  return apiResponse.success(res, 'Payment verified.', { status: 'success' });
});

export const handleWebhook = async (req: Request, res: Response) => {
  const hash = crypto
    .createHmac('sha512', secret())
    .update(JSON.stringify(req.body))
    .digest('hex');

  if (hash !== req.headers['x-paystack-signature']) {
    return res.status(400).send('Invalid signature');
  }

  const { event, data } = req.body;
  res.sendStatus(200);

  try {
    if (event === 'charge.success') {
      let order = await prisma.order.findFirst({
        where: { paystackRef: data.reference },
        include: { customer: { select: { userId: true } } },
      });
      // The mobile popup starts its own Paystack transaction, so the order has no saved
      // reference until the app calls /payments/verify. If the app died or lost network before
      // that, the webhook is the only thing that can still confirm the payment — find the order
      // from the orderId the app put in the transaction metadata. settleSuccessfulPayment checks
      // the amount and that the reference isn't already used, since metadata is client-supplied.
      if (!order) {
        const metaOrderId = orderIdFromMetadata(data.metadata);
        if (metaOrderId) {
          order = await prisma.order.findUnique({
            where: { id: metaOrderId },
            include: { customer: { select: { userId: true } } },
          });
        }
      }
      if (!order || order.paystackVerified) return;

      const outcome = await settleSuccessfulPayment({
        orderId: order.id,
        reference: data.reference,
        amountPaid: orderAmountPaid(data),
        via: 'webhook',
      });
      if (outcome === 'amount_mismatch' || outcome === 'reference_in_use') {
        recordError('payments', `Payment webhook rejected: ${outcome}`, undefined, {
          orderId: order.id, reference: data.reference, amount: data.amount,
        });
      }
      if (outcome !== 'confirmed') return;
      void trackServerEvent('payment_succeeded', order.customer.userId, 'CUSTOMER', {
        orderId: order.id, amount: order.totalAmount, via: 'webhook',
      });
    }

    if (event === 'charge.failed' || event === 'charge.abandoned') {
      const order = await prisma.order.findFirst({ where: { paystackRef: data.reference } });
      if (order) {
        await releaseUnpaidOrder(order.id, `Payment ${event === 'charge.failed' ? 'failed' : 'abandoned'} (Paystack webhook)`).catch(() => {});
      }
    }

    if (event === 'transfer.success') {
      const batch = await prisma.payoutBatch.findFirst({
        where: { paystackBatchRef: data.transfer_code },
        include: {
          riderEarnings: { include: { rider: { select: { userId: true } } } },
          vendorPayouts: { include: { vendor: { select: { userId: true, businessName: true } } } },
          company: { select: { userId: true } },
        },
      });
      if (batch) {
        await Promise.all([
          prisma.earning.updateMany({ where: { payoutBatchId: batch.id }, data: { payoutStatus: 'COMPLETED' } }),
          prisma.vendorPayout.updateMany({ where: { payoutBatchId: batch.id }, data: { payoutStatus: 'COMPLETED' } }),
          prisma.payoutBatch.update({ where: { id: batch.id }, data: { status: 'COMPLETED', processedAt: new Date() } }),
        ]);

        const riderTotal = Math.round(batch.riderEarnings.reduce((s, e) => s + e.netAmount, 0) * 100) / 100;
        if (batch.company) {
          // A fleet payout lands in the company's account; its riders were told at send time.
          notifyUser(batch.company.userId, {
            title: 'Fleet payout received! 🎉',
            body: `₦${riderTotal.toLocaleString()} for your riders' deliveries has landed in your bank account.`,
            type: 'payout',
            data: { transferCode: data.transfer_code },
          }).catch(() => {});
        } else {
          for (const userId of [...new Set(batch.riderEarnings.map(e => e.rider.userId))]) {
            notifyUser(userId, {
              role: 'RIDER',
              title: 'Payout Received! 🎉',
              body: `₦${riderTotal.toLocaleString()} has landed in your bank account.`,
              type: 'payout',
              data: { transferCode: data.transfer_code },
            }).catch(() => {});
          }
        }

        const vendorTotals = new Map<string, { userId: string; total: number }>();
        for (const vp of batch.vendorPayouts) {
          const entry = vendorTotals.get(vp.vendorId);
          if (entry) { entry.total += vp.netAmount; }
          else { vendorTotals.set(vp.vendorId, { userId: vp.vendor.userId, total: vp.netAmount }); }
        }
        for (const [, { userId, total }] of vendorTotals) {
          notifyUser(userId, {
            role: 'VENDOR',
            title: 'Payout Received! 🎉',
            body: `₦${total.toLocaleString()} has landed in your bank account.`,
            type: 'payout',
            data: { transferCode: data.transfer_code },
          }).catch(() => {});
        }
      }
    }

    if (event === 'transfer.failed') {
      const batch = await prisma.payoutBatch.findFirst({
        where: { paystackBatchRef: data.transfer_code },
      });
      if (batch) {
        await Promise.all([
          prisma.earning.updateMany({ where: { payoutBatchId: batch.id }, data: { payoutStatus: 'FAILED' } }),
          prisma.vendorPayout.updateMany({ where: { payoutBatchId: batch.id }, data: { payoutStatus: 'FAILED' } }),
          prisma.payoutBatch.update({ where: { id: batch.id }, data: { status: 'FAILED', failureReason: data.reason ?? 'Transfer failed' } }),
        ]);
      }
    }
  } catch (err) {
    recordError('payment-webhook', 'Webhook processing error', err);
  }
};

// GET /payments/resolve-account?account_number=&bank_code=
export const resolveAccount = catchAsync(async (req: AuthRequest, res: Response) => {
  const { account_number, bank_code } = req.query as Record<string, string>;
  if (!account_number || !bank_code) {
    return apiResponse.error(res, 'account_number and bank_code are required.', 400);
  }
  const { resolveAccountNumber } = await import('../services/paystack.service');
  try {
    const { accountName } = await resolveAccountNumber(account_number, bank_code);
    return apiResponse.success(res, 'Account resolved.', { accountName });
  } catch (err: any) {
    const status = err?.response?.status;
    if (status === 429) {
      return apiResponse.error(res, 'Too many verification requests. Please wait a moment and try again.', 429);
    }
    if (status === 422 || status === 400) {
      return apiResponse.error(res, 'Account not found. Check the account number and bank.', 422);
    }
    throw err;
  }
});
