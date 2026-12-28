import { Request, Response } from 'express';
import prisma from '../config/db';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { audienceWhere, isAudience, loggable, rank } from '../services/help/rules';
import { ensureHelpSeeded } from '../services/help/seed';
import { MAX_QUESTION, MIN_QUESTION, answerQuestion, dailyCapReached, helpAiEnabled } from '../services/help/ask.service';

// Public (no sign-in), so someone who cannot sign in can still read help. Searches and questions are
// logged without any account id so staff can see what is missing.

const listSelect = { slug: true, title: true, summary: true, category: true, audience: true } as const;
const searchSelect = { ...listSelect, body: true, keywords: true } as const;

type Card = { slug: string; title: string; summary: string; category: string; audience: string };
const card = ({ slug, title, summary, category, audience }: Card) => ({ slug, title, summary, category, audience });

const audienceOf = (v: unknown) => (isAudience(v) ? v : undefined);

export const listArticles = catchAsync(async (req: Request, res: Response) => {
  await ensureHelpSeeded();
  const audience = audienceOf(req.query.audience);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
  const where = { published: true, ...audienceWhere(audience) };
  const askEnabled = await helpAiEnabled();

  if (q) {
    const hits = rank(await prisma.helpArticle.findMany({ where, select: searchSelect }), q, 20);
    const log = loggable(q);
    // Fire and forget: a failed log must never break a search.
    if (log) void prisma.helpSearch.create({ data: { query: log, audience: audience ?? null, resultCount: hits.length } }).catch(() => undefined);
    return apiResponse.success(res, 'Articles found.', { articles: hits.map(card), query: q, askEnabled });
  }

  const rows = await prisma.helpArticle.findMany({ where, select: listSelect, orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }] });
  const categories = Array.from(new Set(rows.map((r) => r.category)));
  return apiResponse.success(res, 'Articles fetched.', { articles: rows.map(card), categories, askEnabled });
});

export const askQuestion = catchAsync(async (req: Request, res: Response) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (question.length < MIN_QUESTION || question.length > MAX_QUESTION) {
    return apiResponse.error(res, `Ask in a few words (up to ${MAX_QUESTION} characters).`, 400);
  }
  await ensureHelpSeeded();
  const audience = audienceOf(req.body?.audience);
  const pool = await prisma.helpArticle.findMany({ where: { published: true, ...audienceWhere(audience) }, select: searchSelect });

  // Over the cap, Ask still works: it shows the matching articles without an AI answer.
  const enabled = (await helpAiEnabled()) && !(await dailyCapReached());
  const out = await answerQuestion(question, pool, enabled);

  await prisma.helpQuestion
    .create({ data: { question: loggable(question), audience: audience ?? null, answered: out.answered, usedAi: out.called, sources: out.sources } })
    .catch(() => undefined);

  const articles = out.related.flatMap((slug) => pool.filter((p) => p.slug === slug)).map(card);
  return apiResponse.success(res, 'Answer.', { answered: out.answered, answer: out.answer, ai: out.ai, sources: out.sources, articles });
});

export const getArticle = catchAsync(async (req: Request, res: Response) => {
  await ensureHelpSeeded();
  const a = await prisma.helpArticle.findFirst({ where: { slug: req.params.slug, published: true } });
  if (!a) return apiResponse.error(res, 'Article not found.', 404);
  // A few neighbours in the same category, so a reader can keep going.
  const more = await prisma.helpArticle.findMany({
    where: { published: true, category: a.category, slug: { not: a.slug }, ...audienceWhere(a.audience) },
    select: listSelect,
    orderBy: { sortOrder: 'asc' },
    take: 4,
  });
  return apiResponse.success(res, 'Article fetched.', { article: { ...card(a), body: a.body, updatedAt: a.updatedAt }, related: more.map(card) });
});

export const sendFeedback = catchAsync(async (req: Request, res: Response) => {
  if (typeof req.body?.helpful !== 'boolean') return apiResponse.error(res, 'Say whether it helped.', 400);
  const { count } = await prisma.helpArticle.updateMany({
    where: { slug: req.params.slug, published: true },
    data: req.body.helpful ? { helpfulYes: { increment: 1 } } : { helpfulNo: { increment: 1 } },
  });
  if (!count) return apiResponse.error(res, 'Article not found.', 404);
  return apiResponse.success(res, 'Thank you.');
});
