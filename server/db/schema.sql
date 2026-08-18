-- Aurelis OS relational schema.
-- Applied idempotently on boot by server/db/migrate.ts.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

/* ------------------------------------------------------------------ *
 * Identity                                                            *
 * ------------------------------------------------------------------ */

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('CEO','SALES','KNOWLEDGE','TECHNICAL')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT    NOT NULL,
  user_agent  TEXT,
  ip          TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

/* ------------------------------------------------------------------ *
 * CRM core — the company is the central entity                        *
 * ------------------------------------------------------------------ */

CREATE TABLE IF NOT EXISTS companies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  industry    TEXT,
  website     TEXT,
  location    TEXT,
  notes       TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_companies_name ON companies(name);

CREATE TABLE IF NOT EXISTS contacts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id   INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  designation  TEXT,
  email        TEXT,
  phone        TEXT,
  is_primary   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id);

CREATE TABLE IF NOT EXISTS lead_sources (
  code  TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS call_strategies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT    NOT NULL UNIQUE,
  name        TEXT    NOT NULL,
  description TEXT,
  -- JSON array of day gaps between consecutive calls, e.g. [15,30]
  intervals   TEXT    NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reference      TEXT    NOT NULL UNIQUE,          -- human readable, e.g. LD-2026-0042
  company_id     INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id     INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  source         TEXT    NOT NULL REFERENCES lead_sources(code),
  service        TEXT,
  budget         REAL,
  estimated_value REAL,
  status         TEXT    NOT NULL DEFAULT 'NEW',
  priority       TEXT    NOT NULL DEFAULT 'MEDIUM',
  interest_level TEXT    NOT NULL DEFAULT 'UNKNOWN',
  assigned_to    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  strategy_id    INTEGER REFERENCES call_strategies(id) ON DELETE SET NULL,
  call_count     INTEGER NOT NULL DEFAULT 0,
  sequence_done  INTEGER NOT NULL DEFAULT 0,
  notes          TEXT,
  lost_reason    TEXT,
  converted_client_id INTEGER,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_assigned ON leads(assigned_to);
CREATE INDEX IF NOT EXISTS idx_leads_company ON leads(company_id);

CREATE TABLE IF NOT EXISTS call_activities (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id      INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  company_id   INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  call_number  INTEGER NOT NULL,
  outcome      TEXT    NOT NULL,
  interest     TEXT    NOT NULL DEFAULT 'UNKNOWN',
  notes        TEXT,
  next_action  TEXT    NOT NULL DEFAULT 'NONE',
  duration_min INTEGER,
  called_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  called_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_calls_lead ON call_activities(lead_id);

CREATE TABLE IF NOT EXISTS follow_ups (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id              INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  company_id           INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  action               TEXT    NOT NULL DEFAULT 'CALL',
  call_number          INTEGER,
  scheduled_for        TEXT    NOT NULL,           -- ISO date-time (UTC)
  original_scheduled_for TEXT,                     -- preserved when overridden
  override_reason      TEXT,
  overridden_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  overridden_at        TEXT,
  status               TEXT    NOT NULL DEFAULT 'PENDING',
  auto_generated       INTEGER NOT NULL DEFAULT 1,
  notes                TEXT,
  assigned_to          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  completed_at         TEXT,
  completed_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at           TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_followups_due ON follow_ups(status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_followups_assigned ON follow_ups(assigned_to);

CREATE TABLE IF NOT EXISTS meetings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id  INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  lead_id     INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  project_id  INTEGER,
  title       TEXT    NOT NULL,
  scheduled_for TEXT  NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 30,
  location    TEXT,
  agenda      TEXT,
  notes       TEXT,
  status      TEXT    NOT NULL DEFAULT 'SCHEDULED',
  -- 'SALES' meetings stay hidden from delivery roles; 'DELIVERY' is shared.
  visibility  TEXT    NOT NULL DEFAULT 'SALES',
  owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_meetings_when ON meetings(scheduled_for);

CREATE TABLE IF NOT EXISTS proposals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reference   TEXT    NOT NULL UNIQUE,
  lead_id     INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  company_id  INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title       TEXT    NOT NULL,
  summary     TEXT,
  value       REAL,
  status      TEXT    NOT NULL DEFAULT 'DRAFT',
  sent_at     TEXT,
  decided_at  TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

/* ------------------------------------------------------------------ *
 * Delivery                                                            *
 * ------------------------------------------------------------------ */

CREATE TABLE IF NOT EXISTS clients (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  reference       TEXT    NOT NULL UNIQUE,
  company_id      INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  origin_lead_id  INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  status          TEXT    NOT NULL DEFAULT 'ONBOARDING',
  contract_value  REAL,
  start_date      TEXT,
  account_manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  notes           TEXT,
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clients_company ON clients(company_id);

CREATE TABLE IF NOT EXISTS handoffs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id       INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  client_id     INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_name  TEXT    NOT NULL,
  scope         TEXT,
  requirements  TEXT,
  expectations  TEXT,
  deliverables  TEXT,
  timeline      TEXT,
  commercials   TEXT,
  notes         TEXT,
  status        TEXT    NOT NULL DEFAULT 'DRAFT',
  submitted_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  submitted_at  TEXT,
  accepted_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  accepted_at   TEXT,
  project_id    INTEGER,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  reference    TEXT    NOT NULL UNIQUE,
  client_id    INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  company_id   INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  description  TEXT,
  stage        TEXT    NOT NULL DEFAULT 'PLANNING',
  status       TEXT    NOT NULL DEFAULT 'ACTIVE',
  priority     TEXT    NOT NULL DEFAULT 'MEDIUM',
  progress     INTEGER NOT NULL DEFAULT 0,
  start_date   TEXT,
  deadline     TEXT,
  owner_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  contract_value REAL,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_projects_client ON projects(client_id);
CREATE INDEX IF NOT EXISTS idx_projects_stage ON projects(stage);

-- Payments are recorded against a client and, optionally, a specific project.
-- Amount paid/pending are always computed from this ledger, never stored as a
-- column on clients/projects, so the two can never drift out of sync.
CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id    INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id   INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  amount       REAL    NOT NULL,
  method       TEXT    NOT NULL DEFAULT 'BANK_TRANSFER',
  note         TEXT,
  received_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  recorded_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_client ON payments(client_id);
CREATE INDEX IF NOT EXISTS idx_payments_project ON payments(project_id);

CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_label TEXT,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS project_milestones (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  progress   INTEGER NOT NULL DEFAULT 0,
  due_date   TEXT,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_milestones_project ON project_milestones(project_id);

CREATE TABLE IF NOT EXISTS project_tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT    NOT NULL,
  description TEXT,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  priority    TEXT    NOT NULL DEFAULT 'MEDIUM',
  status      TEXT    NOT NULL DEFAULT 'TODO',
  deadline    TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON project_tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON project_tasks(assignee_id);

CREATE TABLE IF NOT EXISTS requirements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT    NOT NULL,
  detail      TEXT,
  status      TEXT    NOT NULL DEFAULT 'PENDING',
  source      TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_requirements_project ON requirements(project_id);

/* ------------------------------------------------------------------ *
 * Knowledge, timeline, ops                                            *
 * ------------------------------------------------------------------ */

CREATE TABLE IF NOT EXISTS documents (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  category    TEXT    NOT NULL DEFAULT 'OTHER',
  company_id  INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  client_id   INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  project_id  INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  summary     TEXT,
  body        TEXT,
  -- Storage metadata. `storage_key` stays null until an object-store provider
  -- is configured; the record itself is still useful as an index entry.
  storage_provider TEXT,
  storage_key TEXT,
  file_name   TEXT,
  mime_type   TEXT,
  size_bytes  INTEGER,
  external_url TEXT,
  visibility  TEXT    NOT NULL DEFAULT 'DELIVERY',
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_company ON documents(company_id);
CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id);

CREATE TABLE IF NOT EXISTS activities (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id  INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  lead_id     INTEGER REFERENCES leads(id) ON DELETE CASCADE,
  client_id   INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  project_id  INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  type        TEXT    NOT NULL,
  title       TEXT    NOT NULL,
  detail      TEXT,
  visibility  TEXT    NOT NULL DEFAULT 'SHARED',
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  occurred_at TEXT    NOT NULL DEFAULT (datetime('now')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activities_company ON activities(company_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_activities_lead ON activities(lead_id, occurred_at);

CREATE TABLE IF NOT EXISTS notifications (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT    NOT NULL,
  title        TEXT    NOT NULL,
  message      TEXT,
  entity_type  TEXT,
  entity_id    INTEGER,
  href         TEXT,
  read_at      TEXT,
  dedupe_key   TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name  TEXT,
  action      TEXT    NOT NULL,
  entity_type TEXT,
  entity_id   INTEGER,
  summary     TEXT    NOT NULL,
  before_value TEXT,
  after_value TEXT,
  ip          TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS contact_submissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id       INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  name          TEXT    NOT NULL,
  email         TEXT    NOT NULL,
  company       TEXT,
  project_type  TEXT,
  message       TEXT    NOT NULL,
  ip            TEXT,
  user_agent    TEXT,
  fingerprint   TEXT,
  email_status  TEXT    NOT NULL DEFAULT 'PENDING',
  email_error   TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_submissions_fingerprint ON contact_submissions(fingerprint, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
