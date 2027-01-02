import { OrderActorType, OrderStatus, PaymentStatus } from '@prisma/client';

const tx = {
  order: { findUnique: jest.fn(), updateMany: jest.fn() },
  orderEvent: { create: jest.fn() },
  menuItem: { update: jest.fn() },
  rider: { update: jest.fn() },
};
jest.mock('../../config/db', () => ({ __esModule: true, default: { $transaction: (fn: any) => fn(tx) } }));
jest.mock('../storeCredit.service', () => ({ issueCredit: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../config/socket', () => ({ getIO: jest.fn() }));

import { cancelOrderWithRefund } from '../orderLifecycle.service';
import { issueCredit } from '../storeCredit.service';

const cancel = async (paymentStatus: PaymentStatus, creditApplied: number) => {
  tx.order.findUnique.mockResolvedValue({
    id: 'o1', orderNumber: 'GB1', status: OrderStatus.CONFIRMED, statusChangedAt: new Date(),
    paymentStatus, totalAmount: 5000, creditApplied, stockReserved: false, vendorId: 'v1',
    items: [], rider: null, customer: { userId: 'u1' }, vendor: { userId: 'u2' },
  });
  tx.order.updateMany.mockResolvedValue({ count: 1 });
  return cancelOrderWithRefund({
    orderId: 'o1', from: [OrderStatus.CONFIRMED], actor: { type: OrderActorType.SYSTEM },
    creditReason: 'ORDER_AUTO_CANCEL_REFUND',
  });
};

describe('store credit returned on cancellation', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['unpaid cash order that used some credit', PaymentStatus.PENDING, 1200, 1200],
    ['unpaid order with no credit', PaymentStatus.PENDING, 0, 0],
    ['paid order that used some credit', PaymentStatus.PAID, 1200, 5000],
  ])('%s', async (_name, status, creditApplied, expected) => {
    const result = await cancel(status, creditApplied);
    expect(result.refund).toBe(expected);
    expect(issueCredit).toHaveBeenCalledWith('u1', expected, 'ORDER_AUTO_CANCEL_REFUND', 'o1');
  });
});
