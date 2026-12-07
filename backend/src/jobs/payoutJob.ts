import cron from 'node-cron';
import { runPayoutBatch } from '../services/payout.service';
import logger from '../utils/logger';

// Same-day payouts: everything delivered before the evening batch is paid that evening.
// Times are Lagos time whatever the server's clock is set to.
const schedule = process.env.PAYOUT_CRON_SCHEDULE || '0 19 * * *';

export const startPayoutJob = (): void => {
  cron.schedule(schedule, async () => {
    logger.info(`Payout cron triggered — ${new Date().toISOString()}`);
    await runPayoutBatch();
  }, { timezone: 'Africa/Lagos' });
  logger.info(`Payout job scheduled: "${schedule}" (Africa/Lagos)`);
};
