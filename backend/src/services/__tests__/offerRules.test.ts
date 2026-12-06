import { offerInputProblem } from '../offerRules';

const FREE_DELIVERY = { title: 'Free delivery on your first order', code: 'FIRST', discount: 0, isPercent: false };

describe('offerInputProblem', () => {
  it('accepts a featured free-delivery offer with a code', () => {
    expect(offerInputProblem({ ...FREE_DELIVERY, isFeatured: true }, true)).toBeNull();
  });

  it('needs a title', () => {
    expect(offerInputProblem({ ...FREE_DELIVERY, title: ' ' }, true)).toMatch(/title/i);
  });

  it('rejects odd codes', () => {
    expect(offerInputProblem({ ...FREE_DELIVERY, code: 'no spaces' }, true)).toMatch(/codes/i);
    expect(offerInputProblem({ ...FREE_DELIVERY, code: 'AB' }, true)).toMatch(/codes/i);
  });

  it('needs a discount when creating, and keeps percentages between 1 and 100', () => {
    expect(offerInputProblem({ ...FREE_DELIVERY, discount: undefined }, true)).toMatch(/discount/i);
    expect(offerInputProblem({ ...FREE_DELIVERY, isPercent: true, discount: 0 }, true)).toMatch(/percentage/i);
    expect(offerInputProblem({ ...FREE_DELIVERY, isPercent: true, discount: 120 }, true)).toMatch(/percentage/i);
    expect(offerInputProblem({ ...FREE_DELIVERY, isPercent: false, discount: -5 }, true)).toMatch(/0 or more/i);
  });

  it('rejects a negative minimum order', () => {
    expect(offerInputProblem({ ...FREE_DELIVERY, minOrder: -1 }, true)).toMatch(/minimum/i);
  });

  it('only features platform-wide offers that have a code', () => {
    expect(offerInputProblem({ ...FREE_DELIVERY, code: '', isFeatured: true }, true)).toMatch(/needs a code/i);
    expect(offerInputProblem({ ...FREE_DELIVERY, vendorId: 'v-1', isFeatured: true }, true)).toMatch(/every vendor/i);
  });
});
