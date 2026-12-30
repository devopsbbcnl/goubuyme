import 'dotenv/config';

const REQUIRED_ENV = [
  'DATABASE_URL',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'PAYSTACK_SECRET_KEY',
  'CLIENT_URL',
  'ADMIN_URL',
  'RESEND_API_KEY',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];

for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`[startup] Missing required env var: ${key}`);
    process.exit(1);
  }
}

import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import prisma, { connectDB } from './config/db';
import { setIO } from './config/socket';
import { attachRedisAdapter } from './config/socketAdapter';
import { setupSockets } from './sockets';
import { startPayoutReconciler } from './jobs/payoutJob';
import { startStoreHoursJob } from './jobs/storeHoursJob';
import { startStaleOrderJob } from './jobs/staleOrderJob';
import { startEscalationJob } from './jobs/escalationJob';
import { startTicketSlaJob } from './jobs/ticketSlaJob';
import { startCampaignJobs } from './jobs/campaignJob';
import { startTaskJobs } from './jobs/taskJob';
import { startProspectingJobs } from './jobs/prospectingJob';
import { startAnalyticsRetentionJob } from './jobs/analyticsRetentionJob';
import { startDataRetentionJob } from './jobs/dataRetentionJob';
import { startStorageSweepJob } from './jobs/storageSweepJob';
import { startOpsBriefingJob } from './jobs/opsBriefingJob';
import { startDispatchWatcherJob } from './jobs/dispatchWatcherJob';
import { startTicketTriagerJob } from './jobs/ticketTriagerJob';
import { startOrderAlertJob } from './jobs/orderAlertJob';
import { startSmoisJobs } from "./jobs/smoisJob";
import { startPwmJobs } from "./jobs/pwmJob";
import { startDataEventsJob } from './jobs/dataEventsJob';
import { startForecastJob } from './jobs/forecastJob';
import { errorHandler } from './middleware/error.middleware';
import { globalLimiter, publicSettingsLimiter } from './middleware/rateLimiter.middleware';
import { maintenanceGuard } from './middleware/maintenance.middleware';
import { trustedClientIp } from './middleware/clientIp';
import { rootLimiter, ipBlocklistMiddleware } from './middleware/rateLimiter.middleware';
import helpRoutes from './routes/help.routes';
import adminHelpRoutes from './routes/adminHelp.routes';
import authRoutes from './routes/auth.routes';
import vendorRoutes from './routes/vendor.routes';
import customerRoutes from './routes/customer.routes';
import orderRoutes from './routes/order.routes';
import paymentRoutes from './routes/payment.routes';
import notificationRoutes from './routes/notification.routes';
import riderRoutes from './routes/rider.routes';
import companyRoutes from './routes/company.routes';
import adminRoutes from './routes/admin.routes';
import adminVendorManageRoutes from './routes/adminVendorManage.routes';
import crmRoutes from './routes/crm.routes';
import dataIntelRoutes from './routes/dataIntel.routes';
import marketRoutes from './routes/market.routes';
import forecastRoutes from './routes/forecast.routes';
import smoisRoutes from "./routes/smois.routes";
import pwmRoutes from "./routes/pwm.routes";
import myHrRoutes from "./routes/myhr.routes";
import pwmPublicRoutes from "./routes/pwmPublic.routes";
import smoisWebhookRoutes from "./routes/smoisWebhook.routes";
import marketingRoutes from './routes/marketing.routes';
import leadRoutes from './routes/lead.routes';
import offerRoutes from './routes/offer.routes';
import uploadRoutes from './routes/upload.routes';
import supportRoutes from './routes/support.routes';
import messageRoutes from './routes/message.routes';
import geocodeRoutes from './routes/geocode.routes';
import tourRoutes from './routes/tour.routes';
import appVersionRoutes from './routes/appVersion.routes';
import errorLogRoutes from './routes/errorLog.routes';
import appEventRoutes from './routes/appEvent.routes';
import logger from './utils/logger';

const app = express();
const httpServer = http.createServer(app);

// This API is served through Cloudflare in front of nginx on the VPS, so the
// real chain is client -> Cloudflare -> nginx -> Node (2 proxy hops), each of
// which appends to X-Forwarded-For. Without `trust proxy`, express-rate-limit
// refuses to key off that header (rightly — trusting it blindly would let a
// client spoof their own IP and dodge every limit) and throws instead of
// limiting. `2` means "trust the two hops closest to Node" so `req.ip`
// resolves to the real client IP instead of Cloudflare's edge address —
// getting this wrong previously bucketed every visitor behind the same
// Cloudflare IP into one shared rate-limit quota.
app.set('trust proxy', 2);

const allowedOrigins = [
  ...(process.env.CLIENT_URL ?? '').split(','),
  ...(process.env.ADMIN_URL ?? '').split(','),
  'http://localhost:3000',
  'http://localhost:3001',
].map(s => s.trim()).filter(Boolean);

// React Native's WebSocket (Android/OkHttp) DOES send an Origin header — set to
// the socket server's own URL, e.g. https://api.gobuyme.shop. That tripped the
// old allowlist and returned "400 Bad Request" on the WS upgrade ("Expected 101").
// These are the app's own origin(s), not a cross-site browser request we need to
// guard against — Socket.IO auth here is a token in the connection payload, not a
// cookie, so CORS adds no protection for native clients. Allow them explicitly.
// Configurable via SOCKET_ALLOWED_ORIGINS (comma-separated); falls back to the
// public API/website origins.
const socketAllowedOrigins = [
  ...allowedOrigins,
  ...(process.env.SOCKET_ALLOWED_ORIGINS ?? 'https://api.gobuyme.shop,https://gobuyme.shop')
    .split(',').map(s => s.trim()).filter(Boolean),
];

const socketOriginCheck = (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
  // No Origin (e.g. server-side clients) or an allowed origin passes.
  if (!origin || socketAllowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error('Not allowed by CORS'));
};

const io = new Server(httpServer, {
  cors: { origin: socketOriginCheck, methods: ['GET', 'POST'] },
});
setIO(io);

// Required for PM2 cluster mode: fan out broadcasts across all workers via Redis.
// No-op (with a warning) when REDIS_URL is unset, e.g. single-instance dev.
attachRedisAdapter(io);

// First, so the blocklist, logs and every limiter see the visitor's IP, not the website server's.
app.use(trustedClientIp);
app.use(helmet());
app.use(cors({ origin: allowedOrigins }));
app.use(ipBlocklistMiddleware);
// Keep the raw bytes: platform webhooks are signed over the exact body.
app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));

if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  // nginx's access log is the other copy of this data, but it rotates on its own
  // schedule and isn't always kept long enough (or readable without VPS access) to
  // trace an intermittent caller after the fact. This app-level log rides winston's
  // existing 30-day DailyRotateFile so `grep auth/login logs/combined-*.log` always
  // has remote IP + User-Agent to point at, whether the caller is a real client, a
  // manually-run script, or something unexpected.
  morgan.token('remote-addr', (req: express.Request) => req.ip);
  app.use(
    morgan(
      ':remote-addr :method :url :status :response-time ms - ":user-agent"',
      { stream: { write: (line: string) => logger.info(line.trim(), { source: 'http' }) } },
    ),
  );
}
// Registered ahead of globalLimiter with its own generous, dedicated limiter (see
// rateLimiter.middleware.ts) instead of sharing the 100-req/15min bucket meant for
// auth/payment routes — this is near-static public config hit by every unauthenticated
// visitor (web login/register, mobile boot), often several real users behind one
// shared carrier NAT IP. Cache-Control lets browsers/CDN skip re-fetching entirely.
app.get('/', rootLimiter, (_req, res) => {
  res.json({ status: 'ok', service: 'GoBuyMe API' });
});

app.get('/api/v1/settings/public', publicSettingsLimiter, async (_req, res) => {
  try {
    const settings = await (await import('./services/settings.service')).getPlatformSettings();
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({
      success: true,
      data: {
        deliveryBaseFee: settings.deliveryBaseFee,
        deliveryPerKmRate: settings.deliveryPerKmRate,
        deliveryMaxFee: settings.deliveryMaxFee,
        maxDeliveryRadiusKm: settings.maxDeliveryRadiusKm,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to fetch settings' });
  }
});

// Analytics ingest has its own limiters (see eventsLimiter) and must not share the
// global bucket — a chatty screen-view stream would otherwise 429 the user's real calls.
app.use('/api/v1/events', appEventRoutes);

// The mobile app's version gate: public, and ahead of the maintenance guard so a
// phone can still learn it must update while the platform is in maintenance.
app.use('/api/v1/app-version', publicSettingsLimiter, appVersionRoutes);

app.use(globalLimiter);
app.use(maintenanceGuard);

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/marketing', marketingRoutes);
app.use('/api/v1/leads', leadRoutes);
app.use('/api/v1/vendors', vendorRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1', customerRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/riders', riderRoutes);
app.use('/api/v1/company', companyRoutes);
app.use('/api/v1/admin/crm', crmRoutes);
app.use('/api/v1/admin/data', dataIntelRoutes);
app.use('/api/v1/admin/market', marketRoutes);
app.use('/api/v1/admin/forecasts', forecastRoutes);
app.use('/api/v1/admin/help', adminHelpRoutes);
app.use('/api/v1/webhooks/smois', smoisWebhookRoutes);
app.use('/api/v1/admin/smois', smoisRoutes);
app.use('/api/v1/admin/pwm', pwmRoutes);
app.use('/api/v1/my-hr', myHrRoutes);
app.use('/api/v1/pwm-public', pwmPublicRoutes);
app.use('/api/v1/admin/vendors/:vendorId/manage', adminVendorManageRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/offers', offerRoutes);
app.use('/api/v1/uploads', uploadRoutes);
app.use('/api/v1/support', supportRoutes);
app.use('/api/v1/messages', messageRoutes);
app.use('/api/v1/geocode', geocodeRoutes);
app.use('/api/v1/tours', tourRoutes);
app.use('/api/v1/help', helpRoutes);
app.use('/api/v1/errors', errorLogRoutes);

app.get('/health', cors({ origin: '*' }), async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ status: 'ok', db: 'ok', timestamp: new Date().toISOString() });
  } catch (error) {
    logger.error('Health check DB probe failed', { error: (error as Error).message });
    return res.status(503).json({ status: 'error', db: 'down', timestamp: new Date().toISOString() });
  }
});

// 404 handler with scanner detection
app.use(async (req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Track scanner activity (hitting non-existent endpoints)
  const { trackSuspiciousActivity } = await import('./services/auto-blocker.service');
  await trackSuspiciousActivity(req.ip || '', 'scanner', {
    path: req.path,
    method: req.method,
    userAgent: req.headers['user-agent'],
  });

  res.status(404).json({ status: 'error', message: 'Not found.' });
});

app.use(errorHandler);

setupSockets(io);

const PORT = Number(process.env.PORT) || 5000;

// PM2 cluster mode (ecosystem.config.js) runs one process per CPU core, and each would start
// every scheduled job — e.g. the payout batch would send each Paystack transfer once per worker.
// Only the first worker runs jobs; the rest just serve requests. Outside PM2 this is unset → runs.
const runsScheduledJobs = (process.env.NODE_APP_INSTANCE ?? '0') === '0';

const start = async () => {
  await connectDB();
  if (runsScheduledJobs) {
    startPayoutReconciler();
    startStoreHoursJob();
    startStaleOrderJob();
    startEscalationJob();
    startTicketSlaJob();
    startCampaignJobs();
    startTaskJobs();
    startProspectingJobs();
    startAnalyticsRetentionJob();
    startDataRetentionJob();
    startStorageSweepJob();
    startOpsBriefingJob();
    startDispatchWatcherJob();
    startTicketTriagerJob();
    startOrderAlertJob();
    startSmoisJobs();
    startPwmJobs();
    startDataEventsJob();
    startForecastJob();
  } else {
    logger.info(`Worker ${process.env.NODE_APP_INSTANCE}: scheduled jobs run on worker 0 only`);
  }
  httpServer.listen(PORT, '0.0.0.0', () => logger.info(`GoBuyMe API running on port ${PORT}`));
};

start();
