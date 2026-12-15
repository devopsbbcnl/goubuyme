import { Prisma } from '@prisma/client';

/**
 * A Date for raw SQL compared with our timestamp columns, which hold UTC without a zone. Prisma
 * sends a Date as timestamptz, and Postgres turns that into the session's local time before
 * comparing, so on a database running on Lagos time every bound would be an hour off. This pins
 * the value to UTC whatever the session time zone is.
 */
export const utc = (d: Date) => Prisma.sql`(${d}::timestamptz AT TIME ZONE 'UTC')`;
