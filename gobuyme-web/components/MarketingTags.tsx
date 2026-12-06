'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  TAGS_CONFIGURED, getAdConsent, setAdConsent, resetAdConsent, onAdConsentChange, loadTags, trackPageView,
} from '@/services/marketingTags';

/**
 * Mounted once in each root layout (marketing and shop). Loads Meta Pixel / GA4 when the visitor
 * has said yes, records a page view on every route change, and asks once when they haven't chosen.
 * Inline styles on purpose: the two layouts have separate stylesheets.
 */
export function MarketingTags() {
  const pathname = usePathname();
  const [ask, setAsk] = useState(false);
  const [consentVersion, setConsentVersion] = useState(0);

  useEffect(() => {
    if (!TAGS_CONFIGURED) return;
    setAsk(getAdConsent() === null);
    loadTags();
    return onAdConsentChange(() => { setAsk(getAdConsent() === null); setConsentVersion(v => v + 1); });
  }, []);

  // Also re-runs right after consent is given, so the page they accepted on is counted.
  useEffect(() => {
    if (pathname) trackPageView(pathname);
  }, [pathname, consentVersion]);

  if (!ask) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie choice"
      style={{
        position: 'fixed', left: 16, right: 16, bottom: 16, zIndex: 1000, maxWidth: 520,
        background: '#1A1A1A', color: '#fff', borderRadius: 4, padding: '16px 18px',
        boxShadow: '0 8px 30px rgba(0,0,0,.35)', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.5,
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 6 }}>Can we measure our ads?</div>
      <div style={{ color: 'rgba(255,255,255,.8)', fontSize: 13 }}>
        With your OK we use Meta and Google cookies to see which ads bring people to GoBuyMe and which
        pages help them order. We never share your name, phone, address or payment details.{' '}
        <a href="/privacy" style={{ color: '#FF521B', fontWeight: 700 }}>Privacy policy</a>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button
          type="button"
          onClick={() => setAdConsent('granted')}
          style={{ flex: 1, padding: '10px 0', borderRadius: 4, border: 0, background: '#FF521B', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => setAdConsent('denied')}
          style={{ flex: 1, padding: '10px 0', borderRadius: 4, border: '1px solid rgba(255,255,255,.4)', background: 'transparent', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
        >
          No thanks
        </button>
      </div>
    </div>
  );
}

/** "Cookie settings" footer link: asks again. */
export function CookieSettingsLink({ style, className }: { style?: React.CSSProperties; className?: string }) {
  if (!TAGS_CONFIGURED) return null;
  return (
    <button
      type="button"
      className={className}
      onClick={resetAdConsent}
      style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', ...style }}
    >
      Cookie settings
    </button>
  );
}
