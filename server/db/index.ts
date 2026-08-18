import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../env';

const here = path.dirname(fileURLToPath(import.meta.url));

fs.mkdirSync(path.dirname(env.databaseFile), { recursive: true });

export const db = new Database(env.databaseFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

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
