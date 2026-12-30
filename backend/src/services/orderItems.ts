// What a cart or order line consists of: the menu item plus the chosen drinks/options.

type Selection = { label: string; price?: number };

const labels = (selections: unknown): string[] =>
  Array.isArray(selections)
    ? (selections as Selection[]).map((s) => String(s?.label ?? '').trim()).filter(Boolean)
    : [];

/** Two lines of one menu item may only share a quantity when this matches. */
export const selectionKey = (selections: unknown): string =>
  labels(selections).map((l) => l.toLowerCase()).sort().join('|');

/**
 * One line of an order as text. Extras are per unit (the unit price includes them), so a line with
 * more than one unit says "each" to stop a kitchen preparing the extras only once.
 */
export function itemLine(item: { name: string; quantity: number; selections?: unknown }): string {
  const extras = labels(item.selections);
  const line = `${item.name} x${item.quantity}`;
  if (!extras.length) return line;
  return `${line} (${item.quantity > 1 ? 'each with: ' : ''}${extras.join(', ')})`;
}
