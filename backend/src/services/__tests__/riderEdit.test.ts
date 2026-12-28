import { parseRiderDocument, parseRiderProfile } from '../riderEdit.rules';

it('changes only the fields that were sent', () => {
  expect(parseRiderDocument({ guarantorName: ' Ada Obi ', guarantorPhone: '0803 123 4567' })).toEqual({ data: { guarantorName: 'Ada Obi', guarantorPhone: '08031234567' } });
  expect(parseRiderDocument({ ninNumber: '' })).toEqual({ data: {} });
  expect(parseRiderProfile({ plateNumber: 'abc-1' })).toEqual({ data: { plateNumber: 'ABC-1' } });
});

it('rejects bad values', () => {
  expect(parseRiderDocument({ ninNumber: '123' }).error).toBeDefined();
  expect(parseRiderDocument({ guarantorPhone: 'call me' }).error).toBeDefined();
  expect(parseRiderProfile({ name: ' ' }).error).toBeDefined();
  expect(parseRiderProfile({ vehicleType: '' }).error).toBeDefined();
});
