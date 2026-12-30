import { Response } from 'express';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { isHiddenFromViewer } from '../services/reviewAccess';
import { priceCartLine } from '../services/cartPricing';
import { forwardGeocodeVendorAddress } from '../services/geocoding.service';
import { getPlatformSettings } from '../services/settings.service';
import { describeCreditReason } from '../services/storeCredit.service';
import { selectionKey } from '../services/orderItems';

const getCustomerId = async (userId: string) => {
  const c = await prisma.customer.findUnique({ where: { userId }, select: { id: true } });
  return c?.id;
};

// A customer may cancel their own order only before the vendor accepts it
// (status still PENDING/CONFIRMED) and only within the admin-configured window
// measured from when the order was placed. Both clients read these fields to
// decide whether to show the "Cancel order" affordance and its countdown.
const CUSTOMER_CANCELLABLE_STATUSES = ['PENDING', 'CONFIRMED'];
const withCancelWindow = <T extends { status: string; createdAt: Date }>(
  order: T,
  windowMinutes: number,
): T & { cancellableUntil: string; isCancellable: boolean } => {
  const until = new Date(order.createdAt.getTime() + windowMinutes * 60_000);
  return {
    ...order,
    cancellableUntil: until.toISOString(),
    isCancellable:
      CUSTOMER_CANCELLABLE_STATUSES.includes(order.status) && Date.now() < until.getTime(),
  };
};

// ─── Cart ─────────────────────────────────────────────────────────────────────

const CART_ITEM_INCLUDE = {
  menuItem: {
    select: { id: true, name: true, price: true, image: true, isAvailable: true, vendorId: true },
  },
} as const;

export const getCart = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const vendorId = req.query.vendorId as string | undefined;

  if (!vendorId) {
    const carts = await prisma.cart.findMany({
      where: { customerId },
      include: { items: { include: CART_ITEM_INCLUDE } },
    });
    const active = carts.filter((c) => c.items.length > 0);
    const vendors = await prisma.vendor.findMany({
      where: { id: { in: active.map((c) => c.vendorId) } },
      select: { id: true, businessName: true, logo: true },
    });
    const vendorById = new Map(vendors.map((v) => [v.id, v]));

    const result = active.map((c) => {
      const subtotal = c.items.reduce(
        (sum, item) => sum + (item.unitPrice ?? item.menuItem.price) * item.quantity,
        0
      );
      return {
        vendorId: c.vendorId,
        vendorName: vendorById.get(c.vendorId)?.businessName ?? '',
        vendorLogo: vendorById.get(c.vendorId)?.logo ?? null,
        items: c.items,
        itemCount: c.items.reduce((sum, item) => sum + item.quantity, 0),
        subtotal,
      };
    });

    return apiResponse.success(res, 'Carts fetched.', { carts: result });
  }

  const cart = await prisma.cart.findUnique({
    where: { customerId_vendorId: { customerId, vendorId } },
    include: { items: { include: CART_ITEM_INCLUDE } },
  });

  return apiResponse.success(res, 'Cart fetched.', cart ?? { items: [], vendorId });
});

export const addToCart = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const { menuItemId, quantity = 1, note, unitPrice, selections } = req.body;
  const requestedQty = Number(quantity);
  if (!Number.isInteger(requestedQty) || requestedQty <= 0) {
    return apiResponse.error(res, 'Quantity must be at least 1.', 400);
  }

  const menuItem = await prisma.menuItem.findUnique({
    where: { id: menuItemId },
    select: {
      id: true, vendorId: true, isAvailable: true, stockQuantity: true, price: true,
      vendor: { select: { slug: true } },
      drinkOptions: { where: { isAvailable: true }, select: { name: true, price: true } },
      optionGroups: { select: { items: { where: { isAvailable: true }, select: { name: true, extraPrice: true } } } },
    },
  });
  if (!menuItem || !menuItem.isAvailable || menuItem.stockQuantity <= 0) {
    return apiResponse.error(res, 'Item not available.', 400);
  }
  if (await isHiddenFromViewer(menuItem.vendor.slug, req.user)) {
    return apiResponse.error(res, 'Item not available.', 400);
  }

  // The price of this line is worked out here from the menu. The unitPrice and selection prices the
  // app sends are never trusted (see services/cartPricing.ts).
  const priced = priceCartLine(
    {
      price: menuItem.price,
      drinkOptions: menuItem.drinkOptions,
      optionItems: menuItem.optionGroups.flatMap((g) => g.items),
    },
    unitPrice,
    selections,
  );
  if (!priced.ok) return apiResponse.error(res, priced.message, 400);

  // Two add-to-cart calls for the same vendor can arrive together (a double tap, or the app adding
  // several items at once) while no cart exists yet. Both try to create it and the loser hits the
  // (customerId, vendorId) unique constraint, so on that specific error read the winner's cart.
  const cartKey = { customerId_vendorId: { customerId, vendorId: menuItem.vendorId } };
  let cart;
  try {
    cart = await prisma.cart.upsert({
      where: cartKey,
      update: {},
      create: { customerId, vendorId: menuItem.vendorId },
    });
  } catch (err) {
    if ((err as { code?: string })?.code !== 'P2002') throw err;
    cart = await prisma.cart.findUniqueOrThrow({ where: cartKey });
  }

  // The same dish with different extras is a separate line: merging them would give the vendor
  // one set of extras for all of them.
  const sameItem = await prisma.cartItem.findMany({ where: { cartId: cart.id, menuItemId } });
  const wanted = selectionKey(priced.selections);
  const existing = sameItem.find((i) => selectionKey(i.selections) === wanted);
  const nextQuantity = (existing?.quantity ?? 0) + requestedQty;
  if (sameItem.reduce((sum, i) => sum + i.quantity, 0) + requestedQty > menuItem.stockQuantity) {
    return apiResponse.error(res, `Only ${menuItem.stockQuantity} left in stock.`, 400);
  }

  if (existing) {
    await prisma.cartItem.update({
      where: { id: existing.id },
      data: {
        quantity: nextQuantity,
        unitPrice: priced.unitPrice,
        ...(priced.selections ? { selections: priced.selections } : {}),
      },
    });
  } else {
    await prisma.cartItem.create({
      data: { cartId: cart.id, menuItemId, quantity: requestedQty, note, unitPrice: priced.unitPrice, selections: priced.selections },
    });
  }

  return apiResponse.success(res, 'Item added to cart.');
});

export const updateCartItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const { quantity } = req.body;
  const { itemId } = req.params;
  const requestedQty = Number(quantity);

  if (!Number.isInteger(requestedQty)) {
    return apiResponse.error(res, 'Quantity must be a whole number.', 400);
  }

  if (requestedQty <= 0) {
    await prisma.cartItem.deleteMany({ where: { id: itemId, cart: { customerId } } });
    return apiResponse.success(res, 'Item removed.');
  }

  const cartItem = await prisma.cartItem.findFirst({
    where: { id: itemId, cart: { customerId } },
    include: { menuItem: { select: { stockQuantity: true, isAvailable: true } } },
  });
  if (!cartItem) return apiResponse.error(res, 'Cart item not found.', 404);
  if (!cartItem.menuItem.isAvailable || cartItem.menuItem.stockQuantity <= 0) {
    return apiResponse.error(res, 'Item not available.', 400);
  }
  if (requestedQty > cartItem.menuItem.stockQuantity) {
    return apiResponse.error(res, `Only ${cartItem.menuItem.stockQuantity} left in stock.`, 400);
  }

  await prisma.cartItem.updateMany({
    where: { id: itemId, cart: { customerId } },
    data: { quantity: requestedQty },
  });
  return apiResponse.success(res, 'Cart updated.');
});

export const removeCartItem = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  await prisma.cartItem.deleteMany({ where: { id: req.params.itemId, cart: { customerId } } });
  return apiResponse.success(res, 'Item removed.');
});

export const clearCart = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const vendorId = req.query.vendorId as string | undefined;
  if (!vendorId) return apiResponse.error(res, 'vendorId is required.', 400);

  await prisma.cartItem.deleteMany({ where: { cart: { customerId, vendorId } } });
  return apiResponse.success(res, 'Cart cleared.');
});

// ─── Addresses ────────────────────────────────────────────────────────────────

export const getAddresses = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const addresses = await prisma.address.findMany({
    where: { customerId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });
  return apiResponse.success(res, 'Addresses fetched.', addresses);
});

export const addAddress = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const { label, address, city, state, latitude, longitude, isDefault } = req.body;

  if (isDefault) {
    await prisma.address.updateMany({ where: { customerId }, data: { isDefault: false } });
  }

  const newAddress = await prisma.address.create({
    data: {
      customerId, label, address, city,
      state: state || 'Rivers',
      latitude, longitude, isDefault: !!isDefault,
    },
  });
  return apiResponse.success(res, 'Address added.', newAddress, 201);
});

export const updateAddress = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const { isDefault, ...rest } = req.body;
  if (isDefault) {
    await prisma.address.updateMany({ where: { customerId }, data: { isDefault: false } });
  }

  const updated = await prisma.address.updateMany({
    where: { id: req.params.id, customerId },
    data: { ...rest, ...(isDefault !== undefined && { isDefault }) },
  });

  if (!updated.count) return apiResponse.error(res, 'Address not found.', 404);
  return apiResponse.success(res, 'Address updated.');
});

export const deleteAddress = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  await prisma.address.deleteMany({ where: { id: req.params.id, customerId } });
  return apiResponse.success(res, 'Address deleted.');
});

// ─── Orders (read-only) ───────────────────────────────────────────────────────

export const getOrders = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const { page = '1', limit = '20' } = req.query as Record<string, string>;
  const pageNum = parseInt(page);
  const limitNum = parseInt(limit);

  const [[orders, total], settings] = await Promise.all([
    prisma.$transaction([
      prisma.order.findMany({
        where: { customerId },
        select: {
          id: true, orderNumber: true, status: true, totalAmount: true,
          paymentMethod: true, createdAt: true,
          vendor: { select: { businessName: true, logo: true } },
          items: { select: { name: true, quantity: true }, take: 2 },
        },
        orderBy: { createdAt: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.order.count({ where: { customerId } }),
    ]),
    getPlatformSettings(),
  ]);

  const windowMinutes = settings.customerCancellationWindowMinutes;
  const withWindow = orders.map((o) => withCancelWindow(o, windowMinutes));

  return apiResponse.paginated(res, 'Orders fetched.', withWindow, {
    page: pageNum, limit: limitNum, total, totalPages: Math.ceil(total / limitNum),
  });
});

export const getOrderById = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const order = await prisma.order.findFirst({
    where: { id: req.params.id, customerId },
    include: {
      items: { include: { menuItem: { select: { image: true } } } },
      vendor: { select: { businessName: true, logo: true, address: true, latitude: true, longitude: true } },
      rider: { include: { user: { select: { name: true, avatar: true, avatarPosition: true, phone: true } } } },
      customer: { include: { user: { select: { phone: true } } } },
    },
  });
  if (!order) return apiResponse.error(res, 'Order not found.', 404);

  const settings = await getPlatformSettings();
  return apiResponse.success(
    res,
    'Order fetched.',
    withCancelWindow(order, settings.customerCancellationWindowMinutes),
  );
});

// ─── Favourites ───────────────────────────────────────────────────────────────

export const getFavorites = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const favorites = await prisma.favorite.findMany({
    where: { customerId },
    include: {
      vendor: { select: { id: true, businessName: true, logo: true, category: true, rating: true, isOpen: true } },
    },
  });
  return apiResponse.success(res, 'Favorites fetched.', favorites.map((f) => f.vendor));
});

export const toggleFavorite = catchAsync(async (req: AuthRequest, res: Response) => {
  const customerId = await getCustomerId(req.user!.userId);
  if (!customerId) return apiResponse.error(res, 'Customer not found.', 404);

  const { vendorId } = req.params;
  const vendor = await prisma.vendor.findFirst({
    where: { id: vendorId, approvalStatus: 'APPROVED' },
    select: { id: true },
  });
  if (!vendor) return apiResponse.error(res, 'Vendor not found.', 404);

  const existing = await prisma.favorite.findUnique({
    where: { customerId_vendorId: { customerId, vendorId } },
  });

  if (req.method === 'DELETE') {
    if (!existing) return apiResponse.success(res, 'Removed from favorites.');
    await prisma.favorite.delete({ where: { id: existing.id } });
    return apiResponse.success(res, 'Removed from favorites.');
  }

  if (existing) {
    return apiResponse.success(res, 'Already in favorites.');
  }

  await prisma.favorite.create({ data: { customerId, vendorId } });
  return apiResponse.success(res, 'Added to favorites.', null, 201);
});

// ─── Referral ────────────────────────────────────────────────────────────────

export const getReferral = catchAsync(async (req: AuthRequest, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { referralCode: true, freeDeliveryCredits: true },
  });
  if (!user) return apiResponse.error(res, 'User not found.', 404);

  const [activeReferrals, pendingReferrals] = await Promise.all([
    prisma.referral.count({ where: { referrerId: req.user!.userId, isActive: true } }),
    prisma.referral.count({ where: { referrerId: req.user!.userId, isActive: false } }),
  ]);

  return apiResponse.success(res, 'Referral data fetched.', {
    code: user.referralCode,
    credits: user.freeDeliveryCredits,
    // Each friend who signs up with your code and pays for their first order earns you both a
    // free-delivery credit.
    activeReferrals,
    pendingReferrals,
    creditsPerReferral: 1,
  });
});

// ─── Geocoding ───────────────────────────────────────────────────────────────

export const geocodeAddress = catchAsync(async (req: AuthRequest, res: Response) => {
  const { address, city, state } = req.query as { address?: string; city?: string; state?: string };
  
  if (!address) {
    return apiResponse.error(res, 'Address is required.', 400);
  }

  const result = await forwardGeocodeVendorAddress(address, city, state);
  
  if (!result) {
    return apiResponse.error(res, 'Failed to geocode address.', 400);
  }

  return apiResponse.success(res, 'Address geocoded.', {
    lat: result.lat,
    lng: result.lng,
    query: result.query,
  });
});

// ─── Store credit ────────────────────────────────────────────────────────────

// Balance plus history, newest first. Credit is spent automatically at checkout, so this is
// read-only for the customer. `before` pages through older entries.
export const getStoreCredit = catchAsync(async (req: AuthRequest, res: Response) => {
  const userId = req.user!.userId;
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  const before = typeof req.query.before === 'string' ? new Date(req.query.before) : null;

  const [user, rows] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { storeCreditBalance: true, freeDeliveryCredits: true } }),
    prisma.creditTransaction.findMany({
      where: { userId, ...(before && !isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      select: { id: true, type: true, amount: true, balanceAfter: true, reason: true, orderId: true, createdAt: true },
    }),
  ]);
  if (!user) return apiResponse.error(res, 'User not found.', 404);

  const page = rows.slice(0, limit);
  const orderIds = [...new Set(page.map((t) => t.orderId).filter((id): id is string => !!id))];
  const orders = orderIds.length
    ? await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNumber: true } })
    : [];
  const orderNumber = new Map(orders.map((o) => [o.id, o.orderNumber]));

  return apiResponse.success(res, 'Store credit fetched.', {
    balance: user.storeCreditBalance,
    freeDeliveryCredits: user.freeDeliveryCredits,
    transactions: page.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      balanceAfter: t.balanceAfter,
      label: describeCreditReason(t.reason),
      orderId: t.orderId,
      orderNumber: t.orderId ? orderNumber.get(t.orderId) ?? null : null,
      createdAt: t.createdAt,
    })),
    nextBefore: rows.length > limit ? page[page.length - 1].createdAt : null,
  });
});
