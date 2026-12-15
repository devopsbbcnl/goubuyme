import cron from 'node-cron';
import logger from '../utils/logger';
import { recordError } from '../utils/recordError';
import { claimJobRun, lagosDateKey } from '../utils/jobLock';
import { makeForecasts, resolveForecasts } from '../services/forecast/forecasts';

/**
 * Daily at 04:00 Lagos: check open forecasts against what happened, then make today's.
 * FORECASTS_ENABLED=false stops it. One worker per day (jobLock).
 */
export const startForecastJob = (): void => {
  if (process.env.FORECASTS_ENABLED === 'false') {
    logger.info('Forecasts disabled (FORECASTS_ENABLED=false)');
    return;
  }
  cron.schedule('0 4 * * *', async () => {
    try {
      if (!(await claimJobRun(`forecasts:${lagosDateKey()}`))) return;
      const resolved = await resolveForecasts();
      const made = await makeForecasts();
      logger.info(`Forecasts: resolved ${JSON.stringify(resolved)}, made ${JSON.stringify(made.made)}`);
    } catch (err) {
      recordError('forecast-job', 'Daily forecasts failed', err);
    }
  }, { timezone: 'Africa/Lagos' });
  logger.info('Forecasts scheduled daily at 04:00 Lagos');
};
