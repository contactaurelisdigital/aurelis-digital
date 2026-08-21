import { db } from '../db';

const TABLE_BY_PREFIX = {
  LD: 'leads',
  CL: 'clients',
  PJ: 'projects',
  PR: 'proposals',
} as const;

export type ReferencePrefix = keyof typeof TABLE_BY_PREFIX;

/**
 * Human-readable references like `LD-2026-0042`. The counter is derived from
 * existing rows for the current year, inside the caller's transaction, so
 * concurrent inserts can't collide (the UNIQUE index is the backstop).
 */
export async function nextReference(prefix: ReferencePrefix): Promise<string> {
  const table = TABLE_BY_PREFIX[prefix];
  const year = new Date().getFullYear();
  const row = (await db
    .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE reference LIKE ?`)
    .get(`${prefix}-${year}-%`)) as { count: number };
  let sequence = row.count + 1;

  // Skip any reference that already exists (e.g. after a deletion).
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidate = `${prefix}-${year}-${String(sequence).padStart(4, '0')}`;
    const existing = await db.prepare(`SELECT 1 FROM ${table} WHERE reference = ?`).get(candidate);
    if (!existing) return candidate;
    sequence += 1;
  }
  throw new Error(`Could not allocate a ${prefix} reference.`);
}
