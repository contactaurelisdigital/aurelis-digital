import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../env';

const here = path.dirname(fileURLToPath(import.meta.url));

fs.mkdirSync(path.dirname(env.databaseFile), { recursive: true });

export const db = new Database(env.databaseFile);
// WAL lets reads proceed while a write is in flight — necessary here because
// the hourly follow-up sweep writes while requests are being served.
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
// Without this, a write that collides with the sweep fails instantly with
// SQLITE_BUSY instead of waiting for the other transaction to finish.
db.pragma('busy_timeout = 5000');
// WAL's default (FULL) fsyncs on every commit. NORMAL still cannot corrupt the
// database — the worst case is losing the most recent commits on host power
// loss — and avoids an fsync per write on Render's network-backed disk.
db.pragma('synchronous = NORMAL');

/**
 * The schema is applied on every boot. Every statement is `IF NOT EXISTS`, so
 * this doubles as the migration step for a fresh database and a no-op for an
 * existing one.
 */
export function applySchema() {
  // In dev the SQL sits next to this file; the production bundle copies it
  // alongside the emitted server entry.
  const candidates = [
    path.join(here, 'schema.sql'),
    path.join(here, 'db', 'schema.sql'),
    path.join(process.cwd(), 'server', 'db', 'schema.sql'),
  ];
  const schemaPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!schemaPath) {
    throw new Error(`Could not locate schema.sql (looked in: ${candidates.join(', ')})`);
  }
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
}

export type Row = Record<string, unknown>;

export function nowIso(): string {
  return new Date().toISOString();
}

/** Wrap a unit of work in a transaction. */
export function tx<T>(fn: () => T): T {
  const run = db.transaction(fn);
  return run();
}
