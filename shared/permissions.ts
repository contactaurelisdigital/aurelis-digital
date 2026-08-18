/**
 * Aurelis OS access model.
 *
 * Authorization is expressed as ROLE + ASSIGNMENT:
 *
 *   - `Access` says how much of a resource a role may reach.
 *       full     -> every row
 *       assigned -> only rows the user owns / is assigned to
 *       limited  -> every row, but redacted to a safe subset of fields
 *       none     -> no access at all
 *
 *   - The server is the only enforcement point that matters. The admin client
 *     imports the same table purely to decide which navigation and buttons to
 *     render; every API handler re-derives access from the session row.
 */

import type { Role } from './types';

export const ACCESS_LEVELS = ['none', 'limited', 'assigned', 'full'] as const;
export type Access = (typeof ACCESS_LEVELS)[number];

export const RESOURCES = [
  'dashboard.company',
  'dashboard.sales',
  'dashboard.technical',
  'dashboard.knowledge',
  'companies',
  'leads',
  'websiteLeads',
  'coldCalls',
  'callNotes',
  'followUps',
  'salesPipeline',
  'meetings',
  'proposals',
  'clients',
  'projects',
  'deliveryPipeline',
  'tasks',
  'requirements',
  'documents',
  'handoffs',
  'payments',
  'users',
  'analytics.company',
  'analytics.sales',
  'analytics.technical',
  'analytics.knowledge',
  'auditLogs',
  'settings',
  'revenue',
] as const;
export type Resource = (typeof RESOURCES)[number];

export type Action = 'view' | 'edit';

type ResourceAccess = { view: Access; edit: Access };

const FULL: ResourceAccess = { view: 'full', edit: 'full' };
const NONE: ResourceAccess = { view: 'none', edit: 'none' };
const READ_ONLY: ResourceAccess = { view: 'full', edit: 'none' };
const ASSIGNED: ResourceAccess = { view: 'assigned', edit: 'assigned' };
const LIMITED_READ: ResourceAccess = { view: 'limited', edit: 'none' };

function all(value: ResourceAccess): Record<Resource, ResourceAccess> {
  return RESOURCES.reduce(
    (acc, resource) => {
      acc[resource] = value;
      return acc;
    },
    {} as Record<Resource, ResourceAccess>,
  );
}

/** CEO is the business owner role: unrestricted visibility, including system administration. */
const CEO_MATRIX: Record<Resource, ResourceAccess> = all(FULL);

const SALES_MATRIX: Record<Resource, ResourceAccess> = {
  ...all(NONE),
  'dashboard.sales': READ_ONLY,
  companies: { view: 'full', edit: 'full' },
  leads: ASSIGNED,
  websiteLeads: ASSIGNED,
  coldCalls: ASSIGNED,
  callNotes: ASSIGNED,
  followUps: ASSIGNED,
  salesPipeline: ASSIGNED,
  meetings: ASSIGNED,
  proposals: ASSIGNED,
  handoffs: { view: 'assigned', edit: 'assigned' },
  // Sales keeps a commercial view of delivery, redacted of technical detail.
  clients: LIMITED_READ,
  projects: LIMITED_READ,
  requirements: LIMITED_READ,
  documents: LIMITED_READ,
  'analytics.sales': READ_ONLY,
  revenue: { view: 'assigned', edit: 'none' },
  payments: LIMITED_READ,
};

const TECHNICAL_MATRIX: Record<Resource, ResourceAccess> = {
  ...all(NONE),
  'dashboard.technical': READ_ONLY,
  companies: LIMITED_READ,
  clients: FULL,
  projects: FULL,
  deliveryPipeline: FULL,
  tasks: FULL,
  requirements: FULL,
  documents: FULL,
  handoffs: { view: 'full', edit: 'full' },
  // Delivery-relevant meetings only; sales meetings stay out of reach.
  meetings: LIMITED_READ,
  'analytics.technical': READ_ONLY,
  payments: LIMITED_READ,
};

const KNOWLEDGE_MATRIX: Record<Resource, ResourceAccess> = {
  ...all(NONE),
  'dashboard.knowledge': READ_ONLY,
  companies: LIMITED_READ,
  clients: READ_ONLY,
  projects: READ_ONLY,
  deliveryPipeline: READ_ONLY,
  tasks: READ_ONLY,
  requirements: FULL,
  documents: FULL,
  handoffs: READ_ONLY,
  'analytics.knowledge': READ_ONLY,
};

export const ACCESS_MATRIX: Record<Role, Record<Resource, ResourceAccess>> = {
  CEO: CEO_MATRIX,
  SALES: SALES_MATRIX,
  TECHNICAL: TECHNICAL_MATRIX,
  KNOWLEDGE: KNOWLEDGE_MATRIX,
};

export function accessFor(role: Role, resource: Resource, action: Action = 'view'): Access {
  return ACCESS_MATRIX[role]?.[resource]?.[action] ?? 'none';
}

/** True when the role may reach the resource at all (possibly redacted/scoped). */
export function can(role: Role, resource: Resource, action: Action = 'view'): boolean {
  return accessFor(role, resource, action) !== 'none';
}

/** True when the role sees every row unredacted. */
export function canSeeAll(role: Role, resource: Resource): boolean {
  return accessFor(role, resource, 'view') === 'full';
}

/** True when the role only sees rows assigned to them. */
export function isAssignedScope(role: Role, resource: Resource, action: Action = 'view'): boolean {
  return accessFor(role, resource, action) === 'assigned';
}

/** True when the role sees all rows but must have sensitive fields stripped. */
export function isLimitedScope(role: Role, resource: Resource, action: Action = 'view'): boolean {
  return accessFor(role, resource, action) === 'limited';
}

/* ------------------------------------------------------------------ *
 * Navigation                                                          *
 * ------------------------------------------------------------------ */

export type NavItem = {
  label: string;
  href: string;
  resource: Resource;
  group: 'Overview' | 'Sales' | 'Delivery' | 'Knowledge' | 'System';
};

export const ADMIN_NAV: NavItem[] = [
  { label: 'Company Dashboard', href: '/admin', resource: 'dashboard.company', group: 'Overview' },
  { label: 'Sales Dashboard', href: '/admin', resource: 'dashboard.sales', group: 'Overview' },
  { label: 'Technical Dashboard', href: '/admin', resource: 'dashboard.technical', group: 'Overview' },
  { label: 'Knowledge Dashboard', href: '/admin', resource: 'dashboard.knowledge', group: 'Overview' },

  { label: 'Companies', href: '/admin/companies', resource: 'companies', group: 'Sales' },
  { label: 'Website Leads', href: '/admin/leads', resource: 'websiteLeads', group: 'Sales' },
  { label: 'Cold Calls', href: '/admin/cold-calls', resource: 'coldCalls', group: 'Sales' },
  { label: 'Follow-ups', href: '/admin/follow-ups', resource: 'followUps', group: 'Sales' },
  { label: 'Sales Pipeline', href: '/admin/pipeline', resource: 'salesPipeline', group: 'Sales' },
  { label: 'Meetings', href: '/admin/meetings', resource: 'meetings', group: 'Sales' },

  { label: 'Clients', href: '/admin/clients', resource: 'clients', group: 'Delivery' },
  { label: 'Projects', href: '/admin/projects', resource: 'projects', group: 'Delivery' },
  { label: 'Delivery Pipeline', href: '/admin/delivery', resource: 'deliveryPipeline', group: 'Delivery' },
  { label: 'Handoffs', href: '/admin/handoffs', resource: 'handoffs', group: 'Delivery' },
  { label: 'Tasks', href: '/admin/tasks', resource: 'tasks', group: 'Delivery' },

  { label: 'Knowledge Base', href: '/admin/knowledge', resource: 'documents', group: 'Knowledge' },

  { label: 'Team', href: '/admin/team', resource: 'users', group: 'System' },
  { label: 'Audit Logs', href: '/admin/audit', resource: 'auditLogs', group: 'System' },
  { label: 'Settings', href: '/admin/settings', resource: 'settings', group: 'System' },
];

export const ANALYTICS_RESOURCE_BY_ROLE: Record<Role, Resource | null> = {
  CEO: 'analytics.company',
  SALES: 'analytics.sales',
  TECHNICAL: 'analytics.technical',
  KNOWLEDGE: 'analytics.knowledge',
};

export function navigationFor(role: Role): NavItem[] {
  const items = ADMIN_NAV.filter((item) => can(role, item.resource, 'view'));
  const analyticsResource = ANALYTICS_RESOURCE_BY_ROLE[role];
  if (analyticsResource && can(role, analyticsResource, 'view')) {
    items.push({ label: 'Analytics', href: '/admin/analytics', resource: analyticsResource, group: 'System' });
  }
  return items;
}

/** The landing route for a freshly authenticated user. */
export function homeRouteFor(_role: Role): string {
  return '/admin';
}
