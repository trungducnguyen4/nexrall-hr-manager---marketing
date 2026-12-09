-- ════════════════════════════════════════════════════════════════════════════
--  Migration 0029: Recruitment Public Portal & Gmail/n8n Automation
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS job_openings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'Marketing',
  location TEXT NOT NULL DEFAULT 'TP. Hồ Chí Minh',
  employment_type TEXT NOT NULL DEFAULT 'Toàn thời gian',
  salary_range TEXT NOT NULL DEFAULT 'Thỏa thuận',
  description TEXT DEFAULT '',
  requirements TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_job_openings_status ON job_openings(status, id DESC);

CREATE TABLE IF NOT EXISTS recruitment_automation_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  provider TEXT NOT NULL DEFAULT 'n8n_webhook',
  webhook_url TEXT DEFAULT '',
  webhook_secret TEXT DEFAULT '',
  resend_api_key TEXT DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT 'Phòng HCNS — NetViet Marketing Pro',
  sender_email TEXT DEFAULT '',
  reply_to_email TEXT DEFAULT '',
  auto_reply_enabled INTEGER NOT NULL DEFAULT 1,
  auto_stage_email_enabled INTEGER NOT NULL DEFAULT 1,
  subject_applied TEXT NOT NULL DEFAULT '[{{company_name}}] Xác nhận đã tiếp nhận hồ sơ ứng tuyển {{position}} ({{application_code}})',
  body_applied TEXT NOT NULL DEFAULT 'Chào {{name}},\n\nCảm ơn bạn đã quan tâm và nộp hồ sơ ứng tuyển vị trí {{position}} ({{department}}) tại {{company_name}}.\n\n• Mã hồ sơ của bạn: {{application_code}}\n• Trạng thái hiện tại: Mới tiếp nhận\n\nBộ phận Tuyển dụng (HCNS) sẽ xem xét hồ sơ của bạn trong vòng 2–3 ngày làm việc và liên hệ lại qua email hoặc số điện thoại này nếu phù hợp.\n\nTrân trọng,\n{{sender_name}}',
  subject_interview TEXT NOT NULL DEFAULT '[{{company_name}}] Thư mời phỏng vấn vị trí {{position}} ({{application_code}})',
  body_interview TEXT NOT NULL DEFAULT 'Chào {{name}},\n\nChúc mừng hồ sơ ({{application_code}}) của bạn đã vượt qua vòng sàng lọc cho vị trí {{position}} tại {{company_name}}.\n\n• Lịch phỏng vấn dự kiến: {{interview_at}}\n• Ghi chú từ HCNS: {{notes}}\n\nVui lòng phản hồi lại email này để xác nhận tham gia buổi phỏng vấn.\n\nTrân trọng,\n{{sender_name}}',
  subject_offer TEXT NOT NULL DEFAULT '[{{company_name}}] Thư mời nhận việc (Offer Letter) — {{position}}',
  body_offer TEXT NOT NULL DEFAULT 'Chào {{name}},\n\nChúc mừng bạn đã vượt qua các vòng phỏng vấn! {{company_name}} trân trọng gửi tới bạn Đề nghị nhận việc cho vị trí {{position}} ({{department}}).\n\n• Mã hồ sơ: {{application_code}}\n• Ghi chú chi tiết: {{notes}}\n\nPhòng HCNS sẽ liên hệ trực tiếp để trao đổi chi tiết về ngày nhận việc và chế độ đãi ngộ.\n\nTrân trọng,\n{{sender_name}}',
  subject_rejected TEXT NOT NULL DEFAULT '[{{company_name}}] Phản hồi hồ sơ ứng tuyển vị trí {{position}}',
  body_rejected TEXT NOT NULL DEFAULT 'Chào {{name}},\n\nCảm ơn bạn đã dành thời gian ứng tuyển vị trí {{position}} tại {{company_name}}.\n\nSau khi cân nhắc kỹ lưỡng, rất tiếc ở thời điểm hiện tại hồ sơ của bạn chưa thật sự phù hợp với yêu cầu của vị trí này. Chúng tôi xin phép lưu lại hồ sơ ({{application_code}}) để liên hệ ngay khi có cơ hội phù hợp hơn.\n\nChúc bạn nhiều sức khỏe và sớm tìm được công việc ưng ý!\n\nTrân trọng,\n{{sender_name}}',
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS recruitment_delivery_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id INTEGER,
  application_code TEXT DEFAULT '',
  event_type TEXT NOT NULL,
  provider TEXT NOT NULL,
  recipient_email TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  http_status INTEGER DEFAULT 0,
  response_preview TEXT DEFAULT '',
  error_message TEXT DEFAULT '',
  triggered_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_recruitment_logs_candidate ON recruitment_delivery_logs(candidate_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_recruitment_logs_created ON recruitment_delivery_logs(created_at DESC);
