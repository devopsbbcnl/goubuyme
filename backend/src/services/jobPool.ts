// Ordering of the rider job pool (GET /riders/me/available-jobs).
//
// Nearest pickup first, measured rider → vendor. A job that has been waiting for a rider longer
// than the admin threshold (riderPoolWaitBoostMinutes) jumps to the top, longest wait first, so
// far-away jobs are not buried forever. Jobs with no distance (rider or vendor has no position)
// go after the ones with a distance, oldest first. Nothing is hidden.

export interface PoolJob {
  distanceKm: number | null;
  waitingSince: Date;
}

export const isWaitBoosted = (job: PoolJob, now: Date, boostMinutes: number): boolean =>
  boostMinutes > 0 && now.getTime() - job.waitingSince.getTime() >= boostMinutes * 60_000;

export function rankJobPool<T extends PoolJob>(jobs: T[], now: Date, boostMinutes: number): Array<T & { waiting: boolean }> {
  return jobs
    .map((j) => ({ ...j, waiting: isWaitBoosted(j, now, boostMinutes) }))
    .sort((a, b) => {
      if (a.waiting !== b.waiting) return a.waiting ? -1 : 1;
      if (a.waiting) return a.waitingSince.getTime() - b.waitingSince.getTime();
      if (a.distanceKm == null || b.distanceKm == null) {
        if (a.distanceKm != null) return -1;
        if (b.distanceKm != null) return 1;
        return a.waitingSince.getTime() - b.waitingSince.getTime();
      }
      return a.distanceKm - b.distanceKm || a.waitingSince.getTime() - b.waitingSince.getTime();
    });
}

// Lat/lng sent by the app with the request. Both must be present and valid, otherwise ignored.
export function parsePoolPosition(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (lat === undefined || lng === undefined || lat === '' || lng === '') return null;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null;
  return { lat: la, lng: ln };
}
