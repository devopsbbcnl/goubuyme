'use client';

/**
 * Guided tour of the admin console, run by Driver.js. Same backend as the app tours: GET /tours
 * says whether `admin.console` is new for this person, PATCH /tours/admin.console records progress.
 * Steps whose element is not on screen (a link this role does not have, or the sidebar on a phone)
 * are left out. Uses fetch directly so a failed save never lands in the error logs.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import 'driver.js/dist/driver.css';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import type { Theme } from '@/theme';

const TOUR_ID = 'admin.console';
const HOME = '/dashboard';
const REPLAY_KEY = 'gbm_admin_tour_replay';
let running = false;
const startedThisSession = new Set<string>();

const STEPS: { target?: string; title: string; body: string }[] = [
  { title: 'Welcome to the admin console', body: 'A one-minute look at where things are. You can skip it at any time and take it again from Settings.' },
  { target: 'nav:/dashboard', title: 'Overview', body: 'Today’s orders, revenue and anything waiting for approval.' },
  { target: 'nav:/vendors', title: 'Vendors', body: 'Approve new stores, check their documents and change their plan. The number shows how many are waiting.' },
  { target: 'nav:/riders', title: 'Riders', body: 'Approve riders and check their documents.' },
  { target: 'nav:/orders', title: 'Orders', body: 'Every order, filtered by status. Open one to see its timeline.' },
  { target: 'nav:/crm/inbox', title: 'Support inbox', body: 'Questions and complaints from customers, vendors and riders.' },
  { target: 'nav:/analytics', title: 'Analytics', body: 'How the business is doing over time.' },
  { target: 'admin.notifications', title: 'Notifications', body: 'New applications and alerts that need someone.' },
  { target: 'nav:/settings', title: 'Settings', body: 'Delivery fees, commission and other platform settings. Only super admins can change them.' },
  { title: 'That is the tour', body: 'You can take it again any time from Settings.' },
];

const save = (status: 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED', step?: number) => {
  fetch(`/api/proxy/tours/${TOUR_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(step === undefined ? { status } : { status, step }),
  }).catch(() => {});
};

function visible(sel: string): boolean {
  const el = document.querySelector(`[data-tour="${sel}"]`);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0;
}

async function runTour(T: Theme, startAt = 0): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { driver } = await import('driver.js');
    const steps = STEPS
      .filter((s) => !s.target || visible(s.target))
      .map((s) => ({
        ...(s.target ? { element: `[data-tour="${s.target}"]` } : {}),
        popover: { title: s.title, description: s.body },
      }));

    const d = driver({
      steps,
      showProgress: true,
      progressText: '{{current}} of {{total}}',
      nextBtnText: 'Next',
      prevBtnText: 'Back',
      doneBtnText: 'Done',
      overlayOpacity: 0.72,
      stagePadding: 6,
      stageRadius: 6,
      overlayClickBehavior: 'none',
      disableActiveInteraction: true,
      // Admin colours live in JS (ThemeContext), so the popover is styled here rather than in CSS.
      onPopoverRender: (p, { driver: drv }) => {
        Object.assign(p.wrapper.style, {
          background: T.surface, color: T.text, border: `1px solid ${T.border}`, borderRadius: '4px',
          padding: '18px', maxWidth: '340px', fontFamily: 'inherit', boxShadow: '0 12px 32px rgba(0,0,0,.35)',
        });
        Object.assign(p.title.style, { fontSize: '16px', fontWeight: '700', color: T.text, fontFamily: 'inherit' });
        Object.assign(p.description.style, { fontSize: '13px', lineHeight: '1.5', color: T.textSec, fontFamily: 'inherit' });
        Object.assign(p.progress.style, { fontSize: '11px', fontWeight: '700', letterSpacing: '.5px', textTransform: 'uppercase', color: T.primary });
        p.arrow.style.display = 'none';
        p.footer.style.marginTop = '16px';
        p.footer.style.gap = '8px';
        const btn = (b: HTMLButtonElement, primary: boolean) => Object.assign(b.style, {
          fontFamily: 'inherit', textShadow: 'none', borderRadius: '4px', padding: '7px 14px', fontSize: '12px', fontWeight: '700',
          border: `1px solid ${primary ? T.primary : T.border}`, background: primary ? T.primary : T.surface, color: primary ? '#fff' : T.text,
        });
        btn(p.previousButton, false);
        btn(p.nextButton, true);
        p.closeButton.style.color = T.textSec;
        if (drv.hasNextStep()) {
          const skip = document.createElement('button');
          skip.type = 'button';
          skip.textContent = 'Skip tour';
          Object.assign(skip.style, { background: 'none', border: 'none', color: T.textSec, fontSize: '12px', fontWeight: '600', cursor: 'pointer', marginRight: 'auto', padding: '0' });
          skip.onclick = () => drv.destroy();
          p.footer.prepend(skip);
        }
      },
      onHighlighted: (_el, _step, { driver: drv }) => {
        const i = drv.getActiveIndex();
        if (i !== undefined) save('IN_PROGRESS', i);
      },
      onDestroyStarted: (_el, _step, { driver: drv }) => {
        save(drv.hasNextStep() ? 'SKIPPED' : 'COMPLETED');
        drv.destroy();
      },
      onDestroyed: () => { running = false; },
    });
    d.drive(Math.min(Math.max(0, startAt), steps.length - 1));
  } catch {
    running = false;
  }
}

/** Mount on the Overview page: starts the tour the first time an admin lands there. */
export function useAdminAutoTour(enabled: boolean) {
  const { user } = useAuth();
  const { theme: T } = useTheme();
  useEffect(() => {
    if (!enabled || !user) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      let replay = false;
      try { replay = window.sessionStorage.getItem(REPLAY_KEY) === '1'; } catch { /* storage off */ }
      if (replay) {
        try { window.sessionStorage.removeItem(REPLAY_KEY); } catch { /* ignore */ }
        void runTour(T, 0);
        return;
      }
      const onceKey = `${user.id}:${TOUR_ID}`;
      if (startedThisSession.has(onceKey)) return;
      try {
        const res = await fetch('/api/proxy/tours');
        if (!res.ok) return;
        const json = await res.json();
        const s = (json?.data?.tours as { tourId: string; step: number; autoStart: boolean }[] | undefined)
          ?.find((x) => x.tourId === TOUR_ID);
        if (cancelled || !s?.autoStart || startedThisSession.has(onceKey)) return;
        startedThisSession.add(onceKey);
        void runTour(T, s.step);
      } catch { /* try again next visit */ }
    }, 700);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [enabled, user, T]);
}

/** "Replay tour" button for the Settings page. */
export function ReplayAdminTourButton() {
  const router = useRouter();
  const { theme: T } = useTheme();
  return (
    <button
      type="button"
      onClick={() => {
        try { window.sessionStorage.setItem(REPLAY_KEY, '1'); } catch { /* ignore */ }
        router.push(HOME);
      }}
      style={{
        background: T.surface, color: T.text, border: `1px solid ${T.border}`, borderRadius: 4,
        padding: '8px 14px', fontSize: 12, fontWeight: 700,
      }}
    >
      Replay console tour
    </button>
  );
}
