import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { accessFor, can, type Action, type Resource } from '../../shared/permissions';
import type { SessionUser } from '../../shared/types';
import { forbidden, unauthorized } from '../lib/http';
import { CSRF_COOKIE, CSRF_HEADER, readSession } from './session';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

/** Attaches `req.user` when a valid session cookie is present. Never rejects. */
export async function attachUser(req: Request, _res: Response, next: NextFunction) {
  try {
    req.user = (await readSession(req)) ?? undefined;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    next(unauthorized());
    return;
  }
  next();
}

/**
 * Double-submit CSRF check for every state-changing request. The cookie is
 * SameSite=Lax already; this closes the gap for same-site subdomain attacks.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  const cookie = req.cookies?.[CSRF_COOKIE];
  const header = req.get(CSRF_HEADER);
  if (!cookie || !header || cookie !== header) {
    next(forbidden('Invalid or missing CSRF token. Please reload and try again.'));
    return;
  }
  next();
}

/**
 * Route-level gate. Row-level scoping still has to happen inside each handler
 * via the helpers in server/lib/scope.ts — this only proves the role is allowed
 * to touch the resource at all.
 */
export function requirePermission(resource: Resource, action: Action = 'view'): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (!can(req.user.role, resource, action)) {
      next(forbidden());
      return;
    }
    next();
  };
}

/** Throws unless the caller can perform `action` on `resource`. */
export function assertPermission(
  user: SessionUser | undefined,
  resource: Resource,
  action: Action = 'view',
): SessionUser {
  if (!user) throw unauthorized();
  if (!can(user.role, resource, action)) throw forbidden();
  return user;
}

export function accessLevel(user: SessionUser, resource: Resource, action: Action = 'view') {
  return accessFor(user.role, resource, action);
}
