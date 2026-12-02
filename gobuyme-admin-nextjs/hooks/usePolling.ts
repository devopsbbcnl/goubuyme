import { useEffect, useRef } from 'react';

/**
 * Runs `fn` now and then every `ms`, but only while the tab is visible. Hidden tabs make no
 * calls (each one is a billable Netlify function request); coming back runs it once straight away.
 * `refreshEvent` is an optional window event that also triggers a refresh.
 */
export function usePolling(fn: () => void | Promise<void>, ms: number, enabled = true, refreshEvent?: string) {
  const ref = useRef(fn);
  ref.current = fn;

  useEffect(() => {
    if (!enabled) return;
    let last = 0;
    const run = () => { last = Date.now(); void ref.current(); };
    run();
    const t = setInterval(() => { if (!document.hidden) run(); }, ms);
    const onVisible = () => { if (!document.hidden && Date.now() - last >= ms) run(); };
    document.addEventListener('visibilitychange', onVisible);
    if (refreshEvent) window.addEventListener(refreshEvent, run);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      if (refreshEvent) window.removeEventListener(refreshEvent, run);
    };
  }, [ms, enabled, refreshEvent]);
}
