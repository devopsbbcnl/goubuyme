// Which browser push subscriptions we accept and send to.
//
// The browser hands the website an endpoint (an address at its push service) and two keys, and the website
// sends them to us. Nothing stops a person from sending anything else, and the backend later POSTs to that
// endpoint, so it must be a real push service over https, never an internal address
// (an "http://[::1]:80/..." subscription once reached production). The keys must also be the right size,
// or web-push throws for every message.

// The push services browsers use: Chrome/Edge (FCM), Firefox (Mozilla), Edge legacy (WNS), Safari (Apple).
const PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
];

const base64UrlBytes = (value: string): number | null => {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  return Buffer.from(value.replace(/=+$/, ''), 'base64url').length;
};

export interface PushSubscriptionInput {
  endpoint?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown } | null;
}

/** Why a subscription can't be used, or null when it can. */
export function pushSubscriptionProblem(input: PushSubscriptionInput): string | null {
  const { endpoint, keys } = input;
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return 'endpoint is required.';
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return 'endpoint is not a valid address.';
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    return 'endpoint must be a browser push service address.';
  }
  const host = url.hostname.toLowerCase();
  if (!PUSH_HOST_SUFFIXES.some(s => host === s || host.endsWith(`.${s}`))) {
    return 'endpoint must be a browser push service address.';
  }
  // p256dh is an uncompressed P-256 public key (65 bytes); auth is a 16-byte secret.
  if (typeof keys?.p256dh !== 'string' || base64UrlBytes(keys.p256dh) !== 65) return 'keys.p256dh is not a valid key.';
  if (typeof keys?.auth !== 'string' || base64UrlBytes(keys.auth) !== 16) return 'keys.auth is not a valid key.';
  return null;
}
