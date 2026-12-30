import { activeHandoverCodes, handoverError, newPickupPin } from '../pickupPin';

describe('activeHandoverCodes', () => {
  const order = { status: 'READY', riderId: 'r1', pickupPin: '4821', deliveryPin: '7310' };

  it('gives both codes while the order waits for collection', () => {
    expect(activeHandoverCodes(order)).toEqual({ pickupPin: '4821', deliveryPin: '7310' });
  });

  it('keeps only the delivery PIN once collected or before a rider is assigned', () => {
    expect(activeHandoverCodes({ ...order, status: 'PICKED_UP' })).toEqual({ pickupPin: null, deliveryPin: '7310' });
    expect(activeHandoverCodes({ ...order, riderId: null })).toEqual({ pickupPin: null, deliveryPin: '7310' });
  });

  it('gives nothing for a finished order', () => {
    for (const status of ['DELIVERED', 'CANCELLED']) {
      expect(activeHandoverCodes({ ...order, status })).toEqual({ pickupPin: null, deliveryPin: null });
    }
  });
});

const ready = { status: 'READY', riderId: 'r1', pickupPin: '4821' };

describe('newPickupPin', () => {
  it('is always 4 digits', () => {
    for (let i = 0; i < 500; i++) expect(newPickupPin()).toMatch(/^[1-9]\d{3}$/);
  });
});

describe('handoverError', () => {
  it('accepts the right code for a READY order with a rider', () => {
    expect(handoverError(ready, '4821')).toBeNull();
    expect(handoverError(ready, ' 4821 ')).toBeNull();
  });

  it('rejects a wrong code', () => {
    expect(handoverError(ready, '4822')).toMatch(/Incorrect pickup code/);
  });

  it('rejects a missing or malformed code', () => {
    expect(handoverError(ready, undefined)).toMatch(/4-digit/);
    expect(handoverError(ready, '48')).toMatch(/4-digit/);
    expect(handoverError(ready, '48a1')).toMatch(/4-digit/);
  });

  it('refuses when no rider is assigned', () => {
    expect(handoverError({ status: 'READY', riderId: null, pickupPin: null }, '4821')).toMatch(/No rider/);
    // An assigned order from before this feature has no code: nothing can match.
    expect(handoverError({ status: 'READY', riderId: 'r1', pickupPin: null }, '4821')).toMatch(/No rider/);
  });

  it('refuses orders that are not READY', () => {
    expect(handoverError({ ...ready, status: 'PICKED_UP' }, '4821')).toMatch(/PICKED_UP/);
    expect(handoverError({ ...ready, status: 'PREPARING' }, '4821')).toMatch(/PREPARING/);
  });
});
