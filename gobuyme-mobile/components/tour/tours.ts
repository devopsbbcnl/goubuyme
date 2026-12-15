/**
 * Guided tour steps for the mobile app. The tour ids, roles and versions live in the backend
 * catalogue (backend/src/services/tours/rules.ts); the steps live here because they point at this
 * app's own screens. The web app has its own steps for the same ids.
 *
 * A step with no `target` is a centred card. A step whose target is not on screen is shown as a
 * centred card too, unless it is `optional`, in which case it is skipped.
 */

export type TourId = 'customer.home' | 'vendor.dashboard' | 'rider.dashboard';

export interface TourStep {
  /** Id given to a <TourTarget>. */
  target?: string;
  /** Highlight one equal slice of the target, e.g. [2, 4] = the third of four tab-bar buttons. */
  slice?: [index: number, count: number];
  /** Skip the step when its target is not on screen (e.g. a card that only some people have). */
  optional?: boolean;
  title: string;
  body: string;
}

export interface TourDef {
  id: TourId;
  /** Screen the tour runs on, used by "Replay tour". */
  home: string;
  steps: TourStep[];
}

export const TOURS: Record<TourId, TourDef> = {
  'vendor.dashboard': {
    id: 'vendor.dashboard',
    home: '/(vendor)',
    steps: [
      {
        title: 'Welcome to your store',
        body: 'A quick tour of where everything is. It takes under a minute, and you can skip it at any time.',
      },
      {
        target: 'vendor.checklist',
        optional: true,
        title: 'Your getting-started list',
        body: 'These are the few things your store needs before it can take orders. Tap any of them to do it now.',
      },
      {
        target: 'vendor.storeToggle',
        title: 'Open and close your store',
        body: 'Customers can only order while your store is open. Tap here to open or close it yourself.',
      },
      {
        target: 'vendor.stats',
        title: 'Today at a glance',
        body: 'Orders, money made today, your rating and orders still waiting for you.',
      },
      {
        target: 'vendor.tabs',
        slice: [1, 4],
        title: 'Orders',
        body: 'New orders arrive here with a sound. Accept them, then mark them ready when the rider can collect.',
      },
      {
        target: 'vendor.tabs',
        slice: [2, 4],
        title: 'Your menu',
        body: 'Add items, prices and photos, and switch items off when they run out.',
      },
      {
        target: 'vendor.tabs',
        slice: [3, 4],
        title: 'Profile and settings',
        body: 'Earnings, payouts, opening hours, promotions and your documents are all in here.',
      },
      {
        title: 'You are all set',
        body: 'You can watch this tour again any time from Settings.',
      },
    ],
  },

  'rider.dashboard': {
    id: 'rider.dashboard',
    home: '/(rider)',
    steps: [
      {
        title: 'Welcome, rider',
        body: 'A quick tour of where everything is. It takes under a minute, and you can skip it at any time.',
      },
      {
        target: 'rider.checklist',
        optional: true,
        title: 'Your getting-started list',
        body: 'These are the few things you need before you can take deliveries. Tap any of them to do it now.',
      },
      {
        target: 'rider.onlineToggle',
        title: 'Go online',
        body: 'Delivery jobs only reach you while you are online. Tap here to go online or offline.',
      },
      {
        target: 'rider.stats',
        title: 'Today at a glance',
        body: 'Deliveries done, money made and your rating for today.',
      },
      {
        target: 'rider.tabs',
        slice: [1, 4],
        title: 'Jobs',
        body: 'Deliveries near you appear here. The closest pickups are shown first.',
      },
      {
        target: 'rider.tabs',
        slice: [2, 4],
        title: 'Chat',
        body: 'Message the customer or the vendor about a delivery.',
      },
      {
        target: 'rider.tabs',
        slice: [3, 4],
        title: 'Profile and earnings',
        body: 'Your earnings, payouts, documents and settings are all in here.',
      },
      {
        title: 'You are all set',
        body: 'You can watch this tour again any time from Settings.',
      },
    ],
  },

  'customer.home': {
    id: 'customer.home',
    home: '/(customer)',
    steps: [
      {
        title: 'Welcome to GoBuyMe',
        body: 'Food and groceries from places near you, delivered. Here is a quick look around.',
      },
      {
        target: 'customer.state',
        title: 'Where you are',
        body: 'We show stores in this state. Tap to change it.',
      },
      {
        target: 'customer.search',
        title: 'Find anything',
        body: 'Search for a dish, a product or a store by name.',
      },
      {
        target: 'customer.cart',
        title: 'Your cart',
        body: 'Everything you add waits here until you check out.',
      },
      {
        target: 'customer.nav',
        slice: [1, 4],
        title: 'Your orders',
        body: 'Follow a delivery live on the map and see past orders.',
      },
      {
        target: 'customer.nav',
        slice: [3, 4],
        title: 'Your account',
        body: 'Addresses, offers, store credit, help and settings.',
      },
      {
        title: 'Enjoy your first order',
        body: 'You can watch this tour again any time from Settings.',
      },
    ],
  },
};

/** Which tour belongs to an app role (the lower-case role AuthContext uses). */
export const TOUR_FOR_ROLE: Record<string, TourId | undefined> = {
  customer: 'customer.home',
  vendor: 'vendor.dashboard',
  rider: 'rider.dashboard',
};
