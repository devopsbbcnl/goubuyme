// Staff edits to a rider (admin console). Pure rules: a field that was not sent is left as it is.
const PHONE = /^\+?[0-9]{10,15}$/;
export const NIN_ERROR = 'The NIN must be exactly 11 digits.';

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const phoneOf = (value: unknown) => text(value).replace(/[\s()-]/g, '');

export type Parsed<T> = { error: string } | { error?: undefined; data: T };

export function parseRiderProfile(body: Record<string, unknown>): Parsed<{ name?: string; phone?: string | null; vehicleType?: string; plateNumber?: string | null }> {
  const data: { name?: string; phone?: string | null; vehicleType?: string; plateNumber?: string | null } = {};
  if (body.name !== undefined) {
    if (text(body.name).length < 2) return { error: 'Enter the rider\'s full name.' };
    data.name = text(body.name);
  }
  if (body.phone !== undefined) {
    const phone = phoneOf(body.phone);
    if (phone && !PHONE.test(phone)) return { error: 'Enter a valid phone number.' };
    data.phone = phone || null;
  }
  if (body.vehicleType !== undefined) {
    if (!text(body.vehicleType)) return { error: 'Vehicle type is required.' };
    data.vehicleType = text(body.vehicleType);
  }
  if (body.plateNumber !== undefined) data.plateNumber = text(body.plateNumber).toUpperCase() || null;
  return { data };
}

export interface RiderDocumentEdit {
  /** Plain number; the caller encrypts it. A blank value keeps the stored one. */
  ninNumber?: string;
  guarantorName?: string | null;
  guarantorPhone?: string | null;
  guarantorAddress?: string | null;
}

export function parseRiderDocument(body: Record<string, unknown>): Parsed<RiderDocumentEdit> {
  const data: RiderDocumentEdit = {};
  if (text(body.ninNumber)) {
    if (!/^\d{11}$/.test(text(body.ninNumber))) return { error: NIN_ERROR };
    data.ninNumber = text(body.ninNumber);
  }
  if (body.guarantorName !== undefined) data.guarantorName = text(body.guarantorName) || null;
  if (body.guarantorPhone !== undefined) {
    const phone = phoneOf(body.guarantorPhone);
    if (phone && !PHONE.test(phone)) return { error: 'Enter a valid guarantor phone number.' };
    data.guarantorPhone = phone || null;
  }
  if (body.guarantorAddress !== undefined) data.guarantorAddress = text(body.guarantorAddress) || null;
  return { data };
}
