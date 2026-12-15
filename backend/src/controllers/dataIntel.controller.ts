/**
 * Admin Data intelligence (/admin/data): the event log and its catalogue, KPIs, the coverage
 * register, data quality and the data dictionary. Reads: every admin role. Starting a
 * collection: OPERATIONS. Exports: SUPER_ADMIN (audited DATA_EXPORTED).
 */
import { Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { recordError } from '../utils/recordError';
import { AuthRequest } from '../middleware/auth.middleware';
import { EVENT_CATALOG } from '../services/data/events';
import { collectAndRecord } from '../services/data/collector';
import { computeKpis } from '../services/data/kpis';
import { coverage, dictionary } from '../services/data/register';
import { qualityChecks } from '../services/data/quality';
import { DAY_MS } from '../services/data/stats';
import { toCsv } from '../services/data/csv';
import { attribution, availability, priceLevels, priceWeeks, recentPriceChanges, searchMisses, stockouts } from '../services/data/phase2';

export const audit = (req: AuthRequest, action: string, entity: string, entityId: string, meta?: Prisma.InputJsonValue) =>
  prisma.auditLog.create({ data: { userId: req.user!.userId, action, entity, entityId, meta, ip: req.ip ?? null } }).catch(() => {});

/** Period from ?days= (default 30, max 730), ending now. */
export const periodOf = (raw: unknown, fallback = 30): { from: Date; to: Date; days: number } => {
  const n = parseInt(String(raw ?? ''), 10);
  const days = Number.isNaN(n) || n <= 0 ? fallback : Math.min(n, 730);
  const to = new Date();
  return { from: new Date(to.getTime() - days * DAY_MS), to, days };
};

async function eventCounts() {
  const [data, app] = await Promise.all([
    prisma.dataEvent.groupBy({ by: ['name'], _count: { _all: true }, _max: { occurredAt: true } }),
    prisma.appEvent.groupBy({ by: ['name'], _count: { _all: true }, _max: { occurredAt: true } }),
  ]);
  const byName = new Map<string, { count: number; last: Date | null }>();
  for (const r of data) byName.set(r.name, { count: r._count._all, last: r._max.occurredAt });
  const appByName = new Map<string, { count: number; last: Date | null }>();
  for (const r of app) appByName.set(r.name, { count: r._count._all, last: r._max.occurredAt });
  return EVENT_CATALOG.map((e) => {
    const c = e.source === 'app_events' ? appByName.get(e.name) : e.source === 'collector' ? byName.get(e.name) : undefined;
    return { ...e, count: c?.count ?? 0, lastAt: c?.last ?? null };
  });
}

// GET /admin/data/overview
export const getOverview = catchAsync(async (_req: AuthRequest, res: Response) => {
  const [total, backfilled, byClass, bySource, catalog, cov, quality, runs, last7] = await Promise.all([
    prisma.dataEvent.count(),
    prisma.dataEvent.count({ where: { backfilled: true } }),
    prisma.dataEvent.groupBy({ by: ['classification'], _count: { _all: true } }),
    prisma.dataEvent.groupBy({ by: ['sourceModule'], _count: { _all: true } }),
    eventCounts(),
    coverage(),
    qualityChecks(),
    prisma.dataCollectionRun.findMany({ orderBy: { startedAt: 'desc' }, take: 5 }),
    prisma.dataEvent.count({ where: { occurredAt: { gte: new Date(Date.now() - 7 * DAY_MS) } } }),
  ]);
  const scored = quality.filter((q) => q.score != null);
  const items = cov.flatMap((d) => d.items);
  return apiResponse.success(res, 'Data overview.', {
    events: {
      total,
      backfilled,
      last7Days: last7,
      byClassification: Object.fromEntries(byClass.map((r) => [r.classification, r._count._all])),
      bySourceModule: Object.fromEntries(bySource.map((r) => [r.sourceModule, r._count._all])),
    },
    catalog: {
      names: catalog.length,
      collector: catalog.filter((e) => e.source === 'collector').length,
      appEvents: catalog.filter((e) => e.source === 'app_events').length,
      notCollected: catalog.filter((e) => e.source === 'not_collected').length,
      silent: catalog.filter((e) => e.source !== 'not_collected' && e.count === 0).map((e) => e.name),
    },
    coverage: {
      domains: cov.length,
      collected: items.filter((i) => i.status === 'COLLECTED').length,
      partial: items.filter((i) => i.status === 'PARTIAL').length,
      missing: items.filter((i) => i.status === 'MISSING').length,
    },
    quality: {
      checks: quality.length,
      average: scored.length ? Math.round((scored.reduce((s, q) => s + (q.score as number), 0) / scored.length) * 10) / 10 : null,
      failing: quality.filter((q) => q.problems > 0).length,
    },
    runs,
  });
});

// GET /admin/data/coverage
export const getCoverage = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Coverage register.', await coverage());
});

// GET /admin/data/events/catalog
export const getCatalog = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Event catalogue.', await eventCounts());
});

// GET /admin/data/events?name=&entityType=&entityId=&state=&page=&limit=
export const listEvents = catchAsync(async (req: AuthRequest, res: Response) => {
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '25'), 10) || 25));
  const where: Prisma.DataEventWhereInput = {};
  for (const k of ['name', 'entityType', 'entityId', 'state', 'sourceModule', 'classification'] as const) {
    const v = req.query[k];
    if (typeof v === 'string' && v.trim()) (where as Record<string, unknown>)[k] = v.trim();
  }
  const [rows, total] = await Promise.all([
    prisma.dataEvent.findMany({ where, orderBy: { occurredAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
    prisma.dataEvent.count({ where }),
  ]);
  return apiResponse.paginated(res, 'Data events.', rows, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

// GET /admin/data/kpis?days=30
export const getKpis = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to, days } = periodOf(req.query.days);
  const kpis = await computeKpis(from, to);
  return apiResponse.success(res, 'KPIs.', { from, to, days, kpis });
});

// GET /admin/data/quality
export const getQuality = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Data quality.', await qualityChecks());
});

// GET /admin/data/dictionary
export const getDictionary = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Data dictionary.', dictionary());
});

// GET /admin/data/runs
export const listRuns = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Collector runs.', await prisma.dataCollectionRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30 }));
});

// POST /admin/data/collect { mode: 'live' | 'full' }  (OPERATIONS)
// A full run reads every record, so it runs in the background; the page polls /runs.
export const startCollection = catchAsync(async (req: AuthRequest, res: Response) => {
  const mode = req.body?.mode === 'full' ? 'full' : 'live';
  const running = await prisma.dataCollectionRun.findFirst({
    where: { finishedAt: null, startedAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    select: { id: true, mode: true },
  });
  if (running) return apiResponse.error(res, `A ${running.mode} collection is already running. Wait for it to finish.`, 409);

  await audit(req, 'DATA_COLLECTED', 'DataEvent', mode, { mode });
  if (mode === 'live') {
    const r = await collectAndRecord('live', req.user!.userId);
    return apiResponse.success(res, `Collected ${r.inserted} new event(s).`, r);
  }
  void collectAndRecord('full', req.user!.userId).catch((err) => recordError('data-collector', 'Full data collection failed', err));
  return apiResponse.success(res, 'Full collection started. It runs in the background; refresh to see when it finishes.', { started: true }, 202);
});

// GET /admin/data/export/kpis.csv?days=30  (SUPER_ADMIN)
export const exportKpis = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to, days } = periodOf(req.query.days);
  const kpis = await computeKpis(from, to);
  await audit(req, 'DATA_EXPORTED', 'DataKpi', `kpis-${days}d`, { file: 'kpis.csv', days });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="gobuyme-kpis-${days}d-${to.toISOString().slice(0, 10)}.csv"`);
  res.send(toCsv(
    ['group', 'kpi', 'value', 'unit', 'formula', 'denominator', 'source', 'classification', 'note', 'from', 'to'],
    kpis.map((k) => [k.group, k.label, k.value, k.unit, k.formula, k.denominator, k.source, k.classification, k.note ?? '', from.toISOString(), to.toISOString()]),
  ));
});

// GET /admin/data/export/dictionary.csv  (SUPER_ADMIN)
export const exportDictionary = catchAsync(async (req: AuthRequest, res: Response) => {
  await audit(req, 'DATA_EXPORTED', 'DataDictionary', 'dictionary', { file: 'dictionary.csv' });
  const rows = dictionary().flatMap((m) => m.fields.map((f) => [m.model, m.table, f.name, f.type, f.required ? 'yes' : 'no', f.unique ? 'yes' : 'no', f.sensitivity, f.description ?? '']));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="gobuyme-data-dictionary.csv"');
  res.send(toCsv(['model', 'table', 'field', 'type', 'required', 'unique', 'sensitivity', 'description'], rows));
});

// ── Phase 2 reads ───────────────────────────────────────────────────────────────

// GET /admin/data/prices?days=30
export const getPrices = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to, days } = periodOf(req.query.days);
  const [levels, weeks, changes, stock] = await Promise.all([priceLevels(), priceWeeks(12), recentPriceChanges(from, to), stockouts(from, to)]);
  return apiResponse.success(res, 'Price history.', { from, to, days, levels, weeks, changes, stock });
});

// GET /admin/data/availability?days=7
export const getAvailability = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to } = periodOf(req.query.days, 7);
  return apiResponse.success(res, 'Availability.', await availability(from, to));
});

// GET /admin/data/searches?days=30
export const getSearchMisses = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to, days } = periodOf(req.query.days);
  return apiResponse.success(res, 'Searches that found nothing.', { from, to, days, ...(await searchMisses(from, to)) });
});

// GET /admin/data/attribution?days=90
export const getAttribution = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to, days } = periodOf(req.query.days, 90);
  return apiResponse.success(res, 'Sign-up attribution.', { from, to, days, ...(await attribution(from, to)) });
});
