// ════════════════════════════════════════════════════════════════════════════
//  Recruitment Controller — Public Apply Portal + Internal ATS + Gmail/n8n
// ════════════════════════════════════════════════════════════════════════════
import { json } from '../lib/response.js';
import { isHcns, isBgd } from '../lib/roles.js';
import { deptNormKey } from '../services/departments.service.js';
import { recordAuditEvent } from '../services/audit-log.service.js';
import { processEscalationStep } from '../services/approval-automation.service.js';
import {
  ensureRecruitmentSchema,
  slugifyJobTitle,
  normalizeEmail,
  normalizePhone,
  clusterDuplicateCandidates,
  hardDeleteCandidate,
  purgeExpiredAutoRejectedCandidates,
  generateApplicationCode,
  generateInboundApiKey,
  buildCandidateReplyEmail,
  evaluateSalaryBudget,
  previewStageEmail,
  buildWelcomeOnboardEmail,
  getAutomationSettings,
  mapStageToEventType,
  dispatchRecruitmentEvent,
  scoreCandidateWithGemini,
} from '../services/recruitment-automation.service.js';
import { hashPassword } from '../services/auth.service.js';

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function isValidHttpUrl(str) {
  if (!str) return true;
  try {
    const u = new URL(str);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

export function canManageAllRecruitment(me) {
  if (!me) return false;
  return me.role === 'admin' || isHcns(me) || isBgd(me);
}

export function canAccessRecruitment(me) {
  if (!me) return false;
  return canManageAllRecruitment(me) || me.role === 'manager';
}

function sameDepartment(deptA, deptB) {
  const a = deptNormKey(deptA || '');
  const b = deptNormKey(deptB || '');
  return Boolean(a && b && a === b);
}

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

// ════════════════════════════════════════════════════════════════════════════
//  PUBLIC ROUTES (No Auth Token Required)
// ════════════════════════════════════════════════════════════════════════════
export async function handlePublicRecruitmentRoutes(request, env, path, ctx, { rateLimit, broadcastAppEvent, fetchImpl = fetch } = {}) {
  if (path === '/api/public/jobs' && request.method === 'GET') {
    await ensureRecruitmentSchema(env);
    const { results } = await env.DB.prepare(
      "SELECT id, slug, title, department, location, employment_type, salary_range, description, requirements, status, created_at FROM job_openings WHERE status = 'open' ORDER BY id DESC"
    ).all();

    let companyName = 'NetViet Marketing Pro';
    try {
      const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'company_name'").first();
      if (row?.value) companyName = String(row.value).trim();
    } catch (_) {}

    return json({
      company_name: companyName,
      jobs: results || [],
    });
  }

  if (path === '/api/public/apply' && request.method === 'POST') {
    await ensureRecruitmentSchema(env);

    // Rate-limit by IP to prevent bot floods (server.js rateLimit returns retryAfterSeconds or null)
    if (typeof rateLimit === 'function') {
      const retryAfter = rateLimit(request, 'public_apply', 10, 10 * 60 * 1000);
      if (retryAfter) {
        return json({ error: `Bạn đã gửi quá nhiều hồ sơ trong thời gian ngắn. Vui lòng thử lại sau ${retryAfter} giây.` }, 429);
      }
    }

    const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
    let b = {};
    let cvFile = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      b = {
        name: form.get('name'),
        email: form.get('email'),
        phone: form.get('phone'),
        job_opening_id: form.get('job_opening_id'),
        position: form.get('position'),
        department: form.get('department'),
        experience_years: form.get('experience_years'),
        expected_salary: form.get('expected_salary'),
        cv_url: form.get('cv_url'),
        notes: form.get('notes'),
        source: form.get('source'),
        website_hp: form.get('website_hp'),
      };
      const maybeFile = form.get('cv_file');
      if (maybeFile && typeof maybeFile.arrayBuffer === 'function' && maybeFile.size > 0) {
        cvFile = maybeFile;
      }
    } else {
      b = await request.json().catch(() => ({}));
    }

    // Honeypot anti-spam check
    if (String(b.website_hp || '').trim() !== '') {
      return json({ error: 'Yêu cầu không hợp lệ' }, 400);
    }

    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const phone = String(b.phone || '').trim();
    const cvUrl = String(b.cv_url || '').trim();
    const expectedSalary = String(b.expected_salary || '').trim();
    const experienceYears = String(b.experience_years || '').trim();
    const notes = String(b.notes || '').trim();

    if (!name || name.length < 2) return json({ error: 'Vui lòng nhập họ và tên đầy đủ' }, 400);
    if (!email || !isValidEmail(email)) return json({ error: 'Vui lòng nhập địa chỉ email hợp lệ để nhận phản hồi' }, 400);
    if (!phone || phone.replace(/\D/g, '').length < 9) return json({ error: 'Vui lòng nhập số điện thoại hợp lệ' }, 400);
    if (cvUrl && !isValidHttpUrl(cvUrl)) return json({ error: 'Link CV / Portfolio phải bắt đầu bằng http:// hoặc https://' }, 400);

    // Resolve Job Opening if provided
    let jobOpening = null;
    if (b.job_opening_id) {
      jobOpening = await env.DB.prepare("SELECT * FROM job_openings WHERE id = ? AND status = 'open'")
        .bind(Number(b.job_opening_id))
        .first();
    }
    const position = String(jobOpening?.title || b.position || '').trim();
    const department = String(jobOpening?.department || b.department || 'Marketing').trim();
    if (!position) return json({ error: 'Vui lòng chọn hoặc nhập vị trí ứng tuyển' }, 400);

    // Duplicate guard (same email + position within last 5 minutes)
    const recentDup = await env.DB.prepare(
      "SELECT id, application_code FROM candidates WHERE lower(email) = ? AND lower(position) = ? AND created_at >= datetime('now','localtime','-5 minutes') LIMIT 1"
    ).bind(email, position.toLowerCase()).first().catch(() => null);
    if (recentDup) {
      return json({
        ok: true,
        duplicate: true,
        id: recentDup.id,
        application_code: recentDup.application_code || generateApplicationCode(recentDup.id),
        message: 'Hồ sơ của bạn cho vị trí này vừa được tiếp nhận trước đó ít phút.',
      });
    }

    // Require CV file upload (or valid cv_url for API clients)
    if (!cvFile && !cvUrl) {
      return json({ error: 'Vui lòng tải lên tệp CV (PDF, DOC hoặc DOCX) để hoàn tất ứng tuyển' }, 400);
    }
    if (cvFile) {
      const fName = String(cvFile.name || 'CV.pdf').trim();
      const ext = fName.toLowerCase().split('.').pop();
      if (!['pdf', 'doc', 'docx'].includes(ext)) {
        return json({ error: 'File CV chỉ hỗ trợ định dạng PDF, DOC hoặc DOCX' }, 400);
      }
      if (cvFile.size > 10 * 1024 * 1024) {
        return json({ error: 'Dung lượng file CV không được vượt quá 10 MB' }, 400);
      }
    }

    const today = new Date().toISOString().slice(0, 10);
    const insertRes = await env.DB.prepare(`
      INSERT INTO candidates (
        user_id, name, position, department, apply_date, source, stage,
        notes, email, phone, cv_url, expected_salary, experience_years,
        job_opening_id, email_status
      ) VALUES (?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, ?, 'pending')
    `).bind(
      env.USER_ID || 1,
      name,
      position,
      department,
      today,
      String(b.source || 'Trang tuyển dụng NetViet').trim(),
      notes,
      email,
      phone,
      cvUrl,
      expectedSalary,
      experienceYears,
      jobOpening?.id || null
    ).run();

    const candidateId = insertRes.meta.last_row_id;
    const applicationCode = generateApplicationCode(candidateId);
    const budgetEval = evaluateSalaryBudget(expectedSalary, jobOpening?.salary_range || '', department);

    // Save application_code, normalized contact keys & budget evaluation
    await env.DB.prepare('UPDATE candidates SET application_code = ?, salary_over_budget = ?, email_normalized = ?, phone_normalized = ? WHERE id = ?')
      .bind(applicationCode, budgetEval.overBudget, normalizeEmail(email), normalizePhone(phone), candidateId)
      .run();

    // Upload CV file to R2 if available, otherwise persist directly in D1 (candidate_cv_files)
    let savedCvKey = '';
    let savedCvName = '';
    if (cvFile) {
      try {
        const bytes = await cvFile.arrayBuffer();
        const u8 = new Uint8Array(bytes);
        const fName = String(cvFile.name || 'CV.pdf').trim();
        const cType = cvFile.type || 'application/pdf';
        if (env.HR_DOCUMENTS) {
          savedCvKey = `candidates/${candidateId}/cv-${crypto.randomUUID()}`;
          await env.HR_DOCUMENTS.put(savedCvKey, bytes, {
            httpMetadata: { contentType: cType, cacheControl: 'private, no-store' },
            customMetadata: { candidate_id: String(candidateId), source: 'public-apply' },
          });
        } else {
          let bin = '';
          const CHUNK = 0x8000;
          for (let i = 0; i < u8.length; i += CHUNK) {
            bin += String.fromCharCode(...u8.subarray(i, i + CHUNK));
          }
          savedCvKey = `d1:candidate_cv:${candidateId}`;
          await env.DB.prepare(`
            INSERT OR REPLACE INTO candidate_cv_files (candidate_id, filename, content_type, byte_size, base64_data, created_at)
            VALUES (?, ?, ?, ?, ?, datetime('now','localtime'))
          `).bind(candidateId, fName, cType, u8.byteLength, btoa(bin)).run();
        }
        savedCvName = fName;
        await env.DB.prepare(
          'UPDATE candidates SET cv_storage_key=?, cv_original_filename=?, cv_content_type=?, cv_byte_size=? WHERE id=?'
        ).bind(savedCvKey, fName, cType, u8.byteLength, candidateId).run();
      } catch (cvErr) {
        console.warn('Public apply CV persist error:', cvErr?.message || cvErr);
      }
    }

    const candidateObj = {
      id: candidateId,
      application_code: applicationCode,
      name,
      email,
      phone,
      position,
      department,
      stage: 'received',
      source: String(b.source || 'Trang tuyển dụng NetViet').trim(),
      cv_url: cvUrl,
      cv_storage_key: savedCvKey,
      cv_original_filename: savedCvName,
      expected_salary: expectedSalary,
      experience_years: experienceYears,
      notes,
    };

    // Broadcast realtime update to HCNS / Admin viewing recruitment module
    if (typeof broadcastAppEvent === 'function') {
      const pushPromise = Promise.resolve(broadcastAppEvent(env, {
        type: 'recruitment:updated',
        candidate_id: candidateId,
        application_code: applicationCode,
        candidate_name: name,
        position,
      })).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(pushPromise);
    }

    // Dispatch Gmail / n8n automation
    const emailResult = await dispatchRecruitmentEvent(env, {
      eventType: 'candidate.applied',
      candidate: candidateObj,
      jobOpening,
      actor: null,
      fetchImpl,
    });

    // Auto-score candidate with Gemini AI in background (records exact error if key/API fails)
    const aiScorePromise = Promise.resolve(
      scoreCandidateWithGemini(env, candidateObj, jobOpening, fetchImpl)
    ).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(aiScorePromise);

    return json({
      ok: true,
      id: candidateId,
      application_code: applicationCode,
      email_status: emailResult.status,
      email_message: emailResult.ok
        ? `Hệ thống đã tự động gửi email xác nhận tới ${email}.`
        : `Hồ sơ ${applicationCode} đã được lưu thành công vào hệ thống tuyển dụng.`,
    }, 201);
  }

  // ── INBOUND GMAIL CV + AI SCAN FROM N8N (Secured by X-NetViet-Inbound-Key) ──
  if (path === '/api/integrations/n8n/candidates/inbound' && request.method === 'POST') {
    await ensureRecruitmentSchema(env);
    const settings = await getAutomationSettings(env);
    const providedKey = String(
      request.headers.get('X-NetViet-Inbound-Key') ||
      request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ||
      ''
    ).trim();

    if (!settings.inbound_api_key || !providedKey || providedKey !== settings.inbound_api_key) {
      return json({ error: 'Unauthorized: X-NetViet-Inbound-Key không hợp lệ' }, 401);
    }

    const b = await request.json().catch(() => ({}));
    const extMsgId = String(b.external_message_id || b.message_id || '').trim();
    if (extMsgId) {
      const existing = await env.DB.prepare(
        'SELECT id, application_code, name, email, position, department, stage FROM candidates WHERE external_message_id = ? LIMIT 1'
      ).bind(extMsgId).first().catch(() => null);
      if (existing) {
        const replyEmail = await buildCandidateReplyEmail(env, existing);
        return json({
          ok: true,
          duplicate: true,
          id: existing.id,
          application_code: existing.application_code || generateApplicationCode(existing.id),
          reply_email: replyEmail,
        });
      }
    }

    const name = String(b.name || b.candidate_name || 'Ứng viên qua Gmail').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const phone = String(b.phone || '').trim();
    const position = String(b.position || 'Ứng tuyển qua Gmail').trim();
    const department = String(b.department || 'Phòng Marketing').trim();
    const cvUrl = String(b.cv_url || '').trim();
    const expectedSalary = String(b.expected_salary || '').trim();
    const experienceYears = String(b.experience_years || '').trim();
    const notes = String(b.notes || b.raw_notes || '').trim();
    const aiSummary = String(b.ai_summary || '').trim();
    const aiRecommendation = String(b.ai_recommendation || '').trim();
    const aiSkills = Array.isArray(b.ai_skills)
      ? b.ai_skills.map(s => String(s).trim()).filter(Boolean).join(', ')
      : String(b.ai_skills || '').trim();
    const rawScore = b.ai_fit_score !== undefined && b.ai_fit_score !== null && b.ai_fit_score !== ''
      ? Math.max(0, Math.min(100, Math.round(Number(b.ai_fit_score))))
      : null;
    const aiFitScore = Number.isFinite(rawScore) ? rawScore : null;
    const today = new Date().toISOString().slice(0, 10);

    const insertRes = await env.DB.prepare(`
      INSERT INTO candidates (
        user_id, name, position, department, apply_date, source, stage,
        notes, email, phone, cv_url, expected_salary, experience_years,
        email_status, ai_summary, ai_fit_score, ai_skills, ai_recommendation, external_message_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?, ?)
    `).bind(
      env.USER_ID || 1,
      name,
      position,
      department,
      today,
      String(b.source || 'Gmail (AI Scan)').trim(),
      notes,
      email,
      phone,
      cvUrl,
      expectedSalary,
      experienceYears,
      aiSummary,
      aiFitScore,
      aiSkills,
      aiRecommendation,
      extMsgId
    ).run();

    const candidateId = insertRes.meta.last_row_id;
    const applicationCode = generateApplicationCode(candidateId);
    const overBudgetFlag = b.salary_over_budget === true || Number(b.salary_over_budget) === 1
      ? 1
      : evaluateSalaryBudget(expectedSalary, '', department).overBudget;
    const altPos = String(b.alt_position_suggested || '').trim();
    await env.DB.prepare('UPDATE candidates SET application_code = ?, salary_over_budget = ?, alt_position_suggested = ? WHERE id = ?')
      .bind(applicationCode, overBudgetFlag, altPos, candidateId)
      .run();

    const candidateObj = {
      id: candidateId,
      application_code: applicationCode,
      name,
      email,
      phone,
      position,
      department,
      stage: 'received',
      notes,
    };

    const replyEmail = await buildCandidateReplyEmail(env, candidateObj);

    try {
      await recordAuditEvent(env, {
        actor_id: null,
        actor_name: 'n8n Gmail AI Intake',
        actor_role: 'system',
        action: 'recruitment.inbound.gmail_ai',
        module: 'recruitment',
        entity_type: 'candidate',
        entity_id: String(candidateId),
        summary: `Tiếp nhận CV từ Gmail qua AI Scan: ${name} (${applicationCode}) — Fit ${aiFitScore !== null ? aiFitScore + '/100' : 'N/A'}`,
        metadata: { email, position, aiFitScore, aiRecommendation, extMsgId },
      });
    } catch (_) {}

    if (typeof broadcastAppEvent === 'function') {
      const pushPromise = Promise.resolve(broadcastAppEvent(env, {
        type: 'recruitment:updated',
        candidate_id: candidateId,
        application_code: applicationCode,
        candidate_name: name,
        position,
      })).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(pushPromise);
    }

    return json({
      ok: true,
      id: candidateId,
      application_code: applicationCode,
      ai_fit_score: aiFitScore,
      reply_email: replyEmail,
    }, 201);
  }

  // ── N8N CALLBACK: UPDATE REAL EMAIL DELIVERY STATUS & MEET LINK ──
  const emailLogCbMatch = path.match(/^\/api\/integrations\/n8n\/email-logs\/([^/]+)$/);
  if (emailLogCbMatch && (request.method === 'PATCH' || request.method === 'POST')) {
    await ensureRecruitmentSchema(env);
    const settings = await getAutomationSettings(env);
    const providedKey = String(
      request.headers.get('X-NetViet-Inbound-Key') ||
      request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ||
      ''
    ).trim();
    if (!settings.inbound_api_key || !providedKey || providedKey !== settings.inbound_api_key) {
      return json({ error: 'Unauthorized: X-NetViet-Inbound-Key không hợp lệ' }, 401);
    }

    const logIdParam = decodeURIComponent(emailLogCbMatch[1]);
    const b = await request.json().catch(() => ({}));
    const rawStatus = String(b.status || '').toLowerCase();
    const mappedStatus = rawStatus === 'sent' || rawStatus === 'success' ? 'sent' : 'failed';
    const errMsg = String(b.error_message || b.error || '').trim();
    const appCode = String(b.application_code || '').trim();
    const meetLink = String(b.meet_link || '').trim();
    const calEventId = String(b.calendar_event_id || '').trim();

    const numericId = /^\d+$/.test(logIdParam) ? Number(logIdParam) : null;
    if (numericId) {
      await env.DB.prepare('UPDATE recruitment_delivery_logs SET status = ?, error_message = ? WHERE id = ?')
        .bind(mappedStatus, errMsg, numericId).run().catch(() => {});
    } else if (appCode) {
      await env.DB.prepare(
        'UPDATE recruitment_delivery_logs SET status = ?, error_message = ? WHERE id = (SELECT id FROM recruitment_delivery_logs WHERE application_code = ? ORDER BY id DESC LIMIT 1)'
      ).bind(mappedStatus, errMsg, appCode).run().catch(() => {});
    }

    if (appCode) {
      await env.DB.prepare('UPDATE candidates SET email_status = ? WHERE application_code = ?')
        .bind(mappedStatus, appCode).run().catch(() => {});
      if (meetLink) {
        await env.DB.prepare('UPDATE candidates SET interview_location = ?, calendar_event_id = ? WHERE application_code = ?')
          .bind(meetLink, calEventId, appCode).run().catch(() => {});
      }
    }

    return json({ ok: true, status: mappedStatus, application_code: appCode || null });
  }

  // ── AUTO-ONBOARD WHEN CANDIDATE ACCEPTS OFFER VIA GMAIL (Secured by X-NetViet-Inbound-Key) ──
  if (path === '/api/integrations/n8n/candidates/offer-accepted' && request.method === 'POST') {
    await ensureRecruitmentSchema(env);
    const settings = await getAutomationSettings(env);
    const providedKey = String(
      request.headers.get('X-NetViet-Inbound-Key') ||
      request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ||
      ''
    ).trim();

    if (!settings.inbound_api_key || !providedKey || providedKey !== settings.inbound_api_key) {
      return json({ error: 'Unauthorized: X-NetViet-Inbound-Key không hợp lệ' }, 401);
    }

    const b = await request.json().catch(() => ({}));
    const email = String(b.email || '').trim().toLowerCase();
    const appCodeInput = String(b.application_code || '').trim().toUpperCase();
    if (!email && !appCodeInput) {
      return json({ error: 'Cần cung cấp email hoặc application_code của ứng viên' }, 400);
    }

    let candidate = null;
    if (appCodeInput) {
      candidate = await env.DB.prepare('SELECT * FROM candidates WHERE upper(application_code) = ? LIMIT 1')
        .bind(appCodeInput).first().catch(() => null);
    }
    if (!candidate && email) {
      candidate = await env.DB.prepare(
        "SELECT * FROM candidates WHERE lower(email) = ? ORDER BY CASE WHEN stage = 'offer' THEN 0 ELSE 1 END, id DESC LIMIT 1"
      ).bind(email).first().catch(() => null);
    }
    if (!candidate) {
      return json({ error: 'Không tìm thấy hồ sơ ứng viên khớp với email / mã hồ sơ này' }, 404);
    }

    const candEmail = String(candidate.email || email).trim().toLowerCase();
    const existingUser = candEmail
      ? await env.DB.prepare('SELECT id, employee_code, full_name, email, role, department, position FROM users WHERE lower(email) = ? LIMIT 1')
          .bind(candEmail).first().catch(() => null)
      : null;

    if (existingUser) {
      if (candidate.stage !== 'hired') {
        await env.DB.prepare("UPDATE candidates SET stage = 'hired' WHERE id = ?").bind(candidate.id).run();
      }
      const welcomeEmail = await buildWelcomeOnboardEmail(env, {
        candidate,
        employeeCode: existingUser.employee_code,
        defaultPassword: '(Dùng mật khẩu tài khoản hiện có)',
      });
      return json({
        ok: true,
        already_exists: true,
        user: existingUser,
        candidate_id: candidate.id,
        application_code: candidate.application_code || generateApplicationCode(candidate.id),
        welcome_email: welcomeEmail,
      });
    }

    const yr = String(new Date().getFullYear()).slice(-2);
    const empCode = `NV${yr}${String(candidate.id).padStart(4, '0')}`;
    const fullName = String(candidate.name || 'Nhân viên mới').trim();
    const initials = fullName.split(/\s+/).filter(Boolean).map(w => w[0]).slice(-2).join('').toUpperCase() || 'NV';
    const randBytes = new Uint8Array(6);
    crypto.getRandomValues(randBytes);
    const tempCode = Array.from(randBytes).map(x => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'[x % 55]).join('');
    const initialCredential = String(env?.DEFAULT_USER_PASSWORD || `Nv@${tempCode}9`);
    const pwHash = await hashPassword(initialCredential);
    const dept = String(candidate.department || 'Phòng Marketing').trim();
    const position = String(candidate.position || 'Nhân viên').trim();
    const phone = String(candidate.phone || '').trim();

    const insUser = await env.DB.prepare(`
      INSERT INTO users (
        employee_code, full_name, email, password_hash, role, department, position,
        avatar_color, avatar_initials, phone, is_active, lifecycle_status, must_change_password
      ) VALUES (?, ?, ?, ?, 'employee', ?, ?, '#EE4D2D', ?, ?, 1, 'Chờ tiếp nhận', 1)
    `).bind(empCode, fullName, candEmail, pwHash, dept, position, initials, phone).run();

    const newUserId = insUser.meta.last_row_id;
    await env.DB.prepare("UPDATE candidates SET stage = 'hired' WHERE id = ?").bind(candidate.id).run();

    await recordAuditEvent(env, {
      actor_id: null,
      actor_name: 'n8n Auto-Onboarding',
      actor_role: 'system',
      action: 'recruitment.offer.auto_onboard',
      module: 'recruitment',
      entity_type: 'user',
      entity_id: String(newUserId),
      summary: `Tự động tạo tài khoản nhân viên ${empCode} (${fullName}) khi ứng viên xác nhận nhận việc qua Gmail`,
      metadata: { candidate_id: candidate.id, application_code: candidate.application_code, email: candEmail },
    }).catch(() => {});

    if (typeof broadcastAppEvent === 'function') {
      const p1 = Promise.resolve(broadcastAppEvent(env, { type: 'recruitment:updated', candidate_id: candidate.id })).catch(() => {});
      const p2 = Promise.resolve(broadcastAppEvent(env, { type: 'users:updated', user_id: newUserId })).catch(() => {});
      if (ctx?.waitUntil) { ctx.waitUntil(p1); ctx.waitUntil(p2); }
    }

    const welcomeEmail = await buildWelcomeOnboardEmail(env, {
      candidate,
      employeeCode: empCode,
      defaultPassword: initialCredential,
    });

    return json({
      ok: true,
      created: true,
      user: {
        id: newUserId,
        employee_code: empCode,
        full_name: fullName,
        email: candEmail,
        role: 'employee',
        department: dept,
        position,
        must_change_password: 1,
      },
      candidate_id: candidate.id,
      application_code: candidate.application_code || generateApplicationCode(candidate.id),
      welcome_email: welcomeEmail,
    }, 201);
  }

  // ── N8N WAIT NODE CALLBACK: AUTO-REJECT STATUS CHECK & HARD DELETE ───────
  if (path === '/api/integrations/recruitment/auto-reject-complete' && request.method === 'POST') {
    await ensureRecruitmentSchema(env);
    const settings = await getAutomationSettings(env);
    const providedKey = String(
      request.headers.get('X-NetViet-Inbound-Key') ||
      request.headers.get('X-API-Key') ||
      request.headers.get('X-Webhook-Secret') ||
      ''
    ).trim();
    const validKeys = [settings.inbound_api_key, settings.webhook_secret].filter(Boolean);
    if (!validKeys.length || !providedKey || !validKeys.includes(providedKey)) {
      return json({ error: 'Unauthorized: X-NetViet-Inbound-Key không hợp lệ' }, 401);
    }

    const b = await request.json().catch(() => ({}));
    const candidateId = parseInt(b.candidate_id, 10);
    if (!Number.isFinite(candidateId) || candidateId <= 0) {
      return json({ error: 'Thiếu candidate_id hợp lệ' }, 400);
    }

    const cand = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
    if (!cand) {
      return json({ ok: true, deleted: false, already_deleted: true, should_proceed: false });
    }

    if (cand.shortlist_status === 'manual_override' || (cand.stage && cand.stage !== 'received' && cand.stage !== 'rejected')) {
      return json({
        ok: true,
        skipped: true,
        deleted: false,
        should_proceed: false,
        reason: cand.shortlist_status === 'manual_override' ? 'manual_override' : `stage_advanced:${cand.stage}`,
        shortlist_status: cand.shortlist_status || '',
      });
    }

    // Optional pre-send check right after n8n Wait node before Gmail Send node
    if (b.check_only) {
      return json({
        ok: true,
        should_proceed: true,
        candidate_id: candidateId,
        shortlist_status: cand.shortlist_status || '',
      });
    }

    // Hard-delete candidate + CV file after n8n Wait + Gmail reject completes
    const delRes = await hardDeleteCandidate(env, candidateId, { reason: 'n8n_auto_reject_completed' });
    if (typeof broadcastAppEvent === 'function') {
      const p = Promise.resolve(broadcastAppEvent(env, { type: 'recruitment:updated', candidate_id: candidateId })).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(p);
    }
    return json({
      ok: true,
      deleted: Boolean(delRes.deleted),
      candidate_id: candidateId,
    });
  }

  // ── N8N WAIT NODE CALLBACK: APPROVAL AUTO-ESCALATION (24h REMIND / 48h ESCALATE) ──
  if (path === '/api/integrations/approvals/escalation-step' && request.method === 'POST') {
    await ensureRecruitmentSchema(env);
    const settings = await getAutomationSettings(env);
    const providedKey = String(
      request.headers.get('X-NetViet-Inbound-Key') ||
      request.headers.get('X-API-Key') ||
      request.headers.get('X-Webhook-Secret') ||
      ''
    ).trim();
    const validKeys = [settings.inbound_api_key, settings.webhook_secret].filter(Boolean);
    if (!validKeys.length || !providedKey || !validKeys.includes(providedKey)) {
      return json({ error: 'Unauthorized: X-NetViet-Inbound-Key không hợp lệ' }, 401);
    }

    const b = await request.json().catch(() => ({}));
    const entityType = String(b.entity_type || '').trim();
    const entityId = parseInt(b.entity_id, 10);
    const step = String(b.step || '').trim();
    if (!entityType || !Number.isFinite(entityId) || entityId <= 0 || !step) {
      return json({ error: 'Thiếu entity_type, entity_id hoặc step (remind_24h | escalate_48h)' }, 400);
    }

    const res = await processEscalationStep(env, { entityType, entityId, step, fetchImpl });
    if (res.error) return json({ error: res.error }, res.status || 400);
    if (typeof broadcastAppEvent === 'function' && !res.skipped) {
      const p = Promise.resolve(broadcastAppEvent(env, entityType === 'overtime' ? 'overtime' : 'leave', 'approval:escalated', {
        entity_type: entityType,
        entity_id: entityId,
        step,
        escalation_level: res.escalation_level,
      })).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(p);
    }
    return json(res);
  }

  return null;
}

// ════════════════════════════════════════════════════════════════════════════
//  PROTECTED ROUTES (Require Authenticated User + 5-Tier Role Matrix)
// ════════════════════════════════════════════════════════════════════════════
export async function handleRecruitmentRoutes(request, env, me, path, url, { broadcastAppEvent, fetchImpl = fetch } = {}) {
  const isRecruitmentPath =
    path === '/api/candidates' ||
    path.startsWith('/api/candidates/') ||
    path.startsWith('/api/recruitment/');

  if (!isRecruitmentPath) return null;

  if (!canAccessRecruitment(me)) {
    return json({ error: 'Bạn không có quyền truy cập phân hệ Tuyển dụng' }, 403);
  }

  await ensureRecruitmentSchema(env);
  const fullAccess = canManageAllRecruitment(me);

  // ── CANDIDATES LIST ──────────────────────────────────────────────────────
  if (path === '/api/candidates' && request.method === 'GET') {
    // Auto-purge any candidates whose n8n Wait auto-reject schedule has elapsed
    await purgeExpiredAutoRejectedCandidates(env).catch(() => {});

    const stageFilter = url.searchParams.get('stage') || '';
    let q = 'SELECT * FROM candidates ORDER BY id DESC';
    const params = [];
    if (stageFilter) {
      q = 'SELECT * FROM candidates WHERE stage = ? ORDER BY id DESC';
      params.push(stageFilter);
    }
    const { results } = await env.DB.prepare(q).bind(...params).all();
    let list = results || [];
    if (!fullAccess) {
      list = list.filter(c => sameDepartment(c.department, me.department));
    }
    const clustered = clusterDuplicateCandidates(list);
    const dupGroups = new Set(clustered.map(c => c.duplicate_group_key).filter(Boolean));
    return json({
      candidates: clustered,
      duplicate_clusters_count: dupGroups.size,
      permissions: {
        can_manage_all: fullAccess,
        can_configure_automation: fullAccess,
        scoped_department: fullAccess ? null : (me.department || ''),
      },
    });
  }

  // ── CANDIDATE CREATE (Manual by HR / Manager) ────────────────────────────
  if (path === '/api/candidates' && request.method === 'POST') {
    const b = await request.json();
    if (!b.name) return json({ error: 'Thiếu tên ứng viên' }, 400);
    const dept = fullAccess ? (b.department || b.department_id || '') : (me.department || '');
    const r = await env.DB.prepare(`
      INSERT INTO candidates (
        user_id, name, position, department, department_id, apply_date, source,
        stage, notes, email, phone, cv_url, expected_salary, experience_years, interview_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      env.USER_ID || me.id,
      String(b.name).trim(),
      String(b.position || '').trim(),
      dept,
      b.department_id || null,
      b.apply_date || new Date().toISOString().slice(0, 10),
      b.source || 'Khác',
      b.stage || 'received',
      b.notes || '',
      String(b.email || '').trim().toLowerCase(),
      String(b.phone || '').trim(),
      String(b.cv_url || '').trim(),
      String(b.expected_salary || '').trim(),
      String(b.experience_years || '').trim(),
      String(b.interview_at || '').trim()
    ).run();

    const candidateId = r.meta.last_row_id;
    const appCode = generateApplicationCode(candidateId);
    await env.DB.prepare('UPDATE candidates SET application_code = ?, email_normalized = ?, phone_normalized = ? WHERE id = ?')
      .bind(appCode, normalizeEmail(b.email), normalizePhone(b.phone), candidateId).run();

    let emailResult = null;
    if (b.send_auto_email && b.email) {
      const created = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
      emailResult = await dispatchRecruitmentEvent(env, {
        eventType: 'candidate.applied',
        candidate: created,
        actor: me,
        fetchImpl,
      });
    }

    if (typeof broadcastAppEvent === 'function') {
      await broadcastAppEvent(env, { type: 'recruitment:updated', candidate_id: candidateId }).catch(() => {});
    }

    return json({ ok: true, id: candidateId, application_code: appCode, email_result: emailResult });
  }

  // ── CANDIDATE UPDATE / DELETE ────────────────────────────────────────────
  const candMatch = path.match(/^\/api\/candidates\/(\d+)$/);
  if (candMatch) {
    const id = parseInt(candMatch[1], 10);
    const existing = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(id).first();
    if (!existing) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(existing.department, me.department)) {
      return json({ error: 'Bạn chỉ có quyền thao tác với ứng viên thuộc phòng ban của mình' }, 403);
    }

    if (request.method === 'PUT') {
      const previousStage = existing.stage;
      const b = await request.json();
      const targetStage = b.stage !== undefined ? b.stage : existing.stage;
      const effectiveInterviewAt = b.interview_at !== undefined
        ? String(b.interview_at || '').trim()
        : String(existing.interview_at || '').trim();
      if ((targetStage === 'interview1' || targetStage === 'interview2') && !effectiveInterviewAt) {
        return json({ error: 'Vui lòng nhập Ngày giờ phỏng vấn khi chuyển sang Phỏng vấn vòng 1 / vòng 2.' }, 400);
      }
      const cols = [
        'name', 'position', 'department', 'apply_date', 'source', 'stage',
        'notes', 'email', 'phone', 'cv_url', 'expected_salary', 'experience_years',
        'interview_at', 'interview_location', 'interview_mode', 'interviewer_ids',
        'offer_start_date', 'offer_salary', 'offer_probation_salary', 'offer_probation', 'offer_deadline',
        'leader_verdict', 'leader_proposed_salary', 'leader_comment',
        'test_status', 'test_url', 'portfolio_links', 'calendar_event_id',
      ];
      const setStrs = [];
      const vals = [];
      for (const c of cols) {
        if (b[c] !== undefined) {
          if (c === 'department' && !fullAccess) continue;
          setStrs.push(`${c}=?`);
          vals.push(b[c]);
        }
      }
      if (b.department_id !== undefined && fullAccess) {
        setStrs.push('department_id=?');
        vals.push(b.department_id || null);
      }
      if (!setStrs.length) return json({ error: 'Không có dữ liệu' }, 400);
      vals.push(id);
      await env.DB.prepare(`UPDATE candidates SET ${setStrs.join(',')} WHERE id = ?`).bind(...vals).run();

      const updated = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(id).first();
      let emailResult = null;
      const stageChanged = b.stage && b.stage !== previousStage;
      const mappedEvent = stageChanged ? mapStageToEventType(b.stage) : null;
      if (mappedEvent && b.send_stage_email !== false && updated?.email) {
        emailResult = await dispatchRecruitmentEvent(env, {
          eventType: mappedEvent,
          candidate: updated,
          actor: me,
          fetchImpl,
        });
      }

      if (typeof broadcastAppEvent === 'function') {
        await broadcastAppEvent(env, { type: 'recruitment:updated', candidate_id: id }).catch(() => {});
      }

      return json({ ok: true, candidate: updated, email_result: emailResult });
    }

    if (request.method === 'DELETE') {
      if (!fullAccess) {
        return json({ error: 'Chỉ Admin / HCNS / Ban Giám Đốc mới có quyền xóa hồ sơ ứng viên' }, 403);
      }
      await env.DB.prepare('DELETE FROM candidates WHERE id = ?').bind(id).run();
      await recordAuditEvent(env, {
        actor_id: me.id,
        actor_name: me.full_name,
        actor_role: me.role,
        action: 'recruitment.candidate.delete',
        module: 'recruitment',
        entity_type: 'candidate',
        entity_id: String(id),
        summary: `Xóa hồ sơ ứng viên ${existing.name} (${existing.application_code || '#' + id})`,
      }).catch(() => {});
      return json({ ok: true });
    }
  }

  // ── RESEND EMAIL FOR CANDIDATE ───────────────────────────────────────────
  const resendMatch = path.match(/^\/api\/candidates\/(\d+)\/resend-email$/);
  if (resendMatch && request.method === 'POST') {
    const id = parseInt(resendMatch[1], 10);
    const candidate = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(id).first();
    if (!candidate) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(candidate.department, me.department)) {
      return json({ error: 'Không có quyền gửi email cho ứng viên phòng ban khác' }, 403);
    }
    const b = await request.json().catch(() => ({}));
    const eventType = b.event_type || mapStageToEventType(candidate.stage) || 'candidate.applied';
    const result = await dispatchRecruitmentEvent(env, {
      eventType,
      candidate,
      actor: me,
      forceSend: true,
      fetchImpl,
    });
    return json(result, result.ok ? 200 : 502);
  }

  // ── GEMINI AI SCORE CANDIDATE ON DEMAND (Returns exact error for diagnostics) ──
  const aiScoreMatch = path.match(/^\/api\/candidates\/(\d+)\/ai-score$/);
  if (aiScoreMatch && request.method === 'POST') {
    const id = parseInt(aiScoreMatch[1], 10);
    const candidate = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(id).first();
    if (!candidate) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(candidate.department, me.department)) {
      return json({ error: 'Không có quyền chấm điểm ứng viên phòng ban khác' }, 403);
    }
    const result = await scoreCandidateWithGemini(env, candidate, null, fetchImpl);
    return json(result, 200);
  }

  // ── CANDIDATE DETAIL DRAWER DATA (Duplicates + Email Logs + Interviewers) ──
  const candDetailMatch = path.match(/^\/api\/candidates\/(\d+)\/detail$/);
  if (candDetailMatch && request.method === 'GET') {
    const candidateId = parseInt(candDetailMatch[1], 10);
    const candidate = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
    if (!candidate) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(candidate.department, me.department)) {
      return json({ error: 'Không có quyền xem hồ sơ ứng viên phòng ban khác' }, 403);
    }

    // Duplicate detection by normalized phone or email
    const cleanPhone = String(candidate.phone || '').replace(/\D/g, '');
    const cleanEmail = String(candidate.email || '').trim().toLowerCase();
    const { results: allCands } = await env.DB.prepare(
      'SELECT id, application_code, name, position, department, stage, apply_date, phone, email, notes FROM candidates WHERE id != ? ORDER BY id DESC LIMIT 200'
    ).bind(candidateId).all().catch(() => ({ results: [] }));
    const duplicates = (allCands || []).filter(other => {
      const oPhone = String(other.phone || '').replace(/\D/g, '');
      const oEmail = String(other.email || '').trim().toLowerCase();
      return (cleanPhone && cleanPhone.length >= 8 && oPhone === cleanPhone) ||
             (cleanEmail && oEmail === cleanEmail);
    });

    const { results: emailLogs } = await env.DB.prepare(
      'SELECT * FROM recruitment_delivery_logs WHERE candidate_id = ? OR (application_code != \'\' AND application_code = ?) ORDER BY id DESC LIMIT 30'
    ).bind(candidateId, candidate.application_code || '').all().catch(() => ({ results: [] }));

    const { results: interviewers } = await env.DB.prepare(
      "SELECT id, full_name, email, department, position, role FROM users WHERE is_active = 1 ORDER BY full_name ASC LIMIT 100"
    ).all().catch(() => ({ results: [] }));

    return json({
      candidate,
      duplicates,
      email_logs: emailLogs || [],
      interviewers: interviewers || [],
    });
  }

  // ── PREVIEW STAGE EMAIL BEFORE SENDING (Anti-Misclick Popup) ──
  const candPreviewMatch = path.match(/^\/api\/candidates\/(\d+)\/preview-email$/);
  if (candPreviewMatch && request.method === 'POST') {
    const candidateId = parseInt(candPreviewMatch[1], 10);
    const candidate = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
    if (!candidate) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(candidate.department, me.department)) {
      return json({ error: 'Không có quyền thao tác với ứng viên phòng ban khác' }, 403);
    }
    const b = await request.json().catch(() => ({}));
    const mergedCandidate = { ...candidate, ...(b.overrides || {}) };
    const preview = await previewStageEmail(env, mergedCandidate, b.stage || candidate.stage);
    return json({ ok: true, preview });
  }

  // ── ONE-CLICK ONBOARDING: CONVERT HIRED CANDIDATE -> EMPLOYEE ACCOUNT ──
  const candOnboardMatch = path.match(/^\/api\/candidates\/(\d+)\/onboard$/);
  if (candOnboardMatch && request.method === 'POST') {
    if (!fullAccess) {
      return json({ error: 'Chỉ Admin / HCNS / Ban Giám Đốc mới có quyền chuyển ứng viên sang Nhận việc (Onboarding)' }, 403);
    }
    const candidateId = parseInt(candOnboardMatch[1], 10);
    const candidate = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
    if (!candidate) return json({ error: 'Không tìm thấy ứng viên' }, 404);

    const b = await request.json().catch(() => ({}));
    const candEmail = String(b.email || candidate.email || '').trim().toLowerCase();
    const existingUser = candEmail
      ? await env.DB.prepare('SELECT id, employee_code, full_name, email FROM users WHERE lower(email) = ? LIMIT 1')
          .bind(candEmail).first().catch(() => null)
      : null;

    if (existingUser) {
      return json({
        ok: true,
        already_exists: true,
        user: existingUser,
        message: `Nhân viên ${existingUser.full_name} (${existingUser.employee_code}) đã có tài khoản trong hệ thống.`,
      });
    }

    const yr = String(new Date().getFullYear()).slice(-2);
    const empCode = `NV${yr}${String(candidate.id).padStart(4, '0')}`;
    const fullName = String(b.full_name || candidate.name || 'Nhân viên mới').trim();
    const initials = fullName.split(/\s+/).filter(Boolean).map(w => w[0]).slice(-2).join('').toUpperCase() || 'NV';
    const randBytes = new Uint8Array(6);
    crypto.getRandomValues(randBytes);
    const tempCode = Array.from(randBytes).map(x => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'[x % 55]).join('');
    const initialCredential = String(env?.DEFAULT_USER_PASSWORD || `Nv@${tempCode}9`);
    const pwHash = await hashPassword(initialCredential);
    const dept = String(b.department || candidate.department || 'Phòng Marketing').trim();
    const position = String(b.position || candidate.position || 'Nhân viên').trim();
    const phone = String(b.phone || candidate.phone || '').trim();
    const hireDate = String(b.hire_date || candidate.offer_start_date || new Date().toISOString().slice(0, 10)).trim();

    const insUser = await env.DB.prepare(`
      INSERT INTO users (
        employee_code, full_name, email, password_hash, role, department, position,
        avatar_color, avatar_initials, phone, is_active, lifecycle_status, hire_date, must_change_password
      ) VALUES (?, ?, ?, ?, 'employee', ?, ?, '#EE4D2D', ?, ?, 1, 'Chờ tiếp nhận', ?, 1)
    `).bind(empCode, fullName, candEmail || `${empCode.toLowerCase()}@pending.local`, pwHash, dept, position, initials, phone, hireDate).run();

    const newUserId = insUser.meta.last_row_id;
    await env.DB.prepare("UPDATE candidates SET stage = 'hired' WHERE id = ?").bind(candidate.id).run();

    await recordAuditEvent(env, {
      actor_id: me.id,
      actor_name: me.full_name,
      actor_role: me.role,
      action: 'recruitment.candidate.onboard',
      module: 'recruitment',
      entity_type: 'user',
      entity_id: String(newUserId),
      summary: `Chuyển ứng viên ${fullName} (${candidate.application_code || '#' + candidate.id}) sang Nhân viên mới ${empCode}`,
      metadata: { candidate_id: candidate.id, employee_code: empCode, department: dept, position },
    }).catch(() => {});

    if (typeof broadcastAppEvent === 'function') {
      await broadcastAppEvent(env, { type: 'recruitment:updated', candidate_id: candidate.id }).catch(() => {});
      await broadcastAppEvent(env, { type: 'users:updated', user_id: newUserId }).catch(() => {});
    }

    return json({
      ok: true,
      created: true,
      user: {
        id: newUserId,
        employee_code: empCode,
        full_name: fullName,
        email: candEmail,
        department: dept,
        position,
        temp_credential: initialCredential,
      },
      message: `Đã khởi tạo nhân viên ${fullName} (${empCode}). Mật khẩu tạm lần đầu: ${initialCredential} (bắt buộc đổi ngay khi đăng nhập).`,
    }, 201);
  }

  // ── CANDIDATE SHORTLIST OVERRIDE (Cancel Pending Auto-Reject) ────────────
  const overrideMatch = path.match(/^\/api\/candidates\/(\d+)\/shortlist-override$/);
  if (overrideMatch && request.method === 'POST') {
    const candidateId = parseInt(overrideMatch[1], 10);
    const existing = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
    if (!existing) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(existing.department, me.department)) {
      return json({ error: 'Bạn chỉ có quyền thao tác với ứng viên thuộc phòng ban của mình' }, 403);
    }

    await env.DB.prepare(`
      UPDATE candidates
      SET shortlist_status = 'manual_override', reject_scheduled_at = '', manual_override_by = ?
      WHERE id = ?
    `).bind(me.id, candidateId).run();

    await recordAuditEvent(env, {
      actor_id: me.id,
      actor_name: me.full_name,
      actor_role: me.role,
      action: 'recruitment.candidate.shortlist_override',
      module: 'recruitment',
      entity_type: 'candidate',
      entity_id: String(candidateId),
      summary: `Giữ lại hồ sơ ${existing.name} (${existing.application_code || '#' + candidateId}) — hủy lịch từ chối tự động`,
    }).catch(() => {});

    if (typeof broadcastAppEvent === 'function') {
      await broadcastAppEvent(env, { type: 'recruitment:updated', candidate_id: candidateId }).catch(() => {});
    }
    return json({ ok: true, shortlist_status: 'manual_override' });
  }

  // ── CANDIDATE CV DOWNLOAD / UPLOAD ───────────────────────────────────────
  const candCvMatch = path.match(/^\/api\/candidates\/(\d+)\/cv$/);
  if (candCvMatch) {
    const candidateId = parseInt(candCvMatch[1], 10);
    const candidate = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(candidateId).first();
    if (!candidate) return json({ error: 'Không tìm thấy ứng viên' }, 404);
    if (!fullAccess && !sameDepartment(candidate.department, me.department)) {
      return json({ error: 'Không có quyền xem CV ứng viên phòng ban khác' }, 403);
    }
    if (request.method === 'GET') {
      if (!candidate.cv_storage_key) return json({ error: 'Ứng viên chưa có tệp CV' }, 404);
      const headers = new Headers();
      headers.set('Content-Type', candidate.cv_content_type || 'application/pdf');
      headers.set(
        'Content-Disposition',
        `${url.searchParams.get('disposition') === 'attachment' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(candidate.cv_original_filename || 'CV-ung-vien.pdf')}`
      );
      headers.set('Cache-Control', 'private, no-store');

      if (String(candidate.cv_storage_key).startsWith('d1:candidate_cv:')) {
        const row = await env.DB.prepare('SELECT filename, content_type, base64_data FROM candidate_cv_files WHERE candidate_id = ?')
          .bind(candidateId).first().catch(() => null);
        if (!row || !row.base64_data) return json({ error: 'Không tìm thấy tệp CV trong cơ sở dữ liệu' }, 404);
        const bin = atob(row.base64_data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        headers.set('Content-Type', row.content_type || candidate.cv_content_type || 'application/pdf');
        return new Response(bytes, { headers });
      }

      if (!env.HR_DOCUMENTS) return json({ error: 'Lưu trữ tệp R2 chưa được cấu hình.' }, 503);
      const object = await env.HR_DOCUMENTS.get(candidate.cv_storage_key);
      if (!object) return json({ error: 'Không tìm thấy tệp CV' }, 404);
      return new Response(object.body, { headers });
    }
    if (request.method === 'POST') {
      const form = await request.formData();
      const file = form.get('file');
      if (!file || typeof file.arrayBuffer !== 'function') return json({ error: 'Vui lòng chọn tệp CV' }, 400);
      const contentType = String(file.type || 'application/octet-stream').toLowerCase();
      const allowedTypes = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
      const fileName = String(file.name || 'CV-ung-vien').trim();
      const ext = fileName.toLowerCase().split('.').pop();
      if (!allowedTypes.includes(contentType) && !['pdf', 'doc', 'docx'].includes(ext)) {
        return json({ error: 'CV chỉ nhận định dạng PDF, DOC hoặc DOCX' }, 400);
      }
      if (!Number.isFinite(file.size) || file.size < 1 || file.size > 10 * 1024 * 1024) {
        return json({ error: 'CV không được vượt quá 10 MB' }, 400);
      }
      const bytes = await file.arrayBuffer();
      const u8 = new Uint8Array(bytes);
      let storageKey = '';
      if (env.HR_DOCUMENTS) {
        storageKey = `candidates/${candidateId}/cv-${crypto.randomUUID()}`;
        await env.HR_DOCUMENTS.put(storageKey, bytes, {
          httpMetadata: { contentType, cacheControl: 'private, no-store' },
          customMetadata: { candidate_id: String(candidateId), uploaded_by: String(me.id) },
        });
        if (candidate.cv_storage_key && !String(candidate.cv_storage_key).startsWith('d1:')) {
          await env.HR_DOCUMENTS.delete(candidate.cv_storage_key).catch(() => {});
        }
      } else {
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < u8.length; i += CHUNK) {
          bin += String.fromCharCode(...u8.subarray(i, i + CHUNK));
        }
        storageKey = `d1:candidate_cv:${candidateId}`;
        await env.DB.prepare(`
          INSERT OR REPLACE INTO candidate_cv_files (candidate_id, filename, content_type, byte_size, base64_data, created_at)
          VALUES (?, ?, ?, ?, ?, datetime('now','localtime'))
        `).bind(candidateId, fileName, contentType, u8.byteLength, btoa(bin)).run();
      }
      await env.DB.prepare('UPDATE candidates SET cv_storage_key=?,cv_original_filename=?,cv_content_type=?,cv_byte_size=? WHERE id=?')
        .bind(storageKey, fileName, contentType, u8.byteLength, candidateId).run();
      return json({ ok: true, original_filename: fileName, byte_size: u8.byteLength });
    }
    return json({ error: 'Phương thức không được hỗ trợ' }, 405);
  }

  // ── JOB OPENINGS MANAGEMENT ──────────────────────────────────────────────
  if (path === '/api/recruitment/jobs' && request.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM job_openings ORDER BY id DESC').all();
    return json({ jobs: results || [] });
  }

  if (path === '/api/recruitment/jobs' && request.method === 'POST') {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền tạo tin tuyển dụng' }, 403);
    const b = await request.json();
    const title = String(b.title || '').trim();
    if (!title) return json({ error: 'Vui lòng nhập tên vị trí tuyển dụng' }, 400);
    let slug = slugifyJobTitle(b.slug || title);
    const dup = await env.DB.prepare('SELECT id FROM job_openings WHERE slug = ?').bind(slug).first();
    if (dup) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;

    const res = await env.DB.prepare(`
      INSERT INTO job_openings (
        slug, title, department, location, employment_type, salary_range, description, requirements, status, created_by,
        auto_screen_enabled, reject_current_students, min_hands_on_months, min_ai_fit_shortlist, max_ai_fit_auto_reject, auto_reject_delay_hours
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      slug,
      title,
      String(b.department || 'Marketing').trim(),
      String(b.location || 'TP. Hồ Chí Minh').trim(),
      String(b.employment_type || 'Toàn thời gian').trim(),
      String(b.salary_range || 'Thỏa thuận').trim(),
      String(b.description || '').trim(),
      String(b.requirements || '').trim(),
      b.status === 'closed' ? 'closed' : 'open',
      me.id,
      b.auto_screen_enabled !== undefined ? (b.auto_screen_enabled ? 1 : 0) : 1,
      b.reject_current_students ? 1 : 0,
      Math.max(0, parseInt(b.min_hands_on_months ?? 0, 10) || 0),
      Math.min(100, Math.max(0, parseInt(b.min_ai_fit_shortlist ?? 75, 10) || 75)),
      Math.min(100, Math.max(0, parseInt(b.max_ai_fit_auto_reject ?? 40, 10) || 40)),
      Math.max(0, parseInt(b.auto_reject_delay_hours ?? 24, 10) || 0)
    ).run();

    return json({ ok: true, id: res.meta.last_row_id, slug }, 201);
  }

  const jobMatch = path.match(/^\/api\/recruitment\/jobs\/(\d+)$/);
  if (jobMatch) {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền quản lý tin tuyển dụng' }, 403);
    const jobId = parseInt(jobMatch[1], 10);
    if (request.method === 'PUT') {
      const b = await request.json();
      const cols = ['title', 'department', 'location', 'employment_type', 'salary_range', 'description', 'requirements', 'status'];
      const intCols = ['auto_screen_enabled', 'reject_current_students', 'min_hands_on_months', 'min_ai_fit_shortlist', 'max_ai_fit_auto_reject', 'auto_reject_delay_hours'];
      const sets = [];
      const vals = [];
      for (const c of cols) {
        if (b[c] !== undefined) {
          sets.push(`${c}=?`);
          vals.push(String(b[c]).trim());
        }
      }
      for (const c of intCols) {
        if (b[c] !== undefined) {
          sets.push(`${c}=?`);
          vals.push(c === 'auto_screen_enabled' || c === 'reject_current_students' ? (b[c] ? 1 : 0) : Math.max(0, parseInt(b[c], 10) || 0));
        }
      }
      if (!sets.length) return json({ error: 'Không có dữ liệu cập nhật' }, 400);
      sets.push("updated_at=datetime('now','localtime')");
      vals.push(jobId);
      await env.DB.prepare(`UPDATE job_openings SET ${sets.join(',')} WHERE id = ?`).bind(...vals).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM job_openings WHERE id = ?').bind(jobId).run();
      return json({ ok: true });
    }
  }

  // ── AUTOMATION SETTINGS & TEST (Admin / HCNS / BGD Only) ─────────────────
  if (path === '/api/recruitment/automation' && request.method === 'GET') {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền xem cấu hình Automation' }, 403);
    const settings = await getAutomationSettings(env);
    return json({
      settings: {
        ...settings,
        has_webhook_secret: Boolean(settings.webhook_secret),
        webhook_secret_masked: maskSecret(settings.webhook_secret),
        webhook_secret: '',
        has_resend_api_key: Boolean(settings.resend_api_key),
        resend_api_key_masked: maskSecret(settings.resend_api_key),
        resend_api_key: '',
        has_gemini_api_key: Boolean(
          (settings.gemini_api_key && !/^YOUR_/i.test(settings.gemini_api_key)) ||
          (env?.GEMINI_API_KEY && !/^YOUR_/i.test(env.GEMINI_API_KEY)) ||
          (env?.GOOGLE_API_KEY && !/^YOUR_/i.test(env.GOOGLE_API_KEY))
        ),
        gemini_api_key_source: (settings.gemini_api_key && !/^YOUR_/i.test(settings.gemini_api_key))
          ? 'settings'
          : (((env?.GEMINI_API_KEY && !/^YOUR_/i.test(env.GEMINI_API_KEY)) || (env?.GOOGLE_API_KEY && !/^YOUR_/i.test(env.GOOGLE_API_KEY)))
            ? 'worker_env'
            : (env?.AI ? 'cloudflare_ai_fallback' : 'missing')),
        gemini_api_key_masked: settings.gemini_api_key ? maskSecret(settings.gemini_api_key) : '',
        gemini_api_key: '',
        inbound_api_key: settings.inbound_api_key || '',
      },
    });
  }

  if (path === '/api/recruitment/automation/rotate-inbound-key' && request.method === 'POST') {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền tạo lại Inbound API Key' }, 403);
    const newKey = generateInboundApiKey();
    await env.DB.prepare("UPDATE recruitment_automation_settings SET inbound_api_key = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = 1")
      .bind(newKey, me.id)
      .run();
    return json({ ok: true, inbound_api_key: newKey });
  }

  if (path === '/api/recruitment/automation' && request.method === 'PUT') {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền cấu hình Automation' }, 403);
    const current = await getAutomationSettings(env);
    const b = await request.json();

    const provider = ['n8n_webhook', 'apps_script_gmail', 'resend', 'disabled'].includes(b.provider)
      ? b.provider
      : current.provider;
    const webhookUrl = b.webhook_url !== undefined ? String(b.webhook_url || '').trim() : current.webhook_url;
    if (webhookUrl && !isValidHttpUrl(webhookUrl)) {
      return json({ error: 'Webhook URL phải bắt đầu bằng http:// hoặc https://' }, 400);
    }

    const webhookSecret = b.clear_webhook_secret
      ? ''
      : (b.webhook_secret && String(b.webhook_secret).trim() !== '' ? String(b.webhook_secret).trim() : current.webhook_secret);
    const resendApiKey = b.clear_resend_api_key
      ? ''
      : (b.resend_api_key && String(b.resend_api_key).trim() !== '' ? String(b.resend_api_key).trim() : current.resend_api_key);
    const geminiApiKey = b.clear_gemini_api_key
      ? ''
      : (b.gemini_api_key && String(b.gemini_api_key).trim() !== '' ? String(b.gemini_api_key).trim() : (current.gemini_api_key || ''));

    await env.DB.prepare(`
      UPDATE recruitment_automation_settings SET
        provider = ?, webhook_url = ?, webhook_secret = ?, resend_api_key = ?, gemini_api_key = ?,
        sender_name = ?, sender_email = ?, reply_to_email = ?,
        auto_reply_enabled = ?, auto_stage_email_enabled = ?,
        auto_screen_enabled = ?, default_reject_current_students = ?, default_min_hands_on_months = ?,
        default_min_ai_fit_shortlist = ?, default_max_ai_fit_auto_reject = ?, default_auto_reject_delay_hours = ?,
        subject_applied = ?, body_applied = ?,
        subject_interview = ?, body_interview = ?,
        subject_offer = ?, body_offer = ?,
        subject_rejected = ?, body_rejected = ?,
        updated_by = ?, updated_at = datetime('now','localtime')
      WHERE id = 1
    `).bind(
      provider,
      webhookUrl,
      webhookSecret,
      resendApiKey,
      geminiApiKey,
      String(b.sender_name ?? current.sender_name).trim(),
      String(b.sender_email ?? current.sender_email).trim(),
      String(b.reply_to_email ?? current.reply_to_email).trim(),
      b.auto_reply_enabled !== undefined ? (b.auto_reply_enabled ? 1 : 0) : current.auto_reply_enabled,
      b.auto_stage_email_enabled !== undefined ? (b.auto_stage_email_enabled ? 1 : 0) : current.auto_stage_email_enabled,
      b.auto_screen_enabled !== undefined ? (b.auto_screen_enabled ? 1 : 0) : (current.auto_screen_enabled ?? 1),
      b.default_reject_current_students !== undefined ? (b.default_reject_current_students ? 1 : 0) : (current.default_reject_current_students ?? 0),
      b.default_min_hands_on_months !== undefined ? Math.max(0, parseInt(b.default_min_hands_on_months, 10) || 0) : (current.default_min_hands_on_months ?? 0),
      b.default_min_ai_fit_shortlist !== undefined ? Math.min(100, Math.max(0, parseInt(b.default_min_ai_fit_shortlist, 10) || 75)) : (current.default_min_ai_fit_shortlist ?? 75),
      b.default_max_ai_fit_auto_reject !== undefined ? Math.min(100, Math.max(0, parseInt(b.default_max_ai_fit_auto_reject, 10) || 40)) : (current.default_max_ai_fit_auto_reject ?? 40),
      b.default_auto_reject_delay_hours !== undefined ? Math.max(0, parseInt(b.default_auto_reject_delay_hours, 10) || 0) : (current.default_auto_reject_delay_hours ?? 24),
      String(b.subject_applied ?? current.subject_applied),
      String(b.body_applied ?? current.body_applied),
      String(b.subject_interview ?? current.subject_interview),
      String(b.body_interview ?? current.body_interview),
      String(b.subject_offer ?? current.subject_offer),
      String(b.body_offer ?? current.body_offer),
      String(b.subject_rejected ?? current.subject_rejected),
      String(b.body_rejected ?? current.body_rejected),
      me.id
    ).run();

    await recordAuditEvent(env, {
      actor_id: me.id,
      actor_name: me.full_name,
      actor_role: me.role,
      action: 'recruitment.automation.update',
      module: 'recruitment',
      entity_type: 'recruitment_automation_settings',
      entity_id: '1',
      summary: `Cập nhật cấu hình Gmail/n8n Tuyển dụng (provider: ${provider})`,
    }).catch(() => {});

    return json({ ok: true });
  }

  if (path === '/api/recruitment/automation/test' && request.method === 'POST') {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền gửi thử email' }, 403);
    const b = await request.json().catch(() => ({}));
    const recipient = String(b.recipient_email || me.email || '').trim();
    if (!recipient || !isValidEmail(recipient)) {
      return json({ error: 'Vui lòng nhập email nhận thư thử hợp lệ' }, 400);
    }

    const result = await dispatchRecruitmentEvent(env, {
      eventType: b.event_type || 'candidate.applied',
      candidate: {
        id: null,
        application_code: 'APP-TEST-0001',
        name: b.candidate_name || 'Nguyễn Văn A (Thử nghiệm)',
        email: recipient,
        phone: '0901234567',
        position: 'Chuyên viên Performance Marketing',
        department: 'Phòng Marketing',
        stage: 'received',
        interview_at: '09:30 Thứ Năm, tuần tới',
        notes: 'Email kiểm thử kết nối tự động từ NetViet HR Marketing Pro',
      },
      actor: me,
      forceSend: true,
      fetchImpl,
    });

    return json(result, result.ok ? 200 : 502);
  }

  if (path === '/api/recruitment/logs' && request.method === 'GET') {
    if (!fullAccess) return json({ error: 'Chỉ Admin / HCNS / BGD mới có quyền xem lịch sử gửi Gmail' }, 403);
    const limit = Math.min(100, Math.max(10, parseInt(url.searchParams.get('limit') || '50', 10)));
    const { results } = await env.DB.prepare(
      'SELECT * FROM recruitment_delivery_logs ORDER BY id DESC LIMIT ?'
    ).bind(limit).all();
    return json({ logs: results || [] });
  }

  return null;
}
