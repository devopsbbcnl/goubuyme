/**
 * Admin Forecasts (/admin/forecasts). Reads: every admin role. Running now: OPERATIONS (audited
 * FORECASTS_RUN). Export: SUPER_ADMIN (audited DATA_EXPORTED).
 */
import { Response } from 'express';
import type { PredictionKind } from '@prisma/client';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { audit } from './dataIntel.controller';
import { toCsv } from '../services/data/csv';
import { accuracyReport, anomalies, latestOpen, makeForecasts, resolveForecasts } from '../services/forecast/forecasts';
import { VERSIONS } from '../services/forecast/rules';

const KINDS: PredictionKind[] = ['REORDER', 'CHURN', 'STOCKOUT', 'DEMAND_ORDERS'];

export const getOverview = catchAsync(async (_req: AuthRequest, res: Response) => {
  const [acc, counts, last] = await Promise.all([
    accuracyReport(),
    prisma.prediction.groupBy({ by: ['kind', 'status'], _count: { _all: true } }),
    prisma.prediction.findFirst({ orderBy: { forecastAt: 'desc' }, select: { forecastAt: true } }),
  ]);
  return apiResponse.success(res, 'Forecasts.', { accuracy: acc, counts, lastRunAt: last?.forecastAt ?? null, versions: VERSIONS });
});

export const listLatest = catchAsync(async (req: AuthRequest, res: Response) => {
  const kind = String(req.query.kind ?? '') as PredictionKind;
  if (!KINDS.includes(kind)) return apiResponse.error(res, 'Unknown kind.', 400);
  return apiResponse.success(res, 'Latest forecasts.', await latestOpen(kind, 50));
});

export const listResolved = catchAsync(async (req: AuthRequest, res: Response) => {
  const kind = String(req.query.kind ?? '') as PredictionKind;
  if (!KINDS.includes(kind)) return apiResponse.error(res, 'Unknown kind.', 400);
  const rows = await prisma.prediction.findMany({ where: { kind, status: { in: ['RESOLVED', 'EXPIRED'] } }, orderBy: { resolvedAt: 'desc' }, take: 50 });
  return apiResponse.success(res, 'Checked forecasts.', rows);
});

export const getAnomalies = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Anomalies.', await anomalies());
});

export const runNow = catchAsync(async (req: AuthRequest, res: Response) => {
  await audit(req, 'FORECASTS_RUN', 'Prediction', 'run');
  const resolved = await resolveForecasts();
  const made = await makeForecasts();
  return apiResponse.success(res, 'Forecasts checked and made.', { resolved, ...made });
});

export const exportPredictions = catchAsync(async (req: AuthRequest, res: Response) => {
  const rows = await prisma.prediction.findMany({ orderBy: { forecastAt: 'desc' }, take: 20000 });
  await audit(req, 'DATA_EXPORTED', 'Prediction', 'predictions', { file: 'predictions.csv', rows: rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="gobuyme-predictions.csv"');
  // Subject ids only (no names) in the file.
  res.send(toCsv(
    ['kind', 'model_version', 'subject_type', 'subject_id', 'forecast_at', 'period_start', 'period_end', 'predicted', 'low', 'high', 'confidence', 'status', 'actual', 'error', 'resolved_at'],
    rows.map((r) => [r.kind, r.modelVersion, r.subjectType, r.subjectId, r.forecastAt, r.periodStart, r.periodEnd, r.predictedValue, r.lowValue, r.highValue, r.confidence, r.status, r.actualValue, r.error, r.resolvedAt]),
  ));
});
