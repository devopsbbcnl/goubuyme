'use client';

import { useState, useSyncExternalStore } from 'react';

const DISMISS_KEY = 'gbm-app-banner-dismissed';
const DISMISS_MS = 14 * 24 * 60 * 60 * 1000;

const STORES = {
  android: {
    label: 'Get it on Google Play',
    url: 'https://play.google.com/store/apps/details?id=dev.bubblebarrel.gobuyme',
  },
  // iOS: uncomment once the app is live on the App Store, and set its real link.
  // ios: {
  //   label: 'Download on the App Store',
  //   url: 'https://apps.apple.com/app/idREPLACE_ME',
  // },
};

function detectStore(): keyof typeof STORES | null {
  // Already running as an installed web app.
  if (window.matchMedia('(display-mode: standalone)').matches) return null;
  try {
    if (Date.now() - Number(localStorage.getItem(DISMISS_KEY)) < DISMISS_MS) return null;
  } catch {
    // Storage blocked: show the banner, it just won't stay closed.
  }

  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  // iOS: uncomment with the entry above. iPadOS reports itself as a Mac, hence the touch check.
  // if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return null;
}

const noSubscribe = () => () => {};
const onServer = () => null;

/**
 * "Get the app" strip for phone visitors, mounted at the top of both root layouts.
 * In normal flow so it pushes the page down. Inline styles because the layouts have
 * separate stylesheets.
 */
export function AppDownloadBanner() {
  const platform = useSyncExternalStore(noSubscribe, detectStore, onServer);
  const [closed, setClosed] = useState(false);

  if (!platform || closed) return null;
  const store = STORES[platform];

  const close = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    setClosed(true);
  };

  return (
    <div
      role="region"
      aria-label="Get the GoBuyMe app"
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
        background: '#1A1A1A', color: '#fff', lineHeight: 1.35,
      }}
    >
      <button
        type="button"
        onClick={close}
        aria-label="Close"
        style={{ background: 'transparent', border: 0, color: 'rgba(255,255,255,.7)', fontSize: 20, padding: '4px 6px', cursor: 'pointer' }}
      >
        ×
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Get the GoBuyMe app</div>
        <div style={{ fontSize: 12, color: 'rgba(255,255,255,.75)' }}>Order and track your delivery on your phone.</div>
      </div>
      <a
        href={store.url}
        target="_blank"
        rel="noopener noreferrer"
        style={{ background: '#FF521B', color: '#fff', fontWeight: 700, fontSize: 12, padding: '8px 12px', borderRadius: 4, textDecoration: 'none', textAlign: 'center', maxWidth: 130 }}
      >
        {store.label}
      </a>
    </div>
  );
}
