import { db } from '../db';
import { nextReference } from './ids';
import type { ActivityType, ActivityVisibility } from '../../shared/types';

/**
 * Companies are the central CRM entity and must be reusable: two leads from the
 * same business have to land on the same company record.
 */
export async function findOrCreateCompany(input: {
  name: string;
  industry?: string | null;
  website?: string | null;
  location?: string | null;
  createdBy?: number | null;
}): Promise<number> {
  const name = input.name.trim();
  const existing = (await db.prepare(`SELECT id FROM companies WHERE lower(name) = lower(?) LIMIT 1`).get(name)) as
    { id: number } | undefined;

  if (existing) {
    // Backfill blanks without overwriting curated data.
    await db
      .prepare(
        `UPDATE companies
          SET industry = COALESCE(industry, ?),
              website  = COALESCE(website, ?),
              location = COALESCE(location, ?),
              updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(input.industry ?? null, input.website ?? null, input.location ?? null, existing.id);
    return existing.id;
  }

  const info = await db
    .prepare(`INSERT INTO companies (name, industry, website, location, created_by) VALUES (?, ?, ?, ?, ?)`)
    .run(name, input.industry ?? null, input.website ?? null, input.location ?? null, input.createdBy ?? null);
  return Number(info.lastInsertRowid);
}

export async function findOrCreateContact(input: {
  companyId: number;
  name: string;
  email?: string | null;
  phone?: string | null;
  designation?: string | null;
}): Promise<number> {
  const email = input.email?.trim() || null;
  const phone = input.phone?.trim() || null;

  const existing = (await db
    .prepare(
      `SELECT id FROM contacts
        WHERE company_id = ?
          AND ( (?::text IS NOT NULL AND lower(email) = lower(?))
             OR (?::text IS NOT NULL AND phone = ?)
             OR lower(name) = lower(?) )
        LIMIT 1`,
    )
    .get(input.companyId, email, email, phone, phone, input.name.trim())) as { id: number } | undefined;

  if (existing) {
    await db
      .prepare(
        `UPDATE contacts
          SET email = COALESCE(email, ?),
              phone = COALESCE(phone, ?),
              designation = COALESCE(designation, ?),
              updated_at = datetime('now')
        WHERE id = ?`,
      )
      .run(email, phone, input.designation ?? null, existing.id);
    return existing.id;
  }

  const hasPrimary = await db
    .prepare(`SELECT 1 FROM contacts WHERE company_id = ? AND is_primary = 1`)
    .get(input.companyId);

  const info = await db
    .prepare(
      `INSERT INTO contacts (company_id, name, designation, email, phone, is_primary)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(input.companyId, input.name.trim(), input.designation ?? null, email, phone, hasPrimary ? 0 : 1);
  return Number(info.lastInsertRowid);
}

export async function createLead(input: {
  companyId: number;
  contactId?: number | null;
  source: string;
  service?: string | null;
  budget?: number | null;
  estimatedValue?: number | null;
  priority?: string;
  status?: string;
  assignedTo?: number | null;
  strategyId?: number | null;
  notes?: string | null;
  createdBy?: number | null;
}): Promise<{ id: number; reference: string }> {
  const reference = await nextReference('LD');
  const info = await db
    .prepare(
      `INSERT INTO leads
         (reference, company_id, contact_id, source, service, budget, estimated_value, status, priority,
          assigned_to, strategy_id, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      reference,
      input.companyId,
      input.contactId ?? null,
      input.source,
      input.service ?? null,
      input.budget ?? null,
      input.estimatedValue ?? null,
      input.status ?? 'NEW',
      input.priority ?? 'MEDIUM',
      input.assignedTo ?? null,
      input.strategyId ?? null,
      input.notes ?? null,
      input.createdBy ?? null,
    );

  return { id: Number(info.lastInsertRowid), reference };
}

export async function logActivity(input: {
  companyId?: number | null;
  leadId?: number | null;
  clientId?: number | null;
  projectId?: number | null;
  type: ActivityType;
  title: string;
  detail?: string | null;
  visibility?: ActivityVisibility;
  actorId?: number | null;
  occurredAt?: string;
}) {
  await db
    .prepare(
      `INSERT INTO activities (company_id, lead_id, client_id, project_id, type, title, detail, visibility, actor_id, occurred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
    )
    .run(
      input.companyId ?? null,
      input.leadId ?? null,
      input.clientId ?? null,
      input.projectId ?? null,
      input.type,
      input.title,
      input.detail ?? null,
      input.visibility ?? 'SHARED',
      input.actorId ?? null,
      input.occurredAt ?? null,
    );
}

/** Round-robin assignment across active sales users; CEO picks up the slack. */
export async function pickSalesOwner(): Promise<number | null> {
  const row = (await db
    .prepare(
      `SELECT u.id
         FROM users u
         LEFT JOIN leads l ON l.assigned_to = u.id AND l.status NOT IN ('CONVERTED','LOST')
        WHERE u.active = 1 AND u.role = 'SALES'
        GROUP BY u.id
        ORDER BY COUNT(l.id) ASC, u.id ASC
        LIMIT 1`,
    )
    .get()) as { id: number } | undefined;
  return row?.id ?? null;
}

export async function defaultStrategyId(): Promise<number | null> {
  const setting = (await db.prepare(`SELECT value FROM settings WHERE key = 'default_call_strategy'`).get()) as
    { value: string } | undefined;
  const row = (await db
    .prepare(`SELECT id FROM call_strategies WHERE code = ? AND active = 1`)
    .get(setting?.value ?? 'STANDARD')) as { id: number } | undefined;
  return row?.id ?? null;
}
