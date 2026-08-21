import { db } from '../db';
import { publishNotification } from './events';
import type { NotificationType, Role } from '../../shared/types';

type NotifyInput = {
  userId: number;
  type: NotificationType;
  title: string;
  message?: string | null;
  entityType?: string | null;
  entityId?: number | null;
  href?: string | null;
  /** Optional idempotency key so recurring sweeps don't spam the same user. */
  dedupeKey?: string | null;
};

/**
 * Writes the notification, then pushes it live to any open SSE connection for
 * that user. The database write is always the source of truth — the push is
 * purely a UX nicety, and `INSERT OR IGNORE` means a duplicate dedupe key
 * silently skips both the row and the push.
 */
export async function notify(input: NotifyInput) {
  const info = await db
    .prepare(
      `INSERT OR IGNORE INTO notifications (user_id, type, title, message, entity_type, entity_id, href, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.userId,
      input.type,
      input.title,
      input.message ?? null,
      input.entityType ?? null,
      input.entityId ?? null,
      input.href ?? null,
      input.dedupeKey ?? null,
    );

  if (info.changes === 0) return;

  const row = await db
    .prepare(
      `SELECT id, type, title, message, entity_type AS entityType, entity_id AS entityId, href,
              read_at AS readAt, created_at AS createdAt
         FROM notifications WHERE id = ?`,
    )
    .get(Number(info.lastInsertRowid));

  if (row) publishNotification(input.userId, row as never);
}

export async function userIdsWithRole(...roles: Role[]): Promise<number[]> {
  if (roles.length === 0) return [];
  const placeholders = roles.map(() => '?').join(',');
  const rows = (await db
    .prepare(`SELECT id FROM users WHERE active = 1 AND role IN (${placeholders})`)
    .all(...roles)) as { id: number }[];
  return rows.map((row) => row.id);
}

/**
 * Fan a notification out to whole roles. Notifications are per-user rows, which
 * keeps the read/unread state personal and lets the API filter by ownership
 * without any extra permission logic.
 */
export async function notifyRoles(roles: Role[], input: Omit<NotifyInput, 'userId'>) {
  for (const userId of await userIdsWithRole(...roles)) {
    await notify({
      ...input,
      userId,
      dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${userId}` : null,
    });
  }
}

export async function notifyUsers(userIds: (number | null | undefined)[], input: Omit<NotifyInput, 'userId'>) {
  const seen = new Set<number>();
  for (const id of userIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    await notify({
      ...input,
      userId: id,
      dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${id}` : null,
    });
  }
}
