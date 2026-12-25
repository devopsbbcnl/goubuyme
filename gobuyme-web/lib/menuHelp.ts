/**
 * Help built into the vendor menu screen: what drinks and add-ons are for, and ready-made
 * suggestions a vendor can tap instead of working out a name. The mobile app has the same copy in
 * gobuyme-mobile/utils/menuHelp.ts; keep the two in step.
 */

/** Stores whose items are usually ordered with a drink or a choice (protein, swallow, size...). */
const FOOD_CATEGORIES = new Set(['RESTAURANT', 'BAKERY']);

export function isFoodStore(category: string | null | undefined): boolean {
  return !!category && FOOD_CATEGORIES.has(category);
}

export interface GroupSuggestion {
  name: string;
  /** Whether the customer must pick one. */
  required: boolean;
  /** Example options, shown as the placeholder when the vendor adds the first one. */
  example: string;
}

const RESTAURANT_GROUPS: GroupSuggestion[] = [
  { name: 'Choice of protein', required: true, example: 'e.g. Chicken' },
  { name: 'Choice of swallow', required: true, example: 'e.g. Semo' },
  { name: 'Extra portion', required: false, example: 'e.g. Extra rice' },
  { name: 'Size', required: true, example: 'e.g. Large' },
];

const BAKERY_GROUPS: GroupSuggestion[] = [
  { name: 'Size', required: true, example: 'e.g. 8 inch' },
  { name: 'Flavour', required: true, example: 'e.g. Vanilla' },
  { name: 'Extras', required: false, example: 'e.g. Extra frosting' },
];

const OTHER_GROUPS: GroupSuggestion[] = [
  { name: 'Size', required: true, example: 'e.g. Large' },
  { name: 'Type', required: true, example: 'e.g. Original' },
  { name: 'Extras', required: false, example: 'e.g. Gift wrap' },
];

export function groupSuggestions(category: string | null | undefined): GroupSuggestion[] {
  if (category === 'BAKERY') return BAKERY_GROUPS;
  if (!category || category === 'RESTAURANT') return RESTAURANT_GROUPS;
  return OTHER_GROUPS;
}

export const DRINK_SUGGESTIONS = ['Coke (50cl)', 'Fanta (50cl)', 'Malt', 'Bottled water', 'Zobo', 'Chapman'];

export const MENU_HELP = {
  drinksIntro:
    'Offer drinks with this item, each at its own price. Customers pick one while ordering, so they get their meal and drink in one go.',
  addonsIntro:
    'Group the choices that come with this item, like protein, swallow or size. Customers see them on the item page and pick what they want, so they don’t need to call you.',
  required: 'Customer must pick one before adding to cart',
  optional: 'Customer can skip it',
  extraPrice: 'Extra price is added to the item price. Use 0 if it’s included.',
  description: 'What’s in it, portion size, spice level…',
  stock: 'When it reaches 0 the item shows as out of stock.',
  newItemExtras: 'After you save, you can add drinks and choices such as protein or swallow.',
  nudgeTitle: 'Add drinks or choices?',
  nudgeBody: (name: string) =>
    `Let customers pick a drink or a choice like protein or swallow with ${name}. They see exactly what they’re getting and don’t need to call you.`,
};
