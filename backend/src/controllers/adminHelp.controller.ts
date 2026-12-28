import { Response } from 'express';
import Joi from 'joi';
import prisma from '../config/db';
import { AuthRequest } from '../middleware/auth.middleware';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { getPlatformSettings, updatePlatformSettings } from '../services/settings.service';
import { HELP_AUDIENCES, MAX_HELP_BODY, MAX_HELP_CATEGORY, MAX_HELP_SUMMARY, MAX_HELP_TITLE, SLUG_RE } from '../services/help/rules';
import { ensureHelpSeeded } from '../services/help/seed';
import { dailyCap, helpAiConfigured, helpModel } from '../services/help/ask.service';

const fields = {
  audience: Joi.string().valid(...HELP_AUDIENCES),
  category: Joi.string().trim().min(2).max(MAX_HELP_CATEGORY),
  title: Joi.string().trim().min(3).max(MAX_HELP_TITLE),
  summary: Joi.string().trim().min(3).max(MAX_HELP_SUMMARY),
  body: Joi.string().trim().min(10).max(MAX_HELP_BODY),
  keywords: Joi.array().items(Joi.string().trim().max(40)).max(20),
  sortOrder: Joi.number().integer().min(0).max(100000),
  published: Joi.boolean(),
};
const createSchema = Joi.object({
  ...fields,
  slug: Joi.string().pattern(SLUG_RE).max(80).required(),
  audience: fields.audience.required(),
  category: fields.category.required(),
  title: fields.title.required(),
  summary: fields.summary.required(),
  body: fields.body.required(),
});
const updateSchema = Joi.object(fields).min(1);

const audit = (req: AuthRequest, action: string, entityId: string, meta: object) =>
  prisma.auditLog.create({ data: { userId: req.user!.userId, action, entity: 'HelpArticle', entityId, meta, ip: req.ip } });

const staffName = async (userId: string) => (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? null;

export const listHelp = catchAsync(async (_req: AuthRequest, res: Response) => {
  await ensureHelpSeeded();
  const [articles, settings] = await Promise.all([
    prisma.helpArticle.findMany({ orderBy: [{ audience: 'asc' }, { sortOrder: 'asc' }, { title: 'asc' }] }),
    getPlatformSettings(),
  ]);
  return apiResponse.success(res, 'Help articles.', {
    articles,
    ask: { enabled: settings.helpAskEnabled, configured: helpAiConfigured(), model: helpModel(), dailyCap: dailyCap() },
  });
});

/** What people looked for in the last 30 days and did not find, and articles marked unhelpful. */
export const helpInsights = catchAsync(async (_req: AuthRequest, res: Response) => {
  const since = new Date(Date.now() - 30 * 24 * 3600_000);
  const day = new Date(Date.now() - 24 * 3600_000);
  const [misses, unanswered, asked, answered, paid30, paid24, unhelpful] = await Promise.all([
    prisma.helpSearch.groupBy({ by: ['query'], where: { createdAt: { gt: since }, resultCount: 0 }, _count: { query: true }, orderBy: { _count: { query: 'desc' } }, take: 20 }),
    prisma.helpQuestion.findMany({ where: { createdAt: { gt: since }, answered: false, question: { not: null } }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, question: true, audience: true, createdAt: true } }),
    prisma.helpQuestion.count({ where: { createdAt: { gt: since } } }),
    prisma.helpQuestion.count({ where: { createdAt: { gt: since }, answered: true } }),
    prisma.helpQuestion.count({ where: { createdAt: { gt: since }, usedAi: true } }),
    prisma.helpQuestion.count({ where: { createdAt: { gt: day }, usedAi: true } }),
    prisma.helpArticle.findMany({ where: { helpfulNo: { gt: 0 } }, orderBy: { helpfulNo: 'desc' }, take: 10, select: { id: true, title: true, helpfulYes: true, helpfulNo: true } }),
  ]);
  return apiResponse.success(res, 'Help insights.', {
    searchesWithNothing: misses.map((m) => ({ query: m.query, times: m._count.query })),
    unanswered,
    questions30d: asked,
    answered30d: answered,
    aiCalls30d: paid30,
    aiCalls24h: paid24,
    unhelpful,
  });
});

export const createHelp = catchAsync(async (req: AuthRequest, res: Response) => {
  const { error, value } = createSchema.validate(req.body);
  if (error) return apiResponse.error(res, error.message, 400);
  if (await prisma.helpArticle.findUnique({ where: { slug: value.slug }, select: { id: true } })) {
    return apiResponse.error(res, 'An article with that web address already exists.', 409);
  }
  const article = await prisma.helpArticle.create({ data: { ...value, origin: 'ADMIN', updatedBy: await staffName(req.user!.userId) } });
  await audit(req, 'HELP_ARTICLE_CREATED', article.id, { title: article.title });
  return apiResponse.success(res, 'Article created.', article, 201);
});

export const updateHelp = catchAsync(async (req: AuthRequest, res: Response) => {
  const { error, value } = updateSchema.validate(req.body);
  if (error) return apiResponse.error(res, error.message, 400);
  const current = await prisma.helpArticle.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!current) return apiResponse.error(res, 'Article not found.', 404);
  const article = await prisma.helpArticle.update({ where: { id: current.id }, data: { ...value, updatedBy: await staffName(req.user!.userId) } });
  await audit(req, 'HELP_ARTICLE_UPDATED', article.id, { title: article.title, changed: Object.keys(value), published: article.published });
  return apiResponse.success(res, 'Article saved.', article);
});

export const deleteHelp = catchAsync(async (req: AuthRequest, res: Response) => {
  const a = await prisma.helpArticle.findUnique({ where: { id: req.params.id }, select: { id: true, title: true, origin: true } });
  if (!a) return apiResponse.error(res, 'Article not found.', 404);
  // A deleted starter article would be seeded again at the next restart, so it is only hidden.
  if (a.origin === 'SEED') return apiResponse.error(res, 'Starter articles cannot be deleted. Unpublish it instead.', 409);
  await prisma.helpArticle.delete({ where: { id: a.id } });
  await audit(req, 'HELP_ARTICLE_DELETED', a.id, { title: a.title });
  return apiResponse.success(res, 'Article deleted.');
});

export const setAsk = catchAsync(async (req: AuthRequest, res: Response) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return apiResponse.error(res, 'Say on or off.', 400);
  if (enabled && !helpAiConfigured()) return apiResponse.error(res, 'No Anthropic API key is set on the server.', 409);
  await updatePlatformSettings({ helpAskEnabled: enabled });
  await audit(req, enabled ? 'HELP_ASK_ENABLED' : 'HELP_ASK_DISABLED', 'default', {});
  return apiResponse.success(res, enabled ? 'Ask is on.' : 'Ask is off.', { enabled });
});
