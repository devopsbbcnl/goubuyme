import { createHash, timingSafeEqual } from 'crypto';
import { isIP } from 'net';
import { Request, Response, NextFunction } from 'express';

// The website and admin call this API from their own servers, so without help every one of their
// visitors has the same IP (and shares one rate-limit allowance). They send the visitor's IP in
// `x-client-ip`, believed only when `x-proxy-secret` matches PROXY_SHARED_SECRET.
const digest = (value: string) => createHash('sha256').update(value).digest();

export const trustedClientIp = (req: Request, _res: Response, next: NextFunction) => {
  const secret = process.env.PROXY_SHARED_SECRET;
  const sent = req.headers['x-proxy-secret'];
  const ip = req.headers['x-client-ip'];
  if (secret && typeof sent === 'string' && typeof ip === 'string' && isIP(ip) && timingSafeEqual(digest(sent), digest(secret))) {
    Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  }
  delete req.headers['x-proxy-secret'];
  next();
};
