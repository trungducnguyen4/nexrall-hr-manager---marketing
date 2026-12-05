-- Migration 0028: Enterprise System Audit Logs (Nhật ký kiểm toán toàn hệ thống)
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_uuid TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,         -- auth, users, attendance, leave, overtime, payroll, assets, ai, security, system
  action TEXT NOT NULL,           -- e.g., auth.login_success, auth.login_failed, users.role_changed, payroll.updated
  severity TEXT NOT NULL DEFAULT 'info', -- info, warning, critical
  status TEXT NOT NULL DEFAULT 'success', -- success, failed, blocked
  actor_id INTEGER,
  actor_name TEXT,
  actor_email TEXT,
  actor_code TEXT,
  actor_role TEXT,
  actor_department TEXT,
  target_type TEXT,               -- user, attendance, leave_request, payroll, invoice, asset, setting, wifi, ai_action
  target_id TEXT,
  target_label TEXT,
  summary TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  metadata_json TEXT,
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category_created ON audit_logs(category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_severity_created ON audit_logs(severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON audit_logs(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
