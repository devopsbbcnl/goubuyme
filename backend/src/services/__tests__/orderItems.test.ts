import { itemLine, selectionKey } from '../orderItems';

describe('selectionKey', () => {
  it('ignores order, case and price', () => {
    expect(selectionKey([{ label: 'Coke', price: 300 }, { label: 'Beef' }]))
      .toBe(selectionKey([{ label: 'beef', price: 1 }, { label: 'coke' }]));
  });

  it('keeps different choices and quantities apart', () => {
    expect(selectionKey([{ label: 'Coke' }])).not.toBe(selectionKey([{ label: 'Coke ×2' }]));
    expect(selectionKey([{ label: 'Coke' }])).not.toBe(selectionKey(null));
  });

  it('treats none and empty as the same', () => {
    expect(selectionKey(undefined)).toBe(selectionKey([]));
  });
});

describe('itemLine', () => {
  it('lists the extras', () => {
    expect(itemLine({ name: 'Jollof', quantity: 1, selections: [{ label: 'Coke' }, { label: 'Beef ×2' }] }))
      .toBe('Jollof x1 (Coke, Beef ×2)');
  });

  it('says the extras apply to each unit', () => {
    expect(itemLine({ name: 'Jollof', quantity: 2, selections: [{ label: 'Coke' }] }))
      .toBe('Jollof x2 (each with: Coke)');
  });

  it('is just the item without extras', () => {
    expect(itemLine({ name: 'Jollof', quantity: 3, selections: null })).toBe('Jollof x3');
  });
});
