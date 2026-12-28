import express from 'express';
import http from 'http';
import { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';

jest.mock('../../config/db', () => ({ __esModule: true, default: { errorLog: { create: jest.fn().mockResolvedValue({ id: '1' }) } } }));
jest.mock('../../services/auto-blocker.service', () => ({ trackSuspiciousActivity: jest.fn().mockResolvedValue(false) }));
jest.mock('../../services/errorAnalysis.service', () => ({ analyzeErrorLog: jest.fn() }));
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

process.env.NODE_ENV = 'production';
process.env.JWT_ACCESS_SECRET = 'test-secret';
process.env.PROXY_SHARED_SECRET = 'proxy-secret';
delete process.env.REDIS_URL;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const limits = require('../rateLimiter.middleware') as typeof import('../rateLimiter.middleware');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { trustedClientIp } = require('../clientIp') as typeof import('../clientIp');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { trackSuspiciousActivity } = require('../../services/auto-blocker.service');

let base: string;
let server: http.Server;

beforeAll((done) => {
  const app = express();
  app.use(trustedClientIp, express.json());
  app.get('/api/ip', (req, res) => { res.json({ ip: req.ip }); });
  app.get('/api/data', limits.globalLimiter, (_req, res) => { res.json({}); });
  app.post('/api/login', ...limits.credentialLimiters, (req, res) => { res.status(req.body.ok ? 200 : 401).json({}); });
  server = app.listen(0, () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; done(); });
});
afterAll((done) => { server.close(done); });

const from = (ip: string) => ({ 'x-client-ip': ip, 'x-proxy-secret': 'proxy-secret' });
const bearer = (userId: string, secret = 'test-secret') => ({ Authorization: `Bearer ${jwt.sign({ userId }, secret)}` });
const get = (headers: Record<string, string>) => fetch(`${base}/api/data`, { headers });
const login = (ip: string, email: string, ok: boolean) =>
  fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...from(ip) }, body: JSON.stringify({ email, ok }) });
const times = async (n: number, call: () => Promise<Response>) => {
  let last!: Response;
  for (let i = 0; i < n; i++) last = await call();
  return last.status;
};

it('believes a forwarded IP only with the right secret', async () => {
  const ipFor = async (headers: Record<string, string>) => (await (await fetch(`${base}/api/ip`, { headers })).json() as { ip: string }).ip;
  expect(await ipFor(from('203.0.113.7'))).toBe('203.0.113.7');
  expect(await ipFor({ 'x-client-ip': '203.0.113.7', 'x-proxy-secret': 'wrong' })).not.toBe('203.0.113.7');
  expect(await ipFor({ 'x-client-ip': '203.0.113.7' })).not.toBe('203.0.113.7');
});

it('gives each signed-in user an allowance apart from others on the same IP, without listing the IP', async () => {
  const one = { ...from('198.51.100.1'), ...bearer('rider-1') };
  expect(await times(limits.GLOBAL_MAX_SIGNED_IN, () => get(one))).toBe(200);
  expect((await get(one)).status).toBe(429);
  expect((await get({ ...from('198.51.100.1'), ...bearer('rider-2') })).status).toBe(200);
  expect(trackSuspiciousActivity).not.toHaveBeenCalled();
});

it('counts a forged token as a guest', async () => {
  const forged = () => get({ ...from('198.51.100.2'), ...bearer('anyone', 'not-the-secret') });
  expect(await times(limits.GLOBAL_MAX_GUEST, forged)).toBe(200);
  expect((await forged()).status).toBe(429);
});

it('never throttles successful sign-ins, and throttles failures per account', async () => {
  expect(await times(limits.AUTH_MAX_PER_ACCOUNT * 2, () => login('198.51.100.3', 'a@x.test', true))).toBe(200);
  expect(await times(limits.AUTH_MAX_PER_ACCOUNT, () => login('198.51.100.3', 'a@x.test', false))).toBe(401);
  expect((await login('198.51.100.3', 'A@X.test', false)).status).toBe(429);
  expect((await login('198.51.100.3', 'b@x.test', false)).status).toBe(401);
  expect(trackSuspiciousActivity).toHaveBeenCalled();
});
