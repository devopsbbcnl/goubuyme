/**
 * Guided tour steps for the mobile app. The tour ids, roles and versions live in the backend
 * catalogue (backend/src/services/tours/rules.ts); the steps live here because they point at this
 * app's own screens. The web app has its own steps for the same ids.
 *
 * A step with no `target` is a centred card. A step whose target is not on screen is shown as a
 * centred card too, unless it is `optional`, in which case it is skipped.
 */

export type TourId =
  | 'customer.home'
  | 'customer.store'
  | 'customer.checkout'
  | 'customer.tracking'
  | 'vendor.dashboard'
  | 'vendor.menu'
  | 'vendor.orders'
  | 'vendor.earnings'
  | 'vendor.promotions'
  | 'vendor.hours'
  | 'rider.dashboard'
  | 'rider.jobs'
  | 'rider.delivery'
  | 'rider.earnings';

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

  // Runs the first time a vendor opens the menu screen. The add/edit form and the drinks and
  // add-ons sheets are modals the spotlight cannot reach, so they carry their own help text.
  'vendor.menu': {
    id: 'vendor.menu',
    home: '/(vendor)/menu',
    steps: [
      {
        title: 'Make your menu easy to order from',
        body: 'A photo, a short description, drinks and choices tell customers exactly what they are getting. Here is how to set them up.',
      },
      {
        target: 'menu.add',
        title: 'Add an item',
        body: 'Give it a name, price and photo, and say what is in it and how big the portion is.',
      },
      {
        target: 'menu.extras',
        slice: [0, 2],
        title: 'Drinks',
        body: 'Offer drinks with an item, each at its own price. Customers pick one while ordering, so the meal and drink come together.',
      },
      {
        target: 'menu.extras',
        slice: [1, 2],
        title: 'Add-ons and choices',
        body: 'Make groups like "Choice of protein" or "Choice of swallow". Mark a group Required when the customer must pick one, and add an extra price for anything that costs more.',
      },
      {
        target: 'menu.availability',
        optional: true,
        title: 'Sold out?',
        body: 'Switch an item off and customers cannot order it until you switch it back on.',
      },
      {
        title: 'Your menu is ready to grow',
        body: 'Tap the ? at the top of this screen to watch this again.',
      },
    ],
  },

  'vendor.orders': {
    id: 'vendor.orders',
    home: '/(vendor)/orders',
    steps: [
      {
        title: 'How an order moves',
        body: 'New → Preparing → Ready → Picked up → Delivered. Here is what you do at each step.',
      },
      {
        target: 'orders.tabs',
        title: 'Find orders by stage',
        body: 'Active shows everything still in progress. The other tabs help you find a past order.',
      },
      {
        target: 'orders.firstCard',
        title: 'Accept or reject',
        body: 'Accept new orders within 10 minutes, or they are cancelled and the customer refunded. If you cannot make one, reject it and say why. A paid order is refunded to the customer’s GoBuyMe store credit.',
      },
      {
        title: 'Mark it ready',
        body: 'When the order is packed, tap Mark Ready so the rider knows it can be collected.',
      },
      {
        title: 'Check the rider’s pickup code',
        body: 'When the rider arrives, open the order and enter the 4-digit code from the rider’s app. Only hand it over if the code matches.',
      },
      {
        title: 'See what you earn',
        body: 'Each order shows what you keep after GoBuyMe’s commission. Tap ? at the top to see this again.',
      },
    ],
  },

  'vendor.earnings': {
    id: 'vendor.earnings',
    home: '/(vendor)/earnings',
    steps: [
      {
        target: 'earnings.summary',
        title: 'Your earnings',
        body: 'All-time earnings, this month, and the money waiting to be paid to you.',
      },
      {
        target: 'earnings.payout',
        title: 'Your payout account',
        body: 'Payouts go to this bank account every evening. We check the account name with your bank before saving it, so money cannot go to the wrong person.',
      },
      {
        target: 'earnings.plan',
        title: 'Your commission plan',
        body: 'Standard takes a smaller commission. Growth takes a bit more and unlocks promo cards on the customer home screen. You can switch here.',
      },
      {
        title: 'That’s your money',
        body: 'Tap ? at the top to see this again.',
      },
    ],
  },

  'vendor.promotions': {
    id: 'vendor.promotions',
    home: '/(vendor)/promotions',
    steps: [
      {
        title: 'Promo cards',
        body: 'A promo card is a banner in the carousel at the top of the customer home screen. It sends customers straight to your store.',
      },
      {
        target: 'promos.plan',
        title: 'Growth plan only',
        body: 'Promo cards come with the Growth plan. On Standard you can see this screen, and switch plans from Earnings.',
      },
      {
        target: 'promos.add',
        title: 'Make a card',
        body: 'Upload a banner made to the image guide, a title and an optional promo code. GoBuyMe reviews every card before it can go live.',
      },
      {
        title: 'Set it live',
        body: 'Once a card is approved, tap Set Active. One card is live at a time; editing a card sends it back for review.',
      },
    ],
  },

  'vendor.hours': {
    id: 'vendor.hours',
    home: '/(vendor)/business-hours',
    steps: [
      {
        target: 'hours.mode',
        title: 'Choose how your store opens',
        body: 'Auto opens and closes your store by the schedule below. Always Open and Always Closed ignore the schedule until you change them.',
      },
      {
        target: 'hours.schedule',
        title: 'Your weekly schedule',
        body: 'Set opening and closing times for each day, and switch off the days you are closed. Customers see when you open next.',
      },
      {
        title: 'Closing for a while?',
        body: 'Use Temporary closure further down for a holiday, a restock or an emergency. It overrides your schedule until you reopen.',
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

  'rider.jobs': {
    id: 'rider.jobs',
    home: '/(rider)/jobs',
    steps: [
      {
        title: 'Jobs near you',
        body: 'Orders that are ready for a rider show here, closest pickup first. Jobs only reach you while you are online and your account is approved.',
      },
      {
        target: 'jobs.firstCard',
        optional: true,
        title: 'Reading a job',
        body: 'Where to pick up, where to deliver and how far it is. The orange amount is the delivery fee, and you keep 85% of it. "Waiting" means the order has been waiting for a rider for a while.',
      },
      {
        title: 'Taking a job',
        body: 'Tap Accept to take it. You carry one delivery at a time. If another rider accepts first, the job disappears from your list.',
      },
      {
        target: 'jobs.refresh',
        title: 'Keep the list fresh',
        body: 'New jobs do not appear on their own. Tap Refresh or pull the list down to check again.',
      },
    ],
  },

  'rider.delivery': {
    id: 'rider.delivery',
    home: '/(rider)/active',
    steps: [
      {
        target: 'delivery.map',
        title: 'Your route',
        body: 'The vendor, the customer and where you are. Tap Navigate for turn-by-turn directions in Google Maps or Waze.',
      },
      {
        target: 'delivery.status',
        title: 'Three stages',
        body: 'Heading to the vendor, on the way to the customer, then delivered. The customer sees each stage on their tracking screen.',
      },
      {
        target: 'delivery.pickupCode',
        optional: true,
        title: 'Your pickup code',
        body: 'Show this code at the counter so the vendor knows you are the right rider. If the vendor confirms the code in their app, this screen moves on by itself.',
      },
      {
        target: 'delivery.customer',
        title: 'Reach the customer',
        body: 'Chat or call the customer if you cannot find the address or you are running late.',
      },
      {
        target: 'delivery.earnings',
        title: 'What you earn',
        body: 'Your share for this delivery. It is added to your earnings once the order is delivered, and paid to your bank at the evening payout.',
      },
      {
        target: 'delivery.cta',
        title: 'Finish with the delivery PIN',
        body: 'When you hand over the order, ask the customer for their 4-digit delivery PIN. The order cannot be marked delivered without it, which protects you and them.',
      },
    ],
  },

  'rider.earnings': {
    id: 'rider.earnings',
    home: '/(rider)/earnings',
    steps: [
      {
        target: 'riderEarnings.summary',
        title: 'What you have earned',
        body: 'Your share of each delivery fee, today, this week, this month and since you started.',
      },
      {
        target: 'riderEarnings.history',
        title: 'Payout history',
        body: 'What each delivery earned you and whether it has been paid yet. Payouts go out every evening at 7 PM.',
      },
      {
        target: 'riderEarnings.account',
        title: 'Where your money goes',
        body: 'Add the bank account you want to be paid into. We check the account name with your bank. Without an account, your earnings wait here until you add one. If you ride for a logistics company, your company is paid instead and pays you.',
      },
    ],
  },

  'customer.store': {
    id: 'customer.store',
    home: '/(customer)',
    steps: [
      {
        target: 'store.info',
        title: 'About this store',
        body: 'Open or closed, its rating and how long delivery usually takes. A Verified badge means GoBuyMe has checked the owner\'s ID or the business papers.',
      },
      {
        target: 'store.firstItem',
        optional: true,
        title: 'Make it yours',
        body: 'Tap an item to see it in full. "Drinks & choices" means you can add a drink or pick things like the protein, the swallow or the size.',
      },
      {
        target: 'store.favorite',
        title: 'Save it for later',
        body: 'Tap the heart to keep this store in your Favourites.',
      },
      {
        title: 'One cart per store',
        body: 'What you add waits in a cart for this store. You can fill carts from several stores and check out each one on its own.',
      },
    ],
  },

  'customer.checkout': {
    id: 'customer.checkout',
    home: '/(customer)',
    steps: [
      {
        target: 'checkout.phone',
        title: 'Your number',
        body: 'The rider or the store calls this number if they need to reach you. It is saved to your profile.',
      },
      {
        target: 'checkout.address',
        title: 'Where it goes',
        body: 'Pick the address for this order. The delivery fee depends on how far it is from the store.',
      },
      {
        target: 'checkout.totals',
        title: 'Codes and store credit',
        body: 'Enter a promo code here for money off or free delivery. Any store credit you have is used first, so you only pay what is left.',
      },
      {
        target: 'checkout.pay',
        title: 'Pay securely',
        body: 'You pay by card through Paystack. GoBuyMe never sees your card details.',
      },
      {
        title: 'After you pay',
        body: 'You can follow the order live. If the store cannot take it, you get your money back as store credit.',
      },
    ],
  },

  'customer.tracking': {
    id: 'customer.tracking',
    home: '/(customer)/orders',
    steps: [
      {
        target: 'tracking.status',
        title: 'Where your order is',
        body: 'From the store accepting it, to cooking, to the rider bringing it. This updates by itself.',
      },
      {
        target: 'tracking.cancel',
        optional: true,
        title: 'Changed your mind?',
        body: 'You can cancel until the store accepts your order. Any payment goes back to your store credit.',
      },
      {
        target: 'tracking.pin',
        title: 'Your delivery PIN',
        body: 'Give this 4-digit PIN to the rider only when your order is in your hands. It is how the order is marked delivered, so nobody can claim it was delivered when it was not.',
      },
      {
        target: 'tracking.rider',
        title: 'Your rider',
        body: 'Once a rider has your order, call or message them here.',
      },
      {
        target: 'tracking.help',
        title: 'Something wrong?',
        body: 'Missing items, a late order or anything else: tell us here and our support team will look into it.',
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
