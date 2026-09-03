import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db';
import { requireAuth, requirePermission } from '../auth/middleware';
import { accessFor } from '../../shared/permissions';
import {
  CALL_OUTCOMES,
  INTEREST_LEVELS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  NEXT_ACTIONS,
  PRIORITIES,
  type CallOutcome,
  type LeadStatus,
} from '../../shared/types';
import { badRequest, conflict, forbidden, handler, idParam, notFound, parseBody } from '../lib/http';
import { recordAudit } from '../lib/audit';
import { notifyRoles, notifyUsers } from '../lib/notifications';
import { activityVisibilityFilter, and, assertCanEditLead, canViewLead, leadFilter } from '../lib/scope';
import { createLead, defaultStrategyId, findOrCreateCompany, findOrCreateContact, logActivity } from '../lib/crm';
import { scheduleNextCall, type LeadRow } from '../lib/followups';
import { nextReference } from '../lib/ids';
import { toCsv } from '../lib/csv';

export const leadsRouter = Router();

leadsRouter.use(requireAuth, requirePermission('leads', 'view'));

const LEAD_SELECT = `
  SELECT l.id, l.reference, l.status, l.source, l.service, l.budget, l.estimated_value AS estimatedValue,
         l.priority, l.interest_level AS interestLevel, l.call_count AS callCount,
         l.sequence_done AS sequenceDone, l.notes, l.lost_reason AS lostReason,
         l.converted_client_id AS convertedClientId,
         l.created_at AS createdAt, l.updated_at AS updatedAt,
         l.company_id AS companyId, c.name AS companyName, c.industry, c.location,
         l.contact_id AS contactId, ct.name AS contactName, ct.email AS contactEmail,
         ct.phone AS contactPhone, ct.designation AS contactDesignation,
         l.assigned_to AS assignedTo, u.name AS assignedToName,
         l.strategy_id AS strategyId, s.code AS strategyCode, s.name AS strategyName,
         (SELECT MIN(f.scheduled_for) FROM follow_ups f WHERE f.lead_id = l.id AND f.status = 'PENDING') AS nextFollowUpAt
    FROM leads l
    JOIN companies c ON c.id = l.company_id
    LEFT JOIN contacts ct ON ct.id = l.contact_id
    LEFT JOIN users u ON u.id = l.assigned_to
    LEFT JOIN call_strategies s ON s.id = l.strategy_id
`;

const listQuery = z.object({
  status: z.string().trim().optional(),
  source: z.string().trim().optional(),
  assignedTo: z.coerce.number().int().optional(),
  q: z.string().trim().max(120).optional(),
  mine: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

leadsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const query = listQuery.parse(req.query);
    const filters = [leadFilter(user, 'l')];

    if (query.status) {
      const statuses = query.status.split(',').filter((s) => (LEAD_STATUSES as readonly string[]).includes(s));
      if (statuses.length === 0) throw badRequest('Unknown lead status filter.');
      filters.push({
        sql: `l.status IN (${statuses.map(() => '?').join(',')})`,
        params: statuses,
      });
    }
    if (query.source) {
      const sources = query.source.split(',').filter((s) => (LEAD_SOURCES as readonly string[]).includes(s));
      if (sources.length === 0) throw badRequest('Unknown lead source filter.');
      filters.push({
        sql: `l.source IN (${sources.map(() => '?').join(',')})`,
        params: sources,
      });
    }
    if (query.assignedTo) filters.push({ sql: `l.assigned_to = ?`, params: [query.assignedTo] });
    if (query.mine) filters.push({ sql: `l.assigned_to = ?`, params: [user.id] });
    if (query.q) {
      filters.push({
        sql: `(c.name LIKE ? OR l.reference LIKE ? OR ct.name LIKE ? OR ct.email LIKE ?)`,
        params: [`%${query.q}%`, `%${query.q}%`, `%${query.q}%`, `%${query.q}%`],
      });
    }

    const filter = and(...filters);
    const leads = await db
      .prepare(`${LEAD_SELECT} WHERE ${filter.sql} ORDER BY l.updated_at DESC LIMIT ?`)
      .all(...filter.params, query.limit);

    res.json({ leads });
  }),
);

const createSchema = z.object({
  companyName: z.string().trim().min(2, 'Company name is required.').max(160),
  industry: z.string().trim().max(120).optional().nullable(),
  website: z.string().trim().max(200).optional().nullable(),
  location: z.string().trim().max(160).optional().nullable(),
  contactName: z.string().trim().max(120).optional().or(z.literal('')),
  contactDesignation: z.string().trim().max(120).optional().or(z.literal('')),
  contactEmail: z.string().trim().email('Enter a valid email address.').max(180).optional().or(z.literal('')),
  contactPhone: z.string().trim().max(40).optional().or(z.literal('')),
  source: z.enum(LEAD_SOURCES),
  service: z.string().trim().max(120).optional().or(z.literal('')),
  budget: z.coerce.number().nonnegative().optional().nullable(),
  estimatedValue: z.coerce.number().nonnegative().optional().nullable(),
  priority: z.enum(PRIORITIES).default('MEDIUM'),
  interestLevel: z.enum(INTEREST_LEVELS).default('UNKNOWN'),
  assignedTo: z.coerce.number().int().optional().nullable(),
  strategyCode: z.string().trim().max(40).optional().or(z.literal('')),
  notes: z.string().trim().max(4000).optional().or(z.literal('')),
});

leadsRouter.post(
  '/',
  requirePermission('leads', 'edit'),
  handler(async (req, res) => {
    const user = req.user!;
    const data = parseBody(createSchema, req.body);

    // Cold-call creation is restricted to the roles that own outreach.
    if (data.source === 'COLD_CALL' && accessFor(user.role, 'coldCalls', 'edit') === 'none') {
      throw forbidden('Only CEO and Sales can create cold-call leads.');
    }

    // Sales may only assign leads to themselves; CEO can assign to anyone.
    let assignedTo = data.assignedTo ?? user.id;
    if (accessFor(user.role, 'leads', 'edit') === 'assigned' && assignedTo !== user.id) {
      throw forbidden('You can only create leads assigned to yourself.');
    }
    if (assignedTo) {
      const target = (await db.prepare(`SELECT id, active FROM users WHERE id = ?`).get(assignedTo)) as
        { id: number; active: number } | undefined;
      if (!target || !target.active) throw badRequest('Assigned user is not an active team member.');
    }

    const strategyId = data.strategyCode
      ? ((
          (await db.prepare(`SELECT id FROM call_strategies WHERE code = ? AND active = 1`).get(data.strategyCode)) as
            { id: number } | undefined
        )?.id ?? (await defaultStrategyId()))
      : await defaultStrategyId();

    const created = await tx(async () => {
      const companyId = await findOrCreateCompany({
        name: data.companyName,
        industry: data.industry || null,
        website: data.website || null,
        location: data.location || null,
        createdBy: user.id,
      });

      const contactId = data.contactName
        ? await findOrCreateContact({
            companyId,
            name: data.contactName,
            designation: data.contactDesignation || null,
            email: data.contactEmail || null,
            phone: data.contactPhone || null,
          })
        : null;

      const lead = await createLead({
        companyId,
        contactId,
        source: data.source,
        service: data.service || null,
        budget: data.budget ?? null,
        estimatedValue: data.estimatedValue ?? null,
        priority: data.priority,
        assignedTo,
        strategyId,
        notes: data.notes || null,
        createdBy: user.id,
      });

      if (data.interestLevel !== 'UNKNOWN') {
        await db.prepare(`UPDATE leads SET interest_level = ? WHERE id = ?`).run(data.interestLevel, lead.id);
      }

      await logActivity({
        companyId,
        leadId: lead.id,
        type: 'NOTE',
        title: `Lead created (${data.source.replace('_', ' ').toLowerCase()})`,
        detail: data.notes || null,
        visibility: 'SALES',
        actorId: user.id,
      });

      return { ...lead, companyId };
    });

    await recordAudit({
      actor: user,
      action: 'lead.created',
      entityType: 'lead',
      entityId: created.id,
      summary: `${user.name} created lead ${created.reference} for ${data.companyName}`,
      req,
    });

    if (assignedTo && assignedTo !== user.id) {
      await notifyUsers([assignedTo], {
        type: 'LEAD_ASSIGNED',
        title: 'Lead assigned to you',
        message: `${data.companyName} (${created.reference})`,
        entityType: 'lead',
        entityId: created.id,
        href: `/admin/leads/${created.id}`,
      });
    }

    res.status(201).json({
      lead: await db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(created.id),
    });
  }),
);

/** Registered before `/:id` so "export.csv" isn't swallowed as an id param. */
leadsRouter.get(
  '/export.csv',
  handler(async (req, res) => {
    const user = req.user!;
    const filter = leadFilter(user, 'l');
    const rows = (await db
      .prepare(`${LEAD_SELECT} WHERE ${filter.sql} ORDER BY l.updated_at DESC`)
      .all(...filter.params)) as Record<string, unknown>[];

    const csv = toCsv(rows, [
      ['reference', 'Reference'],
      ['companyName', 'Company'],
      ['status', 'Status'],
      ['source', 'Source'],
      ['service', 'Service'],
      ['priority', 'Priority'],
      ['interestLevel', 'Interest'],
      ['estimatedValue', 'Estimated Value'],
      ['assignedToName', 'Owner'],
      ['contactName', 'Contact'],
      ['contactEmail', 'Email'],
      ['contactPhone', 'Phone'],
      ['createdAt', 'Created'],
    ]);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="aurelis-leads.csv"');
    res.send(csv);
  }),
);

leadsRouter.get(
  '/:id',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    if (!(await canViewLead(user, id))) throw notFound('Lead not found.');

    const lead = (await db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id)) as Record<string, unknown> | undefined;
    if (!lead) throw notFound('Lead not found.');

    const calls =
      accessFor(user.role, 'callNotes', 'view') === 'none'
        ? []
        : await db
            .prepare(
              `SELECT ca.id, ca.call_number AS callNumber, ca.outcome, ca.interest, ca.notes,
                      ca.next_action AS nextAction, ca.duration_min AS durationMin,
                      ca.called_at AS calledAt, u.name AS calledByName
                 FROM call_activities ca
                 LEFT JOIN users u ON u.id = ca.called_by
                WHERE ca.lead_id = ?
                ORDER BY ca.call_number ASC, ca.id ASC`,
            )
            .all(id);

    const followUps = await db
      .prepare(
        `SELECT f.id, f.action, f.call_number AS callNumber, f.scheduled_for AS scheduledFor,
                f.original_scheduled_for AS originalScheduledFor, f.override_reason AS overrideReason,
                f.status, f.auto_generated AS autoGenerated, f.notes, f.completed_at AS completedAt,
                u.name AS assignedToName
           FROM follow_ups f
           LEFT JOIN users u ON u.id = f.assigned_to
          WHERE f.lead_id = ?
          ORDER BY f.scheduled_for ASC`,
      )
      .all(id);

    const meetings = await db
      .prepare(
        `SELECT id, title, scheduled_for AS scheduledFor, status, location, agenda, notes
           FROM meetings WHERE lead_id = ? ORDER BY scheduled_for DESC`,
      )
      .all(id);

    const proposals = await db
      .prepare(
        `SELECT id, reference, title, summary, value, status, sent_at AS sentAt, decided_at AS decidedAt
           FROM proposals WHERE lead_id = ? ORDER BY created_at DESC`,
      )
      .all(id);

    const activityScope = activityVisibilityFilter(user, 'a');
    const timeline = await db
      .prepare(
        `SELECT a.id, a.type, a.title, a.detail, a.occurred_at AS occurredAt, u.name AS actorName
           FROM activities a
           LEFT JOIN users u ON u.id = a.actor_id
          WHERE a.lead_id = ? AND ${activityScope.sql}
          ORDER BY a.occurred_at DESC, a.id DESC`,
      )
      .all(id, ...activityScope.params);

    res.json({ lead, calls, followUps, meetings, proposals, timeline });
  }),
);

const updateSchema = z.object({
  service: z.string().trim().max(120).optional().nullable(),
  budget: z.coerce.number().nonnegative().optional().nullable(),
  estimatedValue: z.coerce.number().nonnegative().optional().nullable(),
  priority: z.enum(PRIORITIES).optional(),
  interestLevel: z.enum(INTEREST_LEVELS).optional(),
  notes: z.string().trim().max(4000).optional().nullable(),
  strategyCode: z.string().trim().max(40).optional().nullable(),
});

leadsRouter.patch(
  '/:id',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    await assertCanEditLead(user, id);
    const data = parseBody(updateSchema, req.body);

    const before = (await db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id)) as
      Record<string, unknown> | undefined;
    if (!before) throw notFound('Lead not found.');

    const strategyId = data.strategyCode
      ? ((
          (await db.prepare(`SELECT id FROM call_strategies WHERE code = ?`).get(data.strategyCode)) as
            { id: number } | undefined
        )?.id ?? null)
      : null;

    await db
      .prepare(
        `UPDATE leads
          SET service = COALESCE(?, service),
              budget = COALESCE(?, budget),
              estimated_value = COALESCE(?, estimated_value),
              priority = COALESCE(?, priority),
              interest_level = COALESCE(?, interest_level),
              notes = COALESCE(?, notes),
              strategy_id = COALESCE(?, strategy_id),
              updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(
        data.service ?? null,
        data.budget ?? null,
        data.estimatedValue ?? null,
        data.priority ?? null,
        data.interestLevel ?? null,
        data.notes ?? null,
        strategyId,
        id,
      );

    await recordAudit({
      actor: user,
      action: 'lead.updated',
      entityType: 'lead',
      entityId: id,
      summary: `${user.name} updated lead ${before.reference as string}`,
      before,
      after: data,
      req,
    });

    res.json({
      lead: await db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id),
    });
  }),
);

const statusSchema = z.object({
  status: z.enum(LEAD_STATUSES),
  reason: z.string().trim().max(500).optional().or(z.literal('')),
});

leadsRouter.post(
  '/:id/status',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    await assertCanEditLead(user, id);
    const { status, reason } = parseBody(statusSchema, req.body);

    const lead = (await db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id)) as
      | {
          id: number;
          reference: string;
          status: LeadStatus;
          company_id: number;
          assigned_to: number | null;
        }
      | undefined;
    if (!lead) throw notFound('Lead not found.');
    if (lead.status === status) {
      res.json({
        lead: await db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id),
        changed: false,
      });
      return;
    }

    await db
      .prepare(`UPDATE leads SET status = ?, lost_reason = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(status, status === 'LOST' ? reason || null : null, id);

    // Closing a lead retires any outstanding cadence.
    if (status === 'CONVERTED' || status === 'LOST') {
      await db
        .prepare(
          `UPDATE follow_ups SET status = 'CANCELLED', updated_at = datetime('now') WHERE lead_id = ? AND status = 'PENDING'`,
        )
        .run(id);
    }

    await logActivity({
      companyId: lead.company_id,
      leadId: id,
      type: 'STATUS_CHANGE',
      title: `${lead.status} → ${status}`,
      detail: reason || null,
      visibility: 'SALES',
      actorId: user.id,
    });

    await recordAudit({
      actor: user,
      action: 'lead.status_changed',
      entityType: 'lead',
      entityId: id,
      summary: `${user.name} changed ${lead.reference} ${lead.status} → ${status}`,
      before: lead.status,
      after: status,
      req,
    });

    if (status === 'CONVERTED') {
      await notifyRoles(['CEO'], {
        type: 'NEW_CLIENT',
        title: 'Lead won',
        message: `${lead.reference} is ready to convert into a client`,
        entityType: 'lead',
        entityId: id,
        href: `/admin/leads/${id}`,
        dedupeKey: `lead-won:${id}`,
      });
    }

    res.json({
      lead: await db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id),
      changed: true,
      offerConversion: status === 'CONVERTED',
    });
  }),
);

const assignSchema = z.object({
  assignedTo: z.coerce.number().int().positive().nullable(),
});

leadsRouter.post(
  '/:id/assign',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    // Reassigning to someone else is a CEO-level action.
    if (accessFor(user.role, 'leads', 'edit') !== 'full') throw forbidden('Only the CEO can reassign leads.');

    const { assignedTo } = parseBody(assignSchema, req.body);
    const lead = (await db.prepare(`SELECT reference, company_id FROM leads WHERE id = ?`).get(id)) as
      { reference: string; company_id: number } | undefined;
    if (!lead) throw notFound('Lead not found.');

    if (assignedTo) {
      const target = (await db.prepare(`SELECT id, name, role, active FROM users WHERE id = ?`).get(assignedTo)) as
        { id: number; name: string; role: string; active: number } | undefined;
      if (!target?.active) throw badRequest('That user is not active.');
      if (!['SALES', 'CEO'].includes(target.role)) throw badRequest('Leads can only be assigned to Sales or the CEO.');
    }

    await db.prepare(`UPDATE leads SET assigned_to = ?, updated_at = datetime('now') WHERE id = ?`).run(assignedTo, id);
    await db
      .prepare(`UPDATE follow_ups SET assigned_to = ? WHERE lead_id = ? AND status = 'PENDING'`)
      .run(assignedTo, id);

    await recordAudit({
      actor: user,
      action: 'lead.assigned',
      entityType: 'lead',
      entityId: id,
      summary: `${user.name} assigned ${lead.reference}`,
      after: assignedTo,
      req,
    });

    if (assignedTo) {
      await notifyUsers([assignedTo], {
        type: 'LEAD_ASSIGNED',
        title: 'Lead assigned to you',
        message: lead.reference,
        entityType: 'lead',
        entityId: id,
        href: `/admin/leads/${id}`,
      });
    }

    res.json({
      lead: await db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id),
    });
  }),
);

const noteSchema = z.object({
  note: z.string().trim().min(1, 'Write a note first.').max(4000),
});

leadsRouter.post(
  '/:id/notes',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    await assertCanEditLead(user, id);
    const { note } = parseBody(noteSchema, req.body);

    const lead = (await db.prepare(`SELECT company_id FROM leads WHERE id = ?`).get(id)) as
      { company_id: number } | undefined;
    if (!lead) throw notFound('Lead not found.');

    await logActivity({
      companyId: lead.company_id,
      leadId: id,
      type: 'NOTE',
      title: 'Note added',
      detail: note,
      visibility: 'SALES',
      actorId: user.id,
    });

    res.status(201).json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ *
 * Call completion — the documentation flow                            *
 * ------------------------------------------------------------------ */

const callSchema = z.object({
  outcome: z.enum(CALL_OUTCOMES),
  interest: z.enum(INTEREST_LEVELS).default('UNKNOWN'),
  notes: z.string().trim().max(4000).optional().or(z.literal('')),
  nextAction: z.enum(NEXT_ACTIONS).default('CALL'),
  durationMin: z.coerce.number().int().min(0).max(600).optional().nullable(),
  calledAt: z.string().datetime().optional(),
  /** Prospect asked for a specific date — beats the automatic cadence. */
  override: z
    .object({
      scheduledFor: z.string().datetime('Choose a valid date and time.'),
      reason: z.string().trim().max(500).optional().or(z.literal('')),
    })
    .optional()
    .nullable(),
  followUpId: z.coerce.number().int().positive().optional().nullable(),
});

/** Outcomes that should move a lead forward on their own. */
const STATUS_BY_OUTCOME: Partial<Record<CallOutcome, LeadStatus>> = {
  INTERESTED: 'QUALIFIED',
  MEETING_REQUESTED: 'QUALIFIED',
  CONVERTED: 'CONVERTED',
  NOT_INTERESTED: 'LOST',
};

leadsRouter.post(
  '/:id/calls',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    if (accessFor(user.role, 'coldCalls', 'edit') === 'none') throw forbidden('You cannot log calls.');
    await assertCanEditLead(user, id);

    const data = parseBody(callSchema, req.body);
    const calledAt = data.calledAt ? new Date(data.calledAt) : new Date();

    const result = await tx(async () => {
      const lead = (await db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id)) as
        (LeadRow & { status: LeadStatus }) | undefined;
      if (!lead) throw notFound('Lead not found.');

      const callNumber = lead.call_count + 1;

      await db
        .prepare(
          `INSERT INTO call_activities (lead_id, company_id, call_number, outcome, interest, notes, next_action, duration_min, called_by, called_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          lead.company_id,
          callNumber,
          data.outcome,
          data.interest,
          data.notes || null,
          data.nextAction,
          data.durationMin ?? null,
          user.id,
          calledAt.toISOString(),
        );

      await db
        .prepare(
          `UPDATE leads
            SET call_count = ?, interest_level = ?, updated_at = datetime('now'),
                status = CASE WHEN status = 'NEW' THEN 'CONTACTED' ELSE status END
          WHERE id = ?`,
        )
        .run(callNumber, data.interest, id);

      // Close out the follow-up this call was answering.
      if (data.followUpId) {
        await db
          .prepare(
            `UPDATE follow_ups SET status = 'COMPLETED', completed_at = datetime('now'), completed_by = ?, updated_at = datetime('now')
            WHERE id = ? AND lead_id = ? AND status = 'PENDING'`,
          )
          .run(user.id, data.followUpId, id);
      } else {
        await db
          .prepare(
            `UPDATE follow_ups SET status = 'COMPLETED', completed_at = datetime('now'), completed_by = ?, updated_at = datetime('now')
            WHERE id = (SELECT id FROM follow_ups WHERE lead_id = ? AND status = 'PENDING' AND action = 'CALL'
                        ORDER BY scheduled_for ASC LIMIT 1)`,
          )
          .run(user.id, id);
      }

      await logActivity({
        companyId: lead.company_id,
        leadId: id,
        type: 'CALL',
        title: `Call #${callNumber} — ${data.outcome.replace(/_/g, ' ').toLowerCase()}`,
        detail: data.notes || null,
        visibility: 'SALES',
        actorId: user.id,
        occurredAt: calledAt.toISOString(),
      });

      const mappedStatus = STATUS_BY_OUTCOME[data.outcome];
      let statusChangedTo: LeadStatus | null = null;
      if (mappedStatus && mappedStatus !== lead.status) {
        await db
          .prepare(`UPDATE leads SET status = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(mappedStatus, id);
        statusChangedTo = mappedStatus;
        await logActivity({
          companyId: lead.company_id,
          leadId: id,
          type: 'STATUS_CHANGE',
          title: `${lead.status} → ${mappedStatus}`,
          detail: `Automatic update from call #${callNumber}`,
          visibility: 'SALES',
          actorId: user.id,
        });
      }

      const refreshed = (await db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id)) as LeadRow;

      // Wrong number / not interested / converted end the sequence.
      const stop = ['WRONG_NUMBER', 'NOT_INTERESTED', 'CONVERTED'].includes(data.outcome) || data.nextAction === 'NONE';

      let schedule = null as Awaited<ReturnType<typeof scheduleNextCall>> | null;
      if (!stop) {
        schedule = await scheduleNextCall({
          lead: refreshed,
          completedCallNumber: callNumber,
          completedAt: calledAt,
          assignedTo: refreshed.assigned_to,
          override: data.override
            ? {
                scheduledFor: new Date(data.override.scheduledFor),
                reason: data.override.reason || null,
                action: data.nextAction === 'NONE' ? 'CALL' : data.nextAction,
                byUserId: user.id,
              }
            : null,
        });
      } else {
        await db.prepare(`UPDATE leads SET sequence_done = 1 WHERE id = ?`).run(id);
        await db.prepare(`UPDATE follow_ups SET status = 'CANCELLED' WHERE lead_id = ? AND status = 'PENDING'`).run(id);
      }

      return {
        callNumber,
        schedule,
        statusChangedTo,
        companyId: lead.company_id,
        reference: lead.reference,
      };
    });

    await recordAudit({
      actor: user,
      action: 'call.logged',
      entityType: 'lead',
      entityId: id,
      summary: `${user.name} documented call #${result.callNumber} on ${result.reference} (${data.outcome})`,
      after: {
        outcome: data.outcome,
        interest: data.interest,
        nextAction: data.nextAction,
      },
      req,
    });

    if (data.outcome === 'MEETING_REQUESTED' || data.outcome === 'CONVERTED') {
      await notifyRoles(['CEO'], {
        type: data.outcome === 'CONVERTED' ? 'NEW_CLIENT' : 'MEETING_UPCOMING',
        title: data.outcome === 'CONVERTED' ? 'Lead converted on a call' : 'Meeting requested',
        message: result.reference,
        entityType: 'lead',
        entityId: id,
        href: `/admin/leads/${id}`,
      });
    }

    res.status(201).json({
      ok: true,
      callNumber: result.callNumber,
      nextFollowUp: result.schedule,
      statusChangedTo: result.statusChangedTo,
    });
  }),
);

/* ------------------------------------------------------------------ *
 * Conversion: lead -> client (+ handoff)                              *
 * ------------------------------------------------------------------ */

const convertSchema = z.object({
  contractValue: z.coerce.number().nonnegative().optional().nullable(),
  startDate: z.string().trim().max(32).optional().or(z.literal('')),
  accountManagerId: z.coerce.number().int().positive().optional().nullable(),
  handoff: z
    .object({
      projectName: z.string().trim().min(2, 'Name the project.').max(160),
      scope: z.string().trim().max(4000).optional().or(z.literal('')),
      requirements: z.string().trim().max(4000).optional().or(z.literal('')),
      expectations: z.string().trim().max(4000).optional().or(z.literal('')),
      deliverables: z.string().trim().max(4000).optional().or(z.literal('')),
      timeline: z.string().trim().max(500).optional().or(z.literal('')),
      commercials: z.string().trim().max(1000).optional().or(z.literal('')),
      notes: z.string().trim().max(4000).optional().or(z.literal('')),
      submit: z.boolean().default(true),
    })
    .optional()
    .nullable(),
});

leadsRouter.post(
  '/:id/convert',
  handler(async (req, res) => {
    const id = idParam(req);
    const user = req.user!;
    await assertCanEditLead(user, id);
    const data = parseBody(convertSchema, req.body);

    const outcome = await tx(async () => {
      const lead = (await db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id)) as
        | {
            id: number;
            reference: string;
            status: LeadStatus;
            company_id: number;
            converted_client_id: number | null;
            estimated_value: number | null;
            assigned_to: number | null;
          }
        | undefined;
      if (!lead) throw notFound('Lead not found.');
      if (lead.converted_client_id) throw conflict('This lead has already been converted.');
      if (lead.status !== 'CONVERTED') throw badRequest('Mark the lead as Converted before creating a client.');

      const clientReference = await nextReference('CL');
      const clientId = Number(
        (
          await db
            .prepare(
              `INSERT INTO clients (reference, company_id, origin_lead_id, status, contract_value, start_date, account_manager_id, created_by)
             VALUES (?, ?, ?, 'ONBOARDING', ?, ?, ?, ?)`,
            )
            .run(
              clientReference,
              lead.company_id,
              lead.id,
              data.contractValue ?? lead.estimated_value ?? null,
              data.startDate || new Date().toISOString().slice(0, 10),
              data.accountManagerId ?? lead.assigned_to ?? null,
              user.id,
            )
        ).lastInsertRowid,
      );

      await db
        .prepare(`UPDATE leads SET converted_client_id = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(clientId, id);

      await logActivity({
        companyId: lead.company_id,
        leadId: id,
        clientId,
        type: 'STATUS_CHANGE',
        title: 'Converted to client',
        detail: `${lead.reference} → ${clientReference}`,
        visibility: 'SHARED',
        actorId: user.id,
      });

      let handoffId: number | null = null;
      if (data.handoff) {
        handoffId = Number(
          (
            await db
              .prepare(
                `INSERT INTO handoffs (lead_id, client_id, project_name, scope, requirements, expectations, deliverables,
                                     timeline, commercials, notes, status, submitted_by, submitted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                id,
                clientId,
                data.handoff.projectName,
                data.handoff.scope || null,
                data.handoff.requirements || null,
                data.handoff.expectations || null,
                data.handoff.deliverables || null,
                data.handoff.timeline || null,
                data.handoff.commercials || null,
                data.handoff.notes || null,
                data.handoff.submit ? 'SUBMITTED' : 'DRAFT',
                user.id,
                data.handoff.submit ? new Date().toISOString() : null,
              )
          ).lastInsertRowid,
        );

        if (data.handoff.submit) {
          await logActivity({
            companyId: lead.company_id,
            clientId,
            type: 'HANDOFF',
            title: 'Sales handoff submitted',
            detail: data.handoff.projectName,
            visibility: 'SHARED',
            actorId: user.id,
          });
        }
      }

      return {
        clientId,
        clientReference,
        handoffId,
        companyId: lead.company_id,
        leadReference: lead.reference,
      };
    });

    const companyName = (
      (await db.prepare(`SELECT name FROM companies WHERE id = ?`).get(outcome.companyId)) as { name: string }
    ).name;

    await notifyRoles(['CEO'], {
      type: 'NEW_CLIENT',
      title: 'New client created',
      message: `${companyName} (${outcome.clientReference})`,
      entityType: 'client',
      entityId: outcome.clientId,
      href: `/admin/clients/${outcome.clientId}`,
      dedupeKey: `client-created:${outcome.clientId}`,
    });

    if (outcome.handoffId) {
      await notifyRoles(['TECHNICAL', 'KNOWLEDGE'], {
        type: 'HANDOFF_SUBMITTED',
        title: 'New client handoff',
        message: `${companyName} — ${data.handoff?.projectName ?? ''}`,
        entityType: 'handoff',
        entityId: outcome.handoffId,
        href: '/admin/handoffs',
        dedupeKey: `handoff:${outcome.handoffId}`,
      });
    } else {
      await notifyRoles(['TECHNICAL'], {
        type: 'NEW_CLIENT',
        title: 'New client assigned to delivery',
        message: companyName,
        entityType: 'client',
        entityId: outcome.clientId,
        href: `/admin/clients/${outcome.clientId}`,
        dedupeKey: `client-tech:${outcome.clientId}`,
      });
    }

    await recordAudit({
      actor: user,
      action: 'lead.converted',
      entityType: 'client',
      entityId: outcome.clientId,
      summary: `${user.name} converted ${outcome.leadReference} into client ${outcome.clientReference}`,
      req,
    });

    res.status(201).json({
      clientId: outcome.clientId,
      reference: outcome.clientReference,
      handoffId: outcome.handoffId,
    });
  }),
);
