import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db';
import { requireAuth, requirePermission } from '../auth/middleware';
import { accessFor } from '../../shared/permissions';
import { CLIENT_STATUSES, PRIORITIES, PROJECT_STAGES, PROJECT_STATUSES, TASK_STATUSES } from '../../shared/types';
import { badRequest, conflict, forbidden, handler, idParam, notFound, parseBody } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { logActivity } from '../lib/crm';
import { nextReference } from '../lib/ids';
import { notifyRoles, notifyUsers } from '../lib/notifications';
import { toCsv } from '../lib/csv';
import {
  activityVisibilityFilter,
  and,
  assertCanEditProject,
  canViewClient,
  canViewProject,
  clientFilter,
  documentFilter,
  projectFilter,
  redactForRole,
  redactList,
  taskFilter,
} from '../lib/scope';

/* ------------------------------------------------------------------ *
 * Clients                                                             *
 * ------------------------------------------------------------------ */

export const clientsRouter = Router();
clientsRouter.use(requireAuth, requirePermission('clients', 'view'));

const CLIENT_SELECT = `
  SELECT cl.id, cl.reference, cl.status, cl.contract_value AS contractValue, cl.start_date AS startDate,
         cl.notes, cl.created_at AS createdAt,
         cl.company_id AS companyId, c.name AS companyName, c.industry, c.location, c.website,
         cl.account_manager_id AS accountManagerId, u.name AS accountManagerName,
         (SELECT COUNT(*) FROM projects p WHERE p.client_id = cl.id) AS projectCount,
         (SELECT AVG(p.progress) FROM projects p WHERE p.client_id = cl.id AND p.status = 'ACTIVE') AS averageProgress,
         COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.client_id = cl.id), 0) AS amountPaid,
         GREATEST(0::real, cl.contract_value - COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.client_id = cl.id), 0)) AS amountPending
    FROM clients cl
    JOIN companies c ON c.id = cl.company_id
    LEFT JOIN users u ON u.id = cl.account_manager_id
`;

clientsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const scope = clientFilter(user, 'cl');
    const rows = (await db
      .prepare(`${CLIENT_SELECT} WHERE ${scope.sql} ORDER BY cl.created_at DESC LIMIT 200`)
      .all(...scope.params)) as Record<string, unknown>[];
    res.json({ clients: redactList(user, 'clients', rows) });
  }),
);

/** CEO-only export of every visible client with commercial totals. Registered before `/:id` so it isn't swallowed as an id param. */
clientsRouter.get(
  '/export.csv',
  handler(async (req, res) => {
    const user = req.user!;
    if (accessFor(user.role, 'revenue', 'view') === 'none') throw forbidden();
    const scope = clientFilter(user, 'cl');
    const rows = (await db
      .prepare(`${CLIENT_SELECT} WHERE ${scope.sql} ORDER BY cl.created_at DESC`)
      .all(...scope.params)) as Record<string, unknown>[];

    const csv = toCsv(rows, [
      ['reference', 'Reference'],
      ['companyName', 'Company'],
      ['status', 'Status'],
      ['contractValue', 'Contract Value'],
      ['amountPaid', 'Amount Paid'],
      ['amountPending', 'Amount Pending'],
      ['accountManagerName', 'Account Manager'],
      ['startDate', 'Start Date'],
    ]);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="aurelis-clients.csv"');
    res.send(csv);
  }),
);

clientsRouter.get(
  '/:id',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    if (!(await canViewClient(user, id))) throw notFound('Client not found.');

    const client = (await db.prepare(`${CLIENT_SELECT} WHERE cl.id = ?`).get(id)) as
      Record<string, unknown> | undefined;
    if (!client) throw notFound('Client not found.');

    const projectScope = projectFilter(user, 'p');
    const projects = (await db
      .prepare(
        `SELECT p.id, p.reference, p.name, p.description, p.stage, p.status, p.progress, p.priority,
                p.start_date AS startDate, p.deadline, p.contract_value AS contractValue, u.name AS ownerName
           FROM projects p LEFT JOIN users u ON u.id = p.owner_id
          WHERE p.client_id = ? AND ${projectScope.sql}
          ORDER BY p.created_at DESC`,
      )
      .all(id, ...projectScope.params)) as Record<string, unknown>[];

    const contacts = await db
      .prepare(
        `SELECT id, name, designation, email, phone FROM contacts WHERE company_id = ? ORDER BY is_primary DESC, name`,
      )
      .all(client.companyId as number);

    const docScope = documentFilter(user, 'd');
    const documents =
      docScope.sql === '1=0'
        ? []
        : await db
            .prepare(
              `SELECT d.id, d.title, d.category, d.summary, d.external_url AS externalUrl, d.created_at AS createdAt
                 FROM documents d WHERE d.client_id = ? AND ${docScope.sql} ORDER BY d.created_at DESC`,
            )
            .all(id, ...docScope.params);

    const activityScope = activityVisibilityFilter(user, 'a');
    const timeline = await db
      .prepare(
        `SELECT a.id, a.type, a.title, a.detail, a.occurred_at AS occurredAt, u.name AS actorName
           FROM activities a LEFT JOIN users u ON u.id = a.actor_id
          WHERE (a.client_id = ? OR a.company_id = ?) AND ${activityScope.sql}
          ORDER BY a.occurred_at DESC LIMIT 100`,
      )
      .all(id, client.companyId, ...activityScope.params);

    const payments =
      accessFor(user.role, 'payments', 'view') === 'none'
        ? []
        : await db
            .prepare(
              `SELECT p.id, p.amount, p.method, p.note, p.received_at AS receivedAt, p.project_id AS projectId, u.name AS recordedByName
                 FROM payments p LEFT JOIN users u ON u.id = p.recorded_by
                WHERE p.client_id = ? ORDER BY p.received_at DESC`,
            )
            .all(id);

    res.json({
      client: redactForRole(user, 'clients', client),
      projects: redactList(user, 'projects', projects),
      contacts,
      documents,
      timeline,
      payments,
    });
  }),
);

const paymentSchema = z.object({
  amount: z.coerce.number().positive('Enter an amount greater than zero.'),
  method: z.enum(['BANK_TRANSFER', 'UPI', 'CARD', 'CASH', 'CHEQUE', 'OTHER']).default('BANK_TRANSFER'),
  note: z.string().trim().max(500).optional().or(z.literal('')),
  receivedAt: z.string().trim().max(32).optional().or(z.literal('')),
  projectId: z.coerce.number().int().positive().optional().nullable(),
});

/** Finance is CEO-owned: only a `full` grant on `payments` may record one. */
clientsRouter.post(
  '/:id/payments',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    if (accessFor(user.role, 'payments', 'edit') !== 'full') throw forbidden('Only the CEO can record payments.');
    if (!(await canViewClient(user, id))) throw notFound('Client not found.');

    const data = parseBody(paymentSchema, req.body);
    const client = (await db.prepare(`SELECT company_id, reference FROM clients WHERE id = ?`).get(id)) as
      { company_id: number; reference: string } | undefined;
    if (!client) throw notFound('Client not found.');

    if (data.projectId) {
      const project = await db
        .prepare(`SELECT id FROM projects WHERE id = ? AND client_id = ?`)
        .get(data.projectId, id);
      if (!project) throw badRequest('That project does not belong to this client.');
    }

    const info = await db
      .prepare(
        `INSERT INTO payments (client_id, project_id, amount, method, note, received_at, recorded_by)
         VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`,
      )
      .run(id, data.projectId ?? null, data.amount, data.method, data.note || null, data.receivedAt || null, user.id);

    await logActivity({
      companyId: client.company_id,
      clientId: id,
      projectId: data.projectId ?? null,
      type: 'NOTE',
      title: `Payment recorded — ₹${data.amount.toLocaleString('en-IN')}`,
      detail: data.note || null,
      visibility: 'SHARED',
      actorId: user.id,
    });

    await recordAudit({
      actor: user,
      action: 'payment.recorded',
      entityType: 'payment',
      entityId: Number(info.lastInsertRowid),
      summary: `${user.name} recorded a payment of ₹${data.amount.toLocaleString('en-IN')} for ${client.reference}`,
      req,
    });

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }),
);

const clientUpdateSchema = z.object({
  status: z.enum(CLIENT_STATUSES).optional(),
  contractValue: z.coerce.number().nonnegative().optional().nullable(),
  startDate: z.string().trim().max(32).optional().or(z.literal('')),
  accountManagerId: z.coerce.number().int().positive().optional().nullable(),
  notes: z.string().trim().max(4000).optional().or(z.literal('')),
});

clientsRouter.patch(
  '/:id',
  requirePermission('clients', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    if (accessFor(user.role, 'clients', 'edit') !== 'full') throw forbidden();
    if (!(await canViewClient(user, id))) throw notFound('Client not found.');

    const before = (await db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id)) as Record<string, unknown>;
    const data = parseBody(clientUpdateSchema, req.body);

    await db
      .prepare(
        `UPDATE clients SET status = COALESCE(?, status), contract_value = COALESCE(?, contract_value),
              start_date = COALESCE(?, start_date), account_manager_id = COALESCE(?, account_manager_id),
              notes = COALESCE(?, notes), updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.status ?? null,
        data.contractValue ?? null,
        data.startDate || null,
        data.accountManagerId ?? null,
        data.notes || null,
        id,
      );

    await recordAudit({
      actor: user,
      action: 'client.updated',
      entityType: 'client',
      entityId: id,
      summary: `${user.name} updated client ${before.reference as string}`,
      before,
      after: data,
      req,
    });

    res.json({
      client: await db.prepare(`${CLIENT_SELECT} WHERE cl.id = ?`).get(id),
    });
  }),
);

/* ------------------------------------------------------------------ *
 * Handoffs — the bridge between sales and delivery                    *
 * ------------------------------------------------------------------ */

export const handoffsRouter = Router();
handoffsRouter.use(requireAuth, requirePermission('handoffs', 'view'));

const HANDOFF_SELECT = `
  SELECT h.id, h.project_name AS projectName, h.scope, h.requirements, h.expectations, h.deliverables,
         h.timeline, h.commercials, h.notes, h.status, h.submitted_at AS submittedAt,
         h.accepted_at AS acceptedAt, h.project_id AS projectId,
         h.client_id AS clientId, cl.reference AS clientReference,
         c.name AS companyName, su.name AS submittedByName, au.name AS acceptedByName
    FROM handoffs h
    JOIN clients cl ON cl.id = h.client_id
    JOIN companies c ON c.id = cl.company_id
    LEFT JOIN users su ON su.id = h.submitted_by
    LEFT JOIN users au ON au.id = h.accepted_by
`;

handoffsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const access = accessFor(user.role, 'handoffs', 'view');
    const scope =
      access === 'full'
        ? { sql: '1=1', params: [] as unknown[] }
        : { sql: 'h.submitted_by = ?', params: [user.id] as unknown[] };

    const handoffs = (await db
      .prepare(`${HANDOFF_SELECT} WHERE ${scope.sql} ORDER BY h.created_at DESC LIMIT 200`)
      .all(...scope.params)) as Record<string, unknown>[];

    // Sales must not read back the commercial summary of other people's deals.
    const visible = access === 'full' ? handoffs : handoffs;
    res.json({ handoffs: visible });
  }),
);

const handoffAcceptSchema = z.object({
  deadline: z.string().trim().max(32).optional().or(z.literal('')),
  ownerId: z.coerce.number().int().positive().optional().nullable(),
  priority: z.enum(PRIORITIES).default('MEDIUM'),
});

/**
 * Accepting a handoff is what creates the project. Only delivery roles can do
 * it, which is what stops sales promises from silently becoming commitments.
 */
handoffsRouter.post(
  '/:id/accept',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    if (accessFor(user.role, 'handoffs', 'edit') !== 'full' || accessFor(user.role, 'projects', 'edit') !== 'full') {
      throw forbidden('Only delivery roles can accept a handoff.');
    }
    const data = parseBody(handoffAcceptSchema, req.body);

    const created = await tx(async () => {
      const handoff = (await db.prepare(`SELECT * FROM handoffs WHERE id = ?`).get(id)) as
        | {
            id: number;
            client_id: number;
            lead_id: number;
            project_name: string;
            requirements: string | null;
            status: string;
            project_id: number | null;
          }
        | undefined;
      if (!handoff) throw notFound('Handoff not found.');
      if (handoff.status === 'ACCEPTED' || handoff.project_id)
        throw conflict('This handoff has already been accepted.');
      if (handoff.status !== 'SUBMITTED') throw badRequest('This handoff has not been submitted yet.');

      const client = (await db
        .prepare(`SELECT id, company_id, contract_value FROM clients WHERE id = ?`)
        .get(handoff.client_id)) as {
        id: number;
        company_id: number;
        contract_value: number | null;
      };

      const reference = await nextReference('PJ');
      const projectId = Number(
        (
          await db
            .prepare(
              `INSERT INTO projects (reference, client_id, company_id, name, description, stage, status, priority,
                                   start_date, deadline, owner_id, contract_value, created_by)
             VALUES (?, ?, ?, ?, ?, 'PLANNING', 'ACTIVE', ?, date('now'), ?, ?, ?, ?)`,
            )
            .run(
              reference,
              client.id,
              client.company_id,
              handoff.project_name,
              handoff.requirements,
              data.priority,
              data.deadline || null,
              data.ownerId ?? user.id,
              client.contract_value,
              user.id,
            )
        ).lastInsertRowid,
      );

      // Standard delivery milestones so progress can be tracked immediately.
      const milestones = [
        'Discovery',
        'Requirements',
        'UI/UX',
        'Design approval',
        'Development',
        'Content',
        'Testing',
        'Deployment',
        'Handover',
      ];
      const insertMilestone = await db.prepare(
        `INSERT INTO project_milestones (project_id, name, position) VALUES (?, ?, ?)`,
      );
      milestones.forEach((name, index) => insertMilestone.run(projectId, name, index));

      if (handoff.requirements) {
        await db
          .prepare(
            `INSERT INTO requirements (project_id, title, detail, status, source, created_by) VALUES (?, ?, ?, 'PENDING', 'HANDOFF', ?)`,
          )
          .run(projectId, 'Requirements from sales handoff', handoff.requirements, user.id);
      }

      await db
        .prepare(
          `UPDATE handoffs SET status = 'ACCEPTED', accepted_by = ?, accepted_at = datetime('now'), project_id = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        .run(user.id, projectId, id);

      await db
        .prepare(`UPDATE clients SET status = 'ACTIVE', updated_at = datetime('now') WHERE id = ?`)
        .run(client.id);
      await db
        .prepare(`INSERT OR IGNORE INTO project_members (project_id, user_id, role_label) VALUES (?, ?, 'Owner')`)
        .run(projectId, data.ownerId ?? user.id);

      await logActivity({
        companyId: client.company_id,
        clientId: client.id,
        projectId,
        type: 'HANDOFF',
        title: 'Handoff accepted — project created',
        detail: `${handoff.project_name} (${reference})`,
        visibility: 'SHARED',
        actorId: user.id,
      });

      return { projectId, reference, companyId: client.company_id, handoff };
    });

    await notifyRoles(['CEO'], {
      type: 'NEW_PROJECT',
      title: 'Project created from handoff',
      message: created.reference,
      entityType: 'project',
      entityId: created.projectId,
      href: `/admin/projects/${created.projectId}`,
      dedupeKey: `project-created:${created.projectId}`,
    });
    await notifyUsers([created.handoff && (data.ownerId ?? user.id)], {
      type: 'NEW_PROJECT',
      title: 'You own a new project',
      message: created.reference,
      entityType: 'project',
      entityId: created.projectId,
      href: `/admin/projects/${created.projectId}`,
    });

    await recordAudit({
      actor: user,
      action: 'handoff.accepted',
      entityType: 'handoff',
      entityId: id,
      summary: `${user.name} accepted a handoff and created project ${created.reference}`,
      req,
    });

    res.status(201).json({ projectId: created.projectId, reference: created.reference });
  }),
);

/* ------------------------------------------------------------------ *
 * Projects + delivery pipeline                                        *
 * ------------------------------------------------------------------ */

export const projectsRouter = Router();
projectsRouter.use(requireAuth, requirePermission('projects', 'view'));

const PROJECT_SELECT = `
  SELECT p.id, p.reference, p.name, p.description, p.stage, p.status, p.priority, p.progress,
         p.start_date AS startDate, p.deadline, p.contract_value AS contractValue,
         p.created_at AS createdAt, p.updated_at AS updatedAt,
         p.client_id AS clientId, cl.reference AS clientReference,
         p.company_id AS companyId, c.name AS companyName,
         p.owner_id AS ownerId, u.name AS ownerName,
         (SELECT COUNT(*) FROM project_tasks t WHERE t.project_id = p.id AND t.status != 'DONE') AS openTasks,
         COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.project_id = p.id), 0) AS amountPaid
    FROM projects p
    JOIN clients cl ON cl.id = p.client_id
    JOIN companies c ON c.id = p.company_id
    LEFT JOIN users u ON u.id = p.owner_id
`;

projectsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const filters = [projectFilter(user, 'p')];
    if (req.query.mine === 'true') {
      filters.push({
        sql: `(p.owner_id = ? OR p.id IN (SELECT project_id FROM project_members WHERE user_id = ?))`,
        params: [user.id, user.id],
      });
    }
    if (typeof req.query.stage === 'string' && (PROJECT_STAGES as readonly string[]).includes(req.query.stage)) {
      filters.push({ sql: `p.stage = ?`, params: [req.query.stage] });
    }
    const filter = and(...filters);
    const projects = (await db
      .prepare(`${PROJECT_SELECT} WHERE ${filter.sql} ORDER BY p.updated_at DESC LIMIT 200`)
      .all(...filter.params)) as Record<string, unknown>[];
    res.json({ projects: redactList(user, 'projects', projects) });
  }),
);

projectsRouter.get(
  '/board',
  requirePermission('deliveryPipeline', 'view'),
  handler(async (req, res) => {
    const user = req.user!;
    const scope = projectFilter(user, 'p');
    const rows = (await db
      .prepare(`${PROJECT_SELECT} WHERE ${scope.sql} AND p.status != 'CANCELLED' ORDER BY p.updated_at DESC`)
      .all(...scope.params)) as Record<string, unknown>[];

    const stages = PROJECT_STAGES.map((stage) => ({
      stage,
      projects: rows.filter((row) => row.stage === stage),
    }));
    res.json({ stages });
  }),
);

projectsRouter.get(
  '/:id',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    if (!(await canViewProject(user, id))) throw notFound('Project not found.');

    const project = (await db.prepare(`${PROJECT_SELECT} WHERE p.id = ?`).get(id)) as
      Record<string, unknown> | undefined;
    if (!project) throw notFound('Project not found.');

    // Sales' limited view stops at the commercial summary.
    if (accessFor(user.role, 'projects', 'view') === 'limited') {
      res.json({
        project: redactForRole(user, 'projects', project),
        milestones: [],
        tasks: [],
        requirements: [],
        documents: [],
        team: [],
        timeline: [],
      });
      return;
    }

    const milestones = await db
      .prepare(
        `SELECT id, name, position, progress, due_date AS dueDate FROM project_milestones WHERE project_id = ? ORDER BY position`,
      )
      .all(id);

    const taskScope = taskFilter(user, 't');
    const tasks =
      taskScope.sql === '1=0'
        ? []
        : await db
            .prepare(
              `SELECT t.id, t.title, t.description, t.status, t.priority, t.deadline,
                      t.assignee_id AS assigneeId, u.name AS assigneeName, t.updated_at AS updatedAt
                 FROM project_tasks t LEFT JOIN users u ON u.id = t.assignee_id
                WHERE t.project_id = ? AND ${taskScope.sql}
                ORDER BY CASE t.status WHEN 'BLOCKED' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'REVIEW' THEN 2 WHEN 'TODO' THEN 3 ELSE 4 END, t.deadline`,
            )
            .all(id, ...taskScope.params);

    const requirements =
      accessFor(user.role, 'requirements', 'view') === 'none'
        ? []
        : await db
            .prepare(
              `SELECT id, title, detail, status, source, created_at AS createdAt FROM requirements WHERE project_id = ? ORDER BY created_at DESC`,
            )
            .all(id);

    const docScope = documentFilter(user, 'd');
    const documents =
      docScope.sql === '1=0'
        ? []
        : await db
            .prepare(
              `SELECT d.id, d.title, d.category, d.summary, d.external_url AS externalUrl, d.created_at AS createdAt
                 FROM documents d WHERE d.project_id = ? AND ${docScope.sql} ORDER BY d.created_at DESC`,
            )
            .all(id, ...docScope.params);

    const team = await db
      .prepare(
        `SELECT u.id, u.name, u.role, pm.role_label AS roleLabel
           FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ?`,
      )
      .all(id);

    const activityScope = activityVisibilityFilter(user, 'a');
    const timeline = await db
      .prepare(
        `SELECT a.id, a.type, a.title, a.detail, a.occurred_at AS occurredAt, u.name AS actorName
           FROM activities a LEFT JOIN users u ON u.id = a.actor_id
          WHERE a.project_id = ? AND ${activityScope.sql}
          ORDER BY a.occurred_at DESC LIMIT 100`,
      )
      .all(id, ...activityScope.params);

    const payments =
      accessFor(user.role, 'payments', 'view') === 'none'
        ? []
        : await db
            .prepare(
              `SELECT p.id, p.amount, p.method, p.note, p.received_at AS receivedAt, u.name AS recordedByName
                 FROM payments p LEFT JOIN users u ON u.id = p.recorded_by
                WHERE p.project_id = ? ORDER BY p.received_at DESC`,
            )
            .all(id);

    res.json({
      project,
      milestones,
      tasks,
      requirements,
      documents,
      team,
      timeline,
      payments,
    });
  }),
);

const projectCreateSchema = z.object({
  clientId: z.coerce.number().int().positive(),
  name: z.string().trim().min(2, 'Name the project.').max(160),
  description: z.string().trim().max(4000).optional().or(z.literal('')),
  priority: z.enum(PRIORITIES).default('MEDIUM'),
  startDate: z.string().trim().max(32).optional().or(z.literal('')),
  deadline: z.string().trim().max(32).optional().or(z.literal('')),
  ownerId: z.coerce.number().int().positive().optional().nullable(),
  contractValue: z.coerce.number().nonnegative().optional().nullable(),
});

projectsRouter.post(
  '/',
  requirePermission('projects', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    if (accessFor(user.role, 'projects', 'edit') !== 'full') throw forbidden();
    const data = parseBody(projectCreateSchema, req.body);

    const client = (await db.prepare(`SELECT id, company_id FROM clients WHERE id = ?`).get(data.clientId)) as
      { id: number; company_id: number } | undefined;
    if (!client) throw badRequest('Unknown client.');

    const created = await tx(async () => {
      const reference = await nextReference('PJ');
      const projectId = Number(
        (
          await db
            .prepare(
              `INSERT INTO projects (reference, client_id, company_id, name, description, stage, status, priority,
                                   start_date, deadline, owner_id, contract_value, created_by)
             VALUES (?, ?, ?, ?, ?, 'PLANNING', 'ACTIVE', ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              reference,
              client.id,
              client.company_id,
              data.name,
              data.description || null,
              data.priority,
              data.startDate || new Date().toISOString().slice(0, 10),
              data.deadline || null,
              data.ownerId ?? user.id,
              data.contractValue ?? null,
              user.id,
            )
        ).lastInsertRowid,
      );

      await db
        .prepare(`INSERT OR IGNORE INTO project_members (project_id, user_id, role_label) VALUES (?, ?, 'Owner')`)
        .run(projectId, data.ownerId ?? user.id);

      await logActivity({
        companyId: client.company_id,
        clientId: client.id,
        projectId,
        type: 'MILESTONE',
        title: `Project created: ${data.name}`,
        visibility: 'DELIVERY',
        actorId: user.id,
      });

      return { projectId, reference };
    });

    await recordAudit({
      actor: user,
      action: 'project.created',
      entityType: 'project',
      entityId: created.projectId,
      summary: `${user.name} created project ${created.reference}`,
      req,
    });

    res.status(201).json({
      project: await db.prepare(`${PROJECT_SELECT} WHERE p.id = ?`).get(created.projectId),
    });
  }),
);

const projectUpdateSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(4000).optional().or(z.literal('')),
  stage: z.enum(PROJECT_STAGES).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  progress: z.coerce.number().int().min(0).max(100).optional(),
  deadline: z.string().trim().max(32).optional().or(z.literal('')),
  ownerId: z.coerce.number().int().positive().optional().nullable(),
  contractValue: z.coerce.number().nonnegative().optional().nullable(),
});

projectsRouter.patch(
  '/:id',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    await assertCanEditProject(user, id);
    const data = parseBody(projectUpdateSchema, req.body);

    const before = (await db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id)) as {
      id: number;
      reference: string;
      name: string;
      stage: string;
      progress: number;
      company_id: number;
      client_id: number;
      owner_id: number | null;
    };

    if (
      data.contractValue !== undefined &&
      data.contractValue !== null &&
      accessFor(user.role, 'revenue', 'edit') === 'none'
    ) {
      throw forbidden('You cannot change commercial values.');
    }

    await db
      .prepare(
        `UPDATE projects SET name = COALESCE(?, name), description = COALESCE(?, description),
              stage = COALESCE(?, stage), status = COALESCE(?, status), priority = COALESCE(?, priority),
              progress = COALESCE(?, progress), deadline = COALESCE(?, deadline), owner_id = COALESCE(?, owner_id),
              contract_value = COALESCE(?, contract_value), updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.name ?? null,
        data.description || null,
        data.stage ?? null,
        data.status ?? null,
        data.priority ?? null,
        data.progress ?? null,
        data.deadline || null,
        data.ownerId ?? null,
        data.contractValue ?? null,
        id,
      );

    if (data.stage && data.stage !== before.stage) {
      await logActivity({
        companyId: before.company_id,
        clientId: before.client_id,
        projectId: id,
        type: 'MILESTONE',
        title: `Delivery stage: ${before.stage} → ${data.stage}`,
        visibility: 'DELIVERY',
        actorId: user.id,
      });
      await recordAudit({
        actor: user,
        action: 'project.stage_changed',
        entityType: 'project',
        entityId: id,
        summary: `${user.name} moved ${before.reference} ${before.stage} → ${data.stage}`,
        before: before.stage,
        after: data.stage,
        req,
      });
      if (data.stage === 'COMPLETED') {
        await db.prepare(`UPDATE projects SET status = 'COMPLETED', progress = 100 WHERE id = ?`).run(id);
        await notifyRoles(['CEO'], {
          type: 'PROJECT_MILESTONE',
          title: 'Project completed',
          message: `${before.name} (${before.reference})`,
          entityType: 'project',
          entityId: id,
          href: `/admin/projects/${id}`,
          dedupeKey: `project-completed:${id}`,
        });
      }
    }

    if (data.progress !== undefined && data.progress !== before.progress) {
      await recordAudit({
        actor: user,
        action: 'project.progress_changed',
        entityType: 'project',
        entityId: id,
        summary: `${user.name} changed ${before.reference} progress: ${before.progress}% → ${data.progress}%`,
        before: before.progress,
        after: data.progress,
        req,
      });
    }

    res.json({
      project: await db.prepare(`${PROJECT_SELECT} WHERE p.id = ?`).get(id),
    });
  }),
);

const milestoneSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  progress: z.coerce.number().int().min(0).max(100).optional(),
  dueDate: z.string().trim().max(32).optional().or(z.literal('')),
});

/** Milestone progress rolls up into the project's overall progress. */
projectsRouter.patch(
  '/:id/milestones/:milestoneId',
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    const milestoneId = idParam(req, 'milestoneId');
    await assertCanEditProject(user, id);
    const data = parseBody(milestoneSchema, req.body);

    const milestone = (await db
      .prepare(`SELECT * FROM project_milestones WHERE id = ? AND project_id = ?`)
      .get(milestoneId, id)) as { id: number; name: string; progress: number } | undefined;
    if (!milestone) throw notFound('Milestone not found.');

    await db
      .prepare(
        `UPDATE project_milestones SET name = COALESCE(?, name), progress = COALESCE(?, progress),
              due_date = COALESCE(?, due_date), updated_at = datetime('now') WHERE id = ?`,
      )
      .run(data.name ?? null, data.progress ?? null, data.dueDate || null, milestoneId);

    const rollup = (await db
      .prepare(`SELECT AVG(progress) AS avg FROM project_milestones WHERE project_id = ?`)
      .get(id)) as {
      avg: number | null;
    };
    const overall = Math.round(rollup.avg ?? 0);
    await db.prepare(`UPDATE projects SET progress = ?, updated_at = datetime('now') WHERE id = ?`).run(overall, id);

    await recordAudit({
      actor: user,
      action: 'milestone.updated',
      entityType: 'project',
      entityId: id,
      summary: `${user.name} set "${milestone.name}" to ${data.progress ?? milestone.progress}% (project now ${overall}%)`,
      req,
    });

    res.json({
      milestones: await db
        .prepare(
          `SELECT id, name, position, progress, due_date AS dueDate FROM project_milestones WHERE project_id = ? ORDER BY position`,
        )
        .all(id),
      progress: overall,
    });
  }),
);

const requirementSchema = z.object({
  title: z.string().trim().min(2, 'Describe the requirement.').max(200),
  detail: z.string().trim().max(4000).optional().or(z.literal('')),
  status: z.enum(['PENDING', 'CONFIRMED', 'CHANGED', 'DONE']).default('PENDING'),
});

projectsRouter.post(
  '/:id/requirements',
  requirePermission('requirements', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    if (!(await canViewProject(user, id))) throw notFound('Project not found.');
    const data = parseBody(requirementSchema, req.body);

    const info = await db
      .prepare(
        `INSERT INTO requirements (project_id, title, detail, status, source, created_by) VALUES (?, ?, ?, ?, 'INTERNAL', ?)`,
      )
      .run(id, data.title, data.detail || null, data.status, user.id);

    const project = (await db
      .prepare(`SELECT company_id, client_id, owner_id, name FROM projects WHERE id = ?`)
      .get(id)) as {
      company_id: number;
      client_id: number;
      owner_id: number | null;
      name: string;
    };

    await logActivity({
      companyId: project.company_id,
      clientId: project.client_id,
      projectId: id,
      type: 'NOTE',
      title: `Requirement added: ${data.title}`,
      detail: data.detail || null,
      visibility: 'DELIVERY',
      actorId: user.id,
    });

    await notifyUsers([project.owner_id], {
      type: 'REQUIREMENT_CHANGED',
      title: 'Requirement added',
      message: `${project.name} — ${data.title}`,
      entityType: 'project',
      entityId: id,
      href: `/admin/projects/${id}`,
    });

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }),
);

projectsRouter.patch(
  '/:id/requirements/:requirementId',
  requirePermission('requirements', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    const requirementId = idParam(req, 'requirementId');
    if (!(await canViewProject(user, id))) throw notFound('Project not found.');
    const data = parseBody(requirementSchema.partial(), req.body);

    const existing = (await db
      .prepare(`SELECT * FROM requirements WHERE id = ? AND project_id = ?`)
      .get(requirementId, id)) as { id: number; title: string; status: string } | undefined;
    if (!existing) throw notFound('Requirement not found.');

    await db
      .prepare(
        `UPDATE requirements SET title = COALESCE(?, title), detail = COALESCE(?, detail),
              status = COALESCE(?, status), updated_at = datetime('now') WHERE id = ?`,
      )
      .run(data.title ?? null, data.detail || null, data.status ?? null, requirementId);

    await recordAudit({
      actor: user,
      action: 'requirement.updated',
      entityType: 'requirement',
      entityId: requirementId,
      summary: `${user.name} updated requirement "${existing.title}"`,
      before: existing.status,
      after: data.status ?? existing.status,
      req,
    });

    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ *
 * Tasks                                                               *
 * ------------------------------------------------------------------ */

export const tasksRouter = Router();
tasksRouter.use(requireAuth, requirePermission('tasks', 'view'));

const TASK_SELECT = `
  SELECT t.id, t.title, t.description, t.status, t.priority, t.deadline,
         t.created_at AS createdAt, t.updated_at AS updatedAt,
         t.project_id AS projectId, p.name AS projectName, p.reference AS projectReference,
         c.name AS companyName, t.assignee_id AS assigneeId, u.name AS assigneeName
    FROM project_tasks t
    JOIN projects p ON p.id = t.project_id
    JOIN companies c ON c.id = p.company_id
    LEFT JOIN users u ON u.id = t.assignee_id
`;

tasksRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const filters = [taskFilter(user, 't'), projectFilter(user, 'p')];
    if (req.query.mine === 'true') filters.push({ sql: `t.assignee_id = ?`, params: [user.id] });
    if (typeof req.query.status === 'string' && (TASK_STATUSES as readonly string[]).includes(req.query.status)) {
      filters.push({ sql: `t.status = ?`, params: [req.query.status] });
    }
    const filter = and(...filters);
    const tasks = await db
      .prepare(`${TASK_SELECT} WHERE ${filter.sql} ORDER BY t.deadline IS NULL, t.deadline LIMIT 300`)
      .all(...filter.params);
    res.json({ tasks });
  }),
);

const taskSchema = z.object({
  projectId: z.coerce.number().int().positive(),
  title: z.string().trim().min(2, 'Give the task a title.').max(200),
  description: z.string().trim().max(4000).optional().or(z.literal('')),
  assigneeId: z.coerce.number().int().positive().optional().nullable(),
  priority: z.enum(PRIORITIES).default('MEDIUM'),
  status: z.enum(TASK_STATUSES).default('TODO'),
  deadline: z.string().trim().max(32).optional().or(z.literal('')),
});

tasksRouter.post(
  '/',
  requirePermission('tasks', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const data = parseBody(taskSchema, req.body);
    if (!(await canViewProject(user, data.projectId))) throw notFound('Project not found.');

    const info = await db
      .prepare(
        `INSERT INTO project_tasks (project_id, title, description, assignee_id, priority, status, deadline, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        data.projectId,
        data.title,
        data.description || null,
        data.assigneeId ?? null,
        data.priority,
        data.status,
        data.deadline || null,
        user.id,
      );

    const id = Number(info.lastInsertRowid);
    if (data.assigneeId) {
      await db
        .prepare(`INSERT OR IGNORE INTO project_members (project_id, user_id, role_label) VALUES (?, ?, 'Contributor')`)
        .run(data.projectId, data.assigneeId);
      await notifyUsers([data.assigneeId], {
        type: 'TASK_ASSIGNED',
        title: 'Task assigned to you',
        message: data.title,
        entityType: 'task',
        entityId: id,
        href: `/admin/projects/${data.projectId}`,
      });
    }

    await recordAudit({
      actor: user,
      action: 'task.created',
      entityType: 'task',
      entityId: id,
      summary: `${user.name} created task "${data.title}"`,
      req,
    });

    res.status(201).json({
      task: await db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(id),
    });
  }),
);

tasksRouter.patch(
  '/:id',
  requirePermission('tasks', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const id = idParam(req);
    const scope = taskFilter(user, 't');
    const existing = (await db
      .prepare(`SELECT t.* FROM project_tasks t WHERE t.id = ? AND ${scope.sql}`)
      .get(id, ...scope.params)) as
      | {
          id: number;
          project_id: number;
          title: string;
          status: string;
          assignee_id: number | null;
        }
      | undefined;
    if (!existing) throw notFound('Task not found.');

    const data = parseBody(taskSchema.partial().omit({ projectId: true }), req.body);
    await db
      .prepare(
        `UPDATE project_tasks SET title = COALESCE(?, title), description = COALESCE(?, description),
              assignee_id = COALESCE(?, assignee_id), priority = COALESCE(?, priority),
              status = COALESCE(?, status), deadline = COALESCE(?, deadline), updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.title ?? null,
        data.description || null,
        data.assigneeId ?? null,
        data.priority ?? null,
        data.status ?? null,
        data.deadline || null,
        id,
      );

    if (data.assigneeId && data.assigneeId !== existing.assignee_id) {
      await notifyUsers([data.assigneeId], {
        type: 'TASK_ASSIGNED',
        title: 'Task assigned to you',
        message: existing.title,
        entityType: 'task',
        entityId: id,
        href: `/admin/projects/${existing.project_id}`,
      });
    }

    if (data.status && data.status !== existing.status) {
      await recordAudit({
        actor: user,
        action: 'task.status_changed',
        entityType: 'task',
        entityId: id,
        summary: `${user.name} moved task "${existing.title}" ${existing.status} → ${data.status}`,
        before: existing.status,
        after: data.status,
        req,
      });
    }

    res.json({
      task: await db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(id),
    });
  }),
);
