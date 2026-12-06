'use client';

import { useEffect, useState } from 'react';

/** The offer an admin has featured (admin → Offers & Codes). null when none is live. */
export interface FeaturedOffer {
  code: string;
  title: string;
  description: string;
  discount: string;
  type: 'percent' | 'flat' | 'free_delivery';
  minOrder: number;
  firstOrderOnly: boolean;
  expiresAt: string | null;
}

let cache: Promise<FeaturedOffer | null> | null = null;

export function fetchFeaturedOffer(): Promise<FeaturedOffer | null> {
  cache ??= fetch('/api/proxy/offers/featured', { credentials: 'omit' })
    .then(r => (r.ok ? r.json() : null))
    .then(j => (j?.data?.code ? (j.data as FeaturedOffer) : null))
    .catch(() => { cache = null; return null; });
  return cache;
}

/** undefined while loading, null when there is no offer. Never shows an offer the backend didn't return. */
export function useFeaturedOffer(): FeaturedOffer | null | undefined {
  const [offer, setOffer] = useState<FeaturedOffer | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetchFeaturedOffer().then(o => { if (alive) setOffer(o); });
    return () => { alive = false; };
  }, []);
  return offer;
}

/** One short line for banners, e.g. "Free delivery on your first order with code FIRST". */
export function offerLine(o: FeaturedOffer): string {
  const min = o.minOrder > 0 ? ` (orders over ₦${o.minOrder.toLocaleString()})` : '';
  return `${o.title} with code ${o.code}${min}`;
}
