import { redactUrl } from '../utils/redact';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import Redis from 'ioredis';
import { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';
import prisma from '../config/db';

// PM2 runs this API in cluster mode (`instances: 'max'` in ecosystem.config.js), and
// express-rate-limit's default MemoryStore is per-process — each worker counts
// independently, so the effective limit is `max * cores` unless the counters are
// shared. When REDIS_URL is set, counters move to Redis and hold their documented
// value across the whole cluster. Without it, limiting still works, just scoped
// per-worker as before — this is additive, not a behavior change by default.
let redisClient: Redis | null = null;
if (process.env.REDIS_URL) {
  redisClient = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true });
  redisClient.on('error', (err) => logger.error('Redis rate-limit store error', { error: err.message }));
  redisClient.connect().catch((err) => logger.error('Redis rate-limit store failed to connect', { error: err.message }));
}

const sharedStore = (prefix: string) =>
  redisClient
    ? new RedisStore({
        prefix,
        sendCommand: (...args: string[]) => redisClient!.call(...(args as [string, ...string[]])) as Promise<any>,
      })
    : undefined;

// Outside production, every limiter below is a no-op. Local/dev testing (repeated curl
// calls, React strict-mode double-fetching, hot reload) blows through these limits in
// minutes with no attacker involved — the limiters exist to protect the deployed API,
// not to throttle the person building it.
const skipOutsideProduction = () => process.env.NODE_ENV !== 'production';

// A client that keeps retrying after a 429 (a stuck poll loop, a misconfigured
// job, or many users sharing one rate-limit bucket because of a proxy-hop
// mismatch — see `trust proxy` in server.ts) would otherwise get a fresh
// ErrorLog row persisted on every single rejected request, forever. This caps
// that to at most one persisted row per ip+path per window, across all PM2
// workers when Redis is configured, per-process otherwise — the 429 response
// itself is never throttled, only the DB write behind it.
// The only URL prefixes this API actually route-serves (see server.ts). A 429 on
// anything else is a vulnerability scanner walking a wordlist (/.env, /wp-login.php,
// /.git/config, a `../` traversal probe) — traffic every public host gets nonstop.
// It's already auto-rejected by the limiter; persisting an ErrorLog row + running
// the analysis pipeline for each one just floods the admin Error Logs with noise
// nobody acts on. Twin of SERVED_PATH in errorAnalysis.service.ts — keep in sync.
const SERVED_PATH = /^\/(api\/|health|socket\.io|\.well-known\/|$)/i;

const RATE_LIMIT_LOG_THROTTLE_MS = 60_000;
const loggedRecently = new Map<string, number>();
setInterval(() => {
  const cutoff = Date.now() - RATE_LIMIT_LOG_THROTTLE_MS;
  for (const [key, ts] of loggedRecently) {
    if (ts < cutoff) loggedRecently.delete(key);
  }
}, RATE_LIMIT_LOG_THROTTLE_MS).unref();

const shouldPersistRateLimitLog = async (key: string): Promise<boolean> => {
  if (redisClient) {
    const set = await redisClient
      .set(`rl:logged:${key}`, '1', 'PX', RATE_LIMIT_LOG_THROTTLE_MS, 'NX')
      .catch(() => null);
    return set === 'OK';
  }
  const now = Date.now();
  const last = loggedRecently.get(key);
  if (last && now - last < RATE_LIMIT_LOG_THROTTLE_MS) return false;
  loggedRecently.set(key, now);
  return true;
};

// express-rate-limit's `message` option only fires on the default handler. Overriding
// `handler` (required to also persist an ErrorLog) means we own the response too — so
// every limiter below builds its response from the same message it used to pass via
// `message`. This is what makes 429s show up in the admin Error Logs page instead of
// only ever being visible by SSHing into the VPS and grepping the winston log.
const rateLimitHandler = (message: string) => async (req: Request, res: Response) => {
  logger.warn('Rate limit exceeded', { path: req.originalUrl, ip: req.ip });
  try {
    // Auto-block IPs with repeated rate limit violations
    const { trackSuspiciousActivity } = await import('../services/auto-blocker.service');
    const isBlocked = await trackSuspiciousActivity(req.ip || '', 'rate_limit', {
      path: req.originalUrl,
      userAgent: req.headers['user-agent'],
    });

    // Scanner traffic against a path we don't serve: rate-limit it (the 429 below
    // still fires) but don't persist a row or spin up analysis for it.
    const servedPath = SERVED_PATH.test((req.path || req.originalUrl || '').toLowerCase());
    if (servedPath && await shouldPersistRateLimitLog(`${req.ip}:${req.originalUrl}`)) {
      const created = await prisma.errorLog.create({
        data: {
          platform: 'BACKEND',
          source: 'rate-limit',
          message: isBlocked ? `${message} (IP auto-blocked due to repeated violations)` : message,
          url: redactUrl(req.originalUrl),
          method: req.method,
          context: {
            // The IP is kept for abuse investigation; the email someone typed is not (data minimisation).
            ip: req.ip,
            userAgent: req.headers['user-agent'],
            autoBlocked: isBlocked,
          },
        },
      });
      void import('../services/errorAnalysis.service').then((m) => m.analyzeErrorLog(created.id));
    }
  } catch (err) {
    logger.error('Failed to record rate-limit error log', { error: (err as Error).message });
  }
  res.status(429).json({ status: 'error', message });
};

export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:global:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Too many requests. Please try again later.'),
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:auth:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Too many auth attempts. Please try again later.'),
});

/** Upload tickets: per signed-in person (falls back to IP), generous enough for a menu full of photos. */
export const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:upload:'),
  skip: skipOutsideProduction,
  keyGenerator: (req) => (req as unknown as { user?: { userId?: string } }).user?.userId ?? req.ip ?? 'unknown',
  handler: rateLimitHandler('Too many uploads. Please wait a few minutes and try again.'),
});

/**
 * Delivery status changes: a 4-digit delivery PIN has only 9,000 values, so cap failed
 * attempts per rider. Only failed responses count (skipSuccessfulRequests), so normal
 * pickups and deliveries are never throttled.
 */
export const pinAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:pin:'),
  skip: skipOutsideProduction,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => (req as unknown as { user?: { userId?: string } }).user?.userId ?? req.ip ?? 'unknown',
  handler: rateLimitHandler('Too many incorrect delivery PIN attempts. Please wait 15 minutes or contact support.'),
});

export const locationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 360,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:location:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Location update rate limit exceeded.'),
});

// Public, unauthenticated endpoint (mobile registration screens hit it before login) — capped
// tighter than globalLimiter as a courtesy limit on the self-hosted Nominatim/OSRM instances.
export const geocodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:geocode:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Too many address lookups. Please try again later.'),
});

// /api/v1/settings/public is near-static config (delivery fee, radius, etc.) read by
// every unauthenticated visitor — web login/register screens, mobile app boot — often
// several distinct real users behind one shared carrier NAT IP in markets with heavy
// CGNAT (common in Nigeria). Sharing globalLimiter's 100-req/15min bucket with sensitive
// auth/payment routes meant one busy NAT gateway or a slow client could exhaust the
// whole app's quota for every other route too. This endpoint alone gets a far more
// generous, dedicated bucket instead.
export const publicSettingsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:settings-public:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Too many requests. Please try again later.'),
});

// /api/v1/events (analytics ingest) is registered ahead of globalLimiter so batched usage
// events never eat into a user's quota for real requests. Web events arrive through the
// Next.js proxy, so many browsers share one source IP — the primary bucket is therefore
// per install/browser (the client's anonymousId), with a coarse per-IP ceiling behind it
// so rotating anonymousIds can't flood the table. Clients flush every ~15-30s, well under this.
export const eventsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:events:'),
  skip: skipOutsideProduction,
  keyGenerator: (req) => {
    const anon = req.body?.anonymousId;
    return typeof anon === 'string' && anon.length > 0 && anon.length <= 64 ? `anon:${anon}` : `ip:${req.ip}`;
  },
  handler: rateLimitHandler('Too many analytics events. Please slow down.'),
});

export const eventsIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:events-ip:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Too many analytics events. Please slow down.'),
});

// Root endpoint `/` limiter — much stricter than globalLimiter since it's commonly
// targeted in reconnaissance scans and DDoS attacks. Real traffic (browsers, API clients)
// rarely hit this directly; most go to /api/v1/* routes instead.
export const rootLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedStore('rl:root:'),
  skip: skipOutsideProduction,
  handler: rateLimitHandler('Too many requests to root endpoint.'),
});

// IP blacklist middleware — blocks known malicious IPs instantly.
// Populate via environment variable: BLOCKED_IPS=ip1,ip2,ip3 (comma-separated)
const blockedIps = (process.env.BLOCKED_IPS || '')
  .split(',')
  .map(ip => ip.trim())
  .filter(Boolean);

export const ipBlocklistMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (blockedIps.includes(req.ip || '')) {
    logger.warn('Blocked request from blacklisted IP', { ip: req.ip, path: req.originalUrl });
    return res.status(403).json({ status: 'error', message: 'Access denied.' });
  }
  next();
};
