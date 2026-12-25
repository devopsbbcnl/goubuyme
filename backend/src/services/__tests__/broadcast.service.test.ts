const db = {
  user: { count: jest.fn(), findMany: jest.fn() },
  broadcast: { findFirst: jest.fn(), create: jest.fn() },
  notification: { createMany: jest.fn() },
  auditLog: { create: jest.fn() },
};
jest.mock('../../config/db', () => ({ __esModule: true, default: db }));
const mockSendPushToMany = jest.fn();
jest.mock('../notification.service', () => ({ sendPushToMany: (...a: unknown[]) => mockSendPushToMany(...a) }));
jest.mock('../webPush.service', () => ({ sendWebPush: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../utils/recordError', () => ({ recordError: jest.fn() }));
const mockSendEmailBatch = jest.fn();
jest.mock('../email.service', () => ({ emailLayout: (c: string) => c, sendEmailBatch: (...a: unknown[]) => mockSendEmailBatch(...a) }));
process.env.JWT_ACCESS_SECRET = 'test-secret';

import { audienceWhere, audienceNotificationRole, send, BroadcastError, broadcastEmailHtml, fillMergeFields, formatEmailText, emailImageProblem } from '../broadcast.service';

const input = { title: 'Heads up', body: 'We are down tonight', audience: 'VENDORS' as const };

beforeEach(() => {
  jest.clearAllMocks();
  db.broadcast.findFirst.mockResolvedValue(null);
  db.auditLog.create.mockResolvedValue({});
  db.notification.createMany.mockResolvedValue({ count: 0 });
  mockSendEmailBatch.mockResolvedValue({ sent: 0, failed: 0 });
});

describe('audienceWhere', () => {
  it('only ever addresses active, undeleted customers, vendors, riders and logistics companies', () => {
    expect(audienceWhere('ALL')).toEqual({ role: { in: ['CUSTOMER', 'VENDOR', 'RIDER', 'LOGISTICS_COMPANY'] }, isActive: true, deletedAt: null });
  });

  it('never includes admin roles', () => {
    for (const a of ['ALL', 'CUSTOMERS', 'VENDORS', 'RIDERS', 'LOGISTICS_COMPANIES'] as const) {
      expect(JSON.stringify(audienceWhere(a)).includes('_ADMIN')).toBe(false);
    }
  });

  it('narrows to one role', () => {
    expect((audienceWhere('CUSTOMERS').role as { in: string[] }).in).toEqual(['CUSTOMER']);
  });

  it('reaches riders by primary role or by holding a rider profile (multi-role accounts)', () => {
    const w = audienceWhere('RIDERS');
    expect(w.OR).toEqual([
      { role: { in: ['RIDER'] } },
      { role: { in: ['CUSTOMER', 'VENDOR'] }, rider: { isNot: null } },
    ]);
    expect(w).toMatchObject({ isActive: true, deletedAt: null });
  });

  it('reaches vendors by primary role or by owning a main business (multi-role accounts)', () => {
    expect(audienceWhere('VENDORS').OR).toEqual([
      { role: { in: ['VENDOR'] } },
      { role: { in: ['CUSTOMER', 'RIDER'] }, vendors: { some: { parentVendorId: null } } },
    ]);
  });

  it('tags in-app broadcasts with the audience experience, or none for everyone', () => {
    expect(audienceNotificationRole('VENDORS')).toBe('VENDOR');
    expect(audienceNotificationRole('RIDERS')).toBe('RIDER');
    expect(audienceNotificationRole('CUSTOMERS')).toBe('CUSTOMER');
    expect(audienceNotificationRole('ALL')).toBeNull();
    expect(audienceNotificationRole('USER')).toBeNull();
  });

  it('narrows to logistics companies', () => {
    expect((audienceWhere('LOGISTICS_COMPANIES').role as { in: string[] }).in).toEqual(['LOGISTICS_COMPANY']);
  });

  it('narrows a single-user message to that one active account', () => {
    expect(audienceWhere('USER', 'u1')).toEqual({
      role: { in: ['CUSTOMER', 'VENDOR', 'RIDER', 'LOGISTICS_COMPANY'] }, isActive: true, deletedAt: null, id: 'u1',
    });
  });

  it('matches nobody when a single-user message has no target', () => {
    expect(audienceWhere('USER')).toMatchObject({ id: '' });
  });
});

describe('send', () => {
  it('rejects the same message to the same audience sent moments ago', async () => {
    db.broadcast.findFirst.mockResolvedValue({ id: 'b0' });
    await expect(send('admin1', input)).rejects.toMatchObject({ status: 409 });
    expect(db.broadcast.create).not.toHaveBeenCalled();
  });

  it('refuses an audience with nobody in it', async () => {
    db.user.count.mockResolvedValue(0);
    await expect(send('admin1', input)).rejects.toBeInstanceOf(BroadcastError);
    expect(db.broadcast.create).not.toHaveBeenCalled();
  });

  it('records the broadcast and delivers a notification and push to each recipient', async () => {
    db.user.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    db.broadcast.create.mockResolvedValue({ id: 'b1' });
    db.user.findMany.mockResolvedValue([
      { id: 'u1', pushToken: 'ExponentPushToken[a]', pushSubscriptions: [] },
      { id: 'u2', pushToken: null, pushSubscriptions: [] },
    ]);

    const b = await send('admin1', input);
    await new Promise(r => setImmediate(r)); // delivery runs after the record is written

    expect(b.id).toBe('b1');
    expect(db.broadcast.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ authorId: 'admin1', audience: 'VENDORS', recipientCount: 2, pushCount: 1 }),
    });
    expect(db.notification.createMany).toHaveBeenCalledTimes(1);
    expect(db.notification.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(mockSendPushToMany).toHaveBeenCalledWith(['ExponentPushToken[a]'], expect.objectContaining({ type: 'broadcast' }));
  });

  describe('by email', () => {
    const email = { ...input, sendEmail: true, emailType: 'SERVICE' as const };

    it('needs a channel', async () => {
      await expect(send('admin1', { ...input, sendInApp: false })).rejects.toThrow('Choose at least one way to send');
    });

    it('needs to know if the email is a service notice or a promotion', async () => {
      await expect(send('admin1', { ...input, sendEmail: true })).rejects.toThrow('service notice or a promotion');
      expect(db.broadcast.create).not.toHaveBeenCalled();
    });

    it('records the email and sends it in batches, without touching notifications when in-app is off', async () => {
      db.user.count.mockResolvedValueOnce(2).mockResolvedValueOnce(0).mockResolvedValueOnce(1);
      db.broadcast.create.mockResolvedValue({ id: 'b3' });
      db.user.findMany.mockResolvedValue([
        { id: 'u1', name: 'Ada Obi', email: 'ada@x.com' },
        { id: 'u2', name: 'Chi', email: 'chi@x.com' },
      ]);
      mockSendEmailBatch.mockResolvedValue({ sent: 2, failed: 0 });

      await send('admin1', { ...email, sendInApp: false });
      await new Promise(r => setImmediate(r));

      expect(db.broadcast.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ sendInApp: false, sendEmail: true, emailType: 'SERVICE', emailCount: 2, pushCount: 0 }),
      });
      expect(mockSendEmailBatch).toHaveBeenCalledTimes(1);
      expect(mockSendEmailBatch.mock.calls[0][0]).toEqual([
        expect.objectContaining({ to: 'ada@x.com', subject: 'Heads up' }),
        expect.objectContaining({ to: 'chi@x.com' }),
      ]);
      expect(db.notification.createMany).not.toHaveBeenCalled();
    });

    it('a promotional email only counts and reaches users who have not opted out', async () => {
      db.user.count.mockResolvedValueOnce(5).mockResolvedValueOnce(0).mockResolvedValueOnce(3);
      db.broadcast.create.mockResolvedValue({ id: 'b4' });
      db.user.findMany.mockResolvedValue([]);

      await send('admin1', { ...email, emailType: 'PROMOTIONAL', sendInApp: false });
      await new Promise(r => setImmediate(r));

      expect(db.broadcast.create).toHaveBeenCalledWith({ data: expect.objectContaining({ recipientCount: 5, emailCount: 3 }) });
      expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ marketingOptIn: true }) }));
    });

    it('refuses an email-only promotion when everyone has opted out', async () => {
      db.user.count.mockResolvedValueOnce(4).mockResolvedValueOnce(0).mockResolvedValueOnce(0);
      await expect(send('admin1', { ...email, emailType: 'PROMOTIONAL', sendInApp: false })).rejects.toThrow('opted out');
      expect(db.broadcast.create).not.toHaveBeenCalled();
    });
  });

  describe('email html', () => {
    const ada = { name: 'Ada Obi', role: 'CUSTOMER' as const };

    it('escapes the message and greets by first name', () => {
      const html = broadcastEmailHtml('<b>Hi</b>', 'a & b', ada, 'SERVICE', 'u1');
      expect(html).toContain('&lt;b&gt;Hi&lt;/b&gt;');
      expect(html).toContain('a &amp; b');
      expect(html).toContain('Hi Ada,');
    });

    it('only a promotion carries an unsubscribe link', () => {
      expect(broadcastEmailHtml('T', 'x', ada, 'SERVICE', 'u1')).not.toContain('unsubscribe');
      expect(broadcastEmailHtml('T', 'x', ada, 'PROMOTIONAL', 'u1')).toContain('/unsubscribe?t=');
    });

    it('does not add its own greeting when the message uses merge fields', () => {
      const html = broadcastEmailHtml('T', 'Dear {{business_name}},', { ...ada, role: 'VENDOR', businessName: 'Mama Put' }, 'SERVICE', 'u1');
      expect(html).toContain('Dear Mama Put,');
      expect(html).not.toContain('Hi Ada,');
    });

    it('makes links clickable and keeps them safe', () => {
      const html = broadcastEmailHtml('T', 'Go to https://gobuyme.shop/vendor/menu now <script>', ada, 'SERVICE', 'u1');
      expect(html).toContain('<a href="https://gobuyme.shop/vendor/menu"');
      expect(html).toContain('&lt;script&gt;');
    });

    it('puts the picture at the top, linked to the site, with the title as alt text', () => {
      const html = broadcastEmailHtml('Merry Christmas', 'x', ada, 'PROMOTIONAL', 'u1', 'https://media.test/promos/a/card.jpg');
      expect(html).toMatch(/<a href="[^"]+"[^>]*><img src="https:\/\/media\.test\/promos\/a\/card\.jpg" alt="Merry Christmas"/);
      expect(html.indexOf('<img')).toBeLessThan(html.indexOf('<h2'));
      expect(broadcastEmailHtml('T', 'x', ada, 'SERVICE', 'u1')).not.toContain('<img');
    });
  });

  describe('email formatting', () => {
    it('turns on bold, italic and named links', () => {
      expect(formatEmailText('**Merry Christmas** to *you*')).toBe('<strong>Merry Christmas</strong> to <em>you</em>');
      expect(formatEmailText('Visit [our site](https://gobuyme.shop).'))
        .toBe('Visit <a href="https://gobuyme.shop" style="color:#FF521B;">our site</a>.');
    });

    it('keeps closing punctuation out of bare links', () => {
      expect(formatEmailText('See https://gobuyme.shop.')).toBe('See <a href="https://gobuyme.shop" style="color:#FF521B;">https://gobuyme.shop</a>.');
    });

    it('never lets tags or non-web links through', () => {
      expect(formatEmailText('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
      expect(formatEmailText('[click](javascript:alert(1))')).not.toContain('<a');
      expect(formatEmailText('[x](https://a.test/"onmouseover="y)')).not.toMatch(/href="[^"]*"onmouseover/);
    });

    it('leaves stray asterisks and asterisks inside links alone', () => {
      expect(formatEmailText('2 * 3 * 4')).toBe('2 * 3 * 4');
      expect(formatEmailText('https://a.test/*x*')).toBe('<a href="https://a.test/*x*" style="color:#FF521B;">https://a.test/*x*</a>');
    });
  });

  describe('email picture', () => {
    const env = { R2_MEDIA_PUBLIC_URL: 'https://media.test' } as NodeJS.ProcessEnv;
    it('accepts only our own JPG/PNG/GIF media files', () => {
      expect(emailImageProblem('https://media.test/promos/a/card.jpg', env)).toBeNull();
      expect(emailImageProblem('https://elsewhere.test/card.jpg', env)).toMatch(/other sites/);
      expect(emailImageProblem('https://media.test/promos/a/card.webp', env)).toMatch(/WebP/);
    });

    it('refuses a picture on a broadcast that is not emailed', async () => {
      await expect(send('admin1', { ...input, emailImageUrl: 'https://media.test/promos/a/card.jpg' })).rejects.toThrow('not selected');
    });
  });

  describe('merge fields', () => {
    const vendor = { name: 'Chidi Okeke', role: 'VENDOR' as const, businessName: 'Chidi Pharmacy' };

    it('fills name, full name and business name', () => {
      expect(fillMergeFields('Dear {{business_name}} ({{ name }} / {{full_name}})', vendor)).toBe('Dear Chidi Pharmacy (Chidi / Chidi Okeke)');
    });

    it('falls back to the person name when there is no business', () => {
      expect(fillMergeFields('{{business_name}}', { name: 'Ada Obi', role: 'CUSTOMER' })).toBe('Ada Obi');
    });

    it('uses the company name for a logistics company', () => {
      expect(fillMergeFields('{{business_name}}', { name: 'Eze', role: 'LOGISTICS_COMPANY', companyName: 'Swift Dispatch' })).toBe('Swift Dispatch');
    });

    it('points a vendor at the menu page and everyone else at login', () => {
      expect(fillMergeFields('{{dashboard_link}}', vendor)).toMatch(/\/vendor\/menu$/);
      expect(fillMergeFields('{{dashboard_link}}', { name: 'A', role: 'RIDER' })).toMatch(/\/login$/);
    });

    it('leaves an unknown field visible so a typo is caught', () => {
      expect(fillMergeFields('{{bussiness_name}}', vendor)).toBe('{{bussiness_name}}');
    });

    it('refuses merge fields when the message also goes in-app', async () => {
      await expect(send('admin1', { title: 'Hello', body: 'Dear {{business_name}}', audience: 'VENDORS' })).rejects.toThrow('emails only');
      expect(db.broadcast.create).not.toHaveBeenCalled();
    });

    it('fills each vendor from their own record when sending', async () => {
      db.user.count.mockResolvedValueOnce(2).mockResolvedValueOnce(0).mockResolvedValueOnce(2);
      db.broadcast.create.mockResolvedValue({ id: 'b5' });
      db.user.findMany.mockResolvedValue([
        { id: 'v1', name: 'Chidi Okeke', email: 'c@x.com', role: 'VENDOR', vendor: { businessName: 'Chidi Pharmacy' }, logisticsCompany: null },
        { id: 'v2', name: 'Ngozi Eze', email: 'n@x.com', role: 'VENDOR', vendor: { businessName: 'Ngozi Bakery' }, logisticsCompany: null },
      ]);
      mockSendEmailBatch.mockResolvedValue({ sent: 2, failed: 0 });

      await send('admin1', {
        title: 'Hello {{business_name}}', body: 'Update your menu', emailBody: 'Dear {{business_name}}, update it: {{dashboard_link}}',
        audience: 'VENDORS', sendInApp: false, sendEmail: true, emailType: 'SERVICE',
      });
      await new Promise(r => setImmediate(r));

      const sent = mockSendEmailBatch.mock.calls[0][0];
      expect(sent[0].subject).toBe('Hello Chidi Pharmacy');
      expect(sent[0].html).toContain('Dear Chidi Pharmacy, update it:');
      expect(sent[1].subject).toBe('Hello Ngozi Bakery');
      expect(sent[1].html).toContain('Dear Ngozi Bakery');
    });
  });

  describe('to one user', () => {
    const one = { title: 'About your order', body: 'We refunded it', audience: 'USER' as const, targetUserId: 'u9' };

    it('needs a target user', async () => {
      await expect(send('admin1', { ...one, targetUserId: undefined })).rejects.toBeInstanceOf(BroadcastError);
      expect(db.broadcast.create).not.toHaveBeenCalled();
    });

    it('says so when the user cannot be messaged', async () => {
      db.user.count.mockResolvedValue(0);
      await expect(send('admin1', one)).rejects.toThrow('That user cannot be messaged');
      expect(db.broadcast.create).not.toHaveBeenCalled();
    });

    it('records the target and notifies only that account', async () => {
      db.user.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
      db.broadcast.create.mockResolvedValue({ id: 'b2' });
      db.user.findMany.mockResolvedValue([{ id: 'u9', pushToken: 'ExponentPushToken[z]', pushSubscriptions: [] }]);

      await send('admin1', one);
      await new Promise(r => setImmediate(r));

      expect(db.broadcast.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ audience: 'USER', targetUserId: 'u9', recipientCount: 1 }),
      });
      expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'u9' }) }));
      expect(db.notification.createMany.mock.calls[0][0].data).toEqual([expect.objectContaining({ userId: 'u9' })]);
    });
  });
});
