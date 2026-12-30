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

export type AdminTourId = 'admin.console' | 'admin.vendors' | 'admin.riders' | 'admin.orders' | 'admin.payouts' | 'admin.settings';
const HOME = '/dashboard';
const REPLAY_KEY = 'gbm_admin_tour_replay';
let running = false;
const startedThisSession = new Set<string>();

/** `orCentred`: show as a centred card when the element is missing, instead of leaving the step out. */
type Step = { target?: string; orCentred?: boolean; title: string; body: string };

const TOURS: Record<AdminTourId, Step[]> = {
  'admin.console': [
    { title: 'Welcome to the admin console', body: 'A one-minute look at where things are. You can skip it at any time and take it again from Settings.' },
    { target: 'nav:/dashboard', title: 'Overview', body: 'Today’s orders, revenue and anything waiting for approval.' },
    { target: 'nav:/vendors', title: 'Vendors', body: 'Approve new stores, check their documents and change their plan. The number shows how many are waiting.' },
    { target: 'nav:/riders', title: 'Riders', body: 'Approve riders and check their documents.' },
    { target: 'nav:/orders', title: 'Orders', body: 'Every order, filtered by status. Open one to see its timeline.' },
    { target: 'nav:/crm/inbox', title: 'Support inbox', body: 'Questions and complaints from customers, vendors and riders.' },
    { target: 'nav:/analytics', title: 'Analytics', body: 'How the business is doing over time.' },
    { target: 'admin.notifications', title: 'Notifications', body: 'New applications and alerts that need someone.' },
    { target: 'nav:/settings', title: 'Settings', body: 'Delivery fees, commission and other platform settings. Only super admins can change them.' },
    { title: 'That is the tour', body: 'You can take it again any time from Settings. Each main page also has a “?” that explains it.' },
  ],
  'admin.vendors': [
    { target: 'vendors.tabs', orCentred: true, title: 'Who is waiting', body: 'Filter stores by status. Pending stores can set up their menu, but customers cannot see or order from them until you approve them.' },
    { target: 'vendors.firstRow', title: 'Quick decisions', body: 'Approve, reject or suspend from the list. A suspension takes effect within about 15 minutes. Someone who is also a customer or rider keeps using those roles.' },
    { title: 'Open a store to check it', body: 'Click a row to see its documents, licences, branches and plan history. Approving documents raises the store’s Verified badge, which helps it rank higher. When you reject one, pick what is wrong and add a note: the vendor sees both.' },
    { target: 'vendors.add', title: 'Add a vendor yourself', body: 'For a business your team signs up in person.' },
  ],
  'admin.riders': [
    { target: 'riders.tabs', orCentred: true, title: 'Who is waiting', body: 'Filter riders by status. A rider can only go online and accept jobs once you approve them.' },
    { target: 'riders.firstRow', title: 'Quick decisions', body: 'Approve, suspend or reinstate from the list. A suspension takes effect within about 15 minutes, and the person can still order as a customer.' },
    { title: 'Open a rider to check them', body: 'Click a row to see their NIN, selfie, vehicle and guarantor. Check that the selfie matches the ID. When you reject a document, say what is wrong so the rider knows what to send again.' },
  ],
  'admin.orders': [
    { target: 'orders.tabs', orCentred: true, title: 'Find an order', body: 'Filter by status, or search by order number, customer or vendor.' },
    { title: 'Open an order', body: 'Click a row to see who is involved and a timeline of everything that happened to it.' },
    { title: 'Fix a problem', body: 'In an open order: assign or swap the rider when it is ready for pickup, issue store credit as goodwill, or cancel it. Cancelling a paid order refunds the customer as store credit. Support admins can look but not change orders.' },
    { title: 'Deleting is permanent', body: 'Only super admins can delete an order, and it removes the items, earnings, payouts and chat for good. Cancel instead whenever you can.' },
  ],
  'admin.payouts': [
    { target: 'payouts.summary', orCentred: true, title: 'Where the money is', body: 'What is owed to vendors, riders and fleets, what is on its way, what has been paid and GoBuyMe’s commission. When instant payouts are on, an order paid online is paid out as soon as it is delivered.' },
    { target: 'payouts.tabs', orCentred: true, title: 'Four views', body: 'Balances is who is owed money. Payouts is every transfer. Earnings breaks down each delivered order. Rider pay is each delivery’s rider share.' },
    { target: 'payouts.table', orCentred: true, title: 'Sending money', body: 'Pay out, Retry and Send now are real bank transfers through Paystack, so you are asked to confirm. Cash orders are only sent when you do it here, so check the cash has come in first.' },
  ],
  'admin.settings': [
    { target: 'settings.delivery', orCentred: true, title: 'Delivery pricing', body: 'A base fee plus a rate per km, capped at the maximum fee. The radius limits how far away a store can deliver.' },
    { target: 'settings.commission', orCentred: true, title: 'Commission', body: 'GoBuyMe’s cut on each plan. A change only affects new orders.' },
    { target: 'settings.policy', orCentred: true, title: 'Order policy', body: 'How long customers can cancel, and when a job that has waited too long jumps to the top of the riders’ list.' },
    { target: 'settings.appVersion', orCentred: true, title: 'App versions', body: 'Ask or force people to update the mobile app. Each time you raise the latest version, write what changed: people see it in the update prompt.' },
    { title: 'Saving', body: 'Only super admins can save. Changes take effect straight away for everyone.' },
  ],
};

const save = (tourId: AdminTourId, status: 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED', step?: number) => {
  fetch(`/api/proxy/tours/${tourId}`, {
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

async function runTour(tourId: AdminTourId, T: Theme, startAt = 0): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { driver } = await import('driver.js');
    const steps = TOURS[tourId]
      .filter((s) => !s.target || s.orCentred || visible(s.target))
      .map((s) => ({
        ...(s.target && visible(s.target) ? { element: `[data-tour="${s.target}"]` } : {}),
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
        if (i !== undefined) save(tourId, 'IN_PROGRESS', i);
      },
      onDestroyStarted: (_el, _step, { driver: drv }) => {
        save(tourId, drv.hasNextStep() ? 'SKIPPED' : 'COMPLETED');
        drv.destroy();
      },
      onDestroyed: () => { running = false; },
    });
    d.drive(Math.min(Math.max(0, startAt), steps.length - 1));
  } catch {
    running = false;
  }
}

/** Starts a page's tour the first time an admin lands there (the console tour runs on Overview). */
export function useAdminAutoTour(tourId: AdminTourId, enabled: boolean) {
  const { user } = useAuth();
  const { theme: T } = useTheme();
  useEffect(() => {
    if (!enabled || !user) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      let replay = false;
      try { replay = window.sessionStorage.getItem(REPLAY_KEY) === '1'; } catch { /* storage off */ }
      if (replay && tourId === 'admin.console') {
        try { window.sessionStorage.removeItem(REPLAY_KEY); } catch { /* ignore */ }
        void runTour(tourId, T, 0);
        return;
      }
      const onceKey = `${user.id}:${tourId}`;
      if (startedThisSession.has(onceKey)) return;
      try {
        const res = await fetch('/api/proxy/tours');
        if (!res.ok) return;
        const json = await res.json();
        const s = (json?.data?.tours as { tourId: string; step: number; autoStart: boolean }[] | undefined)
          ?.find((x) => x.tourId === tourId);
        if (cancelled || !s?.autoStart || startedThisSession.has(onceKey)) return;
        startedThisSession.add(onceKey);
        void runTour(tourId, T, s.step);
      } catch { /* try again next visit */ }
    }, 700);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [enabled, user, T, tourId]);
}

/** “?” next to a page title: runs that page’s tour again. */
export function AdminTourHelpButton({ tourId }: { tourId: AdminTourId }) {
  const { user } = useAuth();
  const { theme: T } = useTheme();
  return (
    <button
      type="button"
      onClick={() => {
        if (user) startedThisSession.add(`${user.id}:${tourId}`);
        void runTour(tourId, T, 0);
      }}
      aria-label="How this page works"
      title="How this page works"
      style={{
        width: 30, height: 30, borderRadius: 9999, border: `1px solid ${T.border}`, background: T.surface,
        color: T.textSec, fontSize: 14, fontWeight: 800, fontFamily: 'inherit', cursor: 'pointer',
      }}
    >
      ?
    </button>
  );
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
