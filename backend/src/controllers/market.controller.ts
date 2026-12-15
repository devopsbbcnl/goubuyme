/**
 * Admin Market intelligence (/admin/market). Reads: every admin role. Changes: OPERATIONS,
 * audited MARKET_DATA_CHANGED. Models export: SUPER_ADMIN (audited DATA_EXPORTED).
 */
import { Response } from 'express';
import Joi from 'joi';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { AuthRequest } from '../middleware/auth.middleware';
import { audit, periodOf } from './dataIntel.controller';
import { toCsv } from '../services/data/csv';
import { priceLevels, priceWeeks } from '../services/data/phase2';
import { acquisition, affordability, byState, liveSignals, penetration, summary } from '../services/market/marketIntel';
import { modelFigures, modelProblem } from '../services/market/rules';

const SEGMENTS = ['ALL_CONSUMERS', 'URBAN_HOUSEHOLDS', 'STUDENTS', 'WORKING_PROFESSIONALS', 'OFFICES', 'RESTAURANTS', 'SUPERMARKETS', 'PHARMACIES', 'BAKERIES', 'DRINKS_SELLERS', 'BUTCHERS', 'GAS_RETAILERS', 'DELIVERY_RIDERS'];
const STREAMS = ['VENDOR_COMMISSION', 'DELIVERY_FEES', 'PROMOTED_LISTINGS', 'ADVERTISING', 'SUBSCRIPTIONS', 'LOGISTICS_SERVICES'];
const GEO = ['COUNTRY', 'STATE', 'CITY'];
const text = (max = 2000) => Joi.string().trim().max(max);
const optText = (max = 2000) => Joi.string().trim().max(max).allow('', null);
const optDate = Joi.date().iso().allow(null);

/** Validates against a schema; sends 400 and returns null when invalid. */
function check<T>(res: Response, schema: Joi.ObjectSchema, body: unknown): T | null {
  const { value, error } = schema.validate(body, { abortEarly: true, stripUnknown: true, convert: true });
  if (error) {
    apiResponse.error(res, error.details[0].message.replace(/"/g, ''), 400);
    return null;
  }
  return value as T;
}
const blankToNull = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v])) as T;

// ── Summary and computed views ─────────────────────────────────────────────────

export const getSummary = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Market summary.', await summary());
});

export const getStates = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to } = periodOf(req.query.days, 90);
  return apiResponse.success(res, 'Market by state.', await byState(from, to));
});

export const getPrices = catchAsync(async (_req: AuthRequest, res: Response) => {
  const [levels, weeks] = await Promise.all([priceLevels(), priceWeeks(12)]);
  return apiResponse.success(res, 'Prices.', { levels, weeks });
});

export const getAffordability = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to } = periodOf(req.query.days, 90);
  return apiResponse.success(res, 'Affordability.', await affordability(from, to));
});

export const getSignals = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Live signals.', await liveSignals());
});

export const getAcquisition = catchAsync(async (req: AuthRequest, res: Response) => {
  const { from, to } = periodOf(req.query.days, 90);
  return apiResponse.success(res, 'Acquisition cost.', await acquisition(from, to));
});

// ── Datasets and data points ──────────────────────────────────────────────────

const datasetSchema = Joi.object({
  name: text(200).required(), publisher: text(200).required(), originalSource: optText(300), url: Joi.string().trim().uri({ scheme: ['http', 'https'] }).max(500).allow('', null),
  publishedAt: optDate, periodStart: optDate, periodEnd: optDate, coverage: text(300).required(), populationCovered: optText(300),
  methodology: optText(), units: optText(200), updateFrequency: optText(100), licence: optText(200),
  reliability: Joi.string().valid('HIGH', 'MEDIUM', 'LOW', 'UNKNOWN').default('UNKNOWN'), limitations: optText(),
});

export const listDatasets = catchAsync(async (_req: AuthRequest, res: Response) => {
  const rows = await prisma.externalDataset.findMany({ orderBy: { createdAt: 'desc' }, include: { points: { orderBy: [{ metric: 'asc' }, { geography: 'asc' }] } } });
  return apiResponse.success(res, 'Datasets.', rows);
});

export const createDataset = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, datasetSchema, req.body);
  if (!v) return;
  const row = await prisma.externalDataset.create({ data: { ...blankToNull(v), createdById: req.user!.userId } as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'ExternalDataset', row.id, { op: 'create', name: row.name });
  return apiResponse.success(res, 'Dataset recorded.', row, 201);
});

export const updateDataset = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, datasetSchema, req.body);
  if (!v) return;
  const row = await prisma.externalDataset.update({ where: { id: req.params.id }, data: blankToNull(v) as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'ExternalDataset', row.id, { op: 'update' });
  return apiResponse.success(res, 'Dataset updated.', row);
});

export const deleteDataset = catchAsync(async (req: AuthRequest, res: Response) => {
  const points = await prisma.marketDataPoint.count({ where: { datasetId: req.params.id } });
  if (points > 0) return apiResponse.error(res, 'This dataset has figures. Delete its figures first.', 409);
  await prisma.externalDataset.delete({ where: { id: req.params.id } });
  await audit(req, 'MARKET_DATA_CHANGED', 'ExternalDataset', req.params.id, { op: 'delete' });
  return apiResponse.success(res, 'Dataset deleted.');
});

const pointSchema = Joi.object({
  metric: Joi.string().trim().lowercase().pattern(/^[a-z][a-z0-9_]{1,60}$/).required().messages({ 'string.pattern.base': 'metric must be lower_snake_case, e.g. households' }),
  geoLevel: Joi.string().valid(...GEO).required(), geography: text(120).required(), value: Joi.number().required(), unit: text(60).required(),
  period: text(40).required(), notes: optText(500),
});

export const createPoint = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, pointSchema, req.body);
  if (!v) return;
  const ds = await prisma.externalDataset.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!ds) return apiResponse.error(res, 'Dataset not found.', 404);
  const row = await prisma.marketDataPoint.create({ data: { ...blankToNull(v), datasetId: ds.id } as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketDataPoint', row.id, { op: 'create', metric: row.metric, geography: row.geography });
  return apiResponse.success(res, 'Figure recorded.', row, 201);
});

export const updatePoint = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, pointSchema, req.body);
  if (!v) return;
  const row = await prisma.marketDataPoint.update({ where: { id: req.params.id }, data: blankToNull(v) as never });
  // A model resting on this figure is no longer validated.
  await prisma.marketModel.updateMany({ where: { OR: [{ unitsPointId: row.id }, { valuePointId: row.id }] }, data: { lastValidatedAt: null, validatedById: null } });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketDataPoint', row.id, { op: 'update' });
  return apiResponse.success(res, 'Figure updated.', row);
});

export const deletePoint = catchAsync(async (req: AuthRequest, res: Response) => {
  const used = await prisma.marketModel.count({ where: { OR: [{ unitsPointId: req.params.id }, { valuePointId: req.params.id }] } });
  if (used > 0) return apiResponse.error(res, `A market model uses this figure (${used}). Change the model first.`, 409);
  await prisma.marketDataPoint.delete({ where: { id: req.params.id } });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketDataPoint', req.params.id, { op: 'delete' });
  return apiResponse.success(res, 'Figure deleted.');
});

// ── Models ────────────────────────────────────────────────────────────────────

const modelSchema = Joi.object({
  name: text(200).required(), segment: Joi.string().valid(...SEGMENTS).required(), stream: Joi.string().valid(...STREAMS).required(),
  geoLevel: Joi.string().valid(...GEO).required(), geography: text(120).required(), year: Joi.number().integer().min(2000).max(2100).required(),
  unitLabel: text(120).required(), units: Joi.number().min(0).required(), unitsPointId: Joi.string().allow('', null), unitsAssumption: optText(),
  valuePerUnit: Joi.number().min(0).required(), valuePointId: Joi.string().allow('', null), valueAssumption: optText(),
  serviceableShare: Joi.number().min(0).max(1).required(), serviceableReason: optText(), obtainableShare: Joi.number().min(0).max(1).required(), obtainableReason: optText(),
  horizonYears: Joi.number().integer().min(1).max(20).default(3), methodology: optText(), confidence: Joi.string().valid('HIGH', 'MEDIUM', 'LOW').default('LOW'),
});

async function pointsExist(v: { unitsPointId?: string | null; valuePointId?: string | null }) {
  const ids = [v.unitsPointId, v.valuePointId].filter((x): x is string => !!x);
  if (!ids.length) return true;
  return (await prisma.marketDataPoint.count({ where: { id: { in: ids } } })) === new Set(ids).size;
}

export const listModels = catchAsync(async (_req: AuthRequest, res: Response) => {
  const models = await prisma.marketModel.findMany({ orderBy: [{ year: 'desc' }, { createdAt: 'desc' }] });
  const pointIds = [...new Set(models.flatMap((m) => [m.unitsPointId, m.valuePointId]).filter((x): x is string => !!x))];
  const points = await prisma.marketDataPoint.findMany({ where: { id: { in: pointIds } }, include: { dataset: { select: { name: true, publisher: true, reliability: true } } } });
  const byId = new Map(points.map((p) => [p.id, p]));
  const rows = await Promise.all(models.map(async (m) => ({
    ...m,
    figures: modelFigures(m),
    penetration: await penetration(m),
    unitsPoint: m.unitsPointId ? byId.get(m.unitsPointId) ?? null : null,
    valuePoint: m.valuePointId ? byId.get(m.valuePointId) ?? null : null,
  })));
  return apiResponse.success(res, 'Market models.', rows);
});

export const createModel = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, modelSchema, req.body);
  if (!v) return;
  const data = blankToNull(v);
  const problem = modelProblem(data as never);
  if (problem) return res.status(400).json({ status: 'error', code: 'NEEDS_SOURCE', message: problem });
  if (!(await pointsExist(data as never))) return apiResponse.error(res, 'A cited figure does not exist.', 400);
  const row = await prisma.marketModel.create({ data: { ...data, createdById: req.user!.userId } as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketModel', row.id, { op: 'create', name: row.name });
  return apiResponse.success(res, 'Model saved.', row, 201);
});

export const updateModel = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, modelSchema, req.body);
  if (!v) return;
  const data = blankToNull(v);
  const problem = modelProblem(data as never);
  if (problem) return res.status(400).json({ status: 'error', code: 'NEEDS_SOURCE', message: problem });
  if (!(await pointsExist(data as never))) return apiResponse.error(res, 'A cited figure does not exist.', 400);
  // Any edit clears "validated": someone has to look again.
  const row = await prisma.marketModel.update({ where: { id: req.params.id }, data: { ...data, lastValidatedAt: null, validatedById: null } as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketModel', row.id, { op: 'update' });
  return apiResponse.success(res, 'Model updated. Validate it again when it has been checked.', row);
});

export const validateModel = catchAsync(async (req: AuthRequest, res: Response) => {
  const row = await prisma.marketModel.update({ where: { id: req.params.id }, data: { lastValidatedAt: new Date(), validatedById: req.user!.userId } });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketModel', row.id, { op: 'validate' });
  return apiResponse.success(res, 'Model marked as checked.', row);
});

export const deleteModel = catchAsync(async (req: AuthRequest, res: Response) => {
  await prisma.marketModel.delete({ where: { id: req.params.id } });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketModel', req.params.id, { op: 'delete' });
  return apiResponse.success(res, 'Model deleted.');
});

export const exportModels = catchAsync(async (req: AuthRequest, res: Response) => {
  const models = await prisma.marketModel.findMany({ orderBy: [{ year: 'desc' }] });
  await audit(req, 'DATA_EXPORTED', 'MarketModel', 'models', { file: 'market-models.csv' });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="gobuyme-market-models.csv"');
  res.send(toCsv(
    ['name', 'segment', 'stream', 'geo_level', 'geography', 'year', 'unit', 'units', 'units_source', 'value_per_unit', 'value_source', 'serviceable_share', 'serviceable_reason', 'obtainable_share', 'obtainable_reason', 'horizon_years', 'tam', 'sam', 'som', 'basis', 'confidence', 'validated_at'],
    models.map((m) => {
      const f = modelFigures(m);
      return [m.name, m.segment, m.stream, m.geoLevel, m.geography, m.year, m.unitLabel, m.units, m.unitsPointId ? `data point ${m.unitsPointId}` : `assumption: ${m.unitsAssumption}`,
        m.valuePerUnit, m.valuePointId ? `data point ${m.valuePointId}` : `assumption: ${m.valueAssumption}`, m.serviceableShare, m.serviceableReason, m.obtainableShare, m.obtainableReason,
        m.horizonYears, f.tam, f.sam, f.som, f.basis, m.confidence, m.lastValidatedAt];
    }),
  ));
});

// ── Opportunities ─────────────────────────────────────────────────────────────

const OPP_TYPES = ['CATEGORY_GAP', 'UNMET_SEARCH', 'DOMINANT_VENDOR', 'HIGH_PRICES', 'RIDER_SHORTAGE', 'NO_RIDERS', 'OTHER'];
const oppSchema = Joi.object({
  type: Joi.string().valid(...OPP_TYPES).required(), title: text(200).required(), state: optText(60), location: optText(120),
  segment: Joi.string().valid(...SEGMENTS).allow(null, ''), supportingData: text(3000).required(), estimatedDemand: optText(500),
  estimatedValueNaira: Joi.number().min(0).allow(null), confidence: Joi.string().valid('HIGH', 'MEDIUM', 'LOW').default('LOW'),
  recommendedAction: text(1000).required(), responsibleTeam: optText(120),
  status: Joi.string().valid('IDENTIFIED', 'INVESTIGATING', 'PURSUING', 'WON', 'DROPPED').default('IDENTIFIED'), outcome: optText(2000), signalKey: optText(200),
});

export const listOpportunities = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Opportunities.', await prisma.marketOpportunity.findMany({ orderBy: [{ updatedAt: 'desc' }] }));
});

const outcomeProblem = (v: { status?: string; outcome?: string | null }) =>
  (v.status === 'WON' || v.status === 'DROPPED') && !v.outcome?.trim() ? 'Say what happened (the outcome) before marking it won or dropped.' : null;

export const createOpportunity = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, oppSchema, req.body);
  if (!v) return;
  const data = blankToNull(v) as { status?: string; outcome?: string | null; signalKey?: string | null };
  const p = outcomeProblem(data);
  if (p) return apiResponse.error(res, p, 400);
  if (data.signalKey && (await prisma.marketOpportunity.findFirst({ where: { signalKey: data.signalKey }, select: { id: true } }))) {
    return apiResponse.error(res, 'This signal is already recorded as an opportunity.', 409);
  }
  const row = await prisma.marketOpportunity.create({ data: { ...data, createdById: req.user!.userId } as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketOpportunity', row.id, { op: 'create', type: row.type });
  return apiResponse.success(res, 'Opportunity recorded.', row, 201);
});

export const updateOpportunity = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, oppSchema, req.body);
  if (!v) return;
  const data = blankToNull(v) as { status?: string; outcome?: string | null };
  const p = outcomeProblem(data);
  if (p) return apiResponse.error(res, p, 400);
  const row = await prisma.marketOpportunity.update({ where: { id: req.params.id }, data: data as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketOpportunity', row.id, { op: 'update', status: row.status });
  return apiResponse.success(res, 'Opportunity updated.', row);
});

export const deleteOpportunity = catchAsync(async (req: AuthRequest, res: Response) => {
  await prisma.marketOpportunity.delete({ where: { id: req.params.id } });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketOpportunity', req.params.id, { op: 'delete' });
  return apiResponse.success(res, 'Opportunity deleted.');
});

// ── Marketing spend ───────────────────────────────────────────────────────────

const spendSchema = Joi.object({
  channel: text(80).required(), campaignName: text(200).required(),
  sourceKey: Joi.string().trim().lowercase().pattern(/^[a-z0-9._-]{2,40}$/).allow('', null).messages({ 'string.pattern.base': 'source key: lower case letters, numbers, dot, dash (e.g. instagram)' }),
  campaignKey: Joi.string().trim().lowercase().pattern(/^[a-z0-9._-]{2,40}$/).allow('', null), state: optText(60),
  periodStart: Joi.date().iso().required(), periodEnd: Joi.date().iso().min(Joi.ref('periodStart')).required(),
  amountNaira: Joi.number().min(0).required(), leads: Joi.number().integer().min(0).allow(null), notes: optText(1000),
});

export const listSpend = catchAsync(async (_req: AuthRequest, res: Response) => {
  return apiResponse.success(res, 'Marketing spend.', await prisma.marketingSpend.findMany({ orderBy: { periodStart: 'desc' } }));
});

export const createSpend = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, spendSchema, req.body);
  if (!v) return;
  const row = await prisma.marketingSpend.create({ data: { ...blankToNull(v), createdById: req.user!.userId } as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketingSpend', row.id, { op: 'create', amount: row.amountNaira });
  return apiResponse.success(res, 'Spend recorded.', row, 201);
});

export const updateSpend = catchAsync(async (req: AuthRequest, res: Response) => {
  const v = check<Record<string, unknown>>(res, spendSchema, req.body);
  if (!v) return;
  const row = await prisma.marketingSpend.update({ where: { id: req.params.id }, data: blankToNull(v) as never });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketingSpend', row.id, { op: 'update' });
  return apiResponse.success(res, 'Spend updated.', row);
});

export const deleteSpend = catchAsync(async (req: AuthRequest, res: Response) => {
  await prisma.marketingSpend.delete({ where: { id: req.params.id } });
  await audit(req, 'MARKET_DATA_CHANGED', 'MarketingSpend', req.params.id, { op: 'delete' });
  return apiResponse.success(res, 'Spend deleted.');
});
