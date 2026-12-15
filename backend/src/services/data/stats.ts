/** Small number helpers shared by the data, market and forecast modules. Pure. */

export const round = (n: number | null | undefined, d = 1): number | null =>
  n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d;

/** a ÷ b as a percentage with one decimal, or null when there is nothing to divide by. */
export const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export const median = (xs: number[]): number | null => quantile(xs, 0.5);

/** Linear-interpolated quantile (0–1) of the values, or null for an empty list. */
export function quantile(xs: number[], q: number): number | null {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export const DAY_MS = 864e5;
