'use client';

/**
 * Guided tours on the website, run by Driver.js (https://driverjs.com). The backend decides
 * whether a tour is new, half-done or finished (GET /tours) and records progress
 * (PATCH /tours/:id). Saving failures are ignored: a tour must never get in the way.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import 'driver.js/dist/driver.css';
import api from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { TOURS, TourId } from '@/lib/tours';

interface ServerTourState { tourId: string; step: number; autoStart: boolean }

const REPLAY_KEY = 'gbm_tour_replay';
const startedThisSession = new Set<string>();
let running = false;

const save = (tourId: string, status: 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED', step?: number) => {
  api.patch(`/tours/${tourId}`, step === undefined ? { status } : { status, step }).catch(() => {});
};

/** An element can be pointed at if it is on the page and actually shown. */
function visible(sel: string): boolean {
  const el = document.querySelector(`[data-tour="${sel}"]`);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0;
}

export async function runTour(tourId: TourId, startAt = 0): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { driver } = await import('driver.js');
    const steps = TOURS[tourId].steps
      .filter((s) => !s.target || s.orCentred || visible(s.target))
      .map((s) => ({
        ...(s.target && visible(s.target) ? { element: `[data-tour="${s.target}"]` } : {}),
        popover: { title: s.title, description: s.body },
      }));

    const d = driver({
      steps,
      popoverClass: 'gbm-tour',
      showProgress: true,
      progressText: '{{current}} of {{total}}',
      nextBtnText: 'Next',
      prevBtnText: 'Back',
      doneBtnText: 'Done',
      overlayOpacity: 0.72,
      stagePadding: 6,
      stageRadius: 8,
      smoothScroll: true,
      // A stray click on the dimmed page should not throw the tour away.
      overlayClickBehavior: 'none',
      disableActiveInteraction: true,
      onPopoverRender: (popover, { driver: drv }) => {
        if (!drv.hasNextStep()) return;
        const skip = document.createElement('button');
        skip.type = 'button';
        skip.className = 'gbm-tour-skip';
        skip.textContent = 'Skip tour';
        skip.onclick = () => drv.destroy();
        popover.footer.prepend(skip);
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

/**
 * Starts a page's tour once it is ready, if it is new to this person, left half-way, or a replay
 * was asked for. Pass `enabled: false` while the page is still loading.
 */
export function useAutoTour(tourId: TourId, enabled = true) {
  const { user } = useAuth();
  useEffect(() => {
    if (!enabled || !user) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      let replay = false;
      try { replay = window.sessionStorage.getItem(REPLAY_KEY) === tourId; } catch { /* storage off */ }
      if (replay) {
        try { window.sessionStorage.removeItem(REPLAY_KEY); } catch { /* ignore */ }
        void runTour(tourId, 0);
        return;
      }
      const onceKey = `${user.id}:${user.role}:${tourId}`;
      if (startedThisSession.has(onceKey)) return;
      try {
        const res = await api.get('/tours');
        const s = (res.data?.data?.tours as ServerTourState[] | undefined)?.find((x) => x.tourId === tourId);
        if (cancelled || !s?.autoStart || startedThisSession.has(onceKey)) return;
        startedThisSession.add(onceKey);
        void runTour(tourId, s.step);
      } catch { /* offline or signed out: try again next visit */ }
    }, 700);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [enabled, user, tourId]);
}

/** For "Replay tour" buttons: opens the tour's page and runs it from the start. */
export function useReplayTour() {
  const router = useRouter();
  return (tourId: TourId) => {
    try { window.sessionStorage.setItem(REPLAY_KEY, tourId); } catch { /* ignore */ }
    const home = TOURS[tourId].home;
    if (window.location.pathname === home) {
      try { window.sessionStorage.removeItem(REPLAY_KEY); } catch { /* ignore */ }
      void runTour(tourId, 0);
    } else {
      router.push(home);
    }
  };
}
