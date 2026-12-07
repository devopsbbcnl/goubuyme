jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));
jest.mock('../notification.service', () => ({ notifyUser: jest.fn() }));

import { describeCreditReason } from '../storeCredit.service';

describe('describeCreditReason', () => {
  it('labels every reason code the backend issues', () => {
    for (const code of [
      'CUSTOMER_CANCEL_REFUND', 'VENDOR_REJECT_REFUND', 'ORDER_AUTO_CANCEL_REFUND', 'ADMIN_CANCEL_REFUND',
      'ADMIN_GOODWILL', 'LATE_PAYMENT_CREDIT', 'UNPAID_ORDER_CREDIT_RESTORE', 'CREDIT_APPLIED_AT_CHECKOUT',
    ]) {
      const label = describeCreditReason(code);
      expect(label).not.toBe('Store credit');
      expect(label).not.toMatch(/_/);
    }
  });

  it('never shows the staff member’s own wording', () => {
    expect(describeCreditReason('Admin credit: customer kept complaining')).toBe('Credit from GoBuyMe');
    expect(describeCreditReason('Support #42: rider was rude, sorry')).toBe('Credit from support request #42');
  });

  it('falls back to a neutral label for anything unknown', () => {
    expect(describeCreditReason('SOMETHING_NEW')).toBe('Store credit');
  });
});
