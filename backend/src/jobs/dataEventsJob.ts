import cron from 'node-cron';
import logger from '../utils/logger';
import { recordError } from '../utils/recordError';
import { claimJobRun } from '../utils/jobLock';
import prisma from '../config/db';
import { collectAndRecord } from '../services/data/collector';

/**
 * Data events collector: every 10 minutes, over records changed in the last 3 hours (overlapping
 * passes never duplicate). DATA_EVENTS_ENABLED=false stops it. One worker per slot (jobLock).
 */
export const startDataEventsJob = (): void => {
  if (process.env.DATA_EVENTS_ENABLED === 'false') {
    logger.info('Data events collector disabled (DATA_EVENTS_ENABLED=false)');
    return;
  }
  cron.schedule('*/10 * * * *', async () => {
    const slot = Math.floor(Date.now() / 600_000);
    try {
      if (!(await claimJobRun(`data-events:${slot}`))) return;
      // A claim per 10-minute slot: drop yesterday's so the lock table does not grow.
      await prisma.jobLock.deleteMany({ where: { key: { startsWith: 'data-events:' }, claimedAt: { lt: new Date(Date.now() - 86_400_000) } } });
      const r = await collectAndRecord('live');
      if (r.inserted) logger.info(`Data events: ${r.inserted} new from ${r.scanned} records`);
    } catch (err) {
      recordError('data-events-job', 'Data event collection failed', err);
    }
  });
  logger.info('Data events collector scheduled every 10 minutes');
};
