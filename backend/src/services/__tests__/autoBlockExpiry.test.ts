jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));

import { AUTO_BLOCK_HOURS, isAutoBlockExpired } from '../ip-blocker.service';

const now = new Date('2026-01-02T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

it('expires only automatic blocks, after the set hours', () => {
  expect(isAutoBlockExpired({ isAuto: true, blockedAt: hoursAgo(AUTO_BLOCK_HOURS + 1) }, now)).toBe(true);
  expect(isAutoBlockExpired({ isAuto: true, blockedAt: hoursAgo(1) }, now)).toBe(false);
  expect(isAutoBlockExpired({ isAuto: false, blockedAt: hoursAgo(1000) }, now)).toBe(false);
});
