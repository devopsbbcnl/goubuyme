/**
 * Pure checks on an offer an admin is creating or editing. Returns a message to show, or null.
 * A free-delivery offer is discount 0 with isPercent false (see offer.service deriveType).
 */
export interface OfferInput {
  title?: unknown;
  code?: unknown;
  discount?: unknown;
  isPercent?: unknown;
  minOrder?: unknown;
  vendorId?: unknown;
  isFeatured?: unknown;
}

export const CODE_PATTERN = /^[A-Z0-9_-]{3,20}$/;

export function offerInputProblem(o: OfferInput, creating: boolean): string | null {
  const title = typeof o.title === 'string' ? o.title.trim() : '';
  if (title.length < 3) return 'Give the offer a title of at least 3 characters.';
  if (title.length > 80) return 'Keep the title under 80 characters.';

  const code = typeof o.code === 'string' ? o.code.trim().toUpperCase() : '';
  if (code && !CODE_PATTERN.test(code)) return 'Codes are 3 to 20 letters, numbers, - or _.';

  const discount = Number(o.discount);
  if (creating && (o.discount === undefined || o.discount === '' || o.discount === null)) return 'Enter a discount.';
  if (!Number.isFinite(discount) || discount < 0) return 'The discount must be 0 or more.';
  if (o.isPercent === true && (discount <= 0 || discount > 100)) return 'A percentage discount must be between 1 and 100.';

  if (o.minOrder !== undefined && o.minOrder !== null && o.minOrder !== '') {
    const min = Number(o.minOrder);
    if (!Number.isFinite(min) || min < 0) return 'The minimum order must be 0 or more.';
  }

  if (o.isFeatured === true) {
    if (!code) return 'A featured offer needs a code, so website visitors can use it.';
    if (o.vendorId) return 'Only offers that work at every vendor can be featured on the website.';
  }
  return null;
}
