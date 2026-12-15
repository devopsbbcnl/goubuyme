/**
 * Sign-up attribution (data intelligence). On the first landing in this browser we remember where
 * the visit came from (utm_source / utm_campaign, ?src=, or the referring site) in a first-party
 * cookie, first touch only. The website proxy forwards it to the backend as `X-Signup-Origin`,
 * which stores it on the account once, at creation. Nothing is asked of the visitor and nothing
 * personal is kept: a short source key and a campaign key.
 */
export const ORIGIN_COOKIE = 'gbm_origin';
const MAX_AGE_DAYS = 30;

const clean = (v: string | null | undefined) =>
  (v ?? '').trim().toLowerCase().replace(/^(www|m|l|lm)\./, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** The value to store for this landing, or null when nothing is known. Pure. */
export function originFromLanding(href: string, referrer: string): string | null {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  const q = url.searchParams;
  let source = clean(q.get('utm_source') ?? q.get('src') ?? q.get('ref'));
  const campaign = clean(q.get('utm_campaign'));
  if (!source && referrer) {
    try {
      const r = new URL(referrer);
      if (r.hostname && r.hostname !== url.hostname) source = clean(r.hostname);
    } catch { /* ignore */ }
  }
  if (!source && !campaign) return null;
  const p = new URLSearchParams();
  if (source) p.set('s', source);
  if (campaign) p.set('c', campaign);
  return p.toString();
}

const PENDING_KEY = 'gbm_origin_pending';
const hasCookie = () => document.cookie.split('; ').some((c) => c.startsWith(`${ORIGIN_COOKIE}=`));

/**
 * Browser only. Knowing which campaign brought a sign-up is advertising measurement, so it follows
 * the cookie notice: the landing is held in this tab's sessionStorage (never sent anywhere) and
 * becomes the cookie only once the visitor accepts; declining removes it. First touch only.
 */
export function captureOrigin(consent: 'granted' | 'denied' | null): void {
  if (typeof document === 'undefined') return;
  if (consent === 'denied') {
    document.cookie = `${ORIGIN_COOKIE}=; Max-Age=0; Path=/`;
    try { sessionStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
    return;
  }
  if (hasCookie()) return;
  let v: string | null = null;
  try {
    v = sessionStorage.getItem(PENDING_KEY) ?? originFromLanding(window.location.href, document.referrer);
    if (v && consent !== 'granted') sessionStorage.setItem(PENDING_KEY, v);
  } catch {
    v = originFromLanding(window.location.href, document.referrer);
  }
  if (!v || consent !== 'granted') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${ORIGIN_COOKIE}=${encodeURIComponent(v)}; Max-Age=${MAX_AGE_DAYS * 86400}; Path=/; SameSite=Lax${secure}`;
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
}

/** Headers for a direct (non-proxy) call to the backend from the browser, e.g. the marketing sign-up form. */
export function signupOriginHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'X-Client': 'web' };
  if (typeof document === 'undefined') return h;
  const c = document.cookie.split('; ').find((x) => x.startsWith(`${ORIGIN_COOKIE}=`));
  if (c) h['X-Signup-Origin'] = decodeURIComponent(c.slice(ORIGIN_COOKIE.length + 1));
  return h;
}
