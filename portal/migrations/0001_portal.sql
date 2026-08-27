PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS portal_organizations (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  legal_name TEXT NOT NULL DEFAULT '',
  primary_contact_name TEXT NOT NULL DEFAULT '',
  primary_contact_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'PAUSED', 'ARCHIVED')),
  service_model TEXT NOT NULL DEFAULT 'HOURLY'
    CHECK (service_model IN ('HOURLY', 'MONTHLY', 'PROJECT')),
  monthly_budget_minutes INTEGER NOT NULL DEFAULT 0,
  rollover_minutes INTEGER NOT NULL DEFAULT 0,
  operator_note TEXT NOT NULL DEFAULT '',
  next_review_at TEXT,
  public_status_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_users (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS portal_magic_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  requested_ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT NOT NULL DEFAULT '[]',
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS portal_systems (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  coverage_role TEXT NOT NULL
    CHECK (coverage_role IN ('MANAGED', 'MONITORED', 'THIRD_PARTY', 'UNOWNED')),
  health_status TEXT NOT NULL DEFAULT 'UNKNOWN'
    CHECK (health_status IN ('HEALTHY', 'DEGRADED', 'OUTAGE', 'UNKNOWN')),
  status_summary TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  external_ref TEXT NOT NULL DEFAULT '',
  last_verified_at TEXT,
  next_review_at TEXT,
  renewal_at TEXT,
  client_visible INTEGER NOT NULL DEFAULT 1,
  public_visible INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_cases (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  system_id TEXT REFERENCES portal_systems(id) ON DELETE SET NULL,
  case_number INTEGER NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('INCIDENT', 'REQUEST', 'CHANGE', 'ADVISORY')),
  priority TEXT NOT NULL DEFAULT 'NORMAL'
    CHECK (priority IN ('CRITICAL', 'HIGH', 'NORMAL', 'PLANNED')),
  status TEXT NOT NULL DEFAULT 'RECEIVED'
    CHECK (status IN (
      'RECEIVED', 'TRIAGE', 'SCHEDULED', 'ACTIVE',
      'WAITING_CLIENT', 'MONITORING', 'RESOLVED', 'CLOSED'
    )),
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  impact TEXT NOT NULL DEFAULT '',
  cause TEXT NOT NULL DEFAULT '',
  resolution TEXT NOT NULL DEFAULT '',
  prevention TEXT NOT NULL DEFAULT '',
  source_channel TEXT NOT NULL DEFAULT 'PORTAL'
    CHECK (source_channel IN ('PORTAL', 'EMAIL', 'PHONE', 'MONITOR')),
  reply_token TEXT NOT NULL UNIQUE,
  opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  acknowledged_at TEXT,
  resolved_at TEXT,
  closed_at TEXT,
  client_visible INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (organization_id, case_number)
);

CREATE TABLE IF NOT EXISTS portal_case_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES portal_cases(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'CLIENT'
    CHECK (visibility IN ('OPERATOR', 'CLIENT', 'PUBLIC')),
  actor_type TEXT NOT NULL
    CHECK (actor_type IN ('CLIENT', 'OPERATOR', 'SYSTEM', 'INTEGRATION')),
  actor_name TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS portal_signals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  system_id TEXT REFERENCES portal_systems(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL
    CHECK (severity IN ('INFO', 'WARNING', 'OUTAGE', 'RECOVERY')),
  summary TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  observed_at TEXT NOT NULL,
  published_at TEXT,
  raw_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_decisions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  case_id TEXT REFERENCES portal_cases(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  recommendation TEXT NOT NULL DEFAULT '',
  wait_risk TEXT NOT NULL DEFAULT '',
  cost_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'EUR',
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'EXPIRED', 'SUPERSEDED')),
  version INTEGER NOT NULL DEFAULT 1,
  due_at TEXT,
  responded_at TEXT,
  response_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_projects (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PLANNED'
    CHECK (status IN ('PLANNED', 'ACTIVE', 'WAITING_CLIENT', 'COMPLETED', 'CANCELLED')),
  starts_on TEXT,
  due_on TEXT,
  budget_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'EUR',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_milestones (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES portal_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'UPCOMING'
    CHECK (status IN ('UPCOMING', 'ACTIVE', 'BLOCKED', 'COMPLETED')),
  due_on TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_work_entries (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  case_id TEXT REFERENCES portal_cases(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES portal_projects(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes >= 0),
  billable INTEGER NOT NULL DEFAULT 1,
  client_visible INTEGER NOT NULL DEFAULT 1,
  occurred_on TEXT NOT NULL,
  external_ref TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_documents (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  case_id TEXT REFERENCES portal_cases(id) ON DELETE SET NULL,
  kind TEXT NOT NULL
    CHECK (kind IN (
      'ESTIMATE', 'OFFER', 'INVOICE', 'REPORT', 'AGREEMENT',
      'DIAGRAM', 'RECOVERY', 'WARRANTY', 'OTHER'
    )),
  title TEXT NOT NULL,
  object_key TEXT NOT NULL DEFAULT '',
  external_url TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  issued_on TEXT,
  due_on TEXT,
  total_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'EUR',
  payment_status TEXT NOT NULL DEFAULT 'NOT_APPLICABLE'
    CHECK (payment_status IN ('NOT_APPLICABLE', 'OPEN', 'PAID', 'OVERDUE', 'VOID')),
  client_visible INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_renewals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  system_id TEXT REFERENCES portal_systems(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  due_on TEXT NOT NULL,
  estimated_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'EUR',
  status TEXT NOT NULL DEFAULT 'UPCOMING'
    CHECK (status IN ('UPCOMING', 'DECISION_REQUIRED', 'APPROVED', 'COMPLETED', 'CANCELLED')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_briefs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PUBLISHED')),
  author TEXT NOT NULL DEFAULT '',
  generated_by_ai INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (organization_id, period)
);

CREATE TABLE IF NOT EXISTS portal_inbound_messages (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES portal_organizations(id) ON DELETE SET NULL,
  case_id TEXT REFERENCES portal_cases(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'PORTAL', 'PHONE', 'MONITOR')),
  external_id TEXT NOT NULL DEFAULT '',
  from_address TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (channel, external_id)
);

CREATE TABLE IF NOT EXISTS portal_public_status (
  organization_id TEXT PRIMARY KEY REFERENCES portal_organizations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  headline TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_audit_log (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES portal_organizations(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  request_id TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_portal_users_org ON portal_users(organization_id);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_hash ON portal_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_portal_cases_org_status ON portal_cases(organization_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_portal_case_events_case ON portal_case_events(case_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_portal_systems_org ON portal_systems(organization_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_portal_signals_org_time ON portal_signals(organization_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_portal_decisions_org_status ON portal_decisions(organization_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_portal_work_org_date ON portal_work_entries(organization_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_portal_documents_org ON portal_documents(organization_id, issued_on DESC);
CREATE INDEX IF NOT EXISTS idx_portal_renewals_org_due ON portal_renewals(organization_id, due_on);
CREATE INDEX IF NOT EXISTS idx_portal_audit_org_time ON portal_audit_log(organization_id, created_at DESC);
