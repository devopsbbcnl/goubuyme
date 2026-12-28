/**
 * Help centre rules (articles written in admin, read by the website and the app). Pure.
 *
 * Body format is deliberately tiny so web and mobile render it the same way without a markdown
 * library: a blank line starts a paragraph; "## " is a heading; "- " a bullet; "1. " a numbered
 * step; **bold** inside any line. Nothing else (no HTML, no links, no images).
 */

export const HELP_AUDIENCES = ['ALL', 'CUSTOMER', 'VENDOR', 'RIDER', 'COMPANY'] as const;
export type HelpAudienceValue = (typeof HELP_AUDIENCES)[number];

export const MAX_HELP_TITLE = 120;
export const MAX_HELP_SUMMARY = 240;
export const MAX_HELP_BODY = 8000;
export const MAX_HELP_CATEGORY = 60;

/** Slugs are part of web addresses, so they stay simple. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const isAudience = (v: unknown): v is HelpAudienceValue => typeof v === 'string' && (HELP_AUDIENCES as readonly string[]).includes(v);

/** Articles for one audience: the ones for everyone plus that audience's own. No audience = every one. */
export function audienceWhere(audience?: string | null): { audience?: { in: string[] } } {
  if (!audience || !isAudience(audience) || audience === 'ALL') return {};
  return { audience: { in: ['ALL', audience] } };
}

/** Words only: never keep an email address or a phone-number-like string someone typed. */
export function loggable(text: string): string | null {
  const q = text.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 100);
  if (q.length < 3 || /@|\d[\d\s-]{5,}\d/.test(q)) return null;
  return q;
}

// ── Search ───────────────────────────────────────────────────────────────────

const STOP = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'it', 'my', 'me', 'i', 'we', 'you',
  'do', 'does', 'did', 'how', 'what', 'why', 'when', 'where', 'can', 'could', 'should', 'would', 'with', 'from', 'this', 'that', 'there',
  'not', 'no', 'get', 'got', 'have', 'has', 'am', 'if', 'so', 'but', 'about', 'any', 'your', 'our'
]);

const stem = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function tokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9₦\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 1 && !STOP.has(w))
        .map(stem)
    )
  );
}

export interface SearchableArticle {
  title: string;
  summary: string;
  body: string;
  category: string;
  keywords: string[];
}

/** 0 = no match. Words in the title and keywords count most, the body least. */
export function scoreArticle(a: SearchableArticle, words: string[]): number {
  if (!words.length) return 0;
  const title = tokens(a.title);
  const keys = tokens(a.keywords.join(' '));
  const cat = tokens(a.category);
  const summary = tokens(a.summary);
  const body = new Set(tokens(a.body));
  let score = 0;
  let hit = 0;
  for (const w of words) {
    let s = 0;
    if (title.includes(w)) s += 6;
    if (keys.includes(w)) s += 5;
    if (cat.includes(w)) s += 2;
    if (summary.includes(w)) s += 2;
    if (body.has(w)) s += 1;
    if (s > 0) hit += 1;
    score += s;
  }
  // Matching more of the words matters more than matching one of them hard.
  return score * (0.5 + hit / words.length);
}

export function rank<T extends SearchableArticle>(articles: T[], query: string, limit = 20): T[] {
  const words = tokens(query);
  return articles
    .map((a) => ({ a, s: scoreArticle(a, words) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s)
    .slice(0, limit)
    .map((x) => x.a);
}

/** What a plain-text preview of an article body looks like (for search snippets). */
export function plainText(body: string): string {
  return body
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^(\s*)([-*]|\d+\.)\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
