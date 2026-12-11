// ════════════════════════════════════════════════════════════════════════════
//  Recruitment Automation & Gmail/n8n Dispatcher Service
// ════════════════════════════════════════════════════════════════════════════
import { recordAuditEvent } from './audit-log.service.js';
import { buildOfferLetterPdfBytes, buildOfferLetterPdfBytesAsync, bytesToBase64, formatVnDateTime, formatOfferSalaryText } from '../lib/offer-pdf.js';
import { chatCompletion } from './ai-gateway.service.js';

const STAGE_LABELS = {
  received: 'Mới tiếp nhận',
  screening: 'Sàng lọc hồ sơ',
  interview1: 'Phỏng vấn vòng 1',
  interview2: 'Phỏng vấn vòng 2',
  offer: 'Đề xuất nhận việc (Offer)',
  hired: 'Đã tuyển dụng',
  rejected: 'Từ chối',
};

const NETVIET_LOGO_URL = 'https://pub-84c3902526ad4c82b488275b43b39e3a.r2.dev/agent-assets/c2523c17-d234-4f27-8357-3fa41ad984f6/b3e0a752-24e6-4465-a2e3-f6f6286c520e.jpg';

const DEFAULT_SETTINGS = {
  provider: 'n8n_webhook',
  webhook_url: '',
  webhook_secret: '',
  resend_api_key: '',
  sender_name: 'Phòng HCNS — NetViet Marketing Pro',
  sender_email: '',
  reply_to_email: '',
  auto_reply_enabled: 1,
  auto_stage_email_enabled: 1,
  auto_screen_enabled: 1,
  default_reject_current_students: 0,
  default_min_hands_on_months: 0,
  default_min_ai_fit_shortlist: 75,
  default_max_ai_fit_auto_reject: 40,
  default_auto_reject_delay_hours: 24,
  subject_applied: '[{{company_name}}] Xác nhận đã tiếp nhận hồ sơ ứng tuyển {{position}} ({{application_code}})',
  body_applied:
    'Chào **{{name}}**,\n\nCảm ơn bạn đã quan tâm và nộp hồ sơ ứng tuyển vị trí **{{position}}** ({{department}}) tại **{{company_name}}**.\n\n• **Mã hồ sơ:** {{application_code}}\n• **Trạng thái hiện tại:** Mới tiếp nhận\n\nBộ phận Tuyển dụng (HCNS) sẽ xem xét hồ sơ của bạn trong vòng **2–3 ngày làm việc** và liên hệ lại qua email hoặc số điện thoại này nếu phù hợp.\n\nTrân trọng,\n**{{sender_name}}**',
  subject_interview: '[{{company_name}}] Thư mời phỏng vấn vị trí {{position}} ({{application_code}})',
  body_interview:
    'Chào **{{name}}**,\n\nChúc mừng hồ sơ (**{{application_code}}**) của bạn đã vượt qua vòng sàng lọc cho vị trí **{{position}}** ({{department}}) tại **{{company_name}}**.\n\n• **Vòng phỏng vấn:** {{stage_label}}\n• **Thời gian phỏng vấn:** {{interview_at}}\n• **Địa điểm / Hình thức:** {{interview_location}}\n\nVui lòng **phản hồi lại email này** để xác nhận tham gia buổi phỏng vấn đúng giờ.\n\nTrân trọng,\n**{{sender_name}}**',
  subject_offer: '[{{company_name}}] Thư mời nhận việc (Offer Letter) — {{position}} ({{application_code}})',
  body_offer:
    'Chào **{{name}}**,\n\nChúc mừng bạn đã xuất sắc vượt qua các vòng phỏng vấn! **{{company_name}}** trân trọng gửi tới bạn **Thư mời nhận việc (Offer Letter)** cho vị trí **{{position}}** ({{department}}).\n\n• **Mã hồ sơ:** {{application_code}}\n• **Ngày dự kiến nhận việc:** {{offer_start_date}}\n• **Mức lương đề xuất:** {{offer_salary}}\n• **Thời gian thử việc:** {{offer_probation}}\n• **Thời hạn xác nhận Offer:** {{offer_deadline}}\n\nChúng tôi có **đính kèm bản Thư mời nhận việc chính thức** trong email này. Bạn vui lòng xem kỹ các điều khoản và phản hồi xác nhận cho Phòng HCNS trước thời hạn trên.\n\nTrân trọng,\n**{{sender_name}}**',
  subject_rejected: '[{{company_name}}] Phản hồi hồ sơ ứng tuyển vị trí {{position}}',
  body_rejected:
    'Chào **{{name}}**,\n\nCảm ơn bạn đã dành thời gian ứng tuyển vị trí **{{position}}** tại **{{company_name}}**.\n\nSau khi cân nhắc kỹ lưỡng, rất tiếc ở thời điểm hiện tại hồ sơ của bạn chưa thật sự phù hợp với yêu cầu của vị trí này. Chúng tôi xin phép lưu lại hồ sơ (**{{application_code}}**) để liên hệ ngay khi có cơ hội phù hợp hơn.\n\nChúc bạn nhiều sức khỏe và sớm tìm được công việc ưng ý!\n\nTrân trọng,\n**{{sender_name}}**',
};

const DEFAULT_JOBS = [
  {
    slug: 'performance-marketing-specialist',
    title: 'Chuyên viên Performance Marketing (Facebook / TikTok Ads)',
    department: 'Phòng Marketing',
    location: 'TP. Hồ Chí Minh (Văn phòng)',
    employment_type: 'Toàn thời gian',
    salary_range: '15 – 25 triệu + Thưởng KPI',
    description:
      'Lập kế hoạch, triển khai và tối ưu ngân sách quảng cáo đa kênh (Meta, TikTok, Google) cho các chiến dịch tăng trưởng của NetViet và khách hàng đối tác.',
    requirements:
      '- Tối thiểu 1 năm kinh nghiệm chạy quảng cáo chuyển đổi.\n- Thành thạo đọc chỉ số ROAS, CPA, CTR và lập báo cáo.\n- Tư duy dữ liệu tốt, chủ động tối ưu nội dung cùng team Creative.',
  },
  {
    slug: 'content-creator-video-editor',
    title: 'Content Creator & Short-form Video Editor',
    department: 'Phòng Sản xuất Nội dung',
    location: 'TP. Hồ Chí Minh (Hybrid)',
    employment_type: 'Toàn thời gian',
    salary_range: '12 – 18 triệu + Thưởng dự án',
    description:
      'Lên ý tưởng kịch bản, quay dựng video ngắn (TikTok, Reels, Shorts) và biên tập nội dung truyền thông sáng tạo cho các nhãn hàng.',
    requirements:
      '- Thành thạo CapCut PC / Premiere Pro / After Effects cơ bản.\n- Bắt trend nhanh, có gu thẩm mỹ hiện đại và portfolio thực tế.\n- Có tinh thần phối hợp nhóm và đảm bảo đúng deadline.',
  },
  {
    slug: 'hr-admin-executive',
    title: 'Chuyên viên Hành chính Nhân sự (HCNS / Tuyển dụng)',
    department: 'Phòng HCNS',
    location: 'TP. Hồ Chí Minh (Văn phòng)',
    employment_type: 'Toàn thời gian',
    salary_range: '11 – 16 triệu + Phụ cấp',
    description:
      'Phụ trách đăng tin tuyển dụng, sàng lọc CV, sắp xếp phỏng vấn, hỗ trợ chấm công và chăm lo văn hóa nội bộ cho đội ngũ trẻ trung tại NetViet.',
    requirements:
      '- Có kinh nghiệm tuyển dụng hoặc C&B từ 6 tháng trở lên.\n- Giao tiếp khéo léo, cẩn thận với số liệu và thành thạo Excel / Google Workspace.\n- Ưu tiên ứng viên am hiểu công cụ tự động hóa tuyển dụng.',
  },
];

let _recruitmentSchemaReady = false;

export function resetRecruitmentSchemaCache() {
  _recruitmentSchemaReady = false;
}

export async function ensureRecruitmentSchema(env) {
  if (_recruitmentSchemaReady || !env?.DB) return;

  // Ensure extra columns on candidates table (use prepare().run() because D1 exec() splits by newline)
  const alterCols = [
    'ALTER TABLE candidates ADD COLUMN application_code TEXT',
    'ALTER TABLE candidates ADD COLUMN cv_url TEXT',
    'ALTER TABLE candidates ADD COLUMN expected_salary TEXT',
    'ALTER TABLE candidates ADD COLUMN experience_years TEXT',
    'ALTER TABLE candidates ADD COLUMN job_opening_id INTEGER',
    'ALTER TABLE candidates ADD COLUMN interview_at TEXT',
    "ALTER TABLE candidates ADD COLUMN email_status TEXT DEFAULT 'pending'",
    "ALTER TABLE candidates ADD COLUMN created_at TEXT DEFAULT (datetime('now','localtime'))",
    "ALTER TABLE candidates ADD COLUMN ai_summary TEXT DEFAULT ''",
    'ALTER TABLE candidates ADD COLUMN ai_fit_score INTEGER DEFAULT NULL',
    "ALTER TABLE candidates ADD COLUMN ai_skills TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN ai_recommendation TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN external_message_id TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN interview_location TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN interview_mode TEXT DEFAULT 'google_meet'",
    "ALTER TABLE candidates ADD COLUMN offer_start_date TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN offer_salary TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN offer_probation TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN offer_deadline TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN salary_over_budget INTEGER DEFAULT 0",
    "ALTER TABLE candidates ADD COLUMN alt_position_suggested TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN offer_probation_salary TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN leader_verdict TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN leader_proposed_salary TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN leader_comment TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN test_status TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN test_url TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN portfolio_links TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN interview_mode TEXT DEFAULT 'online'",
    "ALTER TABLE candidates ADD COLUMN interviewer_ids TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN calendar_event_id TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN ai_score_status TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN ai_score_error TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN ai_scored_at TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN cv_storage_key TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN cv_original_filename TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN cv_content_type TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN cv_byte_size INTEGER DEFAULT 0",
    "ALTER TABLE candidates ADD COLUMN email_normalized TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN phone_normalized TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN education_status TEXT DEFAULT 'unknown'",
    "ALTER TABLE candidates ADD COLUMN hands_on_months INTEGER DEFAULT NULL",
    "ALTER TABLE candidates ADD COLUMN has_relevant_experience INTEGER DEFAULT NULL",
    "ALTER TABLE candidates ADD COLUMN shortlist_status TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN disqualification_reasons TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN reject_scheduled_at TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN reject_sent_at TEXT DEFAULT ''",
    "ALTER TABLE candidates ADD COLUMN manual_override_by INTEGER DEFAULT NULL",
  ];
  for (const sql of alterCols) {
    try { await env.DB.prepare(sql).run(); } catch (_) {}
  }
  try { await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_candidates_email_norm ON candidates(email_normalized)').run(); } catch (_) {}
  try { await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_candidates_phone_norm ON candidates(phone_normalized)').run(); } catch (_) {}

  const jobAlterCols = [
    'ALTER TABLE job_openings ADD COLUMN auto_screen_enabled INTEGER DEFAULT 1',
    'ALTER TABLE job_openings ADD COLUMN reject_current_students INTEGER DEFAULT 0',
    'ALTER TABLE job_openings ADD COLUMN min_hands_on_months INTEGER DEFAULT 0',
    'ALTER TABLE job_openings ADD COLUMN min_ai_fit_shortlist INTEGER DEFAULT 75',
    'ALTER TABLE job_openings ADD COLUMN max_ai_fit_auto_reject INTEGER DEFAULT 40',
    'ALTER TABLE job_openings ADD COLUMN auto_reject_delay_hours INTEGER DEFAULT 24',
  ];
  for (const sql of jobAlterCols) {
    try { await env.DB.prepare(sql).run(); } catch (_) {}
  }

  const settingsAlterCols = [
    "ALTER TABLE recruitment_automation_settings ADD COLUMN inbound_api_key TEXT DEFAULT ''",
    "ALTER TABLE recruitment_automation_settings ADD COLUMN gemini_api_key TEXT DEFAULT ''",
    'ALTER TABLE recruitment_automation_settings ADD COLUMN auto_screen_enabled INTEGER DEFAULT 1',
    'ALTER TABLE recruitment_automation_settings ADD COLUMN default_reject_current_students INTEGER DEFAULT 0',
    'ALTER TABLE recruitment_automation_settings ADD COLUMN default_min_hands_on_months INTEGER DEFAULT 0',
    'ALTER TABLE recruitment_automation_settings ADD COLUMN default_min_ai_fit_shortlist INTEGER DEFAULT 75',
    'ALTER TABLE recruitment_automation_settings ADD COLUMN default_max_ai_fit_auto_reject INTEGER DEFAULT 40',
    'ALTER TABLE recruitment_automation_settings ADD COLUMN default_auto_reject_delay_hours INTEGER DEFAULT 24',
  ];
  for (const sql of settingsAlterCols) {
    try { await env.DB.prepare(sql).run(); } catch (_) {}
  }

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS candidate_cv_files (
    candidate_id INTEGER PRIMARY KEY,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'application/pdf',
    byte_size INTEGER NOT NULL DEFAULT 0,
    base64_data TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  )`).run();

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS job_openings (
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
  )`).run();

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS recruitment_automation_settings (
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
    subject_applied TEXT NOT NULL DEFAULT '',
    body_applied TEXT NOT NULL DEFAULT '',
    subject_interview TEXT NOT NULL DEFAULT '',
    body_interview TEXT NOT NULL DEFAULT '',
    subject_offer TEXT NOT NULL DEFAULT '',
    body_offer TEXT NOT NULL DEFAULT '',
    subject_rejected TEXT NOT NULL DEFAULT '',
    body_rejected TEXT NOT NULL DEFAULT '',
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  )`).run();

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS recruitment_delivery_logs (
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
  )`).run();

  // Seed default automation settings row if missing
  const existingSettings = await env.DB.prepare('SELECT id FROM recruitment_automation_settings WHERE id = 1').first();
  if (!existingSettings) {
    await env.DB.prepare(`
      INSERT INTO recruitment_automation_settings (
        id, provider, webhook_url, webhook_secret, resend_api_key, sender_name,
        sender_email, reply_to_email, auto_reply_enabled, auto_stage_email_enabled,
        subject_applied, body_applied, subject_interview, body_interview,
        subject_offer, body_offer, subject_rejected, body_rejected
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      DEFAULT_SETTINGS.provider,
      DEFAULT_SETTINGS.webhook_url,
      DEFAULT_SETTINGS.webhook_secret,
      DEFAULT_SETTINGS.resend_api_key,
      DEFAULT_SETTINGS.sender_name,
      DEFAULT_SETTINGS.sender_email,
      DEFAULT_SETTINGS.reply_to_email,
      DEFAULT_SETTINGS.auto_reply_enabled,
      DEFAULT_SETTINGS.auto_stage_email_enabled,
      DEFAULT_SETTINGS.subject_applied,
      DEFAULT_SETTINGS.body_applied,
      DEFAULT_SETTINGS.subject_interview,
      DEFAULT_SETTINGS.body_interview,
      DEFAULT_SETTINGS.subject_offer,
      DEFAULT_SETTINGS.body_offer,
      DEFAULT_SETTINGS.subject_rejected,
      DEFAULT_SETTINGS.body_rejected
    ).run();
  }

  // Ensure inbound_api_key exists on settings row
  const curKeyRow = await env.DB.prepare('SELECT inbound_api_key FROM recruitment_automation_settings WHERE id = 1').first().catch(() => null);
  if (!curKeyRow?.inbound_api_key) {
    const newKey = generateInboundApiKey();
    try {
      await env.DB.prepare('UPDATE recruitment_automation_settings SET inbound_api_key = ? WHERE id = 1').bind(newKey).run();
    } catch (_) {}
  }

  // Seed default job openings only if empty
  const jobCount = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM job_openings').first();
  if (!jobCount || Number(jobCount.cnt || 0) === 0) {
    for (const job of DEFAULT_JOBS) {
      try {
        await env.DB.prepare(`
          INSERT INTO job_openings (slug, title, department, location, employment_type, salary_range, description, requirements, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')
        `).bind(
          job.slug,
          job.title,
          job.department,
          job.location,
          job.employment_type,
          job.salary_range,
          job.description,
          job.requirements
        ).run();
      } catch (_) {}
    }
  }

  _recruitmentSchemaReady = true;
}

export function slugifyJobTitle(title) {
  const base = String(title || 'vi-tri-tuyen-dung')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || `job-${Date.now()}`;
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function normalizePhone(phone) {
  let digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
    digits = '0' + digits.slice(2);
  }
  return digits;
}

/**
 * Union-Find clustering for duplicate applicants sharing the same normalized email or phone.
 * Groups clustered rows adjacent to each other (anchored at the newest/primary candidate in each cluster)
 * and annotates each row with duplicate_group_key, duplicate_count, duplicate_match_type, is_primary_in_cluster.
 */
export function clusterDuplicateCandidates(candidates = []) {
  if (!Array.isArray(candidates) || !candidates.length) return [];

  const n = candidates.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const emails = new Array(n);
  const phones = new Array(n);
  const emailOwner = new Map();
  const phoneOwner = new Map();

  for (let i = 0; i < n; i++) {
    const c = candidates[i];
    const em = normalizeEmail(c.email_normalized || c.email);
    const ph = normalizePhone(c.phone_normalized || c.phone);
    emails[i] = em;
    phones[i] = ph;
    if (em) {
      if (emailOwner.has(em)) union(emailOwner.get(em), i);
      else emailOwner.set(em, i);
    }
    if (ph && ph.length >= 8) {
      if (phoneOwner.has(ph)) union(phoneOwner.get(ph), i);
      else phoneOwner.set(ph, i);
    }
  }

  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  }

  let clusterSeq = 0;
  const clusterMeta = new Map();
  for (const [root, indices] of groups.entries()) {
    if (indices.length <= 1) continue;
    clusterSeq += 1;
    const emailCounts = new Map();
    const phoneCounts = new Map();
    for (const idx of indices) {
      if (emails[idx]) emailCounts.set(emails[idx], (emailCounts.get(emails[idx]) || 0) + 1);
      if (phones[idx] && phones[idx].length >= 8) phoneCounts.set(phones[idx], (phoneCounts.get(phones[idx]) || 0) + 1);
    }
    const hasEmailDup = Array.from(emailCounts.values()).some(v => v > 1);
    const hasPhoneDup = Array.from(phoneCounts.values()).some(v => v > 1);
    const matchType = hasEmailDup && hasPhoneDup ? 'both' : (hasEmailDup ? 'email' : 'phone');
    clusterMeta.set(root, {
      key: `dup-${clusterSeq}`,
      count: indices.length,
      matchType,
      indices,
    });
  }

  // Re-order so duplicate clusters are grouped together at the position of their first (newest) member
  const emittedRoots = new Set();
  const ordered = [];
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (emittedRoots.has(root)) continue;
    emittedRoots.add(root);
    const meta = clusterMeta.get(root);
    if (!meta) {
      ordered.push({
        ...candidates[i],
        email_normalized: emails[i],
        phone_normalized: phones[i],
        duplicate_group_key: '',
        duplicate_count: 1,
        duplicate_match_type: 'none',
        is_primary_in_cluster: true,
      });
    } else {
      meta.indices.forEach((idx, pos) => {
        ordered.push({
          ...candidates[idx],
          email_normalized: emails[idx],
          phone_normalized: phones[idx],
          duplicate_group_key: meta.key,
          duplicate_count: meta.count,
          duplicate_match_type: meta.matchType,
          is_primary_in_cluster: pos === 0,
        });
      });
    }
  }
  return ordered;
}

/**
 * Evaluates automated shortlisting & disqualification rules for a candidate against
 * job opening rules (with fallback to global recruitment automation defaults).
 */
export function evaluateCandidateShortlist(candidate, job = null, settings = null) {
  const autoScreenEnabled = job?.auto_screen_enabled !== undefined && job?.auto_screen_enabled !== null
    ? Number(job.auto_screen_enabled) === 1
    : Number(settings?.auto_screen_enabled ?? 1) === 1;
  const rejectStudents = job?.reject_current_students !== undefined && job?.reject_current_students !== null
    ? Number(job.reject_current_students) === 1
    : Number(settings?.default_reject_current_students ?? 0) === 1;
  const minHandsOnMonths = job?.min_hands_on_months !== undefined && job?.min_hands_on_months !== null
    ? Math.max(0, Number(job.min_hands_on_months) || 0)
    : Math.max(0, Number(settings?.default_min_hands_on_months ?? 0) || 0);
  const minAiShortlist = job?.min_ai_fit_shortlist !== undefined && job?.min_ai_fit_shortlist !== null
    ? Number(job.min_ai_fit_shortlist)
    : Number(settings?.default_min_ai_fit_shortlist ?? 75);
  const maxAiAutoReject = job?.max_ai_fit_auto_reject !== undefined && job?.max_ai_fit_auto_reject !== null
    ? Number(job.max_ai_fit_auto_reject)
    : Number(settings?.default_max_ai_fit_auto_reject ?? 40);
  const delayHours = job?.auto_reject_delay_hours !== undefined && job?.auto_reject_delay_hours !== null
    ? Math.max(0, Number(job.auto_reject_delay_hours) || 0)
    : Math.max(0, Number(settings?.default_auto_reject_delay_hours ?? 24) || 0);

  if (!autoScreenEnabled) {
    return {
      shortlist_status: 'needs_review',
      disqualification_reasons: [],
      should_auto_reject: false,
      reject_delay_hours: delayHours,
    };
  }

  const reasons = [];
  const edu = String(candidate?.education_status || 'unknown').toLowerCase();
  const hasHandsOnVal = candidate?.hands_on_months !== null && candidate?.hands_on_months !== undefined && candidate?.hands_on_months !== '';
  const handsOnMonths = hasHandsOnVal ? Number(candidate.hands_on_months) : null;
  const hasRelExp = candidate?.has_relevant_experience === 0 || candidate?.has_relevant_experience === false
    ? false
    : (candidate?.has_relevant_experience === 1 || candidate?.has_relevant_experience === true ? true : null);
  const hasScore = candidate?.ai_fit_score !== null && candidate?.ai_fit_score !== undefined && candidate?.ai_fit_score !== '';
  const aiScore = hasScore ? Number(candidate.ai_fit_score) : null;

  if (rejectStudents && edu === 'student') {
    reasons.push('current_student');
  }
  if (minHandsOnMonths > 0) {
    if (hasRelExp === false || (handsOnMonths !== null && Number.isFinite(handsOnMonths) && handsOnMonths < minHandsOnMonths)) {
      reasons.push('no_hands_on_experience');
    }
  }
  if (aiScore !== null && Number.isFinite(aiScore) && maxAiAutoReject > 0 && aiScore < maxAiAutoReject) {
    reasons.push('low_ai_fit');
  }

  if (reasons.length > 0) {
    return {
      shortlist_status: 'auto_reject_pending',
      disqualification_reasons: reasons,
      should_auto_reject: true,
      reject_delay_hours: delayHours,
    };
  }

  if (aiScore !== null && Number.isFinite(aiScore) && aiScore >= minAiShortlist) {
    return {
      shortlist_status: 'shortlisted',
      disqualification_reasons: [],
      should_auto_reject: false,
      reject_delay_hours: delayHours,
    };
  }

  return {
    shortlist_status: 'needs_review',
    disqualification_reasons: [],
    should_auto_reject: false,
    reject_delay_hours: delayHours,
  };
}

/**
 * Hard-deletes a candidate and its stored CV file, recording an Enterprise Audit Log entry.
 */
export async function hardDeleteCandidate(env, candidateId, { actor = null, reason = 'manual_delete' } = {}) {
  const cand = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first().catch(() => null);
  if (!cand) return { ok: false, deleted: false, error: 'Không tìm thấy ứng viên' };

  if (cand.cv_storage_key && !String(cand.cv_storage_key).startsWith('d1:') && env.HR_DOCUMENTS) {
    await env.HR_DOCUMENTS.delete(cand.cv_storage_key).catch(() => {});
  }
  await env.DB.prepare('DELETE FROM candidate_cv_files WHERE candidate_id = ?').bind(candidateId).run().catch(() => {});
  await env.DB.prepare('DELETE FROM candidates WHERE id = ?').bind(candidateId).run();

  try {
    await recordAuditEvent(env, {
      actor_id: actor?.id || null,
      actor_name: actor?.full_name || 'Recruitment Auto-Screen',
      actor_role: actor?.role || 'system',
      action: reason === 'manual_delete' ? 'recruitment.candidate.delete' : 'recruitment.candidate.auto_hard_delete',
      module: 'recruitment',
      entity_type: 'candidate',
      entity_id: String(candidateId),
      summary: `Đã xóa vĩnh viễn hồ sơ ${cand.name || '#' + candidateId} (${cand.application_code || '#' + candidateId}) — lý do: ${reason}`,
      metadata: {
        candidate_id: candidateId,
        application_code: cand.application_code || '',
        email: cand.email || '',
        phone: cand.phone || '',
        position: cand.position || '',
        disqualification_reasons: cand.disqualification_reasons || '',
        reason,
      },
    });
  } catch (_) {}

  return { ok: true, deleted: true, candidate_id: candidateId };
}

/**
 * Hard-deletes any candidate whose n8n Wait auto-reject schedule has elapsed (unless manually overridden).
 */
export async function purgeExpiredAutoRejectedCandidates(env) {
  const nowIso = new Date().toISOString();
  const { results: expired = [] } = await env.DB.prepare(
    "SELECT id FROM candidates WHERE shortlist_status = 'auto_reject_pending' AND reject_scheduled_at != '' AND reject_scheduled_at <= ?"
  ).bind(nowIso).all().catch(() => ({ results: [] }));
  let deletedCount = 0;
  for (const row of expired) {
    const res = await hardDeleteCandidate(env, row.id, { reason: 'auto_reject_schedule_elapsed' });
    if (res.deleted) deletedCount += 1;
  }
  return deletedCount;
}

export function generateInboundApiKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'nv_in_' + Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function buildCandidateReplyEmail(env, candidate, eventType = 'candidate.applied') {
  await ensureRecruitmentSchema(env);
  const settings = await getAutomationSettings(env);
  const companyName = await getCompanyName(env);
  const appCode = candidate?.application_code || generateApplicationCode(candidate?.id || 0);
  const vars = {
    name: candidate?.name || 'Ứng viên',
    email: candidate?.email || '',
    phone: candidate?.phone || '',
    position: candidate?.position || 'Vị trí ứng tuyển',
    department: candidate?.department || 'NetViet',
    application_code: appCode,
    company_name: companyName,
    sender_name: settings.sender_name || `Phòng HCNS — ${companyName}`,
    stage_label: STAGE_LABELS[candidate?.stage] || 'Mới tiếp nhận',
    interview_at: candidate?.interview_at || 'Sẽ thông báo cụ thể qua điện thoại/email',
    notes: candidate?.notes || 'Không có ghi chú thêm',
  };
  const subject = renderEmailTemplate(settings.subject_applied || DEFAULT_SETTINGS.subject_applied, vars);
  const text = renderEmailTemplate(settings.body_applied || DEFAULT_SETTINGS.body_applied, vars).replace(/\*\*/g, '');
  const html = buildHtmlEmail({ subject, textBody: renderEmailTemplate(settings.body_applied || DEFAULT_SETTINGS.body_applied, vars), companyName, applicationCode: appCode });
  return { to: candidate?.email || '', subject, text, html, sender_name: vars.sender_name };
}

export async function buildWelcomeOnboardEmail(env, { candidate, employeeCode, defaultPassword = '', loginUrl = 'https://nexrall-hr-demo.netviet-hr-ios.workers.dev' }) {
  await ensureRecruitmentSchema(env);
  const settings = await getAutomationSettings(env);
  const companyName = await getCompanyName(env);
  const senderName = settings.sender_name || `Phòng HCNS — ${companyName}`;
  const appCode = candidate?.application_code || generateApplicationCode(candidate?.id || 0);
  const subject = `[${companyName}] Chào mừng gia nhập & Thông tin tài khoản NetViet HR (${employeeCode})`;
  const bodyMd =
    `Chào **${candidate?.name || 'Bạn'}**,\n\n` +
    `Chào mừng bạn chính thức gia nhập **${companyName}** ở vị trí **${candidate?.position || 'Nhân viên mới'}** (${candidate?.department || 'NetViet'})! Hệ thống đã tự động khởi tạo tài khoản nhân sự nội bộ cho bạn:\n\n` +
    `• **Đường dẫn đăng nhập:** ${loginUrl}\n` +
    `• **Mã nhân viên:** ${employeeCode}\n` +
    `• **Email đăng nhập:** ${candidate?.email || ''}\n` +
    `• **Mật khẩu mặc định:** ${defaultPassword}\n\n` +
    `Vì lý do bảo mật, hệ thống sẽ **yêu cầu bạn đổi mật khẩu mới** ngay trong lần đăng nhập đầu tiên.\n\n` +
    `Hẹn gặp bạn vào ngày nhận việc!\n\n` +
    `Trân trọng,\n**${senderName}**`;
  const text = bodyMd.replace(/\*\*/g, '');
  const html = buildHtmlEmail({ subject, textBody: bodyMd, companyName, applicationCode: appCode });
  return { to: candidate?.email || '', subject, text, html, sender_name: senderName };
}

export function generateApplicationCode(candidateId) {
  const year = new Date().getFullYear();
  const padded = String(candidateId || 0).padStart(4, '0');
  return `APP-${year}-${padded}`;
}

export function renderEmailTemplate(template, vars = {}) {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = vars[key];
    return val !== undefined && val !== null && String(val).trim() !== '' ? String(val) : '—';
  });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineMarkdown(text) {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong style="color:#0f172a;font-weight:700;">$1</strong>');
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str || ''));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function parseSalaryMillions(text) {
  const s = String(text || '').toLowerCase().replace(/\./g, '').replace(/,/g, '');
  const nums = s.match(/\d+/g);
  if (!nums || !nums.length) return null;
  const maxVal = Math.max(...nums.map(n => Number(n)).filter(Number.isFinite));
  if (!Number.isFinite(maxVal) || maxVal <= 0) return null;
  return maxVal >= 1000000 ? maxVal / 1000000 : maxVal;
}

export function evaluateSalaryBudget(expectedSalaryText, jobSalaryRangeText = '', department = '') {
  const expectedM = parseSalaryMillions(expectedSalaryText);
  if (expectedM === null) return { overBudget: 0, budgetMax: null };
  let budgetMax = parseSalaryMillions(jobSalaryRangeText);
  if (budgetMax === null) {
    const d = String(department || '').toLowerCase();
    if (d.includes('marketing')) budgetMax = 25;
    else if (d.includes('nội dung') || d.includes('sản xuất')) budgetMax = 18;
    else if (d.includes('hcns') || d.includes('nhân sự')) budgetMax = 16;
    else budgetMax = 25;
  }
  return { overBudget: expectedM > budgetMax * 1.2 ? 1 : 0, budgetMax };
}

function formatOfferSalary(val) {
  const raw = String(val || '').trim();
  if (!raw) return 'Theo thỏa thuận khi phỏng vấn (Lương Gross)';
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (n > 0 && n < 200) return `${n}.000.000 VNĐ/tháng (Gross)`;
    if (n >= 1000000) return `${n.toLocaleString('vi-VN')} VNĐ/tháng (Gross)`;
  }
  return raw;
}

export function buildOfferLetterHtml({ candidate, companyName, senderName, replyToEmail }) {
  const appCode = candidate?.application_code || generateApplicationCode(candidate?.id || 0);
  const today = new Date();
  const dateStr = `ngày ${String(today.getDate()).padStart(2, '0')} tháng ${String(today.getMonth() + 1).padStart(2, '0')} năm ${today.getFullYear()}`;
  const startDate = candidate?.offer_start_date || 'Theo thỏa thuận cùng Phòng HCNS';
  const salary = formatOfferSalary(candidate?.offer_salary || candidate?.expected_salary);
  const probation = candidate?.offer_probation || 'Tối đa 60 ngày (áp dụng theo Điều 25 BLLĐ 2019 — chỉ thử việc 01 lần)';
  const probationSalary = candidate?.offer_probation_salary || 'Ít nhất bằng 85% mức lương chính thức (theo Điều 26 BLLĐ 2019)';
  const deadline = candidate?.offer_deadline || 'Trong vòng 03 ngày làm việc kể từ ngày nhận thư';
  const workLocation = candidate?.interview_location || 'Văn phòng NetViet Media — TP. Hồ Chí Minh';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8"/>
  <title>Thư Mời Nhận Việc (Offer Letter) — ${escapeHtml(candidate?.name || 'Ứng viên')}</title>
  <style>
    body { margin:0; padding:24px; background:#f8fafc; font-family:'Segoe UI',Roboto,Arial,sans-serif; color:#1e293b; font-size:14px; line-height:1.65; }
    .sheet { max-width:780px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:36px 44px; box-shadow:0 4px 20px rgba(15,23,42,0.06); }
    .header { display:flex; justify-content:space-between; align-items:center; border-bottom:3px solid #EE4D2D; padding-bottom:16px; margin-bottom:20px; }
    .logo { height:48px; border-radius:8px; }
    .company-meta { text-align:right; font-size:12px; color:#475569; }
    .title { text-align:center; margin:20px 0; }
    .title h1 { margin:0; font-size:22px; color:#EE4D2D; letter-spacing:0.03em; }
    .title .sub { font-size:13px; color:#64748b; font-weight:600; margin-top:4px; }
    .section { margin:18px 0; }
    .section h2 { font-size:15px; color:#0f172a; border-left:4px solid #EE4D2D; padding-left:10px; margin:0 0 10px; }
    .info-table { width:100%; border-collapse:collapse; margin-top:6px; }
    .info-table td { padding:7px 10px; border-bottom:1px solid #f1f5f9; vertical-align:top; }
    .info-table td:first-child { width:34%; font-weight:700; color:#334155; }
    .legal-box { margin:16px 0; padding:12px 14px; border-radius:8px; background:#f8fafc; border:1px solid #cbd5e1; font-size:12.5px; color:#334155; }
    .sign-grid { display:flex; justify-content:space-between; gap:24px; margin-top:30px; padding-top:18px; border-top:1px dashed #cbd5e1; }
    .sign-box { width:46%; text-align:center; }
    .sign-space { height:64px; }
    @media print { body { background:#fff; padding:0; } .sheet { border:none; box-shadow:none; padding:12mm; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <img class="logo" src="${NETVIET_LOGO_URL}" alt="NetViet HR Pro"/>
      <div class="company-meta">
        <div style="font-weight:700;font-size:14px;color:#0f172a;">${escapeHtml(companyName || 'NetViet Marketing Pro')}</div>
        <div>Phòng Hành chính Nhân sự (HCNS)</div>
        <div>Mã hồ sơ: <strong>${escapeHtml(appCode)}</strong></div>
      </div>
    </div>

    <div style="text-align:right;font-style:italic;color:#64748b;font-size:13px;">TP. Hồ Chí Minh, ${dateStr}</div>

    <div class="title">
      <h1>THƯ MỜI NHẬN VIỆC</h1>
      <div class="sub">(JOB OFFER LETTER — Căn cứ Bộ luật Lao động số 45/2019/QH14)</div>
    </div>

    <p><strong>Kính gửi Anh/Chị:</strong> <strong>${escapeHtml(candidate?.name || 'Ứng viên')}</strong><br/>
    <strong>Email:</strong> ${escapeHtml(candidate?.email || '—')} &nbsp;|&nbsp; <strong>Số điện thoại:</strong> ${escapeHtml(candidate?.phone || '—')}</p>

    <p>Thay mặt Ban Giám đốc và Phòng Hành chính Nhân sự <strong>${escapeHtml(companyName || 'NetViet Marketing Pro')}</strong>, chúng tôi xin chúc mừng Anh/Chị đã xuất sắc vượt qua các vòng phỏng vấn và trân trọng gửi lời mời Anh/Chị chính thức gia nhập đội ngũ của chúng tôi với các điều kiện dự kiến sau:</p>

    <div class="section">
      <h2>1. Thông tin công việc</h2>
      <table class="info-table">
        <tr><td>Vị trí / Chức danh</td><td><strong>${escapeHtml(candidate?.position || '—')}</strong></td></tr>
        <tr><td>Phòng ban trực thuộc</td><td><strong>${escapeHtml(candidate?.department || '—')}</strong></td></tr>
        <tr><td>Địa điểm làm việc</td><td>${escapeHtml(workLocation)}</td></tr>
      </table>
    </div>

    <div class="section">
      <h2>2. Thời gian làm việc &amp; Ngày nhận việc</h2>
      <table class="info-table">
        <tr><td>Ngày dự kiến nhận việc</td><td><strong>${escapeHtml(startDate)}</strong></td></tr>
        <tr><td>Giờ làm việc tiêu chuẩn</td><td>Thứ 2 – Thứ 6 (Sáng: 08:30 – 12:00, Chiều: 13:30 – 17:30; không quá 48 giờ/tuần theo Điều 105 BLLĐ 2019).</td></tr>
      </table>
    </div>

    <div class="section">
      <h2>3. Chế độ Thử việc, Lương thưởng &amp; Bảo hiểm (Điều 24–27 BLLĐ 2019)</h2>
      <table class="info-table">
        <tr><td>Mức lương chính thức</td><td><strong>${escapeHtml(salary)}</strong></td></tr>
        <tr><td>Thời gian thử việc (Điều 25)</td><td><strong>${escapeHtml(probation)}</strong></td></tr>
        <tr><td>Lương thử việc (Điều 26)</td><td><strong>${escapeHtml(probationSalary)}</strong></td></tr>
        <tr><td>Kết thúc thử việc (Điều 27)</td><td>Công ty thông báo kết quả thử việc trước khi hết hạn. Trong thời gian thử việc, mỗi bên có quyền hủy bỏ thỏa thuận thử việc mà không cần báo trước và không phải bồi thường.</td></tr>
        <tr><td>BHXH &amp; Phúc lợi</td><td>Ký Hợp đồng lao động chính thức và tham gia đầy đủ BHXH, BHYT, BHTN theo quy định ngay khi đạt thử việc; hưởng thưởng KPI, lương tháng 13, 12 ngày phép năm.</td></tr>
      </table>
    </div>

    <div class="section">
      <h2>4. Hồ sơ cần chuẩn bị vào ngày nhận việc</h2>
      <ul style="margin:6px 0 0 18px;padding:0;">
        <li>Căn cước công dân (bản sao công chứng) &amp; Thông tin tài khoản ngân hàng nhận lương.</li>
        <li>Sơ yếu lý lịch có xác nhận địa phương (trong vòng 06 tháng) &amp; Giấy khám sức khỏe.</li>
        <li>Bằng cấp / chứng chỉ liên quan (bản sao) và 02 ảnh thẻ 3x4.</li>
      </ul>
    </div>

    <div class="section">
      <h2>5. Thời hạn xác nhận &amp; Giá trị pháp lý</h2>
      <p>Anh/Chị vui lòng phản hồi xác nhận đồng ý nhận việc (qua Email hoặc ký tên bên dưới) <strong>trước ${escapeHtml(deadline)}</strong>. Mọi thắc mắc xin liên hệ <strong>${escapeHtml(senderName || 'Phòng HCNS')}</strong>${replyToEmail ? ` (${escapeHtml(replyToEmail)})` : ''}.</p>
      <div class="legal-box">
        <strong>Lưu ý pháp lý &amp; Bảo mật:</strong> Thư mời nhận việc này là thỏa thuận tiền hợp đồng, <em>chưa thay thế Hợp đồng thử việc / Hợp đồng lao động</em> theo Điều 14 &amp; Điều 24 Bộ luật Lao động 2019 (hai bên sẽ ký kết Hợp đồng chính thức vào ngày nhận việc). Thông tin về mức lương và đãi ngộ trong thư này cần được bảo mật tuyệt đối.
      </div>
    </div>

    <div class="sign-grid">
      <div class="sign-box">
        <strong>ĐẠI DIỆN DOANH NGHIỆP</strong>
        <div style="font-size:12px;color:#64748b;">(Ký, ghi rõ họ tên &amp; đóng dấu)</div>
        <div class="sign-space"></div>
        <strong>${escapeHtml(senderName || 'Phòng HCNS — NetViet Marketing Pro')}</strong>
      </div>
      <div class="sign-box">
        <strong>XÁC NHẬN CỦA ỨNG VIÊN</strong>
        <div style="font-size:12px;color:#64748b;">(Ký và ghi rõ họ tên)</div>
        <div class="sign-space"></div>
        <strong>${escapeHtml(candidate?.name || 'Ứng viên')}</strong>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function buildOfferLetterAttachment({ candidate, companyName, senderName, replyToEmail }) {
  const appCode = candidate?.application_code || generateApplicationCode(candidate?.id || 0);
  const pdfBytes = buildOfferLetterPdfBytes({ candidate, companyName, senderName, replyToEmail });
  return {
    filename: `Thu-Moi-Nhan-Viec-${appCode}.pdf`,
    mimeType: 'application/pdf',
    content_base64: bytesToBase64(pdfBytes),
  };
}

export async function buildOfferLetterAttachmentAsync({ candidate, companyName, senderName, replyToEmail, fetchImpl = fetch }) {
  const appCode = candidate?.application_code || generateApplicationCode(candidate?.id || 0);
  const pdfBytes = await buildOfferLetterPdfBytesAsync({ candidate, companyName, senderName, replyToEmail, fetchImpl });
  return {
    filename: `Thu-Moi-Nhan-Viec-${appCode}.pdf`,
    mimeType: 'application/pdf',
    content_base64: bytesToBase64(pdfBytes),
  };
}

export function buildHtmlEmail({ subject, textBody, companyName, applicationCode }) {
  const paragraphs = String(textBody || '')
    .split(/\n{2,}/)
    .map(block => {
      const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
      const isBulletBox = lines.length > 0 && lines.every(l => l.startsWith('•') || l.startsWith('- '));
      if (isBulletBox) {
        const items = lines
          .map(l => `<div style="padding:5px 0;font-size:14.5px;color:#1e293b;">${formatInlineMarkdown(l)}</div>`)
          .join('');
        return `<div style="margin:0 0 16px;padding:14px 18px;background:#FFF7F5;border-left:4px solid #EE4D2D;border-radius:8px;">${items}</div>`;
      }
      return `<p style="margin:0 0 14px;line-height:1.68;color:#1e293b;font-size:15px;">${lines.map(formatInlineMarkdown).join('<br/>')}</p>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="vi">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="background:#EE4D2D;padding:20px 28px;color:#ffffff;">
      <table role="presentation" style="width:100%;border-collapse:collapse;">
        <tr>
          <td style="width:118px;vertical-align:middle;">
            <img src="${NETVIET_LOGO_URL}" alt="NetViet HR Pro" style="height:40px;width:auto;display:block;background:#ffffff;padding:4px 8px;border-radius:8px;"/>
          </td>
          <td style="vertical-align:middle;padding-left:14px;">
            <div style="font-size:17px;font-weight:700;letter-spacing:-0.01em;color:#ffffff;">${escapeHtml(companyName || 'NetViet Marketing Pro')}</div>
            <div style="font-size:12px;opacity:0.92;margin-top:2px;color:#ffffff;">Hệ thống Tuyển dụng &amp; Quản trị Nhân sự</div>
          </td>
        </tr>
      </table>
    </div>
    <div style="padding:28px;">
      ${applicationCode ? `<div style="display:inline-block;padding:5px 12px;border-radius:999px;background:#FFF3F0;color:#EE4D2D;font-size:12px;font-weight:700;margin-bottom:16px;">Mã hồ sơ: ${escapeHtml(applicationCode)}</div>` : ''}
      ${paragraphs}
    </div>
    <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
      Email này được gửi tự động từ hệ thống Tuyển dụng <strong>${escapeHtml(companyName || 'NetViet Marketing Pro')}</strong>.
    </div>
  </div>
</body>
</html>`;
}

export async function signWebhookPayload(secret, payloadText) {
  if (!secret) return '';
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payloadText));
  return Array.from(new Uint8Array(sigBuf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function getAutomationSettings(env) {
  await ensureRecruitmentSchema(env);
  const row = await env.DB.prepare('SELECT * FROM recruitment_automation_settings WHERE id = 1').first();
  return { ...DEFAULT_SETTINGS, ...(row || {}) };
}

async function getCompanyName(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'company_name'").first();
    if (row?.value) return String(row.value).trim();
  } catch (_) {}
  return 'NetViet Marketing Pro';
}

export function mapStageToEventType(stage) {
  if (stage === 'interview1' || stage === 'interview2') return 'candidate.interview';
  if (stage === 'offer') return 'candidate.offer';
  if (stage === 'rejected') return 'candidate.rejected';
  return null;
}

export async function previewStageEmail(env, candidate, targetStage) {
  await ensureRecruitmentSchema(env);
  const settings = await getAutomationSettings(env);
  const companyName = await getCompanyName(env);
  const eventType = mapStageToEventType(targetStage) || 'candidate.applied';
  const appCode = candidate?.application_code || generateApplicationCode(candidate?.id || 0);
  const vars = {
    name: candidate?.name || 'Ứng viên',
    email: candidate?.email || '',
    phone: candidate?.phone || '',
    position: candidate?.position || 'Vị trí ứng tuyển',
    department: candidate?.department || 'NetViet',
    application_code: appCode,
    company_name: companyName,
    sender_name: settings.sender_name || `Phòng HCNS — ${companyName}`,
    stage_label: STAGE_LABELS[targetStage || candidate?.stage] || 'Mới tiếp nhận',
    interview_at: candidate?.interview_at || 'Sẽ thông báo cụ thể qua điện thoại/email',
    interview_location: candidate?.interview_location || (candidate?.interview_mode === 'offline' ? 'Văn phòng NetViet Media' : 'Google Meet (link sẽ đính kèm trong lịch mời)'),
    offer_start_date: candidate?.offer_start_date || 'Theo thỏa thuận cùng Phòng HCNS',
    offer_salary: candidate?.offer_salary || candidate?.leader_proposed_salary || candidate?.expected_salary || 'Theo thỏa thuận khi phỏng vấn',
    offer_probation: candidate?.offer_probation || '02 tháng (85% lương chính thức)',
    offer_deadline: candidate?.offer_deadline || 'Trong vòng 03 ngày làm việc kể từ ngày nhận thư',
  };
  let subjectTpl = settings.subject_applied || DEFAULT_SETTINGS.subject_applied;
  let bodyTpl = settings.body_applied || DEFAULT_SETTINGS.body_applied;
  if (eventType === 'candidate.interview') {
    subjectTpl = settings.subject_interview || DEFAULT_SETTINGS.subject_interview;
    bodyTpl = DEFAULT_SETTINGS.body_interview;
  } else if (eventType === 'candidate.offer') {
    subjectTpl = settings.subject_offer || DEFAULT_SETTINGS.subject_offer;
    bodyTpl = DEFAULT_SETTINGS.body_offer;
  } else if (eventType === 'candidate.rejected') {
    subjectTpl = settings.subject_rejected || DEFAULT_SETTINGS.subject_rejected;
    bodyTpl = settings.body_rejected || DEFAULT_SETTINGS.body_rejected;
  }
  bodyTpl = String(bodyTpl || '').split('\n').filter(line => !/\{\{\s*notes\s*\}\}/i.test(line)).join('\n');
  const subject = renderEmailTemplate(subjectTpl, vars);
  const renderedMd = renderEmailTemplate(bodyTpl, vars);
  const text = renderedMd.replace(/\*\*/g, '');
  const html = buildHtmlEmail({ subject, textBody: renderedMd, companyName, applicationCode: appCode });
  return {
    event_type: eventType,
    to: candidate?.email || '',
    subject,
    text,
    html,
    has_offer_attachment: eventType === 'candidate.offer',
  };
}

export async function dispatchRecruitmentEvent(env, {
  eventType,
  candidate,
  jobOpening = null,
  actor = null,
  forceSend = false,
  delayHoursOverride = null,
  extraPayload = null,
  fetchImpl = fetch,
}) {
  await ensureRecruitmentSchema(env);
  const settings = await getAutomationSettings(env);
  const companyName = await getCompanyName(env);
  const recipientEmail = String(candidate?.email || '').trim();
  const appCode = candidate?.application_code || (candidate?.id ? generateApplicationCode(candidate.id) : 'TEST-0001');

  // SECURITY: Never expose internal HCNS notes to candidate-facing emails
  const formattedInterviewAt = formatVnDateTime(candidate?.interview_at) || 'Sẽ thông báo cụ thể qua điện thoại/email';
  const modeRaw = String(candidate?.interview_mode || '').toLowerCase();
  const modeLabel = modeRaw === 'offline'
    ? 'Offline (Tại văn phòng)'
    : modeRaw === 'zoom'
      ? 'Online qua Zoom'
      : modeRaw === 'google_meet' || modeRaw === 'online'
        ? 'Online qua Google Meet'
        : '';
  const locRaw = String(candidate?.interview_location || '').trim();
  const interviewLocationDisplay = modeLabel
    ? (locRaw ? `${modeLabel} — ${locRaw}` : modeLabel)
    : (locRaw || 'Văn phòng NetViet Media (hoặc Google Meet — HCNS sẽ gửi link trước buổi phỏng vấn)');

  const vars = {
    name: candidate?.name || 'Ứng viên',
    email: recipientEmail,
    phone: candidate?.phone || '',
    position: candidate?.position || jobOpening?.title || 'Vị trí ứng tuyển',
    department: candidate?.department || jobOpening?.department || 'NetViet',
    application_code: appCode,
    company_name: companyName,
    sender_name: settings.sender_name || `Phòng HCNS — ${companyName}`,
    stage_label: STAGE_LABELS[candidate?.stage] || candidate?.stage || 'Mới tiếp nhận',
    interview_at: formattedInterviewAt,
    interview_location: interviewLocationDisplay,
    offer_start_date: formatVnDateTime(candidate?.offer_start_date) || 'Theo thỏa thuận cùng Phòng HCNS',
    offer_salary: formatOfferSalaryText(candidate?.offer_salary || candidate?.expected_salary),
    offer_probation: candidate?.offer_probation || 'Tối đa 60 ngày (85% lương chính thức — Điều 25–26 BLLĐ 2019)',
    offer_deadline: formatVnDateTime(candidate?.offer_deadline) || 'Trong vòng 03 ngày làm việc kể từ ngày nhận thư',
  };

  let subjectTpl = settings.subject_applied || DEFAULT_SETTINGS.subject_applied;
  let bodyTpl = settings.body_applied || DEFAULT_SETTINGS.body_applied;
  if (eventType === 'candidate.interview') {
    subjectTpl = settings.subject_interview || DEFAULT_SETTINGS.subject_interview;
    bodyTpl = DEFAULT_SETTINGS.body_interview;
  } else if (eventType === 'candidate.offer') {
    subjectTpl = settings.subject_offer || DEFAULT_SETTINGS.subject_offer;
    bodyTpl = DEFAULT_SETTINGS.body_offer;
  } else if (eventType === 'candidate.rejected') {
    subjectTpl = settings.subject_rejected || DEFAULT_SETTINGS.subject_rejected;
    bodyTpl = settings.body_rejected || DEFAULT_SETTINGS.body_rejected;
  }

  // Strip any legacy {{notes}} lines if an older DB template still contains it
  bodyTpl = String(bodyTpl || '')
    .split('\n')
    .filter(line => !/\{\{\s*notes\s*\}\}/i.test(line))
    .join('\n');

  const subject = renderEmailTemplate(subjectTpl, vars);
  const textBody = renderEmailTemplate(bodyTpl, vars).replace(/\*\*/g, '');
  const htmlBody = buildHtmlEmail({ subject, textBody: renderEmailTemplate(bodyTpl, vars), companyName, applicationCode: appCode });
  const attachments = eventType === 'candidate.offer'
    ? [await buildOfferLetterAttachmentAsync({ candidate: { ...candidate, application_code: appCode }, companyName, senderName: vars.sender_name, replyToEmail: settings.reply_to_email || '', fetchImpl })]
    : [];

  // Check if auto-send is disabled
  const isApplied = eventType === 'candidate.applied';
  const enabledByRule = forceSend
    ? true
    : (isApplied ? Boolean(settings.auto_reply_enabled) : Boolean(settings.auto_stage_email_enabled));

  let status = 'skipped';
  let httpStatus = 0;
  let responsePreview = '';
  let errorMessage = '';

  if (!recipientEmail) {
    errorMessage = 'Ứng viên chưa cung cấp địa chỉ email';
  } else if (!enabledByRule || settings.provider === 'disabled') {
    errorMessage = 'Tự động gửi Gmail đang tắt trong cấu hình';
  } else if ((settings.provider === 'n8n_webhook' || settings.provider === 'apps_script_gmail') && !String(settings.webhook_url || '').trim()) {
    errorMessage = `Chưa cấu hình URL cho ${settings.provider === 'n8n_webhook' ? 'n8n Webhook' : 'Google Apps Script Gmail'}`;
  } else if (settings.provider === 'resend' && !String(settings.resend_api_key || '').trim()) {
    errorMessage = 'Chưa cấu hình Resend API Key';
  } else {
    try {
      if (settings.provider === 'n8n_webhook' || settings.provider === 'apps_script_gmail') {
        const v2EventMap = {
          'candidate.applied': 'candidate.applied',
          'candidate.interview': 'interview.scheduled',
          'candidate.offer': 'offer.sent',
          'candidate.rejected': 'candidate.rejected',
        };
        const logRefId = `LOG-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;
        const effectiveDelayHours = Number.isFinite(Number(delayHoursOverride))
          ? Math.max(0, Number(delayHoursOverride))
          : (eventType === 'candidate.rejected' ? 12 : 0);
        const payloadObj = {
          log_id: logRefId,
          event: eventType,
          event_type: v2EventMap[eventType] || eventType,
          delay_hours: effectiveDelayHours,
          timestamp: new Date().toISOString(),
          ...(extraPayload && typeof extraPayload === 'object' ? extraPayload : {}),
          company: { name: companyName },
          candidate: {
            id: candidate?.id || null,
            application_code: appCode,
            name: candidate?.name || '',
            full_name: candidate?.name || '',
            email: recipientEmail,
            phone: candidate?.phone || '',
            position: vars.position,
            department: vars.department,
            stage: candidate?.stage || 'received',
            source: candidate?.source || 'Trang tuyển dụng NetViet',
            cv_url: candidate?.cv_url || '',
            expected_salary: candidate?.expected_salary || '',
            experience_years: candidate?.experience_years || '',
            interview_at: candidate?.interview_at || '',
            interview_location: candidate?.interview_location || '',
            offer_start_date: candidate?.offer_start_date || '',
            offer_salary: candidate?.offer_salary || '',
            offer_probation: candidate?.offer_probation || '',
            offer_deadline: candidate?.offer_deadline || '',
          },
          email: {
            to: recipientEmail,
            subject,
            text: textBody,
            html: htmlBody,
            sender_name: vars.sender_name,
            reply_to: settings.reply_to_email || '',
            attachments,
          },
          email_payload: {
            to: recipientEmail,
            from_name: vars.sender_name,
            reply_to: settings.reply_to_email || '',
            subject,
            html_body: htmlBody,
            attachments,
          },
          interview: {
            start_time: candidate?.interview_at || '',
            duration_minutes: 45,
            mode: candidate?.interview_mode || 'online',
            location_or_link: candidate?.interview_location || '',
            interviewer_ids: candidate?.interviewer_ids || '',
          },
        };
        const payloadText = JSON.stringify(payloadObj);
        const signature = await signWebhookPayload(settings.webhook_secret || '', payloadText);
        const headers = {
          'Content-Type': 'application/json',
          'X-NetViet-Event': eventType,
        };
        if (signature) headers['X-NetViet-Signature'] = `sha256=${signature}`;

        const res = await fetchImpl(settings.webhook_url.trim(), {
          method: 'POST',
          headers,
          body: payloadText,
        });
        httpStatus = res.status;
        const rawText = await res.text().catch(() => '');
        responsePreview = rawText.slice(0, 300);
        if (res.ok) {
          status = 'sent';
        } else {
          status = 'failed';
          errorMessage = `Webhook trả lỗi HTTP ${res.status}`;
        }
      } else if (settings.provider === 'resend') {
        const fromAddress = settings.sender_email
          ? `${vars.sender_name} <${settings.sender_email}>`
          : `${vars.sender_name} <onboarding@resend.dev>`;
        const res = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settings.resend_api_key.trim()}`,
          },
          body: JSON.stringify({
            from: fromAddress,
            to: [recipientEmail],
            reply_to: settings.reply_to_email || undefined,
            subject,
            text: textBody,
            html: htmlBody,
          }),
        });
        httpStatus = res.status;
        const rawText = await res.text().catch(() => '');
        responsePreview = rawText.slice(0, 300);
        if (res.ok) {
          status = 'sent';
        } else {
          status = 'failed';
          errorMessage = `Resend API trả lỗi HTTP ${res.status}`;
        }
      }
    } catch (err) {
      status = 'failed';
      errorMessage = String(err?.message || err || 'Lỗi kết nối khi gửi email');
    }
  }

  // Persist delivery log
  try {
    await env.DB.prepare(`
      INSERT INTO recruitment_delivery_logs (
        candidate_id, application_code, event_type, provider, recipient_email,
        subject, status, http_status, response_preview, error_message, triggered_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      candidate?.id || null,
      appCode,
      eventType,
      settings.provider || 'n8n_webhook',
      recipientEmail,
      subject,
      status,
      httpStatus,
      responsePreview,
      errorMessage,
      actor?.id || null
    ).run();

    if (candidate?.id) {
      await env.DB.prepare('UPDATE candidates SET email_status = ? WHERE id = ?')
        .bind(status, candidate.id)
        .run();
    }
  } catch (_) {}

  // Record in Enterprise Audit Log if available
  try {
    await recordAuditEvent(env, {
      actor_id: actor?.id || null,
      actor_name: actor?.full_name || 'Recruitment Automation',
      actor_role: actor?.role || 'system',
      action: `recruitment.email.${status}`,
      module: 'recruitment',
      entity_type: 'candidate',
      entity_id: candidate?.id ? String(candidate.id) : appCode,
      summary: `${status === 'sent' ? 'Đã gửi' : status === 'failed' ? 'Lỗi gửi' : 'Bỏ qua'} Gmail (${eventType}) tới ${recipientEmail || '—'} [${appCode}]`,
      metadata: { eventType, provider: settings.provider, httpStatus, errorMessage },
    });
  } catch (_) {}

  return {
    ok: status === 'sent',
    status,
    http_status: httpStatus,
    provider: settings.provider,
    recipient_email: recipientEmail,
    subject,
    response_preview: responsePreview,
    error: errorMessage,
  };
}

function normalizeRealApiKey(raw) {
  const k = String(raw || '').trim();
  if (!k) return '';
  if (/^(YOUR_|REPLACE_|CHANGE_|EXAMPLE|PLACEHOLDER|DUMMY|TEST_KEY)/i.test(k)) return '';
  return k;
}

/**
 * Scores a candidate against the target job opening using Google Gemini API
 * (supports both AI Studio `AIza...` and Vertex AI Express `AQ....` keys)
 * with automatic fallback to Cloudflare Workers AI (`env.AI`) when Gemini is unconfigured or unavailable.
 */
export async function scoreCandidateWithGemini(env, candidate, jobOpening = null, fetchImpl = fetch) {
  await ensureRecruitmentSchema(env);
  if (!candidate || !candidate.id) {
    return { ok: false, ai_score_status: 'error', ai_score_error: 'Không tìm thấy hồ sơ ứng viên', error: 'Không tìm thấy hồ sơ ứng viên' };
  }

  const settings = await getAutomationSettings(env);
  const apiKey = normalizeRealApiKey(settings.gemini_api_key)
    || normalizeRealApiKey(env?.GEMINI_API_KEY)
    || normalizeRealApiKey(env?.GOOGLE_API_KEY);
  const persistError = async (msg) => {
    const cleanMsg = String(msg || 'Lỗi không xác định khi gọi AI').slice(0, 400);
    try {
      await env.DB.prepare(
        "UPDATE candidates SET ai_score_status = 'error', ai_score_error = ?, ai_scored_at = datetime('now','localtime') WHERE id = ?"
      ).bind(cleanMsg, candidate.id).run();
    } catch (_) {}
    return { ok: false, ai_score_status: 'error', ai_score_error: cleanMsg, error: cleanMsg };
  };

  let job = jobOpening;
  if (!job && candidate.job_opening_id) {
    job = await env.DB.prepare('SELECT * FROM job_openings WHERE id = ?').bind(candidate.job_opening_id).first().catch(() => null);
  }
  if (!job && candidate.position) {
    job = await env.DB.prepare('SELECT * FROM job_openings WHERE lower(title) = lower(?) LIMIT 1').bind(candidate.position).first().catch(() => null);
  }

  const { results: openJobs = [] } = await env.DB.prepare(
    "SELECT title, department, salary_range FROM job_openings WHERE status = 'open' ORDER BY id DESC LIMIT 12"
  ).all().catch(() => ({ results: [] }));

  const prompt = [
    'Bạn là chuyên gia Tuyển dụng (HR Tech ATS) của NetViet Marketing Pro.',
    'Hãy chấm điểm độ phù hợp (0-100) của ứng viên dưới đây với vị trí ứng tuyển và trả về ĐÚNG 1 JSON object hợp lệ (không bọc markdown):',
    '{"fit_score": 0-100, "recommendation": "Phỏng vấn ngay" | "Cân nhắc" | "Chưa phù hợp", "summary": "Tóm tắt ngắn gọn 2 câu tiếng Việt về điểm mạnh và điểm cần làm rõ", "skills": ["kỹ năng 1", "kỹ năng 2"], "alt_position_suggested": "Tên vị trí khác phù hợp hơn nếu điểm < 70, nếu không để rỗng", "education_status": "student" | "fresh_grad" | "graduated" | "unknown", "hands_on_months": 0, "has_relevant_experience": true}',
    'Lưu ý: education_status = "student" nếu ứng viên đang là sinh viên ĐH/CĐ chưa tốt nghiệp; hands_on_months = số tháng kinh nghiệm thực chiến ĐÚNG chuyên môn vị trí ứng tuyển (0 nếu chưa có); has_relevant_experience = false nếu chưa từng làm thực tế vai trò này.',
    '',
    '--- HỒ SƠ ỨNG VIÊN ---',
    `Họ tên: ${candidate.name || ''}`,
    `Vị trí ứng tuyển: ${candidate.position || ''}`,
    `Phòng ban: ${candidate.department || ''}`,
    `Kinh nghiệm: ${candidate.experience_years || 'Chưa khai báo'}`,
    `Mức lương kỳ vọng: ${candidate.expected_salary || 'Thỏa thuận'}`,
    `Tệp CV / Link CV: ${candidate.cv_original_filename || candidate.cv_url || 'Chưa đính kèm CV'}`,
    `Ghi chú / Giới thiệu: ${candidate.notes || 'Không có'}`,
    '',
    '--- MÔ TẢ VỊ TRÍ ĐANG TUYỂN ---',
    `Vị trí: ${job?.title || candidate.position || 'Chưa rõ'}`,
    `Ngân sách lương: ${job?.salary_range || 'Thỏa thuận'}`,
    `Mô tả: ${String(job?.description || '').slice(0, 800)}`,
    `Yêu cầu: ${String(job?.requirements || '').slice(0, 800)}`,
    openJobs.length ? `Các vị trí khác đang mở: ${openJobs.map(j => `${j.title} (${j.salary_range})`).join('; ')}` : '',
  ].filter(Boolean).join('\n');

  let lastError = '';
  let parsed = null;
  let usedModel = '';

  // 1. Primary: Google Gemini (supports both AI Studio AIza... and Vertex Express AQ.... keys)
  if (apiKey) {
    const isVertexExpress = apiKey.startsWith('AQ.');
    const candidateModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];
    for (const model of candidateModels) {
      try {
        const url = isVertexExpress
          ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`
          : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 512,
              responseMimeType: 'application/json',
            },
          }),
          signal: AbortSignal.timeout(15000),
        });

        const rawText = await res.text();
        if (!res.ok) {
          let apiMsg = rawText.slice(0, 220);
          try {
            const errJson = JSON.parse(rawText);
            apiMsg = errJson?.error?.message || apiMsg;
          } catch (_) {}
          lastError = `Gemini HTTP ${res.status} (${model}): ${apiMsg}`;
          if (res.status === 400 || res.status === 401 || res.status === 403) break;
          continue;
        }

        const data = JSON.parse(rawText);
        const textOut = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || '';
        if (!textOut) {
          lastError = `Gemini (${model}) trả về nội dung rỗng`;
          continue;
        }
        const cleaned = textOut.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
        usedModel = model;
        break;
      } catch (err) {
        lastError = `Lỗi gọi Gemini (${model}): ${err?.name === 'TimeoutError' ? 'Quá thời gian chờ 15 giây' : (err?.message || String(err))}`;
      }
    }
  } else {
    lastError = 'Chưa cấu hình GEMINI_API_KEY hợp lệ (đang là giá trị mẫu hoặc để trống)';
  }

  // 2. Fallback: Unified AI Gateway (same Cloudflare Workers AI + provider chain as Director Insights)
  if (!parsed) {
    try {
      const gwRes = await chatCompletion(env, {
        systemPrompt: 'Bạn là chuyên gia Tuyển dụng (HR Tech ATS) của NetViet Marketing Pro. Chỉ trả về ĐÚNG 1 JSON object hợp lệ (không thêm chữ ngoài JSON).',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        maxTokens: 512,
      });
      if (gwRes && gwRes.provider && gwRes.provider !== 'heuristic' && gwRes.content) {
        const gwText = String(typeof gwRes.content === 'string' ? gwRes.content : JSON.stringify(gwRes.content)).trim();
        const cleaned = gwText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[0]);
          usedModel = `${gwRes.provider}/${gwRes.model || 'default'}`;
        } else {
          const scoreMatch = gwText.match(/(\d{1,3})\s*\/\s*100/) || gwText.match(/fit_score["']?\s*[:=]\s*(\d{1,3})/i);
          const inferredScore = scoreMatch ? Math.max(0, Math.min(100, Number(scoreMatch[1]))) : 72;
          parsed = {
            fit_score: inferredScore,
            recommendation: inferredScore >= 80 ? 'Phỏng vấn ngay' : inferredScore >= 60 ? 'Cân nhắc' : 'Chưa phù hợp',
            summary: gwText.replace(/\s+/g, ' ').slice(0, 260),
            skills: [],
            alt_position_suggested: '',
          };
          usedModel = `${gwRes.provider}/${gwRes.model || 'default'}`;
        }
      } else if (gwRes?.debugErrors?.length) {
        lastError = `${lastError ? lastError + ' | ' : ''}AI Gateway: ${gwRes.debugErrors.slice(-2).join('; ')}`;
      }
    } catch (gwErr) {
      lastError = `${lastError ? lastError + ' | ' : ''}AI Gateway: ${gwErr?.message || String(gwErr)}`;
    }
  }

  if (!parsed) {
    return persistError(lastError || 'Chưa cấu hình GEMINI_API_KEY hợp lệ — vui lòng nhập khóa Gemini API ở tab Tự động hóa Gmail & n8n');
  }

  const fitScore = Math.max(0, Math.min(100, Math.round(Number(parsed.fit_score ?? parsed.score ?? 0))));
  const recommendation = String(parsed.recommendation || (fitScore >= 80 ? 'Phỏng vấn ngay' : fitScore >= 60 ? 'Cân nhắc' : 'Chưa phù hợp')).trim().slice(0, 80);
  const summary = String(parsed.summary || '').trim().slice(0, 800);
  const skillsStr = Array.isArray(parsed.skills)
    ? parsed.skills.map(s => String(s || '').trim()).filter(Boolean).slice(0, 12).join(', ')
    : String(parsed.skills || '').trim().slice(0, 300);
  const altPos = String(parsed.alt_position_suggested || '').trim().slice(0, 160);
  const validEdu = ['student', 'fresh_grad', 'graduated', 'unknown'];
  const eduStatus = validEdu.includes(String(parsed.education_status || '').toLowerCase())
    ? String(parsed.education_status).toLowerCase()
    : (candidate.education_status || 'unknown');
  const handsOnMonths = parsed.hands_on_months !== undefined && parsed.hands_on_months !== null && Number.isFinite(Number(parsed.hands_on_months))
    ? Math.max(0, Math.round(Number(parsed.hands_on_months)))
    : (candidate.hands_on_months ?? null);
  const hasRelevantExp = parsed.has_relevant_experience !== undefined && parsed.has_relevant_experience !== null
    ? (parsed.has_relevant_experience ? 1 : 0)
    : (candidate.has_relevant_experience ?? null);
  const budgetEval = evaluateSalaryBudget(candidate.expected_salary || '', job?.salary_range || '', candidate.department || '');

  const updatedCandidate = {
    ...candidate,
    ai_fit_score: fitScore,
    ai_recommendation: recommendation,
    ai_summary: summary,
    ai_skills: skillsStr,
    alt_position_suggested: altPos,
    salary_over_budget: budgetEval.overBudget,
    education_status: eduStatus,
    hands_on_months: handsOnMonths,
    has_relevant_experience: hasRelevantExp,
  };

  let shortlistResult = {
    shortlist_status: candidate.shortlist_status === 'manual_override' ? 'manual_override' : 'needs_review',
    disqualification_reasons: [],
    should_auto_reject: false,
    reject_delay_hours: 24,
  };
  if (candidate.shortlist_status !== 'manual_override') {
    shortlistResult = evaluateCandidateShortlist(updatedCandidate, job, settings);
  }

  let rejectScheduledAt = '';
  let hardDeleted = false;
  let autoRejectEmailResult = null;
  const reasonsJson = JSON.stringify(shortlistResult.disqualification_reasons || []);

  if (shortlistResult.should_auto_reject) {
    const delayHrs = shortlistResult.reject_delay_hours;
    rejectScheduledAt = new Date(Date.now() + delayHrs * 3600_000).toISOString();
    await env.DB.prepare(`
      UPDATE candidates
      SET ai_fit_score = ?, ai_recommendation = ?, ai_summary = ?, ai_skills = ?,
          alt_position_suggested = ?, salary_over_budget = ?,
          education_status = ?, hands_on_months = ?, has_relevant_experience = ?,
          shortlist_status = ?, disqualification_reasons = ?, reject_scheduled_at = ?,
          ai_score_status = 'scored', ai_score_error = '', ai_scored_at = datetime('now','localtime')
      WHERE id = ?
    `).bind(
      fitScore, recommendation, summary, skillsStr, altPos, budgetEval.overBudget,
      eduStatus, handsOnMonths, hasRelevantExp,
      shortlistResult.shortlist_status, reasonsJson, rejectScheduledAt, candidate.id
    ).run();

    // Dispatch candidate.rejected to n8n Wait node with configured delay_hours + hard_delete_after_send
    if (candidate.email) {
      autoRejectEmailResult = await dispatchRecruitmentEvent(env, {
        eventType: 'candidate.rejected',
        candidate: { ...updatedCandidate, stage: 'rejected', shortlist_status: shortlistResult.shortlist_status },
        delayHoursOverride: delayHrs,
        extraPayload: {
          auto_screened: true,
          hard_delete_after_send: true,
          disqualification_reasons: shortlistResult.disqualification_reasons,
          reject_scheduled_at: rejectScheduledAt,
          callback_url_path: '/api/integrations/recruitment/auto-reject-complete',
        },
        fetchImpl,
      }).catch(() => null);
    }

    // If delay_hours === 0, hard-delete immediately after dispatching
    if (delayHrs === 0) {
      const delRes = await hardDeleteCandidate(env, candidate.id, { reason: 'auto_screen_immediate_reject' });
      hardDeleted = Boolean(delRes.deleted);
    }
  } else {
    await env.DB.prepare(`
      UPDATE candidates
      SET ai_fit_score = ?, ai_recommendation = ?, ai_summary = ?, ai_skills = ?,
          alt_position_suggested = ?, salary_over_budget = ?,
          education_status = ?, hands_on_months = ?, has_relevant_experience = ?,
          shortlist_status = ?, disqualification_reasons = ?, reject_scheduled_at = '',
          ai_score_status = 'scored', ai_score_error = '', ai_scored_at = datetime('now','localtime')
      WHERE id = ?
    `).bind(
      fitScore, recommendation, summary, skillsStr, altPos, budgetEval.overBudget,
      eduStatus, handsOnMonths, hasRelevantExp,
      shortlistResult.shortlist_status, reasonsJson, candidate.id
    ).run();
  }

  return {
    ok: true,
    ai_score_status: 'scored',
    ai_score_error: '',
    ai_fit_score: fitScore,
    ai_recommendation: recommendation,
    ai_summary: summary,
    ai_skills: skillsStr,
    alt_position_suggested: altPos,
    salary_over_budget: budgetEval.overBudget,
    education_status: eduStatus,
    hands_on_months: handsOnMonths,
    has_relevant_experience: hasRelevantExp,
    shortlist_status: shortlistResult.shortlist_status,
    disqualification_reasons: shortlistResult.disqualification_reasons,
    reject_scheduled_at: rejectScheduledAt,
    hard_deleted: hardDeleted,
    auto_reject_email: autoRejectEmailResult,
    model: usedModel,
  };
}
