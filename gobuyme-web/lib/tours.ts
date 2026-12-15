/**
 * Guided tour steps for the website. Tour ids, roles and versions live in the backend catalogue
 * (backend/src/services/tours/rules.ts) and are shared with the mobile app, so finishing a tour on
 * one is remembered on the other. Steps point at elements carrying `data-tour="..."`.
 *
 * Steps whose element is missing or hidden (e.g. the sidebar on a phone) are left out when the tour
 * starts; steps with no `target` are centred cards.
 */

export type TourId = 'customer.home' | 'vendor.dashboard' | 'rider.dashboard';

export interface TourStep {
  target?: string;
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
