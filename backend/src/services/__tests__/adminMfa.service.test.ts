import crypto from 'crypto';
// otplib ships ESM-only dependencies Jest cannot load here; a fake verifier keeps the guard logic under test.
jest.mock('otplib', () => ({
  verifySync: ({ token, secret }: { token: string; secret: string }) =>
    token === '123456' && secret === 'GOODSECRET' ? { valid: true, delta: 0 } : { valid: false },
}));
import { encryptSecret } from '../../utils/crypto';
import { mfaRequiredRoles, mfaRequiredFor, signMfaSetupToken, readMfaSetupToken, checkTotp } from '../adminMfa.service';

beforeAll(() => {
  process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
  process.env.MFA_ENCRYPTION_KEY ??= crypto.randomBytes(32).toString('hex');
});

describe('mfaRequiredRoles', () => {
  it('defaults to the three admin roles', () => {
    expect([...mfaRequiredRoles(undefined)].sort()).toEqual(['OPERATIONS_ADMIN', 'SUPER_ADMIN', 'SUPPORT_ADMIN']);
  });
  it('adds listed roles, ignores unknown ones, and never drops the admin roles', () => {
    const roles = mfaRequiredRoles('social_media, NOPE');
    expect(roles.has('SOCIAL_MEDIA' as never)).toBe(true);
    expect(roles.has('SUPER_ADMIN' as never)).toBe(true);
    expect(roles.size).toBe(4);
  });
  it('does not apply to customers, vendors or riders by default', () => {
    expect(mfaRequiredFor('CUSTOMER')).toBe(false);
    expect(mfaRequiredFor('VENDOR')).toBe(false);
    expect(mfaRequiredFor('SUPER_ADMIN')).toBe(true);
  });
});

describe('setup token', () => {
  it('round-trips the user id', () => {
    expect(readMfaSetupToken(signMfaSetupToken('u1'))).toBe('u1');
  });
  it('rejects tampered tokens and other JWTs', () => {
    expect(readMfaSetupToken(signMfaSetupToken('u1') + 'x')).toBeNull();
    expect(readMfaSetupToken('not.a.jwt')).toBeNull();
  });
});

describe('checkTotp', () => {
  it('accepts a current code once, then refuses the replay', () => {
    const enc = encryptSecret('GOODSECRET');
    const code = '123456';
    expect(checkTotp('replay-user', enc, code)).toBe(true);
    expect(checkTotp('replay-user', enc, code)).toBe(false);
  });
  it('rejects wrong and malformed codes', () => {
    const enc = encryptSecret('GOODSECRET');
    expect(checkTotp('u2', enc, '000000')).toBe(false);
    expect(checkTotp('u2', enc, '12345')).toBe(false);
    expect(checkTotp('u2', enc, 'abcdef')).toBe(false);
  });
});
