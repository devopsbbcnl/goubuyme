const tx = {
  user: { updateMany: jest.fn(), findUnique: jest.fn() },
  creditTransaction: { create: jest.fn() },
};
jest.mock('../../config/db', () => ({ __esModule: true, default: { $transaction: (fn: any) => fn(tx) } }));
jest.mock('../notification.service', () => ({ notifyUser: jest.fn().mockResolvedValue(undefined) }));

import { InsufficientCreditError, describeCreditReason, removeCredit } from '../storeCredit.service';
import { notifyUser } from '../notification.service';

describe('removeCredit', () => {
  beforeEach(() => jest.clearAllMocks());

  it('takes the amount only if the balance covers it, and records a debit', async () => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.user.findUnique.mockResolvedValue({ storeCreditBalance: 200 });

    await expect(removeCredit('u1', 5000, 'Admin removal: refunded to card')).resolves.toBe(200);
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', storeCreditBalance: { gte: 5000 } },
      data: { storeCreditBalance: { decrement: 5000 } },
    });
    expect(tx.creditTransaction.create).toHaveBeenCalledWith({
      data: { userId: 'u1', type: 'DEBIT', amount: 5000, balanceAfter: 200, reason: 'Admin removal: refunded to card' },
    });
  });

  it('removes nothing when the customer holds less', async () => {
    tx.user.updateMany.mockResolvedValue({ count: 0 });
    tx.user.findUnique.mockResolvedValue({ storeCreditBalance: 300 });

    await expect(removeCredit('u1', 5000, 'Admin removal: x')).rejects.toThrow(InsufficientCreditError);
    expect(tx.creditTransaction.create).not.toHaveBeenCalled();
    expect(notifyUser).not.toHaveBeenCalled();
  });

  it('does not show the staff wording to the customer', () => {
    expect(describeCreditReason('Admin removal: suspected abuse')).toBe('Credit removed by GoBuyMe');
  });
});
