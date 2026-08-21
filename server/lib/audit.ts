import type { Request } from 'express';
import { db } from '../db';
import { clientIp } from '../auth/session';
import type { SessionUser } from '../../shared/types';

type AuditInput = {
  actor?: SessionUser | null;
  action: string;
  entityType?: string;
  entityId?: number | null;
  summary: string;
  before?: unknown;
  after?: unknown;
  req?: Request;
};

/**
 * Audit rows are append-only. No API route exposes an update or delete for
 * this table, and the audit route is read-only for CEO.
 */
export async function recordAudit(input: AuditInput) {
  await db
    .prepare(
      `INSERT INTO audit_logs (actor_id, actor_name, action, entity_type, entity_id, summary, before_value, after_value, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.actor?.id ?? null,
      input.actor?.name ?? 'system',
      input.action,
      input.entityType ?? null,
      input.entityId ?? null,
      input.summary,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.req ? clientIp(input.req) : null,
    );
}

/** Convenience for "field X changed from A to B" audit entries. */
export async function auditFieldChange(
  input: Omit<AuditInput, 'summary' | 'before' | 'after'> & {
    entityLabel: string;
    field: string;
    from: unknown;
    to: unknown;
  },
) {
  await recordAudit({
    ...input,
    summary: `${input.actor?.name ?? 'System'} changed ${input.entityLabel} ${input.field}: ${String(
      input.from ?? '—',
    )} → ${String(input.to ?? '—')}`,
    before: input.from,
    after: input.to,
  });
}
