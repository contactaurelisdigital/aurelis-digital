import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Minimal .env loader. We deliberately avoid pulling a config framework in —
 * everything the server needs is a handful of strings, and the deployment
 * targets (Cloud Run, Render, Fly, a VPS) all inject real env vars anyway.
 */
function loadEnvFile(file: string) {
  if (!fs.existsSync(file)) return;
  const content = fs.readFileSync(file, 'utf8');
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

const cwd = process.cwd();
for (const file of ['.env.local', '.env']) {
  loadEnvFile(path.join(cwd, file));
}

const NODE_ENV = process.env.NODE_ENV ?? 'development';
const isProduction = NODE_ENV === 'production';

function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) {
    if (isProduction) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
    return '';
  }
  return value;
}

function authSecret(): string {
  const value = process.env.AUTH_SECRET;
  if (value && value.length >= 32) return value;
  if (isProduction) {
    throw new Error('AUTH_SECRET must be set to a random string of at least 32 characters in production.');
  }
  // Dev fallback: stable within a process, never shipped to production.
  console.warn('[aurelis-os] AUTH_SECRET not set — using an ephemeral development secret.');
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Bootstrap account passwords must come from the environment. This file is
 * committed to source control, so a literal default would be a published
 * credential for every deployment that never overrode it. Development gets an
 * obvious placeholder (so `npm run dev` still works on a fresh clone) while
 * production refuses to start until real values are supplied.
 */
const DEV_PLACEHOLDER_PASSWORD = 'ChangeMe#2026';

function bootstrapPassword(key: string): string {
  const value = process.env[key];
  if (value) return value;
  if (isProduction) {
    throw new Error(
      `Missing ${key}. Set a password for every bootstrap account before starting Aurelis OS in production.`,
    );
  }
  return DEV_PLACEHOLDER_PASSWORD;
}

/**
 * DATABASE_URL accepts either a bare path (`./data/aurelis.db`) or a
 * `file:` / `sqlite:` URL. Anything else is rejected loudly so a misconfigured
 * Postgres URL never silently degrades into a local file.
 */
function databaseFile(): string {
  const raw = process.env.DATABASE_URL ?? 'file:./data/aurelis.db';
  let filePath = raw;
  if (raw.startsWith('file:')) filePath = raw.slice('file:'.length);
  else if (raw.startsWith('sqlite:')) filePath = raw.slice('sqlite:'.length);
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    throw new Error(
      `Unsupported DATABASE_URL "${raw}". Aurelis OS ships with the SQLite driver; use file:./data/aurelis.db`,
    );
  }
  filePath = filePath.replace(/^\/\//, '');
  return path.isAbsolute(filePath) ? filePath : path.join(cwd, filePath);
}

/**
 * Origins allowed to call the API from a browser, as a comma-separated list.
 *
 * Only needed when the frontend is served from a different origin than the API
 * (e.g. the site on Cloudflare Pages, the API on Render). Leave unset when both
 * are behind one origin — same-origin needs no CORS, and the stricter
 * SameSite=Lax cookies below stay in force.
 */
function corsOrigins(): string[] {
  return (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

export const env = {
  NODE_ENV,
  isProduction,
  // API_PORT wins when set — this keeps the API's port independent from
  // whatever PORT a dev-server launcher exports for the frontend process
  // (e.g. matching a launch.json "port" field for the Vite dev server).
  // Production (a single process serving the built SPA) sets PORT and no
  // API_PORT, so it falls through correctly.
  port: Number(process.env.API_PORT ?? process.env.PORT ?? 4000),
  // Render (and every other PaaS) routes to the container over its private
  // network, so binding to localhost would make the service unreachable.
  host: process.env.HOST ?? '0.0.0.0',
  corsOrigins: corsOrigins(),
  appUrl: process.env.APP_URL ?? 'http://localhost:3000',
  databaseFile: databaseFile(),
  authSecret: authSecret(),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  cookieName: process.env.SESSION_COOKIE_NAME ?? 'aurelis_session',
  /**
   * Browsers only send a cookie on a cross-origin request when it is marked
   * `SameSite=None; Secure`. That combination is required the moment the site
   * and the API sit on different origins, so it follows CORS_ORIGINS rather
   * than being a separate switch someone can forget to flip. Same-origin
   * deployments keep the stricter SameSite=Lax default.
   */
  crossSiteCookies: corsOrigins().length > 0,
  email: {
    provider: (process.env.EMAIL_PROVIDER ?? (process.env.EMAIL_API_KEY ? 'resend' : 'console')) as
      | 'resend'
      | 'console',
    apiKey: process.env.EMAIL_API_KEY ?? '',
    from: process.env.EMAIL_FROM ?? 'Aurelis Digital <onboarding@resend.dev>',
    adminNotification: process.env.ADMIN_NOTIFICATION_EMAIL ?? '',
  },
  /**
   * The exact accounts Aurelis OS bootstraps into an empty database — one row
   * per required login. Passwords come from the environment and are never
   * hardcoded: this file is committed, so any literal here would be a
   * published credential. Development falls back to an obvious placeholder;
   * production refuses to boot without real values (see bootstrapPassword).
   */
  bootstrapAccounts: [
    {
      name: process.env.SEED_CEO1_NAME ?? 'Aditya Kale',
      login: process.env.SEED_CEO1_LOGIN ?? 'aditya kale',
      password: bootstrapPassword('SEED_CEO1_PASSWORD'),
      role: 'CEO' as const,
    },
    {
      name: process.env.SEED_CEO2_NAME ?? 'Soham Kale',
      login: process.env.SEED_CEO2_LOGIN ?? 'soham kale',
      password: bootstrapPassword('SEED_CEO2_PASSWORD'),
      role: 'CEO' as const,
    },
    {
      name: process.env.SEED_SALES_NAME ?? 'Sales',
      login: process.env.SEED_SALES_LOGIN ?? 'sales',
      password: bootstrapPassword('SEED_SALES_PASSWORD'),
      role: 'SALES' as const,
    },
    {
      name: process.env.SEED_KNOWLEDGE_NAME ?? 'Knowledge',
      login: process.env.SEED_KNOWLEDGE_LOGIN ?? 'knowledge',
      password: bootstrapPassword('SEED_KNOWLEDGE_PASSWORD'),
      role: 'KNOWLEDGE' as const,
    },
    {
      name: process.env.SEED_TECHNICAL_NAME ?? 'Technical',
      login: process.env.SEED_TECHNICAL_LOGIN ?? 'technical',
      password: bootstrapPassword('SEED_TECHNICAL_PASSWORD'),
      role: 'TECHNICAL' as const,
    },
  ],
  serveStatic: process.env.SERVE_STATIC !== 'false',
  trustProxy: process.env.TRUST_PROXY === 'true',
};

export { required };
