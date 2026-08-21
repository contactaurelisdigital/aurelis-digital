import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { env } from '../env';

const here = path.dirname(fileURLToPath(import.meta.url));

// COUNT(*) is int8 and NUMERIC values are strings by default in node-postgres.
// Aurelis only stores values that fit safely in JavaScript numbers, so preserve
// the numeric behavior the application had with SQLite.
types.setTypeParser(types.builtins.INT8, (value) => Number(value));
types.setTypeParser(types.builtins.NUMERIC, (value) => Number(value));

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  allowExitOnIdle: !env.isProduction,
  ssl: env.databaseSsl ? { rejectUnauthorized: false } : undefined,
});

const transactionClient = new AsyncLocalStorage<PoolClient>();

function postgresSql(sql: string): string {
  let normalized = sql
    .replace(/COLLATE\s+NOCASE/gi, '')
    .replace(/\bLIKE\b/gi, 'ILIKE')
    .replace(/datetime\(\s*'now'\s*,\s*'start of month'\s*\)/gi, "date_trunc('month', CURRENT_TIMESTAMP)")
    .replace(
      /datetime\(\s*'now'\s*,\s*'([+-])(\d+) (day|hour)'\s*\)/gi,
      (_match, sign, amount, unit) => `(CURRENT_TIMESTAMP ${sign} INTERVAL '${amount} ${unit}s')`,
    )
    .replace(/datetime\(\s*'now'\s*\)/gi, 'CURRENT_TIMESTAMP')
    .replace(
      /date\(\s*'now'\s*,\s*'([+-])(\d+) day'\s*\)/gi,
      (_match, sign, days) => `(CURRENT_DATE ${sign} INTERVAL '${days} days')`,
    )
    .replace(/date\(\s*'now'\s*\)/gi, 'CURRENT_DATE')
    .replace(/date\(\s*([a-z_][a-z0-9_.]*)\s*\)/gi, '($1::timestamptz)::date')
    .replace(/strftime\(\s*'%Y-%m'\s*,\s*([a-z_][a-z0-9_.]*)\s*\)/gi, "to_char($1::timestamptz, 'YYYY-MM')")
    .replace(/strftime\(\s*'%Y-%m-%d'\s*,\s*([a-z_][a-z0-9_.]*)\s*\)/gi, "to_char($1::timestamptz, 'YYYY-MM-DD')")
    .replace(
      /julianday\(\s*([a-z_][a-z0-9_.]*)\s*\)\s*-\s*julianday\(\s*([a-z_][a-z0-9_.]*)\s*\)/gi,
      'EXTRACT(EPOCH FROM ($1::timestamptz - $2::timestamptz)) / 86400',
    )
    // PostgreSQL folds unquoted aliases to lowercase; quote camelCase API
    // aliases so existing response shapes remain unchanged.
    .replace(/\bAS\s+([a-z_][a-z0-9_]*[A-Z][A-Za-z0-9_]*)/g, 'AS "$1"');

  const insertOrIgnore = /^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(normalized);
  if (insertOrIgnore) normalized = normalized.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');

  let parameter = 0;
  let quoted = false;
  let converted = '';
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index];
    if (character === "'") {
      converted += character;
      if (quoted && normalized[index + 1] === "'") {
        converted += normalized[index + 1];
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === '?' && !quoted) {
      parameter += 1;
      converted += `$${parameter}`;
    } else {
      converted += character;
    }
  }

  if (insertOrIgnore && !/\bON\s+CONFLICT\b/i.test(converted)) {
    converted = `${converted.trim().replace(/;$/, '')} ON CONFLICT DO NOTHING`;
  }
  return converted;
}

async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[],
): Promise<QueryResult<T>> {
  const client = transactionClient.getStore();
  return (client ?? pool).query<T>(postgresSql(sql), params);
}

export type Row = Record<string, unknown>;
export type RunResult = { changes: number; lastInsertRowid: number };

export const db = {
  prepare(sql: string) {
    return {
      async get<T extends Row = Row>(...params: unknown[]): Promise<T | undefined> {
        const result = await query<T>(sql, params);
        return result.rows[0];
      },
      async all<T extends Row = Row>(...params: unknown[]): Promise<T[]> {
        const result = await query<T>(sql, params);
        return result.rows;
      },
      async run(...params: unknown[]): Promise<RunResult> {
        const statement = postgresSql(sql);
        const shouldReturn = /^\s*INSERT\b/i.test(statement) && !/\bRETURNING\b/i.test(statement);
        const result = await (transactionClient.getStore() ?? pool).query(
          shouldReturn ? `${statement.trim().replace(/;$/, '')} RETURNING *` : statement,
          params,
        );
        return {
          changes: result.rowCount ?? 0,
          lastInsertRowid: Number(result.rows[0]?.id ?? 0),
        };
      },
    };
  },
};

/** Apply the idempotent PostgreSQL schema on boot. */
export async function applySchema() {
  const candidates = [
    path.join(here, 'schema.sql'),
    path.join(here, 'db', 'schema.sql'),
    path.join(process.cwd(), 'server', 'db', 'schema.sql'),
  ];
  const schemaPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!schemaPath) throw new Error(`Could not locate schema.sql (looked in: ${candidates.join(', ')})`);
  await pool.query(fs.readFileSync(schemaPath, 'utf8'));
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Wrap a unit of work in a PostgreSQL transaction. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const value = await transactionClient.run(client, fn);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
