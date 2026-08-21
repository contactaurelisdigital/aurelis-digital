import { Router } from 'express';
import { db } from '../db';
import { requireAuth } from '../auth/middleware';
import { ANALYTICS_RESOURCE_BY_ROLE, accessFor, can } from '../../shared/permissions';
import { forbidden, handler } from '../lib/http';
import { projectFilter, taskFilter } from '../lib/scope';
import type { SessionUser } from '../../shared/types';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

/**
 * One endpoint, role-branched server-side. The frontend renders whichever
 * section is present in the payload — a role never receives a section it
 * cannot see, so there is nothing to hide client-side.
 */
dashboardRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const payload: Record<string, unknown> = { role: user.role };

    if (can(user.role, 'dashboard.company')) {
      payload.company = await companySnapshot();
    }
    if (can(user.role, 'dashboard.sales')) {
      payload.sales = await salesSnapshot(user.id, accessFor(user.role, 'revenue', 'view') !== 'none');
    }
    if (can(user.role, 'dashboard.technical')) {
      payload.technical = await technicalSnapshot(user.id, user.role === 'CEO');
    }
    if (can(user.role, 'dashboard.knowledge')) {
      payload.knowledge = await knowledgeSnapshot();
    }

    res.json(payload);
  }),
);

/**
 * The CEO command center: real database aggregates only. On a brand-new
 * database every one of these resolves to 0 / empty — there is no fallback
 * or placeholder value baked in.
 */
async function companySnapshot() {
  const business = (await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM leads) AS totalLeads,
         (SELECT COUNT(*) FROM leads WHERE created_at >= datetime('now','-30 day')) AS newLeads,
         (SELECT COUNT(*) FROM clients WHERE status IN ('ONBOARDING','ACTIVE')) AS activeClients,
         (SELECT COUNT(*) FROM projects WHERE status = 'ACTIVE') AS ongoingProjects,
         (SELECT COUNT(*) FROM projects WHERE status = 'COMPLETED') AS completedProjects,
         (SELECT COALESCE(SUM(estimated_value),0) FROM leads WHERE status NOT IN ('CONVERTED','LOST')) AS pipelineValue,
         (SELECT COALESCE(SUM(amount),0) FROM payments) AS amountCollected,
         (SELECT COALESCE(SUM(contract_value),0) FROM clients) AS totalContractValue,
         (SELECT COUNT(*) FROM follow_ups WHERE status = 'PENDING' AND scheduled_for < datetime('now','+1 day')) AS followUpsDue,
         (SELECT COUNT(*) FROM projects WHERE status='ACTIVE' AND deadline IS NOT NULL AND date(deadline) BETWEEN date('now') AND date('now','+7 day')) AS projectsNearDeadline,
         (SELECT COUNT(*) FROM leads) AS leadsForConversion,
         (SELECT COUNT(*) FROM leads WHERE status = 'CONVERTED') AS convertedLeads`,
    )
    .get()) as Record<string, number>;

  const amountPending = Math.max(0, business.totalContractValue - business.amountCollected);
  const conversionRate =
    business.leadsForConversion > 0
      ? Math.round((business.convertedLeads / business.leadsForConversion) * 1000) / 10
      : 0;

  const salesThisMonth = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM leads WHERE created_at >= datetime('now','-30 day')) AS newLeads,
         (SELECT COUNT(*) FROM call_activities WHERE called_at >= datetime('now','-30 day')) AS coldCalls,
         (SELECT COUNT(*) FROM meetings WHERE scheduled_for >= datetime('now','-30 day')) AS meetings,
         (SELECT COUNT(*) FROM proposals WHERE created_at >= datetime('now','-30 day')) AS proposals,
         (SELECT COUNT(*) FROM leads WHERE status = 'CONVERTED' AND updated_at >= datetime('now','-30 day')) AS conversions`,
    )
    .get();

  const today = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM follow_ups WHERE status = 'PENDING' AND scheduled_for < datetime('now')) AS overdueFollowUps,
         (SELECT COUNT(*) FROM follow_ups WHERE status = 'PENDING' AND date(scheduled_for) = date('now')) AS todaysCalls,
         (SELECT COUNT(*) FROM leads WHERE source = 'WEBSITE' AND date(created_at) = date('now')) AS newWebsiteLeads,
         (SELECT COUNT(*) FROM meetings WHERE status = 'SCHEDULED' AND date(scheduled_for) = date('now')) AS upcomingMeetings`,
    )
    .get();

  const team = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM call_activities WHERE called_at >= datetime('now','-7 day')) AS salesActivity,
         (SELECT COUNT(*) FROM project_tasks WHERE status IN ('TODO','IN_PROGRESS','BLOCKED')) AS technicalWorkload,
         (SELECT COUNT(*) FROM requirements WHERE status = 'PENDING') AS knowledgeWorkload`,
    )
    .get();

  const recentActivity = await db
    .prepare(
      `SELECT a.id, a.type, a.title, a.detail, a.occurred_at AS occurredAt, u.name AS actorName
         FROM activities a LEFT JOIN users u ON u.id = a.actor_id
        ORDER BY a.occurred_at DESC, a.id DESC LIMIT 12`,
    )
    .all();

  const alerts = await businessAlerts();

  return {
    business: {
      totalLeads: business.totalLeads,
      newLeads: business.newLeads,
      activeClients: business.activeClients,
      ongoingProjects: business.ongoingProjects,
      completedProjects: business.completedProjects,
      pipelineValue: business.pipelineValue,
      amountCollected: business.amountCollected,
      amountPending,
      followUpsDue: business.followUpsDue,
      projectsNearDeadline: business.projectsNearDeadline,
      conversionRate,
    },
    sales: salesThisMonth,
    today,
    team,
    recentActivity,
    alerts,
  };
}

/** Real-time-ish business alerts, computed fresh from the database on every request. */
async function businessAlerts() {
  const alerts: {
    type: string;
    severity: 'info' | 'warning' | 'critical';
    message: string;
    href: string;
  }[] = [];

  const overdueFollowUps = (await db
    .prepare(
      `SELECT f.id, c.name AS companyName, l.reference
         FROM follow_ups f JOIN leads l ON l.id = f.lead_id JOIN companies c ON c.id = f.company_id
        WHERE f.status = 'PENDING' AND f.scheduled_for < datetime('now')
        ORDER BY f.scheduled_for ASC LIMIT 5`,
    )
    .all()) as { id: number; companyName: string; reference: string }[];
  for (const row of overdueFollowUps) {
    alerts.push({
      type: 'FOLLOW_UP_OVERDUE',
      severity: 'critical',
      message: `Follow-up overdue — ${row.companyName} (${row.reference})`,
      href: '/admin/follow-ups',
    });
  }

  const nearDeadline = (await db
    .prepare(
      `SELECT id, name, deadline FROM projects
        WHERE status = 'ACTIVE' AND deadline IS NOT NULL AND date(deadline) BETWEEN date('now') AND date('now','+3 day')
        ORDER BY deadline ASC LIMIT 5`,
    )
    .all()) as { id: number; name: string; deadline: string }[];
  for (const row of nearDeadline) {
    alerts.push({
      type: 'DEADLINE_APPROACHING',
      severity: 'warning',
      message: `${row.name} deadline is ${row.deadline.slice(0, 10)}`,
      href: `/admin/projects/${row.id}`,
    });
  }

  const pendingPayments = (await db
    .prepare(
      `SELECT cl.id, c.name AS companyName, cl.contract_value AS contractValue,
              COALESCE((SELECT SUM(amount) FROM payments p WHERE p.client_id = cl.id), 0) AS paid
         FROM clients cl JOIN companies c ON c.id = cl.company_id
        WHERE cl.contract_value IS NOT NULL AND cl.status IN ('ONBOARDING','ACTIVE')`,
    )
    .all()) as {
    id: number;
    companyName: string;
    contractValue: number;
    paid: number;
  }[];
  for (const row of pendingPayments) {
    const pending = row.contractValue - row.paid;
    if (pending > 0) {
      alerts.push({
        type: 'PAYMENT_PENDING',
        severity: 'info',
        message: `${row.companyName} has ₹${pending.toLocaleString('en-IN')} pending`,
        href: `/admin/clients/${row.id}`,
      });
    }
  }

  const highPriorityLeads = (await db
    .prepare(
      `SELECT id, reference FROM leads WHERE priority = 'URGENT' AND status NOT IN ('CONVERTED','LOST') ORDER BY created_at DESC LIMIT 5`,
    )
    .all()) as { id: number; reference: string }[];
  for (const row of highPriorityLeads) {
    alerts.push({
      type: 'NEW_LEAD',
      severity: 'warning',
      message: `Urgent lead needs attention — ${row.reference}`,
      href: `/admin/leads/${row.id}`,
    });
  }

  const blockedProjects = (await db
    .prepare(
      `SELECT id, name FROM projects WHERE status = 'ACTIVE' AND id IN (SELECT project_id FROM project_tasks WHERE status = 'BLOCKED') LIMIT 5`,
    )
    .all()) as { id: number; name: string }[];
  for (const row of blockedProjects) {
    alerts.push({
      type: 'PROJECT_DELAYED',
      severity: 'critical',
      message: `${row.name} has a blocked task`,
      href: `/admin/projects/${row.id}`,
    });
  }

  return alerts.slice(0, 15);
}

async function salesSnapshot(userId: number, showValue: boolean) {
  const scope = {
    sql: `(assigned_to = ? OR created_by = ?)`,
    params: [userId, userId],
  };
  const my = await db
    .prepare(
      `SELECT
         COUNT(*) AS myLeads,
         SUM(CASE WHEN date(created_at) = date('now') THEN 1 ELSE 0 END) AS newToday
       FROM leads WHERE ${scope.sql}`,
    )
    .get(...scope.params);

  const followUps = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN status='PENDING' AND date(scheduled_for) = date('now') THEN 1 ELSE 0 END) AS today,
         SUM(CASE WHEN status='PENDING' AND date(scheduled_for) < date('now') THEN 1 ELSE 0 END) AS overdue,
         SUM(CASE WHEN status='PENDING' AND date(scheduled_for) > date('now') THEN 1 ELSE 0 END) AS upcoming
       FROM follow_ups WHERE assigned_to = ?`,
    )
    .get(userId);

  const meetings = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM meetings
        WHERE owner_id = ? AND status = 'SCHEDULED' AND scheduled_for >= datetime('now') AND scheduled_for < datetime('now','+7 day')`,
    )
    .get(userId);

  const pipeline = await db
    .prepare(
      `SELECT status, COUNT(*) AS count FROM leads WHERE assigned_to = ? AND status NOT IN ('CONVERTED','LOST') GROUP BY status`,
    )
    .all(userId);

  const performance = (await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM call_activities WHERE called_by = ? AND called_at >= datetime('now','start of month')) AS callsThisMonth,
         (SELECT COUNT(*) FROM call_activities WHERE called_by = ? AND outcome IN ('INTERESTED','MEETING_REQUESTED','CONVERTED') AND called_at >= datetime('now','start of month')) AS conversations,
         (SELECT COUNT(*) FROM meetings WHERE owner_id = ? AND created_at >= datetime('now','start of month')) AS meetingsThisMonth,
         (SELECT COUNT(*) FROM proposals WHERE created_by = ? AND created_at >= datetime('now','start of month')) AS proposalsThisMonth,
         (SELECT COUNT(*) FROM leads WHERE assigned_to = ? AND status='CONVERTED' AND updated_at >= datetime('now','start of month')) AS conversionsThisMonth`,
    )
    .get(userId, userId, userId, userId, userId)) as Record<string, number>;

  const totalCalls = performance.callsThisMonth || 0;
  const conversionRate =
    totalCalls > 0 ? Math.round(((performance.conversionsThisMonth || 0) / totalCalls) * 1000) / 10 : 0;

  const coldCallPerformance = await db
    .prepare(
      `SELECT outcome, COUNT(*) AS count FROM call_activities
        WHERE called_by = ? AND called_at >= datetime('now','-30 day') GROUP BY outcome`,
    )
    .all(userId);

  return {
    myLeads: my,
    followUps,
    upcomingMeetings: meetings,
    pipeline,
    performance: { ...performance, conversionRate },
    coldCallPerformance,
    showValue,
  };
}

async function technicalSnapshot(userId: number, seeAll: boolean) {
  const fakeUser = { id: userId, role: 'TECHNICAL' } as unknown as SessionUser;
  const projectScope = seeAll ? { sql: '1=1', params: [] as unknown[] } : projectFilter(fakeUser, 'p');
  const taskScope = seeAll ? { sql: '1=1', params: [] as unknown[] } : taskFilter(fakeUser, 't');

  const active = (await db
    .prepare(`SELECT COUNT(*) AS count FROM projects p WHERE p.status = 'ACTIVE' AND ${projectScope.sql}`)
    .get(...projectScope.params)) as { count: number };

  const mine = (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM projects p
        WHERE p.status='ACTIVE' AND (p.owner_id = ? OR p.id IN (SELECT project_id FROM project_members WHERE user_id = ?))`,
    )
    .get(userId, userId)) as { count: number };

  const tasksDueToday = (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM project_tasks t WHERE ${taskScope.sql} AND date(t.deadline) = date('now') AND t.status != 'DONE'`,
    )
    .get(...taskScope.params)) as { count: number };

  const overdueTasks = (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM project_tasks t WHERE ${taskScope.sql} AND t.deadline IS NOT NULL AND date(t.deadline) < date('now') AND t.status != 'DONE'`,
    )
    .get(...taskScope.params)) as { count: number };

  const progress = (await db
    .prepare(`SELECT ROUND(AVG(p.progress)) AS avg FROM projects p WHERE p.status='ACTIVE' AND ${projectScope.sql}`)
    .get(...projectScope.params)) as { avg: number | null };

  const upcomingDeadlines = await db
    .prepare(
      `SELECT p.id, p.name, p.deadline, p.progress FROM projects p
        WHERE p.status='ACTIVE' AND p.deadline IS NOT NULL AND date(p.deadline) BETWEEN date('now') AND date('now','+14 day') AND ${projectScope.sql}
        ORDER BY p.deadline LIMIT 10`,
    )
    .all(...projectScope.params);

  const blockedProjects = await db
    .prepare(
      `SELECT DISTINCT p.id, p.name FROM projects p JOIN project_tasks t ON t.project_id = p.id
        WHERE t.status = 'BLOCKED' AND ${projectScope.sql} LIMIT 10`,
    )
    .all(...projectScope.params);

  const newHandoffs = (await db.prepare(`SELECT COUNT(*) AS count FROM handoffs WHERE status = 'SUBMITTED'`).get()) as {
    count: number;
  };

  return {
    activeProjects: active.count,
    myProjects: mine.count,
    tasksDueToday: tasksDueToday.count,
    overdueTasks: overdueTasks.count,
    averageProgress: progress.avg ?? 0,
    upcomingDeadlines,
    blockedProjects,
    newHandoffs: newHandoffs.count,
  };
}

async function knowledgeSnapshot() {
  const clients = (await db
    .prepare(`SELECT COUNT(*) AS count FROM clients WHERE status IN ('ONBOARDING','ACTIVE')`)
    .get()) as { count: number };
  const pendingRequirements = (await db
    .prepare(`SELECT COUNT(*) AS count FROM requirements WHERE status = 'PENDING'`)
    .get()) as { count: number };
  const pendingDocuments = (await db
    .prepare(
      `SELECT COUNT(*) AS count FROM documents WHERE category IN ('REQUIREMENTS','MEETING_NOTES') AND body IS NULL AND external_url IS NULL`,
    )
    .get()) as { count: number };
  const meetingNotesNeeded = (await db
    .prepare(`SELECT COUNT(*) AS count FROM meetings WHERE status = 'COMPLETED' AND (notes IS NULL OR notes = '')`)
    .get()) as { count: number };
  const knowledgeBaseSize = (await db.prepare(`SELECT COUNT(*) AS count FROM documents`).get()) as { count: number };
  const recentlyUpdated = await db
    .prepare(`SELECT id, name, reference, updated_at AS updatedAt FROM projects ORDER BY updated_at DESC LIMIT 8`)
    .all();

  return {
    clients: clients.count,
    pendingRequirements: pendingRequirements.count,
    pendingDocuments: pendingDocuments.count,
    meetingNotesNeeded: meetingNotesNeeded.count,
    knowledgeBaseSize: knowledgeBaseSize.count,
    recentlyUpdated,
  };
}

/* ------------------------------------------------------------------ *
 * Analytics — deeper than the dashboard snapshot, still role-scoped   *
 * ------------------------------------------------------------------ */

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth);

analyticsRouter.get(
  '/',
  handler(async (req, res) => {
    const user = req.user!;
    const resource = ANALYTICS_RESOURCE_BY_ROLE[user.role];
    if (!resource || !can(user.role, resource)) throw forbidden();

    if (user.role === 'CEO') {
      res.json({ scope: 'company', data: await companyAnalytics() });
      return;
    }
    if (user.role === 'SALES') {
      res.json({ scope: 'sales', data: await salesAnalytics(user.id) });
      return;
    }
    if (user.role === 'TECHNICAL') {
      res.json({ scope: 'technical', data: await technicalAnalytics(user.id) });
      return;
    }
    if (user.role === 'KNOWLEDGE') {
      res.json({ scope: 'knowledge', data: await knowledgeAnalytics() });
      return;
    }
    throw forbidden();
  }),
);

async function companyAnalytics() {
  const leadVolume = await db
    .prepare(
      `SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS count FROM leads GROUP BY month ORDER BY month DESC LIMIT 12`,
    )
    .all();
  const leadSource = await db
    .prepare(`SELECT source, COUNT(*) AS count FROM leads GROUP BY source ORDER BY count DESC`)
    .all();
  const funnel = await db.prepare(`SELECT status, COUNT(*) AS count FROM leads GROUP BY status`).all();
  const revenue = await db
    .prepare(`SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE received_at >= datetime('now','-365 day')`)
    .get();
  const pipelineValue = await db
    .prepare(`SELECT COALESCE(SUM(estimated_value),0) AS total FROM leads WHERE status NOT IN ('CONVERTED','LOST')`)
    .get();
  const projectCompletion = await db
    .prepare(`SELECT stage, COUNT(*) AS count FROM projects WHERE status != 'CANCELLED' GROUP BY stage`)
    .all();
  const delays = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM projects WHERE status='ACTIVE' AND deadline IS NOT NULL AND date(deadline) < date('now')`,
    )
    .get();
  const activeClients = await db
    .prepare(`SELECT COUNT(*) AS count FROM clients WHERE status IN ('ONBOARDING','ACTIVE')`)
    .get();

  return {
    leadVolume,
    leadSource,
    funnel,
    revenue,
    pipelineValue,
    projectCompletion,
    delays,
    activeClients,
  };
}

async function salesAnalytics(userId: number) {
  const calls = await db
    .prepare(
      `SELECT strftime('%Y-%m-%d', called_at) AS day, COUNT(*) AS count FROM call_activities WHERE called_by = ? AND called_at >= datetime('now','-30 day') GROUP BY day`,
    )
    .all(userId);
  const outcomes = await db
    .prepare(`SELECT outcome, COUNT(*) AS count FROM call_activities WHERE called_by = ? GROUP BY outcome`)
    .all(userId);
  const meetings = await db.prepare(`SELECT COUNT(*) AS count FROM meetings WHERE owner_id = ?`).get(userId);
  const proposals = await db.prepare(`SELECT COUNT(*) AS count FROM proposals WHERE created_by = ?`).get(userId);
  const conversion = (await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM leads WHERE assigned_to = ?) AS total,
         (SELECT COUNT(*) FROM leads WHERE assigned_to = ? AND status = 'CONVERTED') AS won`,
    )
    .get(userId, userId)) as { total: number; won: number };

  return {
    calls,
    outcomes,
    meetings,
    proposals,
    conversion: {
      ...conversion,
      rate: conversion.total > 0 ? Math.round((conversion.won / conversion.total) * 1000) / 10 : 0,
    },
  };
}

async function technicalAnalytics(userId: number) {
  const activeProjects = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM projects WHERE status='ACTIVE' AND (owner_id = ? OR id IN (SELECT project_id FROM project_members WHERE user_id = ?))`,
    )
    .get(userId, userId);
  const progress = await db
    .prepare(
      `SELECT p.reference, p.name, p.progress, p.stage FROM projects p
        WHERE p.status='ACTIVE' AND (p.owner_id = ? OR p.id IN (SELECT project_id FROM project_members WHERE user_id = ?))
        ORDER BY p.progress ASC LIMIT 10`,
    )
    .all(userId, userId);
  const overdueTasks = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM project_tasks WHERE assignee_id = ? AND deadline IS NOT NULL AND date(deadline) < date('now') AND status != 'DONE'`,
    )
    .get(userId);
  const deliveryTime = await db
    .prepare(
      `SELECT AVG(julianday(updated_at) - julianday(created_at)) AS avgDays FROM projects
        WHERE status = 'COMPLETED' AND (owner_id = ? OR id IN (SELECT project_id FROM project_members WHERE user_id = ?))`,
    )
    .get(userId, userId);
  const workload = await db
    .prepare(`SELECT status, COUNT(*) AS count FROM project_tasks WHERE assignee_id = ? GROUP BY status`)
    .all(userId);

  return { activeProjects, progress, overdueTasks, deliveryTime, workload };
}

async function knowledgeAnalytics() {
  const byCategory = await db.prepare(`SELECT category, COUNT(*) AS count FROM documents GROUP BY category`).all();
  const pendingRequirements = await db
    .prepare(`SELECT COUNT(*) AS count FROM requirements WHERE status='PENDING'`)
    .get();
  const recentDocuments = await db
    .prepare(`SELECT title, category, created_at AS createdAt FROM documents ORDER BY created_at DESC LIMIT 10`)
    .all();
  return { byCategory, pendingRequirements, recentDocuments };
}
