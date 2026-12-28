import prisma from '../../config/db';
import logger from '../../utils/logger';
import { HELP_SEED } from './content';

let seeded: Promise<void> | null = null;

/**
 * Inserts any seeded article whose slug is not in the table yet. Rows already there (edited or
 * unpublished) are never touched, so admin wording always wins; new seeded articles from a later
 * release simply appear. Runs once per process.
 */
export function ensureHelpSeeded(): Promise<void> {
  if (!seeded) {
    seeded = prisma.helpArticle
      .createMany({
        data: HELP_SEED.map((a, i) => ({ ...a, sortOrder: (i + 1) * 10, origin: 'SEED' })),
        skipDuplicates: true,
      })
      .then(() => undefined)
      .catch((e) => {
        seeded = null; // try again on the next request
        logger.warn('Help article seeding failed', { error: (e as Error).message });
      });
  }
  return seeded;
}

/** For tests. */
export function resetHelpSeedCache() {
  seeded = null;
}
