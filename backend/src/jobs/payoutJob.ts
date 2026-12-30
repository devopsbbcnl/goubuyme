import { reconcilePayouts } from '../services/payout.service';
import { recordError } from '../utils/recordError';

// There is no scheduled payout run: money is sent when an order is delivered, or by an admin.

/**
 * A transfer stays in flight until Paystack reports the outcome. The webhook is the fast path;
 * this asks Paystack about anything it never reported, shortly after start and every 5 minutes.
 */
export const startPayoutReconciler = (): void => {
  if (process.env.PAYOUT_RECONCILE_ENABLED === 'false') return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await reconcilePayouts();
    } catch (err) {
      recordError('payout', 'Payout reconcile pass failed', err);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, 5 * 60_000).unref();
};
