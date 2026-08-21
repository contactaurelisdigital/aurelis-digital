import { db } from '../db';
import { accessFor, type Resource } from '../../shared/permissions';
import type { SessionUser } from '../../shared/types';
import { forbidden } from './http';

export type SqlFilter = { sql: string; params: unknown[] };

const ALLOW_ALL: SqlFilter = { sql: '1=1', params: [] };
const DENY_ALL: SqlFilter = { sql: '1=0', params: [] };

/**
 * Row-level scoping for leads and everything hanging off them.
 *
 * `full`     -> every lead (CEO)
 * `assigned` -> leads the user owns or created (SALES)
 * anything else -> nothing.
 */
export function leadFilter(user: SessionUser, alias = 'l'): SqlFilter {
  const access = accessFor(user.role, 'leads', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'assigned') {
    return {
      sql: `(${alias}.assigned_to = ? OR ${alias}.created_by = ?)`,
      params: [user.id, user.id],
    };
  }
  return DENY_ALL;
}

export function followUpFilter(user: SessionUser, alias = 'f'): SqlFilter {
  const access = accessFor(user.role, 'followUps', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'assigned') {
    return { sql: `${alias}.assigned_to = ?`, params: [user.id] };
  }
  return DENY_ALL;
}

/**
 * Delivery-side scoping.
 *
 * CEO / KNOWLEDGE see every project. TECHNICAL sees every project too (delivery
 * is a shared board) but "my projects" uses ownership. SALES gets a redacted
 * commercial view limited to companies they actually sold to.
 */
export function projectFilter(user: SessionUser, alias = 'p'): SqlFilter {
  const access = accessFor(user.role, 'projects', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'limited') {
    return {
      sql: `${alias}.company_id IN (SELECT company_id FROM leads WHERE assigned_to = ? OR created_by = ?)`,
      params: [user.id, user.id],
    };
  }
  if (access === 'assigned') {
    return {
      sql: `(${alias}.owner_id = ? OR ${alias}.id IN (SELECT project_id FROM project_members WHERE user_id = ?))`,
      params: [user.id, user.id],
    };
  }
  return DENY_ALL;
}

export function clientFilter(user: SessionUser, alias = 'cl'): SqlFilter {
  const access = accessFor(user.role, 'clients', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'limited') {
    return {
      sql: `${alias}.company_id IN (SELECT company_id FROM leads WHERE assigned_to = ? OR created_by = ?)`,
      params: [user.id, user.id],
    };
  }
  if (access === 'assigned') {
    return { sql: `${alias}.account_manager_id = ?`, params: [user.id] };
  }
  return DENY_ALL;
}

export function companyFilter(user: SessionUser, alias = 'c'): SqlFilter {
  const access = accessFor(user.role, 'companies', 'view');
  if (access === 'full' || access === 'limited') return ALLOW_ALL;
  if (access === 'assigned') {
    return {
      sql: `${alias}.id IN (SELECT company_id FROM leads WHERE assigned_to = ? OR created_by = ?)`,
      params: [user.id, user.id],
    };
  }
  return DENY_ALL;
}

export function taskFilter(user: SessionUser, alias = 't'): SqlFilter {
  const access = accessFor(user.role, 'tasks', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'assigned') return { sql: `${alias}.assignee_id = ?`, params: [user.id] };
  return DENY_ALL;
}

export function meetingFilter(user: SessionUser, alias = 'm'): SqlFilter {
  const access = accessFor(user.role, 'meetings', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'assigned') {
    return {
      sql: `(${alias}.owner_id = ? OR ${alias}.lead_id IN (SELECT id FROM leads WHERE assigned_to = ? OR created_by = ?))`,
      params: [user.id, user.id, user.id],
    };
  }
  if (access === 'limited') {
    // Technical only ever sees delivery meetings, never sales conversations.
    return { sql: `${alias}.visibility = 'DELIVERY'`, params: [] };
  }
  return DENY_ALL;
}

/**
 * Documents are banded by visibility so a sales proposal thread does not leak
 * into a documentation user's library and vice versa.
 */
export function documentFilter(user: SessionUser, alias = 'd'): SqlFilter {
  const access = accessFor(user.role, 'documents', 'view');
  if (access === 'full') return ALLOW_ALL;
  if (access === 'limited') {
    return {
      sql: `(${alias}.visibility IN ('SALES','SHARED') AND ${alias}.company_id IN (SELECT company_id FROM leads WHERE assigned_to = ? OR created_by = ?))`,
      params: [user.id, user.id],
    };
  }
  return DENY_ALL;
}

/**
 * Timeline banding. Sales history stays restricted: TECHNICAL and KNOWLEDGE
 * never receive `SALES` activities, even for a company they deliver for.
 */
export function activityVisibilityFilter(user: SessionUser, alias = 'a'): SqlFilter {
  switch (user.role) {
    case 'CEO':
      return ALLOW_ALL;
    case 'SALES':
      return { sql: `${alias}.visibility IN ('SALES','SHARED')`, params: [] };
    case 'TECHNICAL':
    case 'KNOWLEDGE':
      return {
        sql: `${alias}.visibility IN ('DELIVERY','SHARED')`,
        params: [],
      };
    default:
      return DENY_ALL;
  }
}

export function and(...filters: SqlFilter[]): SqlFilter {
  const usable = filters.filter(Boolean);
  return {
    sql: usable.map((f) => `(${f.sql})`).join(' AND ') || '1=1',
    params: usable.flatMap((f) => f.params),
  };
}

/* ------------------------------------------------------------------ *
 * Single-row guards                                                   *
 * ------------------------------------------------------------------ */

async function existsWithFilter(table: string, alias: string, id: number, filter: SqlFilter): Promise<boolean> {
  if (filter.sql === '1=0') return false;
  const row = await db
    .prepare(`SELECT 1 FROM ${table} ${alias} WHERE ${alias}.id = ? AND ${filter.sql}`)
    .get(id, ...filter.params);
  return Boolean(row);
}

export const canViewLead = (user: SessionUser, leadId: number) =>
  existsWithFilter('leads', 'l', leadId, leadFilter(user));

export const canViewProject = (user: SessionUser, projectId: number) =>
  existsWithFilter('projects', 'p', projectId, projectFilter(user));

export const canViewClient = (user: SessionUser, clientId: number) =>
  existsWithFilter('clients', 'cl', clientId, clientFilter(user));

export const canViewCompany = (user: SessionUser, companyId: number) =>
  existsWithFilter('companies', 'c', companyId, companyFilter(user));

/** Editing a lead requires an edit-level grant *and* the row to be in scope. */
export async function assertCanEditLead(user: SessionUser, leadId: number) {
  const access = accessFor(user.role, 'leads', 'edit');
  if (access === 'none') throw forbidden();
  if (access !== 'full' && !(await canViewLead(user, leadId))) throw forbidden();
}

export async function assertCanEditProject(user: SessionUser, projectId: number) {
  const access = accessFor(user.role, 'projects', 'edit');
  if (access === 'none' || access === 'limited') throw forbidden();
  if (access !== 'full' && !(await canViewProject(user, projectId))) throw forbidden();
}

/* ------------------------------------------------------------------ *
 * Field-level redaction                                               *
 * ------------------------------------------------------------------ */

const SALES_HIDDEN_PROJECT_FIELDS = ['description', 'stage', 'progress', 'owner', 'team', 'requirements', 'tasks'];
const REVENUE_FIELDS = [
  'contractValue',
  'value',
  'budget',
  'estimatedValue',
  'pipelineValue',
  'amountPaid',
  'amountPending',
];

/**
 * Applies the `limited` access band. Redaction happens on the server so the
 * hidden values never travel to the browser at all.
 */
export function redactForRole<T extends Record<string, unknown>>(
  user: SessionUser,
  resource: Resource,
  row: T,
): Partial<T> {
  const access = accessFor(user.role, resource, 'view');
  if (access === 'none') return {} as Partial<T>;
  if (access !== 'limited') return row;

  const copy: Record<string, unknown> = { ...row };
  if (resource === 'projects' || resource === 'clients') {
    for (const field of SALES_HIDDEN_PROJECT_FIELDS) delete copy[field];
    copy.redacted = true;
  }
  if (accessFor(user.role, 'revenue', 'view') === 'none') {
    for (const field of REVENUE_FIELDS) delete copy[field];
  }
  return copy as Partial<T>;
}

export function redactList<T extends Record<string, unknown>>(
  user: SessionUser,
  resource: Resource,
  rows: T[],
): Partial<T>[] {
  return rows.map((row) => redactForRole(user, resource, row));
}
