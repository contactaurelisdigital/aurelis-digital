import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { requireAuth, requirePermission } from '../auth/middleware';
import { accessFor } from '../../shared/permissions';
import { badRequest, forbidden, handler, idParam, notFound, parseBody } from '../lib/http';
import { activityVisibilityFilter, and, companyFilter, canViewCompany, leadFilter, projectFilter } from '../lib/scope';
import { findOrCreateContact } from '../lib/crm';
import { recordAudit } from '../lib/audit';

export const companiesRouter = Router();

companiesRouter.use(requireAuth, requirePermission('companies', 'view'));

const listQuery = z.object({
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

companiesRouter.get(
  '/',
  handler(async (req, res) => {
    const { q, limit } = listQuery.parse(req.query);
    const user = req.user!;
    const scope = companyFilter(user, 'c');
    const search = q
      ? {
          sql: `(c.name LIKE ? OR c.industry LIKE ? OR c.location LIKE ?)`,
          params: [`%${q}%`, `%${q}%`, `%${q}%`],
        }
      : { sql: '1=1', params: [] };
    const filter = and(scope, search);

    const rows = await db
      .prepare(
        `SELECT c.id, c.name, c.industry, c.website, c.location, c.created_at AS createdAt,
                (SELECT COUNT(*) FROM contacts ct WHERE ct.company_id = c.id) AS contactCount,
                (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.id) AS leadCount,
                (SELECT COUNT(*) FROM clients cl WHERE cl.company_id = c.id) AS clientCount
           FROM companies c
          WHERE ${filter.sql}
          ORDER BY c.name COLLATE NOCASE
          LIMIT ?`,
      )
      .all(...filter.params, limit);

    res.json({ companies: rows });
  }),
);

const companySchema = z.object({
  name: z.string().trim().min(2, 'Company name is required.').max(160),
  industry: z.string().trim().max(120).optional().nullable(),
  website: z.string().trim().max(200).optional().nullable(),
  location: z.string().trim().max(160).optional().nullable(),
  notes: z.string().trim().max(4000).optional().nullable(),
});

companiesRouter.post(
  '/',
  requirePermission('companies', 'edit'),
  handler(async (req, res) => {
    const data = parseBody(companySchema, req.body);
    const user = req.user!;

    const existing = (await db.prepare(`SELECT id FROM companies WHERE lower(name) = lower(?)`).get(data.name)) as
      { id: number } | undefined;
    if (existing)
      throw badRequest('A company with this name already exists.', {
        name: 'Already in the CRM.',
      });

    const info = await db
      .prepare(`INSERT INTO companies (name, industry, website, location, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(data.name, data.industry ?? null, data.website ?? null, data.location ?? null, data.notes ?? null, user.id);

    const id = Number(info.lastInsertRowid);
    await recordAudit({
      actor: user,
      action: 'company.created',
      entityType: 'company',
      entityId: id,
      summary: `${user.name} added company ${data.name}`,
      req,
    });

    res.status(201).json({
      company: await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(id),
    });
  }),
);

/**
 * The company profile is the hub of the CRM: contacts, leads, clients,
 * projects, documents and a permission-banded timeline in one payload.
 */
companiesRouter.get(
  '/:id',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    if (!(await canViewCompany(user, id))) throw notFound('Company not found.');

    const company = await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(id);
    if (!company) throw notFound('Company not found.');

    const contacts = await db
      .prepare(
        `SELECT id, name, designation, email, phone, is_primary AS isPrimary FROM contacts WHERE company_id = ? ORDER BY is_primary DESC, name`,
      )
      .all(id);

    const leadScope = leadFilter(user, 'l');
    const leads =
      leadScope.sql === '1=0'
        ? []
        : await db
            .prepare(
              `SELECT l.id, l.reference, l.status, l.source, l.service, l.priority, l.interest_level AS interestLevel,
                      l.created_at AS createdAt, u.name AS assignedToName
                 FROM leads l
                 LEFT JOIN users u ON u.id = l.assigned_to
                WHERE l.company_id = ? AND ${leadScope.sql}
                ORDER BY l.created_at DESC`,
            )
            .all(id, ...leadScope.params);

    const projectScope = projectFilter(user, 'p');
    const projects =
      projectScope.sql === '1=0'
        ? []
        : await db
            .prepare(
              `SELECT p.id, p.reference, p.name, p.stage, p.status, p.progress, p.deadline
                 FROM projects p
                WHERE p.company_id = ? AND ${projectScope.sql}
                ORDER BY p.created_at DESC`,
            )
            .all(id, ...projectScope.params);

    const activityScope = activityVisibilityFilter(user, 'a');
    const timeline =
      activityScope.sql === '1=0'
        ? []
        : await db
            .prepare(
              `SELECT a.id, a.type, a.title, a.detail, a.occurred_at AS occurredAt, u.name AS actorName
                 FROM activities a
                 LEFT JOIN users u ON u.id = a.actor_id
                WHERE a.company_id = ? AND ${activityScope.sql}
                ORDER BY a.occurred_at DESC, a.id DESC
                LIMIT 100`,
            )
            .all(id, ...activityScope.params);

    res.json({ company, contacts, leads, projects, timeline });
  }),
);

companiesRouter.patch(
  '/:id',
  requirePermission('companies', 'edit'),
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    if (!(await canViewCompany(user, id))) throw notFound('Company not found.');
    const data = parseBody(companySchema.partial(), req.body);

    const before = (await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(id)) as
      Record<string, unknown> | undefined;
    if (!before) throw notFound('Company not found.');

    await db
      .prepare(
        `UPDATE companies
          SET name = COALESCE(?, name),
              industry = COALESCE(?, industry),
              website = COALESCE(?, website),
              location = COALESCE(?, location),
              notes = COALESCE(?, notes),
              updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.name ?? null,
        data.industry ?? null,
        data.website ?? null,
        data.location ?? null,
        data.notes ?? null,
        id,
      );

    await recordAudit({
      actor: user,
      action: 'company.updated',
      entityType: 'company',
      entityId: id,
      summary: `${user.name} updated company ${before.name as string}`,
      before,
      after: data,
      req,
    });

    res.json({
      company: await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(id),
    });
  }),
);

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Contact name is required.').max(120),
  designation: z.string().trim().max(120).optional().nullable(),
  email: z.string().trim().email('Enter a valid email address.').max(180).optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
});

companiesRouter.post(
  '/:id/contacts',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    if (accessFor(user.role, 'companies', 'edit') === 'none') throw forbidden();
    if (!(await canViewCompany(user, id))) throw notFound('Company not found.');

    const data = parseBody(contactSchema, req.body);
    const contactId = await findOrCreateContact({
      companyId: id,
      name: data.name,
      email: data.email || null,
      phone: data.phone || null,
      designation: data.designation ?? null,
    });

    await recordAudit({
      actor: user,
      action: 'contact.created',
      entityType: 'contact',
      entityId: contactId,
      summary: `${user.name} added contact ${data.name}`,
      req,
    });

    res.status(201).json({
      contact: await db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(contactId),
    });
  }),
);
