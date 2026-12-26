import { pushSubscriptionProblem } from '../webPushRules';

const b64 = (n: number) => Buffer.alloc(n, 4).toString('base64url');
const keys = { p256dh: b64(65), auth: b64(16) };

describe('pushSubscriptionProblem', () => {
  it('accepts the push services browsers use', () => {
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/abc:def',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
      'https://web.push.apple.com/QGabc',
    ]) expect(pushSubscriptionProblem({ endpoint, keys })).toBeNull();
  });

  it('refuses internal, plain-http and look-alike addresses', () => {
    for (const endpoint of [
      'http://[::1]:80/push/r5',
      'https://127.0.0.1/push',
      'https://169.254.169.254/latest/meta-data',
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com.evil.test/x',
      'https://evilfcm.googleapis.com.attacker.test/x',
      'https://fcm.googleapis.com:8443/x',
      'https://user:pw@fcm.googleapis.com/x',
      'not a url',
    ]) expect(pushSubscriptionProblem({ endpoint, keys })).not.toBeNull();
  });

  it('refuses keys of the wrong size (web-push would throw on every message)', () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    expect(pushSubscriptionProblem({ endpoint, keys: { ...keys, p256dh: b64(64) } })).toMatch(/p256dh/);
    expect(pushSubscriptionProblem({ endpoint, keys: { ...keys, auth: b64(15) } })).toMatch(/auth/);
    expect(pushSubscriptionProblem({ endpoint, keys: { ...keys, p256dh: 'not base64!' } })).toMatch(/p256dh/);
    expect(pushSubscriptionProblem({ endpoint })).toMatch(/p256dh/);
  });
});
