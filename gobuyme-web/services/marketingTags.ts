'use client';

// Meta Pixel and Google Analytics 4, loaded only after the visitor accepts them in the
// consent banner (NDPA: these share data with Meta and Google, so they need consent).
// Set NEXT_PUBLIC_META_PIXEL_ID and/or NEXT_PUBLIC_GA_MEASUREMENT_ID to turn them on;
// with neither set, nothing loads and no banner is shown.
//
// Never send names, emails, phone numbers, addresses or search text: ids, counts and amounts only.

export const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID ?? '';
export const GA_MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '';
export const TAGS_CONFIGURED = !!(META_PIXEL_ID || GA_MEASUREMENT_ID);

const CONSENT_KEY = 'gbm_ad_consent';
const CONSENT_EVENT = 'gbm:ad-consent';
export type AdConsent = 'granted' | 'denied' | null;

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; loaded: boolean; version: string; push: unknown };
declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const isBrowser = () => typeof window !== 'undefined';

export function getAdConsent(): AdConsent {
  if (!isBrowser()) return null;
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === 'granted' || v === 'denied' ? v : null;
  } catch { return null; }
}

export function setAdConsent(value: 'granted' | 'denied'): void {
  try { localStorage.setItem(CONSENT_KEY, value); } catch { /* ignore */ }
  if (value === 'granted') loadTags();
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

/** "Cookie settings" link: forget the choice so the banner asks again. Reloads so loaded tags go away. */
export function resetAdConsent(): void {
  try { localStorage.removeItem(CONSENT_KEY); } catch { /* ignore */ }
  window.location.reload();
}

export const onAdConsentChange = (fn: () => void) => {
  window.addEventListener(CONSENT_EVENT, fn);
  return () => window.removeEventListener(CONSENT_EVENT, fn);
};

let loaded = false;
const tagsOn = () => isBrowser() && loaded;

function addScript(src: string) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

/** Load the tags. Safe to call repeatedly; does nothing without consent or IDs. */
export function loadTags(): void {
  if (!isBrowser() || loaded || !TAGS_CONFIGURED || getAdConsent() !== 'granted') return;
  loaded = true;

  if (META_PIXEL_ID && !window.fbq) {
    // Meta's standard base code, unminified.
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args); else fbq.queue.push(args);
    } as Fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    window.fbq = fbq;
    window._fbq = fbq;
    addScript('https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', META_PIXEL_ID);
  }

  if (GA_MEASUREMENT_ID && !window.gtag) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {
      // GA expects the arguments object itself, not an array.
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
    window.gtag('js', new Date());
    // Page views are sent by trackPageView on every route change.
    window.gtag('config', GA_MEASUREMENT_ID, { send_page_view: false });
    addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`);
  }
}

export function trackPageView(path: string): void {
  if (!tagsOn()) return;
  window.fbq?.('track', 'PageView');
  window.gtag?.('event', 'page_view', { page_path: path, page_location: window.location.href, page_title: document.title });
}

type Params = Record<string, string | number | boolean | string[] | undefined>;

// Meta standard event → GA4 recommended event.
const GA_NAME = {
  ViewContent: 'view_item',
  AddToCart: 'add_to_cart',
  InitiateCheckout: 'begin_checkout',
  Purchase: 'purchase',
  CompleteRegistration: 'sign_up',
  Lead: 'generate_lead',
} as const;
export type AdEvent = keyof typeof GA_NAME;

/**
 * Send a conversion event to both tags. `eventId` (an order id, say) lets Meta drop duplicates
 * if the same event is ever also sent from the server.
 */
export function trackAdEvent(name: AdEvent, params: Params = {}, eventId?: string): void {
  if (!tagsOn()) return;
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
  window.fbq?.('track', name, clean, eventId ? { eventID: eventId } : undefined);
  const ga: Params = { ...clean };
  if (name === 'Purchase' && eventId) ga.transaction_id = eventId;
  if (name === 'CompleteRegistration' && clean.method) ga.method = clean.method;
  window.gtag?.('event', GA_NAME[name], ga);
}

// The checkout leaves the site for Paystack, so the order value is kept here until the
// payment is confirmed on /payment/verify.
const PENDING_PURCHASE_KEY = 'gbm_pending_purchase';

export function rememberPendingPurchase(orderId: string, value: number): void {
  try { sessionStorage.setItem(PENDING_PURCHASE_KEY, JSON.stringify({ orderId, value })); } catch { /* ignore */ }
}

export function takePendingPurchase(): { orderId: string; value: number } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_PURCHASE_KEY);
    sessionStorage.removeItem(PENDING_PURCHASE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
