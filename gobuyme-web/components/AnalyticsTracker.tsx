'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { initAnalytics, normalizeScreen, trackScreen } from '@/services/analytics';
import { captureOrigin } from '@/lib/signupOrigin';
import { getAdConsent, onAdConsentChange } from '@/services/marketingTags';

/**
 * Mounted once in each root layout (marketing and shop): starts analytics, records page views,
 * and remembers where this browser first landed from (sign-up attribution).
 */
export function AnalyticsTracker() {
  const pathname = usePathname();

  useEffect(() => {
    initAnalytics();
    captureOrigin(getAdConsent());
    return onAdConsentChange(() => captureOrigin(getAdConsent()));
  }, []);
  useEffect(() => { if (pathname) trackScreen(normalizeScreen(pathname)); }, [pathname]);

  return null;
}
