import { isWaitBoosted, parsePoolPosition, rankJobPool } from '../jobPool';

const now = new Date('2026-12-04T12:00:00Z');
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const job = (id: string, distanceKm: number | null, waitedMin: number) => ({ id, distanceKm, waitingSince: minsAgo(waitedMin) });
const ids = (list: Array<{ id: string }>) => list.map((j) => j.id);

describe('rankJobPool', () => {
  it('puts the nearest pickup first', () => {
    const out = rankJobPool([job('far', 6, 1), job('near', 0.8, 2), job('mid', 3, 0)], now, 8);
    expect(ids(out)).toEqual(['near', 'mid', 'far']);
    expect(out.every((j) => !j.waiting)).toBe(true);
  });

  it('moves jobs waiting past the threshold to the top, longest wait first', () => {
    const out = rankJobPool([job('near', 1, 2), job('far-old', 9, 8), job('far-older', 12, 15)], now, 8);
    expect(ids(out)).toEqual(['far-older', 'far-old', 'near']);
    expect(out.map((j) => j.waiting)).toEqual([true, true, false]);
  });

  it('breaks distance ties by longest wait', () => {
    expect(ids(rankJobPool([job('a', 2, 1), job('b', 2, 5)], now, 8))).toEqual(['b', 'a']);
  });

  it('lists jobs with no distance after the ones with a distance, oldest first', () => {
    const out = rankJobPool([job('unknown-new', null, 1), job('far', 7, 0), job('unknown-old', null, 4)], now, 8);
    expect(ids(out)).toEqual(['far', 'unknown-old', 'unknown-new']);
  });

  it('is oldest first when the rider has no position at all', () => {
    const out = rankJobPool([job('a', null, 1), job('b', null, 6), job('c', null, 3)], now, 8);
    expect(ids(out)).toEqual(['b', 'c', 'a']);
  });

  it('never hides a job', () => {
    expect(rankJobPool([job('a', 400, 0), job('b', null, 0)], now, 8)).toHaveLength(2);
  });

  it('turns the boost off at 0 minutes', () => {
    expect(isWaitBoosted(job('x', 1, 600), now, 0)).toBe(false);
    expect(isWaitBoosted(job('x', 1, 8), now, 8)).toBe(true);
    expect(isWaitBoosted(job('x', 1, 7.9), now, 8)).toBe(false);
  });
});

describe('parsePoolPosition', () => {
  it('accepts valid query values', () => {
    expect(parsePoolPosition('6.4541', '3.3947')).toEqual({ lat: 6.4541, lng: 3.3947 });
  });

  it('ignores missing, partial or invalid values', () => {
    expect(parsePoolPosition(undefined, undefined)).toBeNull();
    expect(parsePoolPosition('6.45', undefined)).toBeNull();
    expect(parsePoolPosition('', '3.39')).toBeNull();
    expect(parsePoolPosition('abc', '3.39')).toBeNull();
    expect(parsePoolPosition('91', '3.39')).toBeNull();
    expect(parsePoolPosition('6.45', '181')).toBeNull();
  });
});
