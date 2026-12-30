import { instantPayoutsEnabled, mayPayAutomatically, transferState } from '../payout.rules';

describe('payout rules', () => {
  it('pays automatically only for money GoBuyMe has received', () => {
    expect(mayPayAutomatically({ paymentStatus: 'PAID', paymentMethod: 'CARD' })).toBe(true);
    expect(mayPayAutomatically({ paymentStatus: 'PENDING', paymentMethod: 'CARD' })).toBe(false);
    expect(mayPayAutomatically({ paymentStatus: 'PAID', paymentMethod: 'CASH_ON_DELIVERY' })).toBe(false);
  });

  it('treats anything not final as still in flight', () => {
    expect(transferState('success')).toBe('COMPLETED');
    expect(transferState('reversed')).toBe('FAILED');
    for (const s of ['pending', 'otp', 'queued', 'something-new']) expect(transferState(s)).toBe('PROCESSING');
  });

  it('is off unless switched on', () => {
    const before = process.env.INSTANT_PAYOUTS_ENABLED;
    delete process.env.INSTANT_PAYOUTS_ENABLED;
    expect(instantPayoutsEnabled()).toBe(false);
    process.env.INSTANT_PAYOUTS_ENABLED = 'true';
    expect(instantPayoutsEnabled()).toBe(true);
    if (before === undefined) delete process.env.INSTANT_PAYOUTS_ENABLED;
    else process.env.INSTANT_PAYOUTS_ENABLED = before;
  });
});
