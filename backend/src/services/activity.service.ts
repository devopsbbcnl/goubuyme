// Records "last seen" for the inactivity automation. Throttled so a busy user costs one write per window, not one per request.
import prisma from '../config/db';

export const ACTIVITY_THROTTLE_MS = 6 * 60 * 60 * 1000;
const MAX_TRACKED = 50_000;

const recent = new Map<string, number>();

/** Fire-and-forget: never blocks or fails a request. */
export const touchActive = (userId: string, now = new Date()): void => {
  const last = recent.get(userId);
  if (last !== undefined && now.getTime() - last < ACTIVITY_THROTTLE_MS) return;
  if (recent.size >= MAX_TRACKED) recent.clear();
  recent.set(userId, now.getTime());

  // The DB condition also throttles across workers and restarts.
  prisma.user
    .updateMany({
      where: { id: userId, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date(now.getTime() - ACTIVITY_THROTTLE_MS) } }] },
      data: { lastActiveAt: now },
    })
    .catch(() => recent.delete(userId));
};
