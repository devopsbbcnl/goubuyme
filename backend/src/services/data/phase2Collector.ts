/**
 * Events from the records phase 2 added: menu price and stock history (menu_item_changes), store
 * and rider availability (availability_changes), searches that found nothing (search_misses) and
 * sign-up attribution (users.signupChannel/Source/Campaign).
 *
 * A subject's first availability row is where its history starts (the migration's starting point,
 * or the vendor/rider being created), not a change, so it never becomes an opened/online event.
 */
import prisma from '../../config/db';
import { utc } from './sqlTime';
import { write, type Ev } from './collector';

interface Ctx {
  since: Date | undefined;
  backfilled: boolean;
  tally: (source: string, scanned: number, inserted: number) => void;
}

const BATCH = 2000;

export async function collectPhase2({ since, backfilled, tally }: Ctx): Promise<void> {
  const after = since ?? new Date(0);

  // ── Menu price changes and items selling out ──────────────────────────────────
  {
    let scanned = 0;
    let inserted = 0;
    let cursor = 0n;
    for (;;) {
      const rows = await prisma.$queryRaw<Array<{ id: bigint; menuItemId: string; vendorId: string; kind: string; oldValue: number | null; newValue: number | null; changedAt: Date; state: string | null; city: string | null; category: string | null }>>`
        SELECT c.id, c."menuItemId", c."vendorId", c.kind, c."oldValue", c."newValue", c."changedAt", v.state, v.city, v.category::text AS category
        FROM menu_item_changes c LEFT JOIN vendors v ON v.id = c."vendorId"
        WHERE c.id > ${cursor} AND c."changedAt" >= ${utc(after)}
          AND (c.kind = 'price' OR (c.kind = 'stock_qty' AND c."oldValue" > 0 AND c."newValue" <= 0))
        ORDER BY c.id LIMIT ${BATCH}`;
      if (rows.length === 0) break;
      scanned += rows.length;
      const ev: Ev[] = rows.map((r) => {
        const base = { at: r.changedAt, key: String(r.id), actorType: 'VENDOR', vendorId: r.vendorId, entityType: 'menu_item', entityId: r.menuItemId, sourceModule: 'menu', state: r.state, city: r.city };
        if (r.kind === 'price') {
          const change = r.oldValue && r.newValue != null ? Math.round(((r.newValue - r.oldValue) / r.oldValue) * 1000) / 10 : null;
          return { ...base, name: 'menu_price_changed', properties: { oldPrice: r.oldValue, newPrice: r.newValue, changePct: change, vendorCategory: r.category } };
        }
        return { ...base, actorType: 'SYSTEM', name: 'menu_item_sold_out', classification: 'MEASURED' as const, properties: { vendorCategory: r.category } };
      });
      inserted += await write(ev, backfilled);
      cursor = rows[rows.length - 1].id;
      if (rows.length < BATCH) break;
    }
    tally('menu_item_changes', scanned, inserted);
  }

  // ── Store open/closed, rider online/offline ───────────────────────────────────
  {
    let scanned = 0;
    let inserted = 0;
    let cursor = 0n;
    for (;;) {
      const rows = await prisma.$queryRaw<Array<{ id: bigint; subjectType: string; subjectId: string; isOn: boolean; state: string | null; changedAt: Date; prevOn: boolean | null }>>`
        SELECT * FROM (
          SELECT id, "subjectType", "subjectId", "isOn", state, "changedAt",
                 LAG("isOn") OVER (PARTITION BY "subjectType", "subjectId" ORDER BY "changedAt", id) AS "prevOn"
          FROM availability_changes
        ) a
        WHERE a."prevOn" IS NOT NULL AND a."prevOn" <> a."isOn" AND a.id > ${cursor} AND a."changedAt" >= ${utc(after)}
        ORDER BY a.id LIMIT ${BATCH}`;
      if (rows.length === 0) break;
      scanned += rows.length;
      const ev: Ev[] = rows.map((r) => {
        const vendor = r.subjectType === 'VENDOR';
        return {
          name: vendor ? (r.isOn ? 'vendor_opened' : 'vendor_closed') : r.isOn ? 'rider_went_online' : 'rider_went_offline',
          at: r.changedAt,
          key: String(r.id),
          actorType: vendor ? 'VENDOR' : 'RIDER',
          ...(vendor ? { vendorId: r.subjectId, entityType: 'vendor' } : { riderId: r.subjectId, entityType: 'rider' }),
          entityId: r.subjectId,
          sourceModule: vendor ? 'accounts' : 'logistics',
          state: r.state,
          classification: 'MEASURED' as const,
        };
      });
      inserted += await write(ev, backfilled);
      cursor = rows[rows.length - 1].id;
      if (rows.length < BATCH) break;
    }
    tally('availability_changes', scanned, inserted);
  }

  // ── Searches that found nothing (the text stays in search_misses, never in events) ─
  {
    let scanned = 0;
    let inserted = 0;
    let cursor: string | undefined;
    for (;;) {
      const rows = await prisma.searchMiss.findMany({
        where: { createdAt: { gte: after } },
        select: { id: true, state: true, category: true, searchType: true, createdAt: true },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;
      scanned += rows.length;
      inserted += await write(rows.map((r) => ({
        name: 'search_found_nothing', at: r.createdAt, key: r.id, actorType: 'CUSTOMER', entityType: 'search', entityId: r.id,
        sourceModule: 'discovery', state: r.state, properties: { searchType: r.searchType, category: r.category },
      })), backfilled);
      cursor = rows[rows.length - 1].id;
      if (rows.length < BATCH) break;
    }
    tally('search_misses', scanned, inserted);
  }

  // ── Sign-up attribution ───────────────────────────────────────────────────────
  {
    const rows = await prisma.user.findMany({
      where: { signupChannel: { not: null }, createdAt: { gte: after } },
      select: { id: true, role: true, createdAt: true, signupChannel: true, signupSource: true, signupCampaign: true },
    });
    const inserted = await write(rows.map((u) => ({
      name: 'signup_attributed', at: u.createdAt, key: u.id, actorType: u.role, actorId: u.id, customerId: u.role === 'CUSTOMER' ? u.id : null,
      entityType: 'user', entityId: u.id, sourceModule: 'marketing',
      properties: { channel: u.signupChannel, source: u.signupSource, campaign: u.signupCampaign },
    })), backfilled);
    tally('signup_attribution', rows.length, inserted);
  }
}
