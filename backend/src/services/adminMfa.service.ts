import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { verifySync } from 'otplib';
import { Role } from '@prisma/client';
import { decryptSecret } from '../utils/crypto';

/**
 * Two-factor sign-in for staff accounts.
 *
 * Roles listed in MFA_REQUIRED_ROLES (default: the three admin roles) cannot get a session from a
 * password alone: /auth/login asks for an authenticator code, and an account that has not set one up
 * is sent through enrolment, which also needs a code emailed to the account's address (so a stolen
 * password is not enough to attach the thief's own authenticator).
 */
const DEFAULT_REQUIRED: Role[] = [Role.SUPER_ADMIN, Role.OPERATIONS_ADMIN, Role.SUPPORT_ADMIN];

export function mfaRequiredRoles(env: string | undefined = process.env.MFA_REQUIRED_ROLES): Set<Role> {
  if (!env?.trim()) return new Set(DEFAULT_REQUIRED);
  const valid = new Set(Object.values(Role));
  const roles = env.split(',').map((r) => r.trim().toUpperCase()).filter((r): r is Role => valid.has(r as Role));
  // Never let a typo switch 2FA off for the admin roles: they are always included.
  return new Set([...DEFAULT_REQUIRED, ...roles]);
}

export const mfaRequiredFor = (role: Role | string): boolean => mfaRequiredRoles().has(role as Role);

// ── Enrolment token ──────────────────────────────────────────────────────────
// Short-lived, signed with a key derived from the access secret so it can never be replayed as an
// access token (verifyToken uses the raw secret) and vice versa.
const SETUP_TTL = '15m';
const setupKey = (): Buffer =>
  crypto.createHmac('sha256', process.env.JWT_ACCESS_SECRET as string).update('admin-mfa-setup').digest();

export const signMfaSetupToken = (userId: string): string =>
  jwt.sign({ userId, purpose: 'mfa-setup' }, setupKey(), { expiresIn: SETUP_TTL, algorithm: 'HS256' });

export function readMfaSetupToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, setupKey(), { algorithms: ['HS256'] }) as { userId?: string; purpose?: string };
    return payload.purpose === 'mfa-setup' && payload.userId ? payload.userId : null;
  } catch {
    return null;
  }
}

// ── Code check with replay guard ─────────────────────────────────────────────
// A code is accepted once: the last accepted time step per user is remembered, and a code from that
// step or earlier is refused. In-memory is enough for one backend process; with several, a replay
// would still need the code within its ~90 s window and the password.
const lastAcceptedStep = new Map<string, number>();

export function checkTotp(userId: string, encryptedSecret: string, code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const now = Date.now();
  const result = verifySync({ token: code, secret: decryptSecret(encryptedSecret), epochTolerance: 30 });
  if (!result.valid) return false;
  const step = Math.floor(now / 1000 / 30) + result.delta;
  const last = lastAcceptedStep.get(userId);
  if (last !== undefined && step <= last) return false;
  lastAcceptedStep.set(userId, step);
  return true;
}
