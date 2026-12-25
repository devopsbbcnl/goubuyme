import { calculateDistance } from '@/services/geocoding';

// Same travel rate the backend uses for job and order ETAs (services/distance.service.ts: 5 min per km).
const MINUTES_PER_KM = 5;

type Point = { lat: number; lng: number };

/**
 * Live "distance · time" from a moving rider to where they are heading, e.g. "1.4 km · about 7 min".
 * Straight-line from GPS, so it is an estimate; null until both points are known.
 */
export function liveEtaLabel(from: Point | null | undefined, to: Point | null | undefined): string | null {
  if (!from || !to) return null;
  const km = calculateDistance(from.lat, from.lng, to.lat, to.lng);
  if (km < 0.1) return 'Arriving';
  const dist = km < 10 ? km.toFixed(1) : String(Math.round(km));
  return `${dist} km · about ${Math.max(1, Math.ceil(km * MINUTES_PER_KM))} min`;
}
