/**
 * Free Orrery allowance: messages a user may send per rolling 24 hours while
 * Orrery runs on the platform key. Users with their own key, or in a
 * workspace with its own key, are not counted.
 *
 * Reservation is one atomic upsert, so two concurrent messages cannot both
 * take the last free slot. A failed provider call refunds its reservation.
 */

import { db, orreryUsage, sql } from '@orrery/db';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_FREE_MESSAGES = 10;

export function freeMessageLimit(): number {
  const parsed = Number.parseInt(process.env.ORRERY_FREE_DAILY_MESSAGES ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_FREE_MESSAGES;
}

export interface OrreryFreeUsage {
  limit: number;
  used: number;
  remaining: number;
  /** When the current window ends; null when nothing has been used yet. */
  resetsAt: string | null;
}

function toUsage(limit: number, used: number, windowStartedAt: Date | null): OrreryFreeUsage {
  const expired = !windowStartedAt || windowStartedAt.getTime() + WINDOW_MS <= Date.now();
  const effectiveUsed = expired ? 0 : used;
  return {
    limit,
    used: effectiveUsed,
    remaining: Math.max(0, limit - effectiveUsed),
    resetsAt:
      expired || !windowStartedAt
        ? null
        : new Date(windowStartedAt.getTime() + WINDOW_MS).toISOString(),
  };
}

export async function getFreeUsage(userId: string): Promise<OrreryFreeUsage> {
  const limit = freeMessageLimit();
  const row = await db.query.orreryUsage.findFirst({
    where: (table, { eq }) => eq(table.userId, userId),
  });
  return toUsage(limit, row?.messagesUsed ?? 0, row?.windowStartedAt ?? null);
}

/**
 * Take one free message. Returns the usage after the reservation, or null
 * when the allowance is used up (nothing is taken in that case).
 */
export async function reserveFreeMessage(userId: string): Promise<OrreryFreeUsage | null> {
  const limit = freeMessageLimit();
  if (limit <= 0) return null;
  const windowStart = sql`now() - interval '24 hours'`;

  const rows = await db
    .insert(orreryUsage)
    .values({ userId, windowStartedAt: new Date(), messagesUsed: 1 })
    .onConflictDoUpdate({
      target: orreryUsage.userId,
      set: {
        messagesUsed: sql`CASE WHEN ${orreryUsage.windowStartedAt} <= ${windowStart} THEN 1 ELSE ${orreryUsage.messagesUsed} + 1 END`,
        windowStartedAt: sql`CASE WHEN ${orreryUsage.windowStartedAt} <= ${windowStart} THEN now() ELSE ${orreryUsage.windowStartedAt} END`,
      },
      setWhere: sql`${orreryUsage.windowStartedAt} <= ${windowStart} OR ${orreryUsage.messagesUsed} < ${limit}`,
    })
    .returning({
      messagesUsed: orreryUsage.messagesUsed,
      windowStartedAt: orreryUsage.windowStartedAt,
    });

  const row = rows[0];
  if (!row) return null;
  return toUsage(limit, row.messagesUsed, row.windowStartedAt);
}

/** Give back a reservation whose provider call failed. */
export async function refundFreeMessage(userId: string): Promise<void> {
  await db
    .update(orreryUsage)
    .set({ messagesUsed: sql`GREATEST(${orreryUsage.messagesUsed} - 1, 0)` })
    .where(sql`${orreryUsage.userId} = ${userId}`);
}
