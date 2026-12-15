/**
 * Searches that found nothing: the unmet-demand signal for market intelligence. Decided
 * 2026-12-14: keep only the text of searches with no results, cleaned, never with the account,
 * and not at all for people who switched analytics off. Anything that looks like an email, a
 * phone number or a link is dropped. Rows follow the app_events retention window.
 */
import prisma from '../../config/db';
import { isAnalyticsAllowed } from '../analytics.service';
import { normalizeState } from '../../utils/nigeriaStates';
import { recordError } from '../../utils/recordError';

/** The text to keep, or null when it must not be stored. Pure. */
export function cleanSearchTerm(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  if (t.length < 2 || t.length > 60) return null;
  if (t.includes('@')) return null; // email
  if ((t.match(/\d/g) ?? []).length >= 7) return null; // phone, account or card number
  if (/https?:|www\.|\.com\b|\.ng\b/.test(t)) return null; // links
  return t;
}

/** Fire-and-forget: never slows or breaks a search. */
export function recordSearchMiss(input: { term: unknown; state?: string | null; category?: string | null; searchType: string; userId?: string | null }): void {
  const term = cleanSearchTerm(input.term);
  if (!term) return;
  void (async () => {
    try {
      if (input.userId && !(await isAnalyticsAllowed(input.userId))) return;
      await prisma.searchMiss.create({
        data: {
          term,
          state: normalizeState(input.state ?? null),
          category: input.category && input.category !== 'ALL' ? String(input.category).slice(0, 20) : null,
          searchType: input.searchType,
        },
      });
    } catch (err) {
      recordError('search-miss', 'Failed to record a search with no results', err);
    }
  })();
}
