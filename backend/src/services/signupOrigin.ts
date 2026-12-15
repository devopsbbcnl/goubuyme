/**
 * Where an account was created, recorded once at sign-up (data intelligence phase 2). No questions
 * are asked: the channel comes from the request, the source/campaign from the website's first
 * landing in that browser (utm_source / utm_campaign / src / referring site), which the website
 * proxy forwards as `X-Signup-Origin: s=<source>&c=<campaign>`.
 *
 *   web     → the request carries `X-Client: web` (website proxy and marketing forms)
 *   app     → the mobile app (React Native's HTTP stack: okhttp on Android, CFNetwork/Darwin on iOS)
 *   admin   → created by staff in the admin console
 *   unknown → anything else
 */
import type { Request } from 'express';

export type SignupChannel = 'web' | 'app' | 'admin' | 'unknown';

/** A short lower-case key ("instagram", "google", "black-friday-24"), or null. */
export function cleanKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const k = raw.trim().toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return k.length >= 2 ? k : null;
}

export function parseOriginHeader(raw: unknown): { source: string | null; campaign: string | null } {
  if (typeof raw !== 'string' || raw.length > 300) return { source: null, campaign: null };
  try {
    const p = new URLSearchParams(raw);
    return { source: cleanKey(p.get('s')), campaign: cleanKey(p.get('c')) };
  } catch {
    return { source: null, campaign: null };
  }
}

export function channelOf(headers: Record<string, string | string[] | undefined>): SignupChannel {
  const client = String(headers['x-client'] ?? '').toLowerCase();
  if (client === 'web') return 'web';
  if (client === 'app' || client === 'mobile') return 'app';
  const ua = String(headers['user-agent'] ?? '');
  if (/okhttp|CFNetwork|Darwin\/|Expo|Dalvik/i.test(ua)) return 'app';
  return 'unknown';
}

/** Fields to spread into `user.create({ data })`. */
export function signupOrigin(req: Pick<Request, 'headers'>, override?: SignupChannel) {
  const signupChannel = override ?? channelOf(req.headers);
  const { source, campaign } = signupChannel === 'web' ? parseOriginHeader(req.headers['x-signup-origin']) : { source: null, campaign: null };
  return { signupChannel, signupSource: source, signupCampaign: campaign };
}
