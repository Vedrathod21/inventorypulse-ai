-- InventoryPulse AI · PostgreSQL Reference Migration (v1.0)
-- Equivalent relational schema for external hosted PostgreSQL deployments.
-- Note: The embedded runtime uses node:sqlite (src/db/database.ts) by default
-- when no external PostgreSQL service is attached.

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_systems (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_lower TEXT NOT NULL UNIQUE,
  description TEXT,
  owner TEXT,
  department TEXT,
  vendor TEXT,
  version TEXT,
  risk_level TEXT NOT NULL,
  status TEXT NOT NULL,
  discovery_source TEXT NOT NULL,
  is_shadow BOOLEAN NOT NULL DEFAULT FALSE,
  is_embedded BOOLEAN NOT NULL DEFAULT FALSE,
  eu_ai_act_category TEXT,
  purpose TEXT,
  data_categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  endpoints_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  models_used_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  first_discovered TIMESTAMPTZ NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL,
  last_audited TIMESTAMPTZ,
  evidence_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  compliance_notes TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ai_systems_last_seen ON ai_systems (last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_ai_systems_is_shadow ON ai_systems (is_shadow);
CREATE INDEX IF NOT EXISTS idx_ai_systems_status ON ai_systems (status);
CREATE INDEX IF NOT EXISTS idx_ai_systems_risk ON ai_systems (risk_level);

CREATE TABLE IF NOT EXISTS pulse_reports (
  pulse_id TEXT PRIMARY KEY,
  run_at TIMESTAMPTZ NOT NULL,
  inventory_health TEXT NOT NULL,
  new_shadow_systems INTEGER NOT NULL DEFAULT 0,
  updated_systems INTEGER NOT NULL DEFAULT 0,
  payload_json JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pulse_reports_run_at ON pulse_reports (run_at DESC);

CREATE TABLE IF NOT EXISTS connector_runs (
  connector_id TEXT PRIMARY KEY,
  last_run_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_lower TEXT NOT NULL UNIQUE,
  ai_provider_type TEXT NOT NULL,
  approval_status TEXT NOT NULL,
  risk_tier TEXT NOT NULL,
  dpa_status TEXT NOT NULL,
  training_opt_out TEXT NOT NULL,
  security_notes TEXT,
  last_reviewed TIMESTAMPTZ,
  next_review_due TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL,
  affected_system_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  affected_system_names_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  source TEXT NOT NULL DEFAULT 'manual_registration',
  description TEXT NOT NULL,
  remediation_plan TEXT,
  reporter TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  timeline_json JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_incidents_updated_at ON incidents (updated_at DESC);

CREATE TABLE IF NOT EXISTS governance_decisions (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL,
  system_name TEXT NOT NULL,
  decision TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  rationale TEXT NOT NULL,
  review_due TIMESTAMPTZ,
  decided_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_decisions_decided_at ON governance_decisions (decided_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  entity_name TEXT,
  summary TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log (timestamp DESC);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'governor', 'auditor', 'viewer')),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'governor', 'auditor', 'viewer')),
  auth_source TEXT NOT NULL DEFAULT 'local_user',
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS governance_policies (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  threshold_days INTEGER,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS scan_schedule (
  id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  frequency_minutes INTEGER NOT NULL DEFAULT 60,
  include_code BOOLEAN NOT NULL DEFAULT TRUE,
  include_saas BOOLEAN NOT NULL DEFAULT TRUE,
  include_api BOOLEAN NOT NULL DEFAULT TRUE,
  stale_audit_days INTEGER NOT NULL DEFAULT 90,
  last_run_at TIMESTAMPTZ,
  last_status TEXT,
  last_error TEXT,
  next_run_at TIMESTAMPTZ,
  retry_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS monitoring_alerts (
  id TEXT PRIMARY KEY,
  alert_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'acknowledged', 'resolved')),
  affected_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alerts_status ON monitoring_alerts (status);

CREATE TABLE IF NOT EXISTS system_change_history (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL,
  system_name TEXT NOT NULL,
  change_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  changes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_change_history_system ON system_change_history (system_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS export_history (
  id TEXT PRIMARY KEY,
  format TEXT NOT NULL,
  report_version TEXT NOT NULL,
  actor TEXT NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0,
  filter_summary TEXT,
  checksum_sha256 TEXT NOT NULL,
  exported_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_export_history_time ON export_history (exported_at DESC);

CREATE TABLE IF NOT EXISTS compliance_assessments (
  id TEXT PRIMARY KEY,
  framework_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  question_text TEXT NOT NULL,
  response TEXT NOT NULL CHECK (response IN ('yes', 'partial', 'no', 'n_a')),
  owner TEXT,
  evidence_note TEXT,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (framework_id, question_id)
);

CREATE TABLE IF NOT EXISTS evidence_attachments (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('system', 'vendor', 'incident', 'compliance')),
  entity_id TEXT NOT NULL,
  title TEXT NOT NULL,
  reference_type TEXT NOT NULL CHECK (reference_type IN ('url', 'document_ref', 'ticket')),
  reference_value TEXT NOT NULL,
  notes TEXT,
  added_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_evidence_entity ON evidence_attachments (entity_type, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS organization_settings (
  id TEXT PRIMARY KEY,
  organization_name TEXT NOT NULL DEFAULT 'Cloud Dynasty Workspace',
  default_framework_id TEXT NOT NULL DEFAULT 'eu_ai_act',
  default_review_days INTEGER NOT NULL DEFAULT 90,
  audit_retention_days INTEGER NOT NULL DEFAULT 365,
  ai_officer_contact TEXT,
  environment_label TEXT NOT NULL DEFAULT 'development',
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL
);

INSERT INTO schema_migrations (version, name)
VALUES
  (1, '001_initial_inventory'),
  (2, '002_governance_vendors_incidents_audit'),
  (3, '003_auth_rbac_users_sessions'),
  (4, '004_policies_scheduler_alerts'),
  (5, '005_history_exports_questionnaires'),
  (6, '006_evidence_and_org_settings')
ON CONFLICT (version) DO NOTHING;

COMMIT;
