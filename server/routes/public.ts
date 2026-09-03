import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db';
import { env } from '../env';
import { sendEmail } from '../email';
import { clientIp } from '../auth/session';
import {
  createLead,
  defaultStrategyId,
  findOrCreateCompany,
  findOrCreateContact,
  logActivity,
  pickSalesOwner,
} from '../lib/crm';
import { handler, parseBody } from '../lib/http';
import { notifyRoles, notifyUsers } from '../lib/notifications';
import { rateLimit } from '../lib/rateLimit';
import { recordAudit } from '../lib/audit';

export const publicRouter = Router();

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name.').max(120),
  email: z.string().trim().email('Please enter a valid email address.').max(180),
  company: z.string().trim().max(160).optional().or(z.literal('')),
  projectType: z.string().trim().min(1, 'Please choose a project type.').max(80),
  message: z.string().trim().min(20, 'Please add a little more detail about the project.').max(5000),
  /** Honeypot: real users never see this field, bots fill everything in. */
  website: z.string().max(0, 'Submission rejected.').optional().or(z.literal('')),
});

const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 8,
  message: 'You have sent several enquiries recently. Please email us directly instead.',
});

const PROJECT_TYPES = new Set([
  'Premium Website',
  'Web Application',
  'AI Agent',
  'Business Automation',
  'Landing Page',
  'Other',
]);

publicRouter.post(
  '/contact',
  contactLimiter,
  handler(async (req, res) => {
    const data = parseBody(contactSchema, req.body);

    const projectType = PROJECT_TYPES.has(data.projectType) ? data.projectType : 'Other';
    const ip = clientIp(req);
    const fingerprint = crypto
      .createHash('sha256')
      .update(`${data.email.toLowerCase()}|${data.message.trim()}`)
      .digest('hex');

    // Duplicate guard: identical enquiry from the same address within an hour is
    // acknowledged but not turned into a second lead.
    const duplicate = (await db
      .prepare(
        `SELECT id, lead_id FROM contact_submissions
          WHERE fingerprint = ? AND created_at > datetime('now', '-1 hour')
          ORDER BY id DESC LIMIT 1`,
      )
      .get(fingerprint)) as { id: number; lead_id: number | null } | undefined;

    if (duplicate) {
      res.status(202).json({
        ok: true,
        duplicate: true,
        message: 'We already have this enquiry — our team is on it.',
      });
      return;
    }

    const result = await tx(async () => {
      const companyName = data.company?.trim() || `${data.name.trim()} (Individual)`;
      const companyId = await findOrCreateCompany({ name: companyName });
      const contactId = await findOrCreateContact({
        companyId,
        name: data.name,
        email: data.email,
      });

      const assignedTo = await pickSalesOwner();
      const lead = await createLead({
        companyId,
        contactId,
        source: 'WEBSITE',
        service: projectType,
        status: 'NEW',
        priority: 'HIGH',
        assignedTo,
        strategyId: await defaultStrategyId(),
        notes: data.message.trim(),
      });

      const submissionId = (
        await db
          .prepare(
            `INSERT INTO contact_submissions (lead_id, name, email, company, project_type, message, ip, user_agent, fingerprint)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            lead.id,
            data.name.trim(),
            data.email.trim(),
            data.company?.trim() || null,
            projectType,
            data.message.trim(),
            ip,
            req.get('user-agent') ?? null,
            fingerprint,
          )
      ).lastInsertRowid;

      await logActivity({
        companyId,
        leadId: lead.id,
        type: 'NOTE',
        title: 'Website enquiry received',
        detail: `${projectType} — ${data.message.trim().slice(0, 400)}`,
        visibility: 'SALES',
      });

      await notifyRoles(['CEO'], {
        type: 'NEW_LEAD',
        title: 'New website lead',
        message: `${companyName} — ${projectType}`,
        entityType: 'lead',
        entityId: lead.id,
        href: `/admin/leads/${lead.id}`,
        dedupeKey: `new-lead:${lead.id}`,
      });

      if (assignedTo) {
        await notifyUsers([assignedTo], {
          type: 'LEAD_ASSIGNED',
          title: 'New website lead assigned to you',
          message: `${companyName} — ${projectType}`,
          entityType: 'lead',
          entityId: lead.id,
          href: `/admin/leads/${lead.id}`,
          dedupeKey: `lead-assigned:${lead.id}`,
        });
      } else {
        await notifyRoles(['SALES'], {
          type: 'NEW_LEAD',
          title: 'New website lead (unassigned)',
          message: `${companyName} — ${projectType}`,
          entityType: 'lead',
          entityId: lead.id,
          href: `/admin/leads/${lead.id}`,
          dedupeKey: `new-lead-sales:${lead.id}`,
        });
      }

      await recordAudit({
        action: 'lead.created',
        entityType: 'lead',
        entityId: lead.id,
        summary: `Website enquiry created lead ${lead.reference} for ${companyName}`,
        req,
      });

      return { lead, companyName, submissionId: Number(submissionId) };
    });

    // Email is a notification only; a transport failure must never lose the lead.
    const recipient = env.email.adminNotification;
    if (recipient) {
      const lines = [
        `New enquiry via aurelis-digital.com`,
        ``,
        `Lead:        ${result.lead.reference}`,
        `Name:        ${data.name.trim()}`,
        `Email:       ${data.email.trim()}`,
        `Company:     ${data.company?.trim() || '—'}`,
        `Project:     ${projectType}`,
        ``,
        data.message.trim(),
        ``,
        `Open in Aurelis OS: ${env.appUrl}/admin/leads/${result.lead.id}`,
      ].join('\n');

      const sent = await sendEmail({
        to: recipient,
        subject: `New enquiry — ${result.companyName} (${result.lead.reference})`,
        text: lines,
        replyTo: data.email.trim(),
      });

      let emailStatus: 'SENT' | 'FAILED' = 'SENT';
      let emailError: string | null = null;
      if (sent.ok === false) {
        emailStatus = 'FAILED';
        emailError = sent.error;
        console.error('[aurelis-os] contact notification email failed:', emailError);
      }
      await db
        .prepare(`UPDATE contact_submissions SET email_status = ?, email_error = ? WHERE id = ?`)
        .run(emailStatus, emailError, result.submissionId);
    } else {
      await db.prepare(`UPDATE contact_submissions SET email_status = 'SKIPPED' WHERE id = ?`).run(result.submissionId);
    }

    res.status(201).json({
      ok: true,
      reference: result.lead.reference,
      message: 'Thanks — your enquiry is with our team.',
    });
  }),
);

publicRouter.get(
  '/health',
  handler(async (_req, res) => {
    res.json({
      ok: true,
      service: 'aurelis-os',
      time: new Date().toISOString(),
    });
  }),
);
