import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { hashPassword, passwordIssues, verifyPassword } from '../auth/password';
import { clientIp, createSession, destroyAllSessionsForUser, destroySession, toSessionUser } from '../auth/session';
import { csrfGuard, requireAuth } from '../auth/middleware';
import { badRequest, handler, parseBody, unauthorized } from '../lib/http';
import { rateLimit } from '../lib/rateLimit';
import { recordAudit } from '../lib/audit';
import { navigationFor } from '../../shared/permissions';
import type { Role } from '../../shared/types';

export const authRouter = Router();

// Accounts are identified by a login string (name-style, e.g. "aditya kale",
// or a real email address) — not necessarily RFC-5322 email, so this only
// enforces presence and length, never a format.
const loginSchema = z.object({
  login: z.string().trim().min(1, 'Enter your login.').max(180),
  password: z.string().min(1, 'Enter your password.').max(200),
});

/** Login is limited per IP; a second limiter keys on the submitted address. */
const ipLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'Too many login attempts. Please wait a few minutes and try again.',
});

const accountLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 8,
  message: 'Too many login attempts for this account. Please wait a few minutes and try again.',
  keyFn: (req) => String((req.body as { login?: string } | undefined)?.login ?? '').toLowerCase(),
});

authRouter.post(
  '/login',
  ipLimiter,
  accountLimiter,
  handler(async (req, res) => {
    const { login, password } = parseBody(loginSchema, req.body);

    const row = (await db
      .prepare(`SELECT id, name, email, role, active, created_at, password_hash FROM users WHERE email = ?`)
      .get(login)) as
      | {
          id: number;
          name: string;
          email: string;
          role: Role;
          active: number;
          created_at: string;
          password_hash: string;
        }
      | undefined;

    // Constant-ish work whether or not the account exists, then one generic error.
    const valid = row ? verifyPassword(password, row.password_hash) : verifyPassword(password, hashPassword('decoy'));

    if (!row || !valid) {
      await recordAudit({
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: row?.id ?? null,
        summary: `Failed login attempt for ${login}`,
        req,
      });
      throw unauthorized('Incorrect login or password.');
    }

    if (!row.active) {
      await recordAudit({
        action: 'auth.login_blocked',
        entityType: 'user',
        entityId: row.id,
        summary: `Deactivated account ${login} attempted to sign in`,
        req,
      });
      throw unauthorized('This account has been deactivated. Contact your CEO.');
    }

    await createSession(row.id, req, res);
    const user = toSessionUser(row);

    await recordAudit({
      actor: user,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      summary: `${user.name} signed in from ${clientIp(req)}`,
      req,
    });

    res.json({ user, navigation: navigationFor(user.role) });
  }),
);

/*
  This router is deliberately mounted ahead of the global csrfGuard, because
  /login has to be reachable before any CSRF cookie exists. That exemption must
  not extend to the other mutating routes here, so they opt back in explicitly.

  It matters more than it used to: SameSite=Lax cookies were themselves a
  barrier to cross-site POSTs, and the split-origin deployment gives that up by
  moving to SameSite=None. The double-submit token is now the only thing
  standing between a forged cross-site request and a session.
*/
authRouter.post(
  '/logout',
  csrfGuard,
  handler(async (req, res) => {
    if (req.user) {
      await recordAudit({
        actor: req.user,
        action: 'auth.logout',
        entityType: 'user',
        entityId: req.user.id,
        summary: `${req.user.name} signed out`,
        req,
      });
    }
    await destroySession(req, res);
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/me',
  handler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'Not authenticated.' });
      return;
    }
    res.json({ user: req.user, navigation: navigationFor(req.user.role) });
  }),
);

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: z.string().min(1, 'Enter a new password.'),
});

authRouter.post(
  '/change-password',
  csrfGuard,
  requireAuth,
  handler(async (req, res) => {
    const user = req.user!;
    const { currentPassword, newPassword } = parseBody(changePasswordSchema, req.body);

    const row = (await db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(user.id)) as
      { password_hash: string } | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      throw badRequest('Your current password is incorrect.', {
        currentPassword: 'Incorrect password.',
      });
    }

    const issues = passwordIssues(newPassword);
    if (issues.length > 0) {
      throw badRequest(issues[0], { newPassword: issues[0] });
    }

    await db
      .prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(hashPassword(newPassword), user.id);

    // Force every other device to re-authenticate, then re-issue for this one.
    await destroyAllSessionsForUser(user.id);
    await createSession(user.id, req, res);

    await recordAudit({
      actor: user,
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: user.id,
      summary: `${user.name} changed their password`,
      req,
    });

    res.json({ ok: true });
  }),
);
