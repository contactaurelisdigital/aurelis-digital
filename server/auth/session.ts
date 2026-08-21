import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { db } from '../db';
import { env } from '../env';
import type { Role, SessionUser } from '../../shared/types';

export const CSRF_COOKIE = 'aurelis_csrf';
export const CSRF_HEADER = 'x-aurelis-csrf';

type UserRow = {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: number;
  created_at: string;
};

export function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: Boolean(row.active),
    createdAt: row.created_at,
  };
}

/**
 * Session ids are stored hashed, so a leaked database dump cannot be replayed
 * as a live session.
 */
function hashToken(token: string): string {
  return crypto.createHmac('sha256', env.authSecret).update(token).digest('hex');
}

export async function createSession(userId: number, req: Request, res: Response): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 3600 * 1000).toISOString();

  await db
    .prepare(`INSERT INTO sessions (id, user_id, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?)`)
    .run(hashToken(token), userId, expiresAt, req.get('user-agent') ?? null, clientIp(req));

  // A cross-origin frontend (site on Cloudflare, API on Render) only gets its
  // cookies back when they are SameSite=None, and browsers reject that without
  // Secure. Same-origin deployments keep the stricter Lax default.
  const sameSite = env.crossSiteCookies ? ('none' as const) : ('lax' as const);
  const secure = env.crossSiteCookies || env.isProduction;

  res.cookie(env.cookieName, token, {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    maxAge: env.sessionTtlHours * 3600 * 1000,
  });

  // Double-submit CSRF token: readable by the client, echoed back in a header.
  const csrf = crypto.randomBytes(24).toString('base64url');
  res.cookie(CSRF_COOKIE, csrf, {
    httpOnly: false,
    sameSite,
    secure,
    path: '/',
    maxAge: env.sessionTtlHours * 3600 * 1000,
  });

  return token;
}

export async function readSession(req: Request): Promise<SessionUser | null> {
  const token = req.cookies?.[env.cookieName];
  if (!token || typeof token !== 'string') return null;

  const row = (await db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.active, u.created_at, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.id = ?`,
    )
    .get(hashToken(token))) as (UserRow & { expires_at: string }) | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare(`DELETE FROM sessions WHERE id = ?`).run(hashToken(token));
    return null;
  }
  if (!row.active) return null;

  return toSessionUser(row);
}

export async function destroySession(req: Request, res: Response) {
  const token = req.cookies?.[env.cookieName];
  if (typeof token === 'string' && token) {
    await db.prepare(`DELETE FROM sessions WHERE id = ?`).run(hashToken(token));
  }
  res.clearCookie(env.cookieName, { path: '/' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

export async function destroyAllSessionsForUser(userId: number) {
  await db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
}

export async function purgeExpiredSessions() {
  await db.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
}

export function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (env.trustProxy && typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
