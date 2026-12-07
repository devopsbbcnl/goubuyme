import { Response } from 'express';
import crypto from 'crypto';
import { sameState } from '../utils/nigeriaStates';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { calculateDeliveryFee } from '../services/pricing.service';
import { calcVendorFee } from '../services/commission.service';
import { applyFreeDelivery } from '../services/referral.service';
import { issueCredit, applyCredit, CreditChangedError } from '../services/storeCredit.service';
import { isHiddenFromViewer } from '../services/reviewAccess';
import { evaluatePromo } from '../services/offer.service';
import { getPlatformSettings } from '../services/settings.service';
import { notifyUser } from '../services/notification.service';
import { alertVendorOfNewOrder } from '../services/vendorOrderAlert.service';
import { recordOnboardingEvent } from '../services/onboarding.service';
import { trackServerEvent } from '../services/analytics.service';
import { availabilityInclude, computeAvailability, AvailabilityInput } from '../services/availability.service';
import { cancelOrderWithRefund, transitionOrder, OrderActionError } from '../services/orderLifecycle.service';
import { PaymentMethod, OrderStatus, PaymentStatus, OrderActorType, OrderEventType } from '@prisma/client';

const generateOrderNumber = () => {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomInt(1000, 10000);
  return `GBM-${date}-${rand}`;
};

// 4-digit PIN the customer hands to the rider on arrival to confirm delivery.
// Drawn from the CSPRNG so it can't be predicted; wrong guesses are capped by pinAttemptLimiter.
const generateDeliveryPin = () => String(crypto.randomInt(1000, 10000));

export const estimateDeliveryFee = catchAsync(async (req: AuthRequest, res: Response) => {
  const { addressId, vendorId } = req.query as { addressId?: string; vendorId?: string };
  if (!addressId) return apiResponse.error(res, 'addressId is required.', 400);
  if (!vendorId) return apiResponse.error(res, 'vendorId is required.', 400);

  const customer = await prisma.customer.findUnique({
    where: { userId: req.user!.userId },
  });
  if (!customer) {
    return apiResponse.error(res, 'Customer not found.', 404);
  }

  const cart = await prisma.cart.findUnique({
    where: { customerId_vendorId: { customerId: customer.id, vendorId } },
    include: { items: { include: { menuItem: { select: { vendorId: true, price: true } } } } },
  });

  const deliveryAddress = await prisma.address.findFirst({
    where: { id: addressId, customerId: customer.id },
  });
  if (!deliveryAddress) {
    return apiResponse.error(res, 'Address not found.', 404);
  }

  if (!deliveryAddress.latitude || !deliveryAddress.longitude) {
    return apiResponse.error(res, 'Address coordinates missing.', 400);
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { id: true, latitude: true, longitude: true, city: true, state: true },
  });
  if (!vendor || !vendor.latitude || !vendor.longitude) {
    return apiResponse.error(res, 'Vendor not found or missing coordinates.', 404);
  }
  if (!sameState(vendor.state, deliveryAddress.state)) {
    return apiResponse.error(res, `This vendor is in ${vendor.state}. Delivery is only available within the same state, so choose a delivery address in ${vendor.state}.`, 400);
  }

  const subtotal = (cart?.items ?? []).reduce(
    (sum, i) => sum + (i.unitPrice ?? i.menuItem.price) * i.quantity,
    0,
  );

  // Use new pricing engine
  const pricingResult = await calculateDeliveryFee({
    vendorLat: vendor.latitude,
    vendorLng: vendor.longitude,
    customerLat: deliveryAddress.latitude,
    customerLng: deliveryAddress.longitude,
    country: 'Nigeria',
    state: vendor.state,
    city: vendor.city,
    vendorId: vendor.id,
    subtotal,
  });

  // Preview the fee the customer will actually be charged. Read-only: no credit is consumed here
  // (placeOrder decrements the credit). Threshold wins over credit, matching placeOrder's order.
  const originalDeliveryFee = pricingResult.finalFee;
  let deliveryFee = originalDeliveryFee;
  let freeDeliveryReason: 'THRESHOLD' | 'CREDIT' | null = null;
  if (pricingResult.freeDeliveryApplied) {
    deliveryFee = 0;
    freeDeliveryReason = 'THRESHOLD';
  } else if (originalDeliveryFee > 0) {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { freeDeliveryCredits: true },
    });
    if (user && user.freeDeliveryCredits > 0) {
      deliveryFee = 0;
      freeDeliveryReason = 'CREDIT';
    }
  }

  return apiResponse.success(res, 'Delivery fee estimated.', {
    deliveryFee,
    originalDeliveryFee,
    freeDelivery: freeDeliveryReason !== null,
    freeDeliveryReason,
    freeDeliveryThreshold: pricingResult.freeDeliveryThreshold,
    distanceKm: pricingResult.distanceKm,
    breakdown: pricingResult,
  });
});

// GET /orders/validate-promo?code=&vendorId=
export const validatePromo = catchAsync(async (req: AuthRequest, res: Response) => {
  const { code, vendorId } = req.query as { code?: string; vendorId?: string };
  if (!code) return apiResponse.error(res, 'Promo code is required.', 400);
  if (!vendorId) return apiResponse.error(res, 'vendorId is required.', 400);

  const customer = await prisma.customer.findUnique({
    where: { userId: req.user!.userId },
  });
  if (!customer) return apiResponse.error(res, 'Customer not found.', 404);

  const cart = await prisma.cart.findUnique({
    where: { customerId_vendorId: { customerId: customer.id, vendorId } },
    include: { items: { include: { menuItem: { select: { vendorId: true, price: true } } } } },
  });

  const items = cart?.items ?? [];
  if (!items.length) return apiResponse.error(res, 'Your cart is empty.', 400);

  const subtotal = items.reduce((sum, i) => sum + (i.unitPrice ?? i.menuItem.price) * i.quantity, 0);

  const result = await evaluatePromo({
    code,
    userId: req.user!.userId,
    vendorId,
    subtotal,
  });

  return apiResponse.success(res, result.valid ? 'Promo code applied.' : (result.reason ?? 'Invalid promo code.'), result);
});

export const placeOrder = catchAsync(async (req: AuthRequest, res: Response) => {
  const { deliveryAddressId, paymentMethod, note, promoCode, vendorId } = req.body;
  if (!vendorId) return apiResponse.error(res, 'vendorId is required.', 400);

  const customer = await prisma.customer.findUnique({
    where: { userId: req.user!.userId },
    include: {
      user: { select: { phone: true } },
    },
  });

  if (!customer) return apiResponse.error(res, 'Customer not found.', 404);
  if (!customer.user.phone?.trim()) {
    return apiResponse.error(res, 'Please add a phone number to your account before placing an order.', 400);
  }

  const cart = await prisma.cart.findUnique({
    where: { customerId_vendorId: { customerId: customer.id, vendorId } },
    include: {
      items: {
        include: {
          menuItem: {
            select: { id: true, name: true, price: true, isAvailable: true, stockQuantity: true, vendorId: true },
          },
        },
      },
    },
  });
  if (!cart || !cart.items.length) return apiResponse.error(res, 'Cart is empty.', 400);

  const unavailable = cart.items.find((i) => !i.menuItem.isAvailable || i.menuItem.stockQuantity <= 0);
  if (unavailable) return apiResponse.error(res, `${unavailable.menuItem.name} is no longer available.`, 400);
  const overStocked = cart.items.find((i) => i.quantity > i.menuItem.stockQuantity);
  if (overStocked) {
    return apiResponse.error(res, `Only ${overStocked.menuItem.stockQuantity} ${overStocked.menuItem.name} left in stock.`, 400);
  }

  const deliveryAddress = await prisma.address.findFirst({
    where: { id: deliveryAddressId, customerId: customer.id },
  });
  if (!deliveryAddress) return apiResponse.error(res, 'Delivery address not found.', 404);

  const vendor = await prisma.vendor.findUnique({
    where: { id: cart.vendorId! },
    select: {
      id: true, latitude: true, longitude: true, commissionTier: true, city: true, state: true,
      businessName: true, managerUserId: true, slug: true,
      user: { select: { id: true, phone: true, email: true } },
      ...availabilityInclude,
    },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);
  if (await isHiddenFromViewer(vendor.slug, req.user)) return apiResponse.error(res, 'Vendor not found.', 404);
  // Delivery stays inside one state: the address must be in the vendor's state (ordering for someone else is fine).
  if (!sameState(vendor.state, deliveryAddress.state)) {
    return apiResponse.error(res, `This vendor is in ${vendor.state}. Delivery is only available within the same state, so choose a delivery address in ${vendor.state}.`, 400);
  }
  // One account can be both a customer and a vendor: it cannot order from its own business
  // (or the branch it manages), which would also pay itself the vendor payout.
  if (vendor.user.id === req.user!.userId || vendor.managerUserId === req.user!.userId) {
    return apiResponse.error(res, "You can't order from your own business.", 403);
  }
  // Single source of truth: compute live availability against server time so an
  // order can never be placed during a closure, even between cron ticks.
  const availability = computeAvailability(vendor as unknown as AvailabilityInput);
  if (!availability.isOpen) return apiResponse.error(res, availability.message, 400);

  const subtotal = cart.items.reduce((sum, i) => sum + (i.unitPrice ?? i.menuItem.price) * i.quantity, 0);

  if (!vendor.latitude || !vendor.longitude || !deliveryAddress.latitude || !deliveryAddress.longitude) {
    return apiResponse.error(res, 'Missing coordinates for distance calculation.', 400);
  }

  // Use new pricing engine
  const pricingResult = await calculateDeliveryFee({
    vendorLat: vendor.latitude,
    vendorLng: vendor.longitude,
    customerLat: deliveryAddress.latitude,
    customerLng: deliveryAddress.longitude,
    country: 'Nigeria',
    state: vendor.state,
    city: vendor.city,
    vendorId: vendor.id,
    subtotal,
  });

  const originalDeliveryFee = pricingResult.finalFee;

  // Validate any promo code up front. A code that was supplied but doesn't apply fails the order,
  // so the customer isn't silently charged full price when they expected a discount.
  const promo = promoCode
    ? await evaluatePromo({ code: promoCode, userId: req.user!.userId, vendorId: vendor.id, subtotal })
    : null;
  if (promo && !promo.valid) {
    return apiResponse.error(res, promo.reason ?? 'Invalid promo code.', 400);
  }

  const freeByThreshold = pricingResult.freeDeliveryApplied;
  const freeByPromo = !!promo?.valid && promo.freeDelivery;

  // Free-delivery resolution order: threshold / free-delivery promo first (neither burns a credit),
  // then a referral credit only if the fee is still payable.
  let deliveryFee = originalDeliveryFee;
  let creditUsed = false;
  if (freeByThreshold || freeByPromo) {
    deliveryFee = 0;
  } else if (originalDeliveryFee > 0) {
    const credit = await applyFreeDelivery(customer.id, originalDeliveryFee);
    deliveryFee = credit.fee;
    creditUsed = credit.creditUsed;
  }

  const subtotalDiscount = promo?.valid ? promo.subtotalDiscount : 0;
  // A free-delivery promo only "counts" when it actually saved the delivery fee (i.e. delivery
  // wasn't already free via the threshold). Otherwise the redemption isn't recorded/consumed.
  const deliverySavedByPromo = freeByPromo && !freeByThreshold ? originalDeliveryFee : 0;
  const promoApplied = !!promo?.valid && (subtotalDiscount > 0 || deliverySavedByPromo > 0);
  const promoDiscount = subtotalDiscount + deliverySavedByPromo;

  const { platformFee, netAmount } = await calcVendorFee(subtotal, vendor.commissionTier);
  const totalAmount = subtotal + deliveryFee - subtotalDiscount;
  const estimatedTime = pricingResult.durationMinutes;

  // Store credit is applied as a discount against what's actually charged; totalAmount stays
  // the full order value for accounting (vendor earnings, commission, etc. are unaffected).
  // Spent inside the order's transaction, so a failed order gives the credit back automatically.
  let creditApplied = 0;
  let amountToCharge = totalAmount;

  let order: any;
  try {
    order = await prisma.$transaction(async (tx) => {
      const credit = await applyCredit(customer.userId, totalAmount, tx);
      creditApplied = credit.amountApplied;
      amountToCharge = credit.remainingTotal;

      for (const item of cart.items) {
        const stockUpdate = await tx.menuItem.updateMany({
          where: {
            id: item.menuItem.id,
            isAvailable: true,
            stockQuantity: { gte: item.quantity },
          },
          data: { stockQuantity: { decrement: item.quantity } },
        });
        if (stockUpdate.count === 0) {
          throw new Error(`INSUFFICIENT_STOCK:${item.menuItem.name}`);
        }
      }

      // Store credit fully covering the total means there's nothing left for Paystack to
      // verify — treat it the same as a cash order that's already settled at creation time.
      const fullyCoveredByCredit = paymentMethod !== PaymentMethod.CASH_ON_DELIVERY && amountToCharge <= 0;
      const initialStatus = paymentMethod === PaymentMethod.CASH_ON_DELIVERY || fullyCoveredByCredit
        ? OrderStatus.CONFIRMED
        : OrderStatus.PENDING;

      const newOrder = await tx.order.create({
        data: {
          orderNumber: generateOrderNumber(),
          deliveryPin: generateDeliveryPin(),
          customerId: customer.id,
          vendorId: vendor.id,
          status: initialStatus,
          events: {
            create: {
              type: OrderEventType.STATUS_CHANGED,
              toStatus: initialStatus,
              actorType: OrderActorType.CUSTOMER,
              actorId: req.user!.userId,
              note: 'Order placed',
            },
          },
          paymentStatus: fullyCoveredByCredit ? PaymentStatus.PAID : undefined,
          subtotal,
          deliveryFee,
          originalDeliveryFee,
          platformFee,
          totalAmount,
          creditApplied,
          // Card/transfer orders stay invisible to the vendor until Paystack confirms the money
          // (settleSuccessfulPayment stamps this then). Cash and fully-credited orders are
          // settled now, so the vendor's response clock starts now.
          vendorNotifiedAt: initialStatus === OrderStatus.CONFIRMED ? new Date() : null,
          statusChangedAt: new Date(),
          freeDeliveryUsed: creditUsed,
          promoCode: promoApplied ? promo!.code : null,
          promoDiscount: promoApplied ? promoDiscount : 0,
          deliveryAddress: deliveryAddress.address,
          deliveryLatitude: deliveryAddress.latitude,
          deliveryLongitude: deliveryAddress.longitude,
          distanceKm: pricingResult.distanceKm,
          paymentMethod: paymentMethod as PaymentMethod,
          stockReserved: true,
          note,
          estimatedTime,
          items: {
            create: cart.items.map((i) => ({
              menuItemId: i.menuItem.id,
              name: i.menuItem.name,
              price: i.unitPrice ?? i.menuItem.price,
              quantity: i.quantity,
              selections: i.selections ?? undefined,
            })),
          },
        },
        include: { items: true },
      });

      if (promoApplied) {
        // The unique (offerId, userId) constraint makes this the atomic guard against a customer
        // redeeming the same code twice via concurrent requests.
        await tx.offerRedemption.create({
          data: {
            offerId: promo!.offerId!,
            userId: req.user!.userId,
            orderId: newOrder.id,
            code: promo!.code!,
            discount: promoDiscount,
          },
        });
      }

      // Link the credit spent to this order, so the customer's history can show which one.
      if (credit.transactionId) {
        await tx.creditTransaction.update({ where: { id: credit.transactionId }, data: { orderId: newOrder.id } });
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

      return newOrder;
    });
  } catch (err: any) {
    if (err instanceof CreditChangedError) {
      return apiResponse.error(res, 'Your store credit balance just changed. Please try placing the order again.', 409);
    }
    if (typeof err?.message === 'string' && err.message.startsWith('INSUFFICIENT_STOCK:')) {
      const itemName = err.message.replace('INSUFFICIENT_STOCK:', '');
      return apiResponse.error(res, `${itemName} does not have enough stock.`, 400);
    }
    if (err?.code === 'P2002' && Array.isArray(err?.meta?.target) && err.meta.target.includes('offerId')) {
      return apiResponse.error(res, 'You have already used this promo code.', 400);
    }
    throw err;
  }

  notifyUser(req.user!.userId, {
    role: 'CUSTOMER',
    title: 'Order Placed! 🎉',
    body: `Your order #${order.orderNumber} has been received and is being processed.`,
    type: 'order',
    data: { orderId: order.id },
  }).catch(() => {});

  // Only orders that are already settled (cash on delivery, or fully covered by store credit)
  // reach the vendor now. Card/transfer orders alert the vendor from settleSuccessfulPayment
  // once Paystack confirms the money — an unpaid order must never show up on a vendor's phone.
  if (order.status === OrderStatus.CONFIRMED) {
    void alertVendorOfNewOrder(order.id);
  }

  // First order = customer activation (idempotent — only the first order counts).
  void recordOnboardingEvent(req.user!.userId, 'CUSTOMER', 'FIRST_ORDER');
  void trackServerEvent('order_placed', req.user!.userId, 'CUSTOMER', {
    orderId: order.id,
    vendorId: vendor.id,
    vendorTier: vendor.commissionTier,
    paymentMethod,
    subtotal,
    total: totalAmount,
    itemCount: cart.items.reduce((s, i) => s + i.quantity, 0),
    promoApplied: !!promoApplied,
    creditApplied,
  });
  // Store credit covering the whole total settles the order immediately — no Paystack step follows.
  if (order.paymentStatus === PaymentStatus.PAID) {
    void trackServerEvent('payment_succeeded', req.user!.userId, 'CUSTOMER', {
      orderId: order.id, amount: totalAmount, via: 'store_credit',
    });
  }

  return apiResponse.success(res, 'Order placed.', { ...order, amountToCharge }, 201);
});

export const cancelOrder = catchAsync(async (req: AuthRequest, res: Response) => {
  const customer = await prisma.customer.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true, userId: true },
  });
  if (!customer) return apiResponse.error(res, 'Customer not found.', 404);

  const order = await prisma.order.findFirst({
    where: { id: req.params.id, customerId: customer.id },
    include: { items: { select: { menuItemId: true, quantity: true } } },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  // Once the vendor accepts, the order moves to PREPARING — cancellation is no longer
  // the customer's to make. PENDING/CONFIRMED means the vendor hasn't accepted yet.
  if (!['PENDING', 'CONFIRMED'].includes(order.status)) {
    return apiResponse.error(res, 'This order has already been accepted by the vendor and can no longer be cancelled.', 400);
  }

  const settings = await getPlatformSettings();
  const windowMinutes = settings.customerCancellationWindowMinutes;
  const cancelUntil = order.createdAt.getTime() + windowMinutes * 60_000;
  if (Date.now() > cancelUntil) {
    return apiResponse.error(res, `Orders can only be cancelled within ${windowMinutes} minute${windowMinutes === 1 ? '' : 's'} of placing them.`, 400);
  }

  let wasPaid: boolean;
  try {
    ({ wasPaid } = await cancelOrderWithRefund({
      orderId: order.id,
      from: [OrderStatus.PENDING, OrderStatus.CONFIRMED],
      actor: { type: OrderActorType.CUSTOMER, id: customer.userId },
      cancelReason: req.body.reason,
      creditReason: 'CUSTOMER_CANCEL_REFUND',
    }));
  } catch (err) {
    if (err instanceof OrderActionError) return apiResponse.error(res, err.message, 400);
    throw err;
  }

  void trackServerEvent('order_cancelled', customer.userId, 'CUSTOMER', {
    orderId: order.id,
    cancelledBy: 'customer',
    wasPaid,
    minutesSincePlaced: Math.round((Date.now() - order.createdAt.getTime()) / 60_000),
  });

  return apiResponse.success(res, 'Order cancelled.');
});

// Releases a card/transfer order that never got paid: restores reserved stock, restores the
// customer's cart (if it's still empty/same-vendor), and marks the order CANCELLED/FAILED so it
// never sits around looking like an active, awaiting-processing order. Used by the explicit
// customer cancel-payment endpoint, the Paystack verify failure path, the charge.failed webhook,
// and the stale-order cleanup cron.
export const releaseUnpaidOrder = async (orderId: string, reason: string): Promise<boolean> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { select: { menuItemId: true, quantity: true, price: true, selections: true } },
      customer: { select: { id: true, userId: true } },
    },
  });
  if (!order) return false;
  if (order.paymentStatus === PaymentStatus.PAID) return false;
  if (order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY) return false;
  if (order.status !== OrderStatus.PENDING) return false;

  const released = await prisma.$transaction(async (tx) => {
    // Guarded on PENDING/unpaid so a payment confirming at the same moment wins instead of
    // being overwritten with FAILED.
    const previous = await transitionOrder(tx, {
      orderId: order.id,
      from: [OrderStatus.PENDING],
      to: OrderStatus.CANCELLED,
      actor: { type: OrderActorType.SYSTEM },
      note: reason,
      where: { paymentStatus: { not: PaymentStatus.PAID } },
      data: {
        paymentStatus: PaymentStatus.FAILED,
        cancelReason: reason,
        stockReserved: false,
        deliveryPin: null,
      },
    });
    if (!previous) return false;

    if (order.stockReserved) {
      await Promise.all(order.items.map((item) =>
        tx.menuItem.update({
          where: { id: item.menuItemId },
          data: { stockQuantity: { increment: item.quantity } },
        }),
      ));
    }

    // Only restore cart items into an empty cart — if the customer already started a fresh
    // cart for this vendor while this order sat unpaid, leave it untouched.
    let cart = await tx.cart.findUnique({
      where: { customerId_vendorId: { customerId: order.customer.id, vendorId: order.vendorId } },
    });
    if (!cart) {
      cart = await tx.cart.create({ data: { customerId: order.customer.id, vendorId: order.vendorId } });
    }
    const existingItemCount = await tx.cartItem.count({ where: { cartId: cart.id } });
    if (existingItemCount === 0) {
      await tx.cartItem.createMany({
        data: order.items.map((item) => ({
          cartId: cart!.id,
          menuItemId: item.menuItemId,
          quantity: item.quantity,
          unitPrice: item.price,
          selections: item.selections ?? undefined,
        })),
      });
    }
    return true;
  });
  if (!released) return false;

  // Store credit applied at checkout was deducted when the order was created — hand it back.
  if (order.creditApplied > 0) {
    await issueCredit(order.customer.userId, order.creditApplied, 'UNPAID_ORDER_CREDIT_RESTORE', order.id, { silent: true });
  }

  notifyUser(order.customer.userId, {
    role: 'CUSTOMER',
    title: 'Payment not completed',
    body: `Your order #${order.orderNumber} was cancelled because payment wasn't completed. We've restored your cart${order.creditApplied > 0 ? ` and your ₦${order.creditApplied.toLocaleString()} store credit` : ''}.`,
    type: 'order',
    data: { orderId: order.id },
  }).catch(() => {});

  // Every route to an unpaid card/transfer order ending — Paystack failure, abandoned
  // checkout, customer backing out, stale-order sweep — passes through here.
  void trackServerEvent('payment_failed', order.customer.userId, 'CUSTOMER', {
    orderId: order.id,
    amount: order.totalAmount,
    paymentMethod: order.paymentMethod,
    reason: reason.slice(0, 200),
  });

  return true;
};

export const cancelPaymentOrder = catchAsync(async (req: AuthRequest, res: Response) => {
  const customer = await prisma.customer.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true },
  });
  if (!customer) return apiResponse.error(res, 'Customer not found.', 404);

  const order = await prisma.order.findFirst({
    where: { id: req.params.id, customerId: customer.id },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  const released = await releaseUnpaidOrder(order.id, req.body?.reason || 'Payment cancelled by customer');
  if (!released) {
    return apiResponse.error(res, 'Order cannot be released — it may already be paid or already processed.', 400);
  }

  return apiResponse.success(res, 'Order cancelled and cart restored.');
});

export const rateOrder = catchAsync(async (req: AuthRequest, res: Response) => {
  const customer = await prisma.customer.findUnique({
    where: { userId: req.user!.userId },
    select: { id: true },
  });
  if (!customer) return apiResponse.error(res, 'Customer not found.', 404);

  const { rating, review } = req.body;
  const order = await prisma.order.findFirst({
    where: { id: req.params.id, customerId: customer.id, status: OrderStatus.DELIVERED },
  });
  if (!order) return apiResponse.error(res, 'Order not found or not yet delivered.', 404);
  if (order.rating) return apiResponse.error(res, 'Order already rated.', 400);

  await prisma.$transaction(async (tx) => {
    await tx.order.update({ where: { id: order.id }, data: { rating, review } });

    const vendor = await tx.vendor.findUnique({
      where: { id: order.vendorId },
      select: { rating: true, totalRatings: true },
    });
    if (vendor) {
      const newTotal = vendor.totalRatings + 1;
      const newRating = (vendor.rating * vendor.totalRatings + rating) / newTotal;
      await tx.vendor.update({ where: { id: order.vendorId }, data: { rating: newRating, totalRatings: newTotal } });
    }
  });

  return apiResponse.success(res, 'Order rated. Thank you!');
});
