/**
 * Guided tour steps for the website. Tour ids, roles and versions live in the backend catalogue
 * (backend/src/services/tours/rules.ts) and are shared with the mobile app, so finishing a tour on
 * one is remembered on the other. Steps point at elements carrying `data-tour="..."`.
 *
 * Steps whose element is missing or hidden (e.g. the sidebar on a phone) are left out when the tour
 * starts; steps with no `target` are centred cards.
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
  target?: string;
  /** Show as a centred card when the target is missing, instead of leaving the step out. */
  orCentred?: boolean;
  title: string;
  body: string;
}

export interface TourDef {
  id: TourId;
  /** Page the tour runs on, used by "Replay tour". */
  home: string;
  steps: TourStep[];
}

const FINISH = { title: 'You are all set', body: 'You can take this tour again any time from Settings.' };

export const TOURS: Record<TourId, TourDef> = {
  'vendor.dashboard': {
    id: 'vendor.dashboard',
    home: '/vendor',
    steps: [
      { title: 'Welcome to your store', body: 'A quick tour of where everything is. It takes under a minute, and you can skip it at any time.' },
      { target: 'vendor.checklist', title: 'Your getting-started list', body: 'The few things your store needs before it can take orders. Click any of them to do it now.' },
      { target: 'vendor.storeToggle', title: 'Open and close your store', body: 'Customers can only order while your store is open. Switch it here.' },
      { target: 'vendor.stats', title: 'Today at a glance', body: 'Orders and money made today, and orders still waiting for you.' },
      { target: 'nav:/vendor/orders', title: 'Orders', body: 'New orders arrive here. Accept them, then mark them ready when the rider can collect.' },
      { target: 'nav:/vendor/menu', title: 'Your menu', body: 'Add items, prices and photos, and switch items off when they run out.' },
      { target: 'nav:/vendor/earnings', title: 'Earnings and payouts', body: 'What you have earned, and the bank account your payouts go to every evening.' },
      { target: 'nav:/vendor/settings', title: 'Settings', body: 'Opening hours, notifications and your account.' },
      FINISH,
    ],
  },
  // The add/edit, drinks and add-ons dialogs carry their own help text; this tour points at the page.
  'vendor.menu': {
    id: 'vendor.menu',
    home: '/vendor/menu',
    steps: [
      { title: 'Make your menu easy to order from', body: 'A photo, a short description, drinks and choices tell customers exactly what they are getting. Here is how to set them up.' },
      { target: 'menu.add', title: 'Add an item', body: 'Give it a name, price and photo, and say what is in it and how big the portion is.' },
      { target: 'menu.drinks', orCentred: true, title: 'Drinks', body: 'Offer drinks with an item, each at its own price. Customers pick one while ordering, so the meal and drink come together.' },
      { target: 'menu.addons', orCentred: true, title: 'Add-ons and choices', body: 'Make groups like “Choice of protein” or “Choice of swallow”. Mark a group Required when the customer must pick one, and add an extra price for anything that costs more.' },
      { target: 'menu.availability', title: 'Sold out?', body: 'Switch an item off and customers cannot order it until you switch it back on.' },
      { title: 'Your menu is ready to grow', body: 'Click the ? next to the page title to take this tour again.' },
    ],
  },
  'vendor.orders': {
    id: 'vendor.orders',
    home: '/vendor/orders',
    steps: [
      { title: 'How an order moves', body: 'New → Preparing → Ready → Picked up → Delivered. Here is what you do at each step.' },
      { target: 'orders.filters', title: 'Find orders by stage', body: 'Filter by stage to see what needs you now, or find a past order.' },
      { target: 'orders.firstCard', orCentred: true, title: 'Accept or reject', body: 'Accept new orders within 10 minutes, or they are cancelled and the customer refunded. If you cannot make one, reject it and say why. A paid order is refunded to the customer’s GoBuyMe store credit.' },
      { title: 'Mark it ready', body: 'When the order is packed, mark it Ready so the rider knows it can be collected.' },
      { title: 'Check the rider’s pickup code', body: 'When the rider arrives, open the order and enter the 4-digit code from the rider’s app. Only hand it over if the code matches.' },
      { title: 'See what you earn', body: 'Each order shows what you keep after GoBuyMe’s commission. Click ? next to the title to see this again.' },
    ],
  },
  'vendor.earnings': {
    id: 'vendor.earnings',
    home: '/vendor/earnings',
    steps: [
      { target: 'earnings.summary', title: 'Your earnings', body: 'What you have earned, what is waiting to be paid, and what has already been paid out.' },
      { target: 'earnings.history', title: 'Payout history', body: 'Payouts are sent every evening at 7 PM to your payout account.' },
      { title: 'Payout account and plan', body: 'Set your bank account and your commission plan in Settings. Standard takes a smaller commission; Growth takes a bit more and unlocks promo cards. Click ? next to the title to see this again.' },
    ],
  },
  'vendor.promotions': {
    id: 'vendor.promotions',
    home: '/vendor/promotions',
    steps: [
      { title: 'Promo cards', body: 'A promo card is a banner in the carousel at the top of the customer home screen. It sends customers straight to your store.' },
      { target: 'promos.plan', orCentred: true, title: 'Growth plan only', body: 'Promo cards come with the Growth plan. You can switch plans in Settings.' },
      { target: 'promos.add', orCentred: true, title: 'Make a card', body: 'Upload a banner, a title and an optional promo code. GoBuyMe reviews every card before it can go live.' },
      { title: 'Set it live', body: 'Once a card is approved, switch it on. One card is live at a time, and editing a card sends it back for review.' },
    ],
  },
  'vendor.hours': {
    id: 'vendor.hours',
    home: '/vendor/settings',
    steps: [
      { target: 'hours.mode', title: 'Choose how your store opens', body: 'Auto opens and closes your store by your weekly schedule. Always Open and Always Closed ignore the schedule until you change them.' },
      { target: 'hours.section', title: 'Your weekly schedule', body: 'Set opening and closing times for each day, and switch off the days you are closed. Customers see when you open next.' },
      { target: 'hours.closure', title: 'Closing for a while?', body: 'Temporary closure is for a holiday, a restock or an emergency. It overrides your schedule until you reopen.' },
    ],
  },
  'rider.dashboard': {
    id: 'rider.dashboard',
    home: '/rider',
    steps: [
      { title: 'Welcome, rider', body: 'A quick tour of where everything is. It takes under a minute, and you can skip it at any time.' },
      { target: 'rider.checklist', title: 'Your getting-started list', body: 'The few things you need before you can take deliveries. Click any of them to do it now.' },
      { target: 'rider.onlineToggle', title: 'Go online', body: 'Delivery jobs only reach you while you are online. Switch it here.' },
      { target: 'rider.stats', title: 'Today at a glance', body: 'Deliveries and money made today, and your earnings this week.' },
      { target: 'nav:/rider/jobs', title: 'Available jobs', body: 'Deliveries near you. The closest pickups are shown first.' },
      { target: 'nav:/rider/active', title: 'Active delivery', body: 'The delivery you are on now, with the route and the customer’s details.' },
      { target: 'nav:/rider/earnings', title: 'Earnings and payouts', body: 'What you have earned, and the bank account your payouts go to every evening.' },
      FINISH,
    ],
  },
  'rider.jobs': {
    id: 'rider.jobs',
    home: '/rider/jobs',
    steps: [
      { title: 'Jobs near you', body: 'Orders that are ready for a rider show here, closest pickup first. Jobs only reach you while you are online and your account is approved.' },
      { target: 'jobs.firstCard', title: 'Reading a job', body: 'Where to pick up, where to deliver and how far it is. The amount at the top right is the delivery fee, and you keep 85% of it. "Waiting" means the order has been waiting for a rider for a while.' },
      { title: 'Taking a job', body: 'Click Accept to take it. You carry one delivery at a time. If another rider accepts first, the job disappears from your list.' },
      { target: 'jobs.refresh', title: 'The list keeps itself fresh', body: 'New jobs appear every 15 seconds. Click Refresh to check straight away.' },
    ],
  },
  'rider.delivery': {
    id: 'rider.delivery',
    home: '/rider/active',
    steps: [
      { target: 'delivery.map', orCentred: true, title: 'Your route', body: 'The vendor, the customer and where you are.' },
      { target: 'delivery.status', orCentred: true, title: 'Three stages', body: 'Heading to the vendor, on the way to the customer, then delivered. The customer sees each stage on their tracking screen.' },
      { target: 'delivery.pickupCode', title: 'Your pickup code', body: 'Show this code at the counter so the vendor knows you are the right rider. If the vendor confirms the code in their app, this page moves on by itself.' },
      { target: 'delivery.customer', orCentred: true, title: 'Reach the customer', body: 'Call the customer if you cannot find the address or you are running late.' },
      { target: 'delivery.earnings', orCentred: true, title: 'What you earn', body: 'Your share for this delivery. It is added to your earnings once the order is delivered, and paid to your bank at the evening payout.' },
      { target: 'delivery.cta', orCentred: true, title: 'Finish with the delivery PIN', body: 'When you hand over the order, ask the customer for their 4-digit delivery PIN. The order cannot be marked delivered without it, which protects you and them.' },
    ],
  },
  'rider.earnings': {
    id: 'rider.earnings',
    home: '/rider/earnings',
    steps: [
      { target: 'riderEarnings.summary', orCentred: true, title: 'What you have earned', body: 'Your share of each delivery fee, today, this week, this month and since you started.' },
      { target: 'riderEarnings.history', orCentred: true, title: 'Delivery history', body: 'What each delivery earned you. Payouts go out every evening at 7 PM.' },
      { target: 'riderEarnings.account', orCentred: true, title: 'Where your money goes', body: 'Add the bank account you want to be paid into. Without one, your earnings wait here until you add it. If you ride for a logistics company, your company is paid instead and pays you.' },
    ],
  },
  'customer.store': {
    id: 'customer.store',
    home: '/home',
    steps: [
      { target: 'store.info', title: 'About this store', body: 'Open or closed, its rating and how long delivery usually takes. A Verified badge means GoBuyMe has checked the owner’s ID or the business papers.' },
      { target: 'store.firstItem', title: 'Make it yours', body: 'Click an item to see it in full. "Drinks & choices" means you can add a drink or pick things like the protein, the swallow or the size.' },
      { title: 'One cart per store', body: 'What you add waits in a cart for this store. You can fill carts from several stores and check out each one on its own.' },
    ],
  },
  'customer.checkout': {
    id: 'customer.checkout',
    home: '/cart',
    steps: [
      { target: 'checkout.phone', orCentred: true, title: 'Your number', body: 'The rider or the store calls this number if they need to reach you. It is saved to your profile.' },
      { target: 'checkout.address', orCentred: true, title: 'Where it goes', body: 'Pick the address for this order. The delivery fee depends on how far it is from the store.' },
      { target: 'checkout.totals', orCentred: true, title: 'Codes and store credit', body: 'Enter a promo code for money off or free delivery. Any store credit you have is used first, so you only pay what is left.' },
      { target: 'checkout.pay', orCentred: true, title: 'Pay securely', body: 'You pay by card through Paystack. GoBuyMe never sees your card details.' },
      { title: 'After you pay', body: 'You can follow the order live. If the store cannot take it, you get your money back as store credit.' },
    ],
  },
  'customer.tracking': {
    id: 'customer.tracking',
    home: '/orders',
    steps: [
      { target: 'tracking.status', orCentred: true, title: 'Where your order is', body: 'From the store accepting it, to cooking, to the rider bringing it. This updates by itself.' },
      { target: 'tracking.cancel', title: 'Changed your mind?', body: 'You can cancel until the store accepts your order. Any payment goes back to your store credit.' },
      { target: 'tracking.pin', orCentred: true, title: 'Your delivery PIN', body: 'Give this 4-digit PIN to the rider only when your order is in your hands. It is how the order is marked delivered, so nobody can claim it was delivered when it was not.' },
      { target: 'tracking.rider', title: 'Your rider', body: 'Once a rider has your order, you can reach them from here.' },
      { target: 'tracking.help', title: 'Something wrong?', body: 'Missing items, a late order or anything else: tell us here and our support team will look into it.' },
    ],
  },
  'customer.home': {
    id: 'customer.home',
    home: '/home',
    steps: [
      { title: 'Welcome to GoBuyMe', body: 'Food and groceries from places near you, delivered. Here is a quick look around.' },
      { target: 'customer.state', title: 'Where you are', body: 'We show stores in this state. Click to change it.' },
      { target: 'customer.search', title: 'Find anything', body: 'Search for a dish, a product or a store by name.' },
      { target: 'customer.cart', title: 'Your cart', body: 'Everything you add waits here until you check out.' },
      { target: 'customer.account', title: 'Your account', body: 'Orders, addresses, offers, store credit, help and settings.' },
      { title: 'Enjoy your first order', body: 'You can take this tour again any time from your profile settings.' },
    ],
  },
};
