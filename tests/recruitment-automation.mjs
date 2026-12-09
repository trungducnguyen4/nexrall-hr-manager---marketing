// ════════════════════════════════════════════════════════════════════════════
//  Unit & Integration Tests: Public Apply Portal + Recruitment ATS + Gmail/n8n
// ════════════════════════════════════════════════════════════════════════════
import assert from 'node:assert/strict';
import {
  resetRecruitmentSchemaCache,
  signWebhookPayload,
  renderEmailTemplate,
  generateApplicationCode,
} from '../server/services/recruitment-automation.service.js';
import {
  handlePublicRecruitmentRoutes,
  handleRecruitmentRoutes,
} from '../server/controllers/recruitment.controller.js';

// Minimal in-memory D1 mock tailored for recruitment tables
function createMockD1() {
  const state = {
    candidates: [],
    job_openings: [],
    recruitment_automation_settings: [],
    recruitment_delivery_logs: [],
    app_settings: [{ key: 'company_name', value: 'NetViet Marketing Pro' }],
    audit_logs: [],
    seq: { candidates: 0, job_openings: 0, recruitment_delivery_logs: 0 },
  };

  function prepare(sql) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    const stmt = {
      params: [],
      bind(...args) {
        stmt.params = args;
        return stmt;
      },
      async first() {
        if (norm.startsWith('SELECT id FROM recruitment_automation_settings WHERE id = 1')) {
          return state.recruitment_automation_settings[0] || null;
        }
        if (norm.startsWith('SELECT * FROM recruitment_automation_settings WHERE id = 1')) {
          return state.recruitment_automation_settings[0] || null;
        }
        if (norm.startsWith('SELECT COUNT(*) AS cnt FROM job_openings')) {
          return { cnt: state.job_openings.length };
        }
        if (norm.startsWith("SELECT value FROM app_settings WHERE key = 'company_name'")) {
          return state.app_settings[0] || null;
        }
        if (norm.startsWith("SELECT * FROM job_openings WHERE id = ? AND status = 'open'")) {
          return state.job_openings.find(j => j.id === Number(stmt.params[0]) && j.status === 'open') || null;
        }
        if (norm.startsWith('SELECT id FROM job_openings WHERE slug = ?')) {
          return state.job_openings.find(j => j.slug === stmt.params[0]) || null;
        }
        if (norm.startsWith('SELECT id, application_code FROM candidates WHERE lower(email) = ?')) {
          const [email, pos] = stmt.params;
          return state.candidates.find(c => (c.email || '').toLowerCase() === email && (c.position || '').toLowerCase() === pos) || null;
        }
        if (norm.startsWith('SELECT * FROM candidates WHERE id = ?')) {
          return state.candidates.find(c => c.id === Number(stmt.params[0])) || null;
        }
        return null;
      },
      async all() {
        if (norm.includes("FROM job_openings WHERE status = 'open'")) {
          return { results: state.job_openings.filter(j => j.status === 'open').slice().reverse() };
        }
        if (norm.startsWith('SELECT * FROM job_openings ORDER BY id DESC')) {
          return { results: state.job_openings.slice().reverse() };
        }
        if (norm.startsWith('SELECT * FROM candidates ORDER BY id DESC')) {
          return { results: state.candidates.slice().reverse() };
        }
        if (norm.startsWith('SELECT * FROM candidates WHERE stage = ?')) {
          return { results: state.candidates.filter(c => c.stage === stmt.params[0]).reverse() };
        }
        if (norm.startsWith('SELECT * FROM recruitment_delivery_logs ORDER BY id DESC')) {
          return { results: state.recruitment_delivery_logs.slice().reverse().slice(0, stmt.params[0] || 50) };
        }
        return { results: [] };
      },
      async run() {
        if (norm.startsWith('INSERT INTO recruitment_automation_settings')) {
          const [
            provider, webhook_url, webhook_secret, resend_api_key, sender_name,
            sender_email, reply_to_email, auto_reply_enabled, auto_stage_email_enabled,
            subject_applied, body_applied, subject_interview, body_interview,
            subject_offer, body_offer, subject_rejected, body_rejected,
          ] = stmt.params;
          state.recruitment_automation_settings = [{
            id: 1, provider, webhook_url, webhook_secret, resend_api_key, sender_name,
            sender_email, reply_to_email, auto_reply_enabled, auto_stage_email_enabled,
            subject_applied, body_applied, subject_interview, body_interview,
            subject_offer, body_offer, subject_rejected, body_rejected,
          }];
          return { meta: { last_row_id: 1 } };
        }
        if (norm.startsWith('UPDATE recruitment_automation_settings SET')) {
          const cur = state.recruitment_automation_settings[0] || { id: 1 };
          const [
            provider, webhook_url, webhook_secret, resend_api_key,
            sender_name, sender_email, reply_to_email,
            auto_reply_enabled, auto_stage_email_enabled,
            subject_applied, body_applied,
            subject_interview, body_interview,
            subject_offer, body_offer,
            subject_rejected, body_rejected,
            updated_by,
          ] = stmt.params;
          Object.assign(cur, {
            provider, webhook_url, webhook_secret, resend_api_key,
            sender_name, sender_email, reply_to_email,
            auto_reply_enabled, auto_stage_email_enabled,
            subject_applied, body_applied,
            subject_interview, body_interview,
            subject_offer, body_offer,
            subject_rejected, body_rejected,
            updated_by,
          });
          state.recruitment_automation_settings = [cur];
          return { meta: { changes: 1 } };
        }
        if (norm.startsWith('INSERT INTO job_openings')) {
          const id = ++state.seq.job_openings;
          if (stmt.params.length === 8) {
            const [slug, title, department, location, employment_type, salary_range, description, requirements] = stmt.params;
            state.job_openings.push({ id, slug, title, department, location, employment_type, salary_range, description, requirements, status: 'open' });
          } else {
            const [slug, title, department, location, employment_type, salary_range, description, requirements, status, created_by] = stmt.params;
            state.job_openings.push({ id, slug, title, department, location, employment_type, salary_range, description, requirements, status, created_by });
          }
          return { meta: { last_row_id: id } };
        }
        if (norm.startsWith('INSERT INTO candidates')) {
          const id = ++state.seq.candidates;
          if (norm.includes('job_opening_id')) {
            const [
              user_id, name, position, department, apply_date, source,
              notes, email, phone, cv_url, expected_salary, experience_years, job_opening_id,
            ] = stmt.params;
            state.candidates.push({
              id, user_id, name, position, department, apply_date, source, stage: 'received',
              notes, email, phone, cv_url, expected_salary, experience_years, job_opening_id,
              email_status: 'pending', application_code: '',
            });
          } else {
            const [
              user_id, name, position, department, department_id, apply_date, source,
              stage, notes, email, phone, cv_url, expected_salary, experience_years, interview_at,
            ] = stmt.params;
            state.candidates.push({
              id, user_id, name, position, department, department_id, apply_date, source,
              stage, notes, email, phone, cv_url, expected_salary, experience_years, interview_at,
              email_status: 'pending', application_code: '',
            });
          }
          return { meta: { last_row_id: id } };
        }
        if (norm.startsWith('UPDATE candidates SET application_code = ? WHERE id = ?')) {
          const row = state.candidates.find(c => c.id === Number(stmt.params[1]));
          if (row) row.application_code = stmt.params[0];
          return { meta: { changes: 1 } };
        }
        if (norm.startsWith('UPDATE candidates SET email_status = ? WHERE id = ?')) {
          const row = state.candidates.find(c => c.id === Number(stmt.params[1]));
          if (row) row.email_status = stmt.params[0];
          return { meta: { changes: 1 } };
        }
        if (norm.startsWith('UPDATE candidates SET ')) {
          const id = Number(stmt.params[stmt.params.length - 1]);
          const row = state.candidates.find(c => c.id === id);
          if (row) {
            const setPart = norm.slice('UPDATE candidates SET '.length, norm.indexOf(' WHERE id = ?'));
            const cols = setPart.split(',').map(s => s.split('=')[0].trim());
            cols.forEach((col, i) => { row[col] = stmt.params[i]; });
          }
          return { meta: { changes: 1 } };
        }
        if (norm.startsWith('DELETE FROM candidates WHERE id = ?')) {
          state.candidates = state.candidates.filter(c => c.id !== Number(stmt.params[0]));
          return { meta: { changes: 1 } };
        }
        if (norm.startsWith('INSERT INTO recruitment_delivery_logs')) {
          const id = ++state.seq.recruitment_delivery_logs;
          const [
            candidate_id, application_code, event_type, provider, recipient_email,
            subject, status, http_status, response_preview, error_message, triggered_by,
          ] = stmt.params;
          state.recruitment_delivery_logs.push({
            id, candidate_id, application_code, event_type, provider, recipient_email,
            subject, status, http_status, response_preview, error_message, triggered_by,
          });
          return { meta: { last_row_id: id } };
        }
        return { meta: { changes: 0 } };
      },
    };
    return stmt;
  }

  return {
    state,
    prepare,
    async exec() { return { count: 1 }; },
  };
}

async function runTests() {
  resetRecruitmentSchemaCache();
  const db = createMockD1();
  const env = { DB: db, USER_ID: 1 };

  const webhookCalls = [];
  const mockFetch = async (url, init) => {
    webhookCalls.push({ url, headers: init.headers, body: JSON.parse(init.body), rawBody: init.body });
    return new Response(JSON.stringify({ ok: true, gmail_message_id: 'msg-123' }), { status: 200 });
  };

  // 1. Template rendering & Application code helper
  assert.equal(renderEmailTemplate('Chào {{name}} ({{application_code}})', { name: 'Lan', application_code: 'APP-2026-0001' }), 'Chào Lan (APP-2026-0001)');
  assert.match(generateApplicationCode(7), /^APP-\d{4}-0007$/);

  // 2. Public GET /api/public/jobs returns seeded jobs without auth
  const jobsRes = await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/public/jobs'),
    env,
    '/api/public/jobs',
    null
  );
  assert.equal(jobsRes.status, 200);
  const jobsData = await jobsRes.json();
  assert.equal(jobsData.jobs.length, 3);
  const marketingJob = jobsData.jobs.find(j => j.department === 'Phòng Marketing');
  const hcnsJob = jobsData.jobs.find(j => j.department === 'Phòng HCNS');
  assert.ok(marketingJob && hcnsJob);

  // 3. Configure n8n Webhook + HMAC secret as Admin
  const adminUser = { id: 1, full_name: 'Admin', role: 'admin', department: 'Ban Giám Đốc', email: 'admin@netviet.vn' };
  const putAutoRes = await handleRecruitmentRoutes(
    new Request('https://hr.local/api/recruitment/automation', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'n8n_webhook',
        webhook_url: 'https://n8n.netviet.vn/webhook/netviet-recruitment-gmail',
        webhook_secret: 'super-secret-hmac-key',
        auto_reply_enabled: true,
        auto_stage_email_enabled: true,
      }),
    }),
    env,
    adminUser,
    '/api/recruitment/automation',
    new URL('https://hr.local/api/recruitment/automation')
  );
  assert.equal(putAutoRes.status, 200);

  // Verify secret is masked on GET
  const getAutoRes = await handleRecruitmentRoutes(
    new Request('https://hr.local/api/recruitment/automation'),
    env,
    adminUser,
    '/api/recruitment/automation',
    new URL('https://hr.local/api/recruitment/automation')
  );
  const autoJson = await getAutoRes.json();
  assert.equal(autoJson.settings.has_webhook_secret, true);
  assert.equal(autoJson.settings.webhook_secret, '');
  assert.notEqual(autoJson.settings.webhook_secret_masked, 'super-secret-hmac-key');

  // 4. Public Apply — honeypot blocked
  const spamRes = await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/public/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bot Spam',
        email: 'bot@spam.io',
        phone: '0909111222',
        job_opening_id: marketingJob.id,
        website_hp: 'http://evil-bot.com',
      }),
    }),
    env,
    '/api/public/apply',
    null,
    { fetchImpl: mockFetch }
  );
  assert.equal(spamRes.status, 400);

  // 5. Public Apply — valid candidate -> saved + signed n8n Gmail webhook fired
  const applyRes = await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/public/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Trần Minh Anh',
        email: 'minhanh@gmail.com',
        phone: '0909123456',
        job_opening_id: marketingJob.id,
        experience_years: '2 – 4 năm',
        expected_salary: '18 triệu',
        cv_url: 'https://drive.google.com/file/d/demo-cv',
        notes: 'Rất mong được gia nhập team Marketing NetViet.',
      }),
    }),
    env,
    '/api/public/apply',
    null,
    { fetchImpl: mockFetch }
  );
  assert.equal(applyRes.status, 201);
  const applyData = await applyRes.json();
  assert.equal(applyData.ok, true);
  assert.equal(applyData.email_status, 'sent');
  assert.match(applyData.application_code, /^APP-\d{4}-0001$/);
  assert.equal(webhookCalls.length, 1);
  assert.equal(webhookCalls[0].body.event, 'candidate.applied');
  assert.equal(webhookCalls[0].body.email.to, 'minhanh@gmail.com');
  const expectedSig = await signWebhookPayload('super-secret-hmac-key', webhookCalls[0].rawBody);
  assert.equal(webhookCalls[0].headers['X-NetViet-Signature'], `sha256=${expectedSig}`);

  // Also add an HCNS candidate to test department scoping for Manager
  await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/public/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Lê Thu Hà',
        email: 'thuha@gmail.com',
        phone: '0912345678',
        job_opening_id: hcnsJob.id,
      }),
    }),
    env,
    '/api/public/apply',
    null,
    { fetchImpl: mockFetch }
  );

  // 6. Role Matrix Enforcement
  const employeeUser = { id: 10, full_name: 'Nhân viên', role: 'employee', department: 'Phòng Marketing' };
  const empRes = await handleRecruitmentRoutes(
    new Request('https://hr.local/api/candidates'),
    env,
    employeeUser,
    '/api/candidates',
    new URL('https://hr.local/api/candidates')
  );
  assert.equal(empRes.status, 403, 'Employee/TTS must get 403 on recruitment');

  const mktManager = { id: 5, full_name: 'Trưởng phòng MKT', role: 'manager', department: 'Phòng Marketing' };
  const mgrListRes = await handleRecruitmentRoutes(
    new Request('https://hr.local/api/candidates'),
    env,
    mktManager,
    '/api/candidates',
    new URL('https://hr.local/api/candidates')
  );
  assert.equal(mgrListRes.status, 200);
  const mgrList = await mgrListRes.json();
  assert.equal(mgrList.candidates.length, 1, 'Manager must ONLY see own department candidates');
  assert.equal(mgrList.candidates[0].name, 'Trần Minh Anh');

  const mgrAutoRes = await handleRecruitmentRoutes(
    new Request('https://hr.local/api/recruitment/automation'),
    env,
    mktManager,
    '/api/recruitment/automation',
    new URL('https://hr.local/api/recruitment/automation')
  );
  assert.equal(mgrAutoRes.status, 403, 'Manager must NOT access Gmail/n8n automation config');

  // 7. Stage transition -> triggers automatic interview invitation Gmail
  const prevCalls = webhookCalls.length;
  const stageRes = await handleRecruitmentRoutes(
    new Request(`https://hr.local/api/candidates/${applyData.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'interview1', interview_at: '10:00 Thứ Sáu', send_stage_email: true }),
    }),
    env,
    mktManager,
    `/api/candidates/${applyData.id}`,
    new URL(`https://hr.local/api/candidates/${applyData.id}`),
    { fetchImpl: mockFetch }
  );
  assert.equal(stageRes.status, 200);
  assert.equal(webhookCalls.length, prevCalls + 1);
  assert.equal(webhookCalls[webhookCalls.length - 1].body.event, 'candidate.interview');

  console.log('✅ All 7 recruitment & Gmail/n8n automation test suites PASSED!');
}

runTests().catch(err => {
  console.error('❌ Recruitment automation tests failed:', err);
  process.exit(1);
});
