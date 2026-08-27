PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS portal_attachments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES portal_cases(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'CLIENT'
    CHECK (visibility IN ('OPERATOR', 'CLIENT', 'PUBLIC')),
  uploaded_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_threads (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  case_id TEXT REFERENCES portal_cases(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES portal_projects(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'WAITING_CLIENT', 'WAITING_KM', 'CLOSED')),
  created_by TEXT NOT NULL DEFAULT '',
  last_message_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES portal_threads(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL
    CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  status TEXT NOT NULL
    CHECK (status IN ('DRAFT', 'QUEUED', 'ACCEPTED', 'FAILED', 'RECEIVED')),
  sender_email TEXT NOT NULL DEFAULT '',
  recipient_email TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',
  blocks_json TEXT NOT NULL DEFAULT '[]',
  external_id TEXT NOT NULL DEFAULT '',
  provider_operation_id TEXT NOT NULL DEFAULT '',
  in_reply_to TEXT NOT NULL DEFAULT '',
  references_json TEXT NOT NULL DEFAULT '[]',
  raw_object_key TEXT NOT NULL DEFAULT '',
  error_detail TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  queued_at TEXT,
  accepted_at TEXT,
  received_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES portal_messages(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES portal_documents(id) ON DELETE SET NULL,
  object_key TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  bytes INTEGER NOT NULL DEFAULT 0,
  disposition TEXT NOT NULL DEFAULT 'ATTACHMENT'
    CHECK (disposition IN ('ATTACHMENT', 'INLINE', 'LINK')),
  content_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_mail_assets (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES portal_organizations(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_portal_threads_org_activity
  ON portal_threads(organization_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_portal_attachments_case
  ON portal_attachments(case_id, created_at);
CREATE INDEX IF NOT EXISTS idx_portal_threads_status
  ON portal_threads(status, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_portal_messages_thread
  ON portal_messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_portal_messages_external
  ON portal_messages(external_id);
CREATE INDEX IF NOT EXISTS idx_portal_message_attachments_message
  ON portal_message_attachments(message_id);
CREATE INDEX IF NOT EXISTS idx_portal_mail_assets_org
  ON portal_mail_assets(organization_id, created_at DESC);
