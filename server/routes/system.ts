import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { requireAuth, requirePermission } from '../auth/middleware';
import { accessFor, can, navigationFor } from '../../shared/permissions';
import { DOCUMENT_CATEGORIES, ROLES } from '../../shared/types';
import { badRequest, conflict, forbidden, handler, idParam, notFound, parseBody } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { hashPassword, passwordIssues } from '../auth/password';
import { destroyAllSessionsForUser } from '../auth/session';
import { notificationBus } from '../lib/events';
import {
  and,
  clientFilter,
  companyFilter,
  documentFilter,
  canViewClient,
  canViewCompany,
  canViewProject,
  leadFilter,
  projectFilter,
} from '../lib/scope';

/* ------------------------------------------------------------------ *
 * Documents                                                           *
 * ------------------------------------------------------------------ */

export const documentsRouter = Router();
documentsRouter.use(requireAuth, requirePermission('documents', 'view'));

const DOCUMENT_SELECT = `
  SELECT d.id, d.title, d.category, d.summary, d.body, d.visibility,
         d.storage_provider AS storageProvider, d.storage_key AS storageKey,
         d.file_name AS fileName, d.mime_type AS mimeType, d.size_bytes AS sizeBytes,
         d.external_url AS externalUrl, d.created_at AS createdAt,
         d.company_id AS companyId, c.name AS companyName,
         d.project_id AS projectId, p.name AS projectName,
         d.client_id AS clientId, u.name AS createdByName
    FROM documents d
    LEFT JOIN companies c ON c.id = d.company_id
    LEFT JOIN projects p ON p.id = d.project_id
    LEFT JOIN users u ON u.id = d.created_by
`;

documentsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const filters = [documentFilter(user, 'd')];
    if (
      typeof req.query.category === 'string' &&
      (DOCUMENT_CATEGORIES as readonly string[]).includes(req.query.category)
    ) {
      filters.push({ sql: `d.category = ?`, params: [req.query.category] });
    }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      filters.push({
        sql: `(d.title LIKE ? OR d.summary LIKE ? OR d.body LIKE ?)`,
        params: [`%${req.query.q}%`, `%${req.query.q}%`, `%${req.query.q}%`],
      });
    }
    const filter = and(...filters);
    const documents = await db
      .prepare(`${DOCUMENT_SELECT} WHERE ${filter.sql} ORDER BY d.created_at DESC LIMIT 200`)
      .all(...filter.params);
    res.json({ documents, categories: DOCUMENT_CATEGORIES });
  }),
);

const documentSchema = z.object({
  title: z.string().trim().min(2, 'Give the document a title.').max(200),
  category: z.enum(DOCUMENT_CATEGORIES),
  summary: z.string().trim().max(2000).optional().or(z.literal('')),
  body: z.string().trim().max(50_000).optional().or(z.literal('')),
  companyId: z.coerce.number().int().positive().optional().nullable(),
  clientId: z.coerce.number().int().positive().optional().nullable(),
  projectId: z.coerce.number().int().positive().optional().nullable(),
  externalUrl: z.string().trim().url('Enter a valid URL.').max(500).optional().or(z.literal('')),
  visibility: z.enum(['SALES', 'DELIVERY', 'SHARED']).default('DELIVERY'),
});

documentsRouter.post(
  '/',
  requirePermission('documents', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const data = parseBody(documentSchema, req.body);

    // A document can only be filed against records the author can already see.
    if (data.companyId && !(await canViewCompany(user, data.companyId))) throw forbidden('Unknown company.');
    if (data.clientId && !(await canViewClient(user, data.clientId))) throw forbidden('Unknown client.');
    if (data.projectId && !(await canViewProject(user, data.projectId))) throw forbidden('Unknown project.');

    const info = await db
      .prepare(
        `INSERT INTO documents (title, category, summary, body, company_id, client_id, project_id, external_url, visibility, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        data.title,
        data.category,
        data.summary || null,
        data.body || null,
        data.companyId ?? null,
        data.clientId ?? null,
        data.projectId ?? null,
        data.externalUrl || null,
        data.visibility,
        user.id,
      );

    await recordAudit({
      actor: user,
      action: 'document.created',
      entityType: 'document',
      entityId: Number(info.lastInsertRowid),
      summary: `${user.name} filed document "${data.title}" (${data.category})`,
      req,
    });

    res.status(201).json({
      document: await db.prepare(`${DOCUMENT_SELECT} WHERE d.id = ?`).get(Number(info.lastInsertRowid)),
    });
  }),
);

documentsRouter.patch(
  '/:id',
  requirePermission('documents', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    const scope = documentFilter(user, 'd');
    const existing = (await db
      .prepare(`SELECT d.* FROM documents d WHERE d.id = ? AND ${scope.sql}`)
      .get(id, ...scope.params)) as { id: number; title: string } | undefined;
    if (!existing) throw notFound('Document not found.');

    const data = parseBody(documentSchema.partial(), req.body);
    await db
      .prepare(
        `UPDATE documents SET title = COALESCE(?, title), category = COALESCE(?, category),
              summary = COALESCE(?, summary), body = COALESCE(?, body),
              external_url = COALESCE(?, external_url), visibility = COALESCE(?, visibility),
              updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.title ?? null,
        data.category ?? null,
        data.summary || null,
        data.body || null,
        data.externalUrl || null,
        data.visibility ?? null,
        id,
      );

    await recordAudit({
      actor: user,
      action: 'document.updated',
      entityType: 'document',
      entityId: id,
      summary: `${user.name} updated document "${existing.title}"`,
      req,
    });

    res.json({
      document: await db.prepare(`${DOCUMENT_SELECT} WHERE d.id = ?`).get(id),
    });
  }),
);

/* ------------------------------------------------------------------ *
 * Notifications                                                       *
 * ------------------------------------------------------------------ */

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const unreadOnly = req.query.unread === 'true';
    const notifications = await db
      .prepare(
        `SELECT id, type, title, message, entity_type AS entityType, entity_id AS entityId, href,
                read_at AS readAt, created_at AS createdAt
           FROM notifications
          WHERE user_id = ? ${unreadOnly ? 'AND read_at IS NULL' : ''}
          ORDER BY created_at DESC LIMIT 100`,
      )
      .all(user.id);

    const unread = (
      (await db
        .prepare(`SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL`)
        .get(user.id)) as {
        count: number;
      }
    ).count;

    res.json({ notifications, unread });
  }),
);

/**
 * Server-sent events: pushes each new notification the instant it's created,
 * so a lead landing on the CEO's dashboard (or anything else) shows up
 * without a manual refresh. The 60s poll in the client is a reliable
 * fallback if a connection drops or a proxy buffers the stream.
 */
notificationsRouter.get(
  '/stream',
  handler(async (req, res) => {
    const user = req.user!;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const onNotification = (notification: unknown) => {
      res.write(`event: notification\ndata: ${JSON.stringify(notification)}\n\n`);
    };
    notificationBus.on(`user:${user.id}`, onNotification);

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      notificationBus.off(`user:${user.id}`, onNotification);
    });
  }),
);

notificationsRouter.post(
  '/:id/read',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    await db
      .prepare(`UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ? AND read_at IS NULL`)
      .run(id, user.id);
    res.json({ ok: true });
  }),
);

notificationsRouter.post(
  '/read-all',
  handler(async (req, res) => {
    const user = req.user!;
    await db
      .prepare(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`)
      .run(user.id);
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ *
 * Team management (CEO)                                       *
 * ------------------------------------------------------------------ */

export const usersRouter = Router();
usersRouter.use(requireAuth, requirePermission('users', 'view'));

usersRouter.get(
  '/',
  handler(async (_req, res) => {
    const users = await db
      .prepare(
        `SELECT u.id, u.name, u.email, u.role, u.active, u.created_at AS createdAt, u.updated_at AS updatedAt,
                (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status NOT IN ('CONVERTED','LOST')) AS openLeads,
                (SELECT COUNT(*) FROM project_tasks t WHERE t.assignee_id = u.id AND t.status != 'DONE') AS openTasks
           FROM users u ORDER BY u.role, u.name`,
      )
      .all();
    res.json({ users, roles: ROLES });
  }),
);

const userCreateSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name.').max(120),
  login: z.string().trim().min(1, 'Set a login.').max(180),
  role: z.enum(ROLES),
  password: z.string().min(1, 'Set an initial password.').max(200),
});

usersRouter.post(
  '/',
  requirePermission('users', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const data = parseBody(userCreateSchema, req.body);

    const issues = passwordIssues(data.password);
    if (issues.length > 0) throw badRequest(issues[0], { password: issues[0] });

    const existing = await db.prepare(`SELECT id FROM users WHERE email = ?`).get(data.login);
    if (existing) throw conflict('A user with that login already exists.');

    const info = await db
      .prepare(`INSERT INTO users (name, email, password_hash, role, active) VALUES (?, ?, ?, ?, 1)`)
      .run(data.name, data.login, hashPassword(data.password), data.role);

    await recordAudit({
      actor: user,
      action: 'user.created',
      entityType: 'user',
      entityId: Number(info.lastInsertRowid),
      summary: `${user.name} created ${data.role} account for ${data.login}`,
      req,
    });

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }),
);

const userUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
  password: z.string().max(200).optional(),
});

usersRouter.patch(
  '/:id',
  requirePermission('users', 'edit'),
  handler(async (req, res) => {
    const actor = req.user!;
    const id = idParam(req);
    const data = parseBody(userUpdateSchema, req.body);

    const target = (await db.prepare(`SELECT id, name, email, role, active FROM users WHERE id = ?`).get(id)) as
      | {
          id: number;
          name: string;
          email: string;
          role: string;
          active: number;
        }
      | undefined;
    if (!target) throw notFound('User not found.');

    // Guard rails: never lock the business out of its own system.
    if (data.active === false && target.id === actor.id) throw badRequest('You cannot deactivate your own account.');
    if ((data.role && data.role !== 'CEO') || data.active === false) {
      if (target.role === 'CEO') {
        const activeCeos = (
          (await db.prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'CEO' AND active = 1`).get()) as {
            count: number;
          }
        ).count;
        if (activeCeos <= 1) throw badRequest('The last active CEO account cannot be changed or deactivated.');
      }
    }

    if (data.password) {
      const issues = passwordIssues(data.password);
      if (issues.length > 0) throw badRequest(issues[0], { password: issues[0] });
    }

    await db
      .prepare(
        `UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role), active = COALESCE(?, active),
              password_hash = COALESCE(?, password_hash), updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.name ?? null,
        data.role ?? null,
        data.active === undefined ? null : data.active ? 1 : 0,
        data.password ? hashPassword(data.password) : null,
        id,
      );

    // Any change to role, status or credentials invalidates live sessions.
    if (data.role || data.active === false || data.password) await destroyAllSessionsForUser(id);

    await recordAudit({
      actor,
      action: 'user.updated',
      entityType: 'user',
      entityId: id,
      summary: `${actor.name} updated ${target.email}${data.role ? ` (${target.role} → ${data.role})` : ''}${
        data.active === false ? ' — deactivated' : data.active === true ? ' — reactivated' : ''
      }${data.password ? ' — password reset' : ''}`,
      before: target,
      after: { ...data, password: data.password ? '[redacted]' : undefined },
      req,
    });

    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ *
 * Audit log (read-only)                                               *
 * ------------------------------------------------------------------ */

export const auditRouter = Router();
auditRouter.use(requireAuth, requirePermission('auditLogs', 'view'));

auditRouter.get(
  '/',
  handler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 200) || 200, 500);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rows = await db
      .prepare(
        `SELECT id, actor_name AS actorName, action, entity_type AS entityType, entity_id AS entityId,
                summary, before_value AS beforeValue, after_value AS afterValue, ip, created_at AS createdAt
           FROM audit_logs
          ${q ? 'WHERE summary LIKE ? OR action LIKE ?' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(...(q ? [`%${q}%`, `%${q}%`] : []), limit);
    res.json({ entries: rows });
  }),
);

/* ------------------------------------------------------------------ *
 * Settings                                                            *
 * ------------------------------------------------------------------ */

export const settingsRouter = Router();
settingsRouter.use(requireAuth, requirePermission('settings', 'view'));

settingsRouter.get(
  '/',
  handler(async (_req, res) => {
    const rows = await db.prepare(`SELECT key, value, updated_at AS updatedAt FROM settings ORDER BY key`).all();
    const strategies = await db.prepare(`SELECT code, name FROM call_strategies WHERE active = 1 ORDER BY id`).all();
    res.json({ settings: rows, strategies });
  }),
);

const settingSchema = z.object({
  key: z.enum(['default_call_strategy']),
  value: z.string().trim().min(1).max(200),
});

settingsRouter.put(
  '/',
  requirePermission('settings', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const data = parseBody(settingSchema, req.body);

    if (data.key === 'default_call_strategy') {
      const strategy = await db.prepare(`SELECT id FROM call_strategies WHERE code = ? AND active = 1`).get(data.value);
      if (!strategy) throw badRequest('Unknown call strategy.');
    }

    await db
      .prepare(
        `INSERT INTO settings (key, value, updated_by) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now'), updated_by = excluded.updated_by`,
      )
      .run(data.key, data.value, user.id);

    await recordAudit({
      actor: user,
      action: 'settings.updated',
      entityType: 'setting',
      summary: `${user.name} set ${data.key} = ${data.value}`,
      req,
    });

    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ *
 * Global search — every branch is permission-scoped                   *
 * ------------------------------------------------------------------ */

export const searchRouter = Router();
searchRouter.use(requireAuth);

searchRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }
    const like = `%${q}%`;
    const results: {
      type: string;
      id: number;
      title: string;
      subtitle: string;
      href: string;
    }[] = [];

    if (can(user.role, 'companies')) {
      const scope = companyFilter(user, 'c');
      const rows = (await db
        .prepare(`SELECT c.id, c.name, c.industry FROM companies c WHERE ${scope.sql} AND c.name LIKE ? LIMIT 8`)
        .all(...scope.params, like)) as {
        id: number;
        name: string;
        industry: string | null;
      }[];
      results.push(
        ...rows.map((row) => ({
          type: 'Company',
          id: row.id,
          title: row.name,
          subtitle: row.industry ?? 'Company',
          href: `/admin/companies/${row.id}`,
        })),
      );
    }

    if (can(user.role, 'leads')) {
      const scope = leadFilter(user, 'l');
      const rows = (await db
        .prepare(
          `SELECT l.id, l.reference, l.status, c.name AS companyName
             FROM leads l JOIN companies c ON c.id = l.company_id
            WHERE ${scope.sql} AND (l.reference LIKE ? OR c.name LIKE ?) LIMIT 8`,
        )
        .all(...scope.params, like, like)) as {
        id: number;
        reference: string;
        status: string;
        companyName: string;
      }[];
      results.push(
        ...rows.map((row) => ({
          type: 'Lead',
          id: row.id,
          title: `${row.companyName} — ${row.reference}`,
          subtitle: row.status,
          href: `/admin/leads/${row.id}`,
        })),
      );
    }

    if (can(user.role, 'clients')) {
      const scope = clientFilter(user, 'cl');
      const rows = (await db
        .prepare(
          `SELECT cl.id, cl.reference, cl.status, c.name AS companyName
             FROM clients cl JOIN companies c ON c.id = cl.company_id
            WHERE ${scope.sql} AND (cl.reference LIKE ? OR c.name LIKE ?) LIMIT 8`,
        )
        .all(...scope.params, like, like)) as {
        id: number;
        reference: string;
        status: string;
        companyName: string;
      }[];
      results.push(
        ...rows.map((row) => ({
          type: 'Client',
          id: row.id,
          title: row.companyName,
          subtitle: `${row.reference} — ${row.status}`,
          href: `/admin/clients/${row.id}`,
        })),
      );
    }

    if (can(user.role, 'projects')) {
      const scope = projectFilter(user, 'p');
      const rows = (await db
        .prepare(
          `SELECT p.id, p.reference, p.name, p.stage FROM projects p WHERE ${scope.sql} AND (p.name LIKE ? OR p.reference LIKE ?) LIMIT 8`,
        )
        .all(...scope.params, like, like)) as {
        id: number;
        reference: string;
        name: string;
        stage: string;
      }[];
      results.push(
        ...rows.map((row) => ({
          type: 'Project',
          id: row.id,
          title: row.name,
          subtitle: `${row.reference} — ${row.stage}`,
          href: `/admin/projects/${row.id}`,
        })),
      );
    }

    if (can(user.role, 'documents')) {
      const scope = documentFilter(user, 'd');
      const rows = (await db
        .prepare(`SELECT d.id, d.title, d.category FROM documents d WHERE ${scope.sql} AND d.title LIKE ? LIMIT 8`)
        .all(...scope.params, like)) as {
        id: number;
        title: string;
        category: string;
      }[];
      results.push(
        ...rows.map((row) => ({
          type: 'Document',
          id: row.id,
          title: row.title,
          subtitle: row.category,
          href: `/admin/knowledge`,
        })),
      );
    }

    res.json({ results });
  }),
);

/* ------------------------------------------------------------------ *
 * Reference data the admin UI needs (assignable users, etc.)          *
 * ------------------------------------------------------------------ */

export const referenceRouter = Router();
referenceRouter.use(requireAuth);

referenceRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;

    // A directory of names is fine for anyone signed in; it carries no business data.
    const team = await db.prepare(`SELECT id, name, role FROM users WHERE active = 1 ORDER BY name`).all();

    res.json({
      team,
      navigation: navigationFor(user.role),
      canAssignLeads: accessFor(user.role, 'leads', 'edit') === 'full',
    });
  }),
);
