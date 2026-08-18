/**
 * Shared domain vocabulary for Aurelis OS.
 *
 * This module is imported by BOTH the Express API and the React admin client,
 * so it must stay free of any runtime dependency on either side.
 */

export const ROLES = ['CEO', 'SALES', 'KNOWLEDGE', 'TECHNICAL'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  CEO: 'CEO',
  SALES: 'Sales',
  KNOWLEDGE: 'Knowledge',
  TECHNICAL: 'Technical',
};

/* ------------------------------------------------------------------ *
 * Sales pipeline (leads)                                              *
 * ------------------------------------------------------------------ */

export const LEAD_STATUSES = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'PROPOSAL',
  'NEGOTIATION',
  'CONVERTED',
  'LOST',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const OPEN_LEAD_STATUSES: LeadStatus[] = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'PROPOSAL',
  'NEGOTIATION',
];

export const LEAD_SOURCES = [
  'WEBSITE',
  'COLD_CALL',
  'REFERRAL',
  'INSTAGRAM',
  'LINKEDIN',
  'WHATSAPP',
  'NETWORKING',
  'EXISTING_CLIENT',
  'OTHER',
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const INTEREST_LEVELS = ['HOT', 'WARM', 'COLD', 'UNKNOWN'] as const;
export type InterestLevel = (typeof INTEREST_LEVELS)[number];

/* ------------------------------------------------------------------ *
 * Delivery pipeline (projects)                                        *
 * ------------------------------------------------------------------ */

export const PROJECT_STAGES = ['PLANNING', 'IN_PROGRESS', 'REVIEW', 'CLIENT_FEEDBACK', 'COMPLETED'] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export const PROJECT_STAGE_LABELS: Record<ProjectStage, string> = {
  PLANNING: 'Planning',
  IN_PROGRESS: 'In Progress',
  REVIEW: 'Review',
  CLIENT_FEEDBACK: 'Client Feedback',
  COMPLETED: 'Completed',
};

export const PROJECT_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'DONE'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/* ------------------------------------------------------------------ *
 * Cold calling / follow-ups                                           *
 * ------------------------------------------------------------------ */

export const CALL_OUTCOMES = [
  'NO_ANSWER',
  'BUSY',
  'WRONG_NUMBER',
  'NOT_INTERESTED',
  'INTERESTED',
  'CALL_BACK_REQUESTED',
  'MEETING_REQUESTED',
  'CONVERTED',
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  NO_ANSWER: 'No answer',
  BUSY: 'Busy',
  WRONG_NUMBER: 'Wrong number',
  NOT_INTERESTED: 'Not interested',
  INTERESTED: 'Interested',
  CALL_BACK_REQUESTED: 'Call back requested',
  MEETING_REQUESTED: 'Meeting requested',
  CONVERTED: 'Converted',
};

export const NEXT_ACTIONS = ['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'PROPOSAL', 'NONE'] as const;
export type NextAction = (typeof NEXT_ACTIONS)[number];

export const FOLLOW_UP_STATUSES = ['PENDING', 'COMPLETED', 'CANCELLED'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

/**
 * Outreach cadences. `intervals[n]` is the number of days between call n+1 and
 * call n+2. When the sequence runs out of intervals it is considered complete.
 */
export type CallStrategyDefinition = {
  code: string;
  name: string;
  description: string;
  intervals: number[];
};

export const DEFAULT_CALL_STRATEGIES: CallStrategyDefinition[] = [
  {
    code: 'STANDARD',
    name: 'Standard',
    description: 'Call #1, +15 days, Call #2, +30 days, Call #3.',
    intervals: [15, 30],
  },
  {
    code: 'AGGRESSIVE',
    name: 'Aggressive',
    description: 'Call #1, +3 days, Call #2, +7 days, Call #3, +15 days, Call #4.',
    intervals: [3, 7, 15],
  },
  {
    code: 'LONG_TERM',
    name: 'Long term',
    description: 'Call #1, +30 days, Call #2, +60 days, Call #3, +90 days, Call #4.',
    intervals: [30, 60, 90],
  },
];

/* ------------------------------------------------------------------ *
 * Activities, documents, notifications                                *
 * ------------------------------------------------------------------ */

export const ACTIVITY_TYPES = [
  'CALL',
  'EMAIL',
  'MEETING',
  'WHATSAPP',
  'NOTE',
  'STATUS_CHANGE',
  'FOLLOW_UP',
  'PROPOSAL',
  'MILESTONE',
  'HANDOFF',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Activities carry a visibility band so sales history stays out of delivery views. */
export const ACTIVITY_VISIBILITY = ['SALES', 'DELIVERY', 'SHARED'] as const;
export type ActivityVisibility = (typeof ACTIVITY_VISIBILITY)[number];

export const DOCUMENT_CATEGORIES = [
  'PROPOSAL',
  'AGREEMENT',
  'REQUIREMENTS',
  'MEETING_NOTES',
  'BRAND_ASSETS',
  'TECHNICAL_DOCS',
  'INVOICE',
  'DELIVERABLES',
  'SOP',
  'CASE_STUDY',
  'INDUSTRY_INFO',
  'LESSONS_LEARNED',
  'OTHER',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/* ------------------------------------------------------------------ *
 * Finance / payments                                                  *
 * ------------------------------------------------------------------ */

export const PAYMENT_METHODS = ['BANK_TRANSFER', 'UPI', 'CARD', 'CASH', 'CHEQUE', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const NOTIFICATION_TYPES = [
  'NEW_LEAD',
  'LEAD_ASSIGNED',
  'CALL_DUE',
  'FOLLOW_UP_DUE',
  'FOLLOW_UP_OVERDUE',
  'MEETING_UPCOMING',
  'NEW_CLIENT',
  'HANDOFF_SUBMITTED',
  'HANDOFF_ACCEPTED',
  'NEW_PROJECT',
  'TASK_ASSIGNED',
  'REQUIREMENT_CHANGED',
  'DEADLINE_APPROACHING',
  'PROJECT_MILESTONE',
  'PROJECT_DELAYED',
  'DOCUMENT_REQUESTED',
  'PAYMENT_RECEIVED',
  'PAYMENT_PENDING',
  'SYSTEM',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const MEETING_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const PROPOSAL_STATUSES = ['DRAFT', 'SENT', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const HANDOFF_STATUSES = ['DRAFT', 'SUBMITTED', 'ACCEPTED', 'REJECTED'] as const;
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

export const CLIENT_STATUSES = ['ONBOARDING', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CHURNED'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

/* ------------------------------------------------------------------ *
 * Session user shape returned by /api/auth/me                         *
 * ------------------------------------------------------------------ */

export type SessionUser = {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  createdAt: string;
};

export function humanize(value: string | null | undefined): string {
  if (!value) return '—';
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
