import { applySchema, db } from './index';
import { DEFAULT_CALL_STRATEGIES, LEAD_SOURCES } from '../../shared/types';
import { hashPassword } from '../auth/password';
import { env } from '../env';

const SOURCE_LABELS: Record<string, string> = {
  WEBSITE: 'Website',
  COLD_CALL: 'Cold Call',
  REFERRAL: 'Referral',
  INSTAGRAM: 'Instagram',
  LINKEDIN: 'LinkedIn',
  WHATSAPP: 'WhatsApp',
  NETWORKING: 'Networking',
  EXISTING_CLIENT: 'Existing Client',
  OTHER: 'Other',
};

/**
 * Applies the schema and the reference data every environment needs.
 * Idempotent: safe to call on every boot. Business data is never touched here
 * — a fresh database starts at zero leads/clients/projects/revenue, exactly
 * as required.
 */
export async function migrate() {
  await applySchema();

  const insertSource = db.prepare(`INSERT OR IGNORE INTO lead_sources (code, label) VALUES (?, ?)`);
  for (const code of LEAD_SOURCES) await insertSource.run(code, SOURCE_LABELS[code] ?? code);

  const insertStrategy = db.prepare(
    `INSERT INTO call_strategies (code, name, description, intervals)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(code) DO NOTHING`,
  );
  for (const strategy of DEFAULT_CALL_STRATEGIES) {
    await insertStrategy.run(strategy.code, strategy.name, strategy.description, JSON.stringify(strategy.intervals));
  }

  await db
    .prepare(
      `INSERT INTO settings (key, value) VALUES ('default_call_strategy', 'STANDARD')
     ON CONFLICT(key) DO NOTHING`,
    )
    .run();

  await bootstrapAccounts();
}

/**
 * A brand new database needs exactly the accounts the business specified —
 * two CEO logins plus one each for Sales, Knowledge, and Technical. This only
 * ever runs once: if the users table already has rows, it's a no-op, so
 * accounts created or edited afterwards (including these, via Team → Manage)
 * are never overwritten on a later boot.
 */
async function bootstrapAccounts() {
  const count = (
    (await db.prepare(`SELECT COUNT(*) AS count FROM users`).get()) as {
      count: number;
    }
  ).count;
  if (count > 0) return;

  const insert = db.prepare(`INSERT INTO users (name, email, password_hash, role, active) VALUES (?, ?, ?, ?, 1)`);
  for (const account of env.bootstrapAccounts) {
    await insert.run(account.name, account.login, hashPassword(account.password), account.role);
  }

  console.info('[aurelis-os] Bootstrapped accounts:');
  for (const account of env.bootstrapAccounts) {
    console.info(`  ${account.role.padEnd(10)} login="${account.login}"`);
  }
  console.info('[aurelis-os] Change these passwords after first login. Business data starts empty.');
}

// Allow `npm run db:migrate`.
if (process.argv[1]?.includes('migrate')) {
  await migrate();
  console.info('[aurelis-os] PostgreSQL schema applied.');
}
