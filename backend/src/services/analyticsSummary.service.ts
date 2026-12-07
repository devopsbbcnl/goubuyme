
import Anthropic from '@anthropic-ai/sdk';
import Joi from 'joi';
import { Prisma } from '@prisma/client';
import prisma from '../config/db';
import logger from '../utils/logger';
import { recordError } from '../utils/recordError';
import { verifyNumbers } from './smois/aiGuard';

// "Explain these numbers" for the admin analytics pages. The page sends the figures it is
// showing; Claude turns them into a plain-language read-out. Read-only and advisory: nothing is
// changed, and every number in the answer is checked against the figures sent, so anything the
// model made up is flagged to the reader instead of trusted.
//
// Privacy: the page payload is validated against a fixed schema with unknown keys stripped, so
// only aggregate counts reach the model, never names, emails, phone numbers or ids.
// Usage is logged to AuditLog (who, when, outcome) without the figures or the answer.

export type AnalyticsPage = 'onboarding' | 'app-usage';

const ACTION = 'ANALYTICS_AI_SUMMARY';
const MODEL = () => process.env.ANALYTICS_AI_MODEL || 'claude-opus-5-5';
const DAILY_LIMIT = () => Math.max(1, Number(process.env.ANALYTICS_AI_DAILY_LIMIT) || 20);
// `stub` (non-production only) answers from the figures without calling the API, for local testing.
const STUB = () => process.env.ANALYTICS_AI_PROVIDER === 'stub' && process.env.NODE_ENV !== 'production';
const ENABLED = () => process.env.ANALYTICS_AI_ENABLED !== 'false' && (STUB() || Boolean(process.env.ANTHROPIC_API_KEY));

// ─── What each page may send ────────────────────────────────────────────────

const num = Joi.number().allow(null);
const stageSchema = Joi.object({
  label: Joi.string().max(80).required(),
  count: Joi.number().required(),
  dropOffFromPrev: num,
  pctOfTop: num,
  pctOfPrev: num,
  medianHoursFromSignup: num,
  medianMinutesFromPrev: num,
});

const PAGE_SCHEMAS: Record<AnalyticsPage, Joi.ObjectSchema> = {
  onboarding: Joi.object({
    role: Joi.string().valid('VENDOR', 'RIDER', 'CUSTOMER').required(),
    window: Joi.string().max(40).required(),
    funnelMode: Joi.string().valid('snapshot', 'tracked').required(),
    cohortSize: num,
    stages: Joi.array().items(stageSchema).max(20).required(),
    stuck: Joi.object({
      stage: Joi.string().max(80).required(),
      olderThanHours: Joi.number().required(),
      total: Joi.number().required(),
    }).allow(null),
  }),
  'app-usage': Joi.object({
    windowDays: Joi.number().required(),
    totals: Joi.object({
      events: Joi.number(), people: Joi.number(), users: Joi.number(), devices: Joi.number(), sessions: Joi.number(),
    }).required(),
    dailyActive: Joi.array().items(Joi.object({ day: Joi.string().max(10), active: Joi.number() })).max(120),
    topEvents: Joi.array().items(Joi.object({ event: Joi.string().max(80), count: Joi.number(), people: Joi.number() })).max(30),
    topScreens: Joi.array().items(Joi.object({ screen: Joi.string().max(120), views: Joi.number() })).max(30),
    platforms: Joi.array().items(Joi.object({ platform: Joi.string().max(30), events: Joi.number(), people: Joi.number() })).max(10),
    funnel: Joi.object({ name: Joi.string().max(80), stages: Joi.array().items(stageSchema).max(10) }).allow(null),
    retention: Joi.object({
      name: Joi.string().max(80),
      cohorts: Joi.array().items(Joi.object({ weekStarting: Joi.string().max(10), size: Joi.number(), activeByWeek: Joi.array().items(Joi.number()).max(12) })).max(12),
    }).allow(null),
  }),
};

/** Keep only the fields the page is allowed to send. Returns null when the shape is wrong. */
export function cleanFacts(page: AnalyticsPage, data: unknown): Record<string, unknown> | null {
  const schema = PAGE_SCHEMAS[page];
  if (!schema) return null;
  const { value, error } = schema.validate(data, { stripUnknown: true, abortEarly: true });
  return error ? null : value;
}

// ─── Prompt ─────────────────────────────────────────────────────────────────

const PAGE_CONTEXT: Record<AnalyticsPage, string> = {
  onboarding:
    'Onboarding funnel for one account type on GoBuyMe, a food and goods delivery app in Nigeria. ' +
    'Stages run from sign-up to fully active (customers: verified email, first order; vendors: profile, documents, approval, first order; riders: documents, approval, first delivery). ' +
    '"snapshot" counts where accounts are now; "tracked" follows a cohort through recorded events. ' +
    'pctOfTop is the share of the first stage, dropOffFromPrev the people lost since the previous stage, medianHoursFromSignup the typical time to reach the stage. ' +
    '"stuck" is how many accounts have sat at one stage longer than the given hours.',
  'app-usage':
    'App usage for GoBuyMe, a food and goods delivery app in Nigeria, over the last windowDays days. ' +
    'totals.people counts distinct signed-in users and anonymous devices; dailyActive is people active per day. ' +
    'The funnel shows how many people reached each step, with pctOfPrev (share of the previous step) and medianMinutesFromPrev. ' +
    'Retention: for each weekly cohort, activeByWeek[0] is the cohort size and activeByWeek[n] how many of them were active again n weeks later (raw counts, not percentages).',
};

const SYSTEM_PROMPT = `You explain business analytics to GoBuyMe staff who are not data specialists.

Write in plain, everyday English. Short sentences. No jargon: say "people who signed up" rather than "acquisition cohort". When a term on the page needs explaining (for example "drop-off" or "retention"), explain it in a few words.

Rules for numbers:
- Only use numbers that appear in the data you are given. Copy them exactly as they appear there.
- Do not calculate new percentages, totals, averages or growth rates. If a comparison helps, describe it in words ("about half", "most", "far fewer") instead of computing a figure.
- If the data is too small or too short to support a conclusion (for example a handful of people, or only a few days), say so plainly rather than drawing one.
- Never guess at causes as facts. When you suggest a reason, mark it as a possibility ("this could mean", "worth checking whether").

Be useful: point to the one or two things that matter most, say what they mean for the business, and suggest practical next steps staff could take inside GoBuyMe (follow up with stuck vendors, check the checkout screen, and so on).`;

const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', description: 'One sentence: the single most important takeaway.' },
    overview: { type: 'string', description: 'Two to four sentences explaining what the page shows overall.' },
    keyPoints: {
      type: 'array',
      description: 'Three to five specific observations, most important first.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'A few words naming the observation.' },
          explanation: { type: 'string', description: 'What the numbers show and what it means, in one to three sentences.' },
        },
        required: ['title', 'explanation'],
        additionalProperties: false,
      },
    },
    watchOuts: { type: 'array', description: 'Problems or risks worth attention. Empty if none.', items: { type: 'string' } },
    nextSteps: { type: 'array', description: 'Up to three practical actions for staff. Empty if none.', items: { type: 'string' } },
    caveats: { type: 'array', description: 'Limits of the data (small numbers, short period). Empty if none.', items: { type: 'string' } },
  },
  required: ['headline', 'overview', 'keyPoints', 'watchOuts', 'nextSteps', 'caveats'],
  additionalProperties: false,
} as const;

export interface AnalyticsSummary {
  headline: string;
  overview: string;
  keyPoints: { title: string; explanation: string }[];
  watchOuts: string[];
  nextSteps: string[];
  caveats: string[];
}

/** All the prose in a summary, for checking its numbers. */
export const summaryText = (s: AnalyticsSummary): string =>
  [s.headline, s.overview, ...s.keyPoints.flatMap((k) => [k.title, k.explanation]), ...s.watchOuts, ...s.nextSteps, ...s.caveats].join('\n');

/** Canned answer built from the figures, used by the local `stub` provider. */
export function stubSummary(page: AnalyticsPage, facts: Record<string, unknown>): AnalyticsSummary {
  const stages = (facts.stages as { label: string; count: number }[] | undefined)
    ?? ((facts.funnel as { stages?: { label: string; count: number }[] } | null)?.stages ?? []);
  const first = stages[0];
  const last = stages[stages.length - 1];
  return {
    headline: `[TEST] Stub summary of the ${page} page.`,
    overview: first && last
      ? `[TEST] ${first.count} reached "${first.label}" and ${last.count} reached "${last.label}".`
      : '[TEST] No funnel stages were sent.',
    keyPoints: stages.slice(0, 3).map((s) => ({ title: s.label, explanation: `[TEST] ${s.count} people at this stage.` })),
    watchOuts: [],
    nextSteps: [],
    caveats: ['[TEST] Made by the local stub provider, not by Claude.'],
  };
}

// ─── Run ────────────────────────────────────────────────────────────────────

let anthropic: Anthropic | null = null;
const client = () => (anthropic ??= new Anthropic({ timeout: 120_000, maxRetries: 2 }));

const startOfLagosDay = (now = new Date()): Date => {
  const lagos = new Date(now.getTime() + 3_600_000); // Africa/Lagos is UTC+1, no DST
  return new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) - 3_600_000);
};

const usedToday = (userId: string) =>
  prisma.auditLog.count({
    where: { userId, action: ACTION, createdAt: { gte: startOfLagosDay() }, meta: { path: ['status'], equals: 'OK' } },
  });

const log = (userId: string, page: AnalyticsPage, meta: Record<string, unknown>, ip?: string) =>
  prisma.auditLog.create({ data: { userId, action: ACTION, entity: 'Analytics', entityId: page, meta: meta as object, ip } })
    .catch((err) => recordError('analyticsSummary', 'audit log failed', err));

export type SummaryResult =
  | { ok: true; summary: AnalyticsSummary; unverified: string[]; remainingToday: number; model: string }
  | { ok: false; status: number; message: string };

interface SummaryInput { userId: string; page: AnalyticsPage; data: unknown; ip?: string }
type Prepared = { ok: true; input: SummaryInput; facts: Record<string, unknown>; used: number; limit: number };

/** The quick checks (switched on, valid figures, daily limit), answered before any AI call. */
async function prepare(input: SummaryInput): Promise<Prepared | { ok: false; status: number; message: string }> {
  if (!ENABLED()) return { ok: false, status: 503, message: 'AI summaries are not set up on the server yet.' };

  const facts = cleanFacts(input.page, input.data);
  if (!facts) return { ok: false, status: 400, message: 'These figures could not be summarised.' };

  const limit = DAILY_LIMIT();
  const used = await usedToday(input.userId) + await runningFor(input.userId);
  if (used >= limit) {
    return { ok: false, status: 429, message: `You have used your ${limit} AI summaries for today. The limit resets at midnight.` };
  }
  return { ok: true, input, facts, used, limit };
}

/** Readable reason for an API failure, so admins (and whoever fixes it) know what to do. */
const failureMessage = (err: unknown): string => {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return 'The AI service rejected the server’s API key. Ask a super admin to check ANTHROPIC_API_KEY.';
  }
  if (err instanceof Anthropic.RateLimitError) return 'The AI service is busy. Please try again in a minute.';
  if (err instanceof Anthropic.APIConnectionError) return 'The server could not reach the AI service. Please try again.';
  return 'The AI summary failed. Please try again in a moment.';
};

export async function summarizeAnalytics(input: SummaryInput): Promise<SummaryResult> {
  const prepared = await prepare(input);
  return prepared.ok ? run(prepared) : prepared;
}

// ─── Background jobs ────────────────────────────────────────────────────────
// A summary takes longer than the admin's hosting allows one request to run (Netlify answers
// 502 after about 10 s), so the request starts a job and the page polls for the result.

// Jobs live in the database, not memory: production runs more than one backend instance, and the
// page's polls can reach a different one from the instance doing the work.
type Job = { status: 'running' } | { status: 'done'; result: SummaryResult };
const JOB_TTL_MS = 15 * 60_000;
// A job still RUNNING after this long was lost (its instance restarted); report it as failed.
const JOB_STALE_MS = 3 * 60_000;

const runningFor = async (userId: string) =>
  prisma.analyticsSummaryJob.count({
    where: { userId, status: 'RUNNING', createdAt: { gte: new Date(Date.now() - JOB_STALE_MS) } },
  });

const sweep = () =>
  prisma.analyticsSummaryJob.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - JOB_TTL_MS) } } })
    .catch((err) => recordError('analyticsSummary', 'job cleanup failed', err));

/** Check the request now; if it passes, start the summary in the background and return its id. */
export async function startSummaryJob(input: SummaryInput):
  Promise<{ ok: true; jobId: string } | { ok: false; status: number; message: string }> {
  void sweep();
  const prepared = await prepare(input);
  if (!prepared.ok) return prepared;
  const job = await prisma.analyticsSummaryJob.create({ data: { userId: input.userId, page: input.page } });
  void run(prepared).then((result) =>
    prisma.analyticsSummaryJob.update({
      where: { id: job.id },
      data: result.ok
        ? { status: 'DONE', result: result as unknown as Prisma.InputJsonValue }
        : { status: 'FAILED', message: result.message },
    }),
  ).catch((err) => recordError('analyticsSummary', 'saving job result failed', err, { jobId: job.id }));
  return { ok: true, jobId: job.id };
}

/** A job's state, only for the admin who started it. Null when unknown, expired or not theirs. */
export async function getSummaryJob(jobId: string, userId: string): Promise<Job | null> {
  const job = await prisma.analyticsSummaryJob.findFirst({ where: { id: jobId, userId } });
  if (!job) return null;
  if (job.status === 'DONE' && job.result) return { status: 'done', result: job.result as unknown as SummaryResult };
  if (job.status === 'FAILED') return { status: 'done', result: { ok: false, status: 502, message: job.message ?? 'The AI summary failed.' } };
  if (Date.now() - job.createdAt.getTime() > JOB_STALE_MS) {
    return { status: 'done', result: { ok: false, status: 502, message: 'The summary was interrupted. Please run it again.' } };
  }
  return { status: 'running' };
}

async function run({ input, facts, used, limit }: Prepared): Promise<SummaryResult> {
  const started = Date.now();
  const model = STUB() ? 'stub' : MODEL();
  try {
    let summary: AnalyticsSummary;
    if (STUB()) {
      summary = stubSummary(input.page, facts);
    } else {
      const res = await client().beta.messages.create({
        model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SUMMARY_SCHEMA } },
        system: SYSTEM_PROMPT,
        messages: [{
          role: 'user',
          content: `About this page: ${PAGE_CONTEXT[input.page]}\n\nFigures shown on the page (JSON):\n${JSON.stringify(facts, null, 2)}`,
        }],
      });
      if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
        logger.warn('analyticsSummary: model did not complete', { stopReason: res.stop_reason });
        await log(input.userId, input.page, { status: 'INCOMPLETE', model, durationMs: Date.now() - started }, input.ip);
        return { ok: false, status: 502, message: 'The AI could not finish this summary. Please try again.' };
      }
      const text = res.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')?.text ?? '';
      summary = JSON.parse(text) as AnalyticsSummary;
    }

    const { unverified } = verifyNumbers(summaryText(summary), facts);
    await log(input.userId, input.page, { status: 'OK', model, unverifiedCount: unverified.length, durationMs: Date.now() - started }, input.ip);
    return { ok: true, summary, unverified, remainingToday: Math.max(0, limit - used - 1), model };
  } catch (err) {
    recordError('analyticsSummary', 'summary failed', err, { page: input.page });
    await log(input.userId, input.page, { status: 'ERROR', model, durationMs: Date.now() - started }, input.ip);
    return { ok: false, status: 502, message: failureMessage(err) };
  }
}
