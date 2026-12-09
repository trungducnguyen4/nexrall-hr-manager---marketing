// ════════════════════════════════════════════════════════════════════════════
//  Tests: Inbound Gmail CV Intake + AI Scan/Summarize + Idempotency
// ════════════════════════════════════════════════════════════════════════════
import assert from 'node:assert/strict';
import { resetRecruitmentSchemaCache } from '../server/services/recruitment-automation.service.js';
import {
  handlePublicRecruitmentRoutes,
  handleRecruitmentRoutes,
} from '../server/controllers/recruitment.controller.js';

function createInboundMockD1() {
  const state = {
    candidates: [],
    job_openings: [],
    recruitment_automation_settings: [],
    app_settings: [{ key: 'company_name', value: 'NetViet Marketing Pro' }],
    seq: { candidates: 0, job_openings: 0 },
  };

  function prepare(sql) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    const stmt = {
      params: [],
      bind(...args) { stmt.params = args; return stmt; },
      async first() {
        if (norm.startsWith('SELECT id FROM recruitment_automation_settings WHERE id = 1')) {
          return state.recruitment_automation_settings[0] || null;
        }
        if (norm.startsWith('SELECT inbound_api_key FROM recruitment_automation_settings WHERE id = 1')) {
          return state.recruitment_automation_settings[0] || null;
        }
        if (norm.startsWith('SELECT * FROM recruitment_automation_settings WHERE id = 1')) {
          return state.recruitment_automation_settings[0] || null;
        }
        if (norm.startsWith('SELECT COUNT(*) AS cnt FROM job_openings')) {
          return { cnt: state.job_openings.length };
        }
        if (norm.startsWith("SELECT value FROM app_settings WHERE key = 'company_name'")) {
          return state.app_settings[0];
        }
        if (norm.startsWith('SELECT id, application_code, name, email, position, department, stage FROM candidates WHERE external_message_id = ?')) {
          return state.candidates.find(c => c.external_message_id === stmt.params[0]) || null;
        }
        return null;
      },
      async all() {
        if (norm.startsWith('SELECT * FROM candidates ORDER BY id DESC')) {
          return { results: state.candidates.slice().reverse() };
        }
        return { results: [] };
      },
      async run() {
        if (norm.startsWith('INSERT INTO recruitment_automation_settings')) {
          state.recruitment_automation_settings = [{ id: 1, provider: 'n8n_webhook', inbound_api_key: '' }];
          return { meta: { last_row_id: 1 } };
        }
        if (norm.startsWith('UPDATE recruitment_automation_settings SET inbound_api_key = ?')) {
          if (state.recruitment_automation_settings[0]) {
            state.recruitment_automation_settings[0].inbound_api_key = stmt.params[0];
          }
          return { meta: { changes: 1 } };
        }
        if (norm.startsWith('INSERT INTO job_openings')) {
          const id = ++state.seq.job_openings;
          state.job_openings.push({ id, slug: stmt.params[0], title: stmt.params[1], status: 'open' });
          return { meta: { last_row_id: id } };
        }
        if (norm.startsWith('INSERT INTO candidates') && norm.includes('external_message_id')) {
          const id = ++state.seq.candidates;
          const [
            user_id, name, position, department, apply_date, source,
            notes, email, phone, cv_url, expected_salary, experience_years,
            ai_summary, ai_fit_score, ai_skills, ai_recommendation, external_message_id,
          ] = stmt.params;
          state.candidates.push({
            id, user_id, name, position, department, apply_date, source, stage: 'received',
            notes, email, phone, cv_url, expected_salary, experience_years,
            email_status: 'sent', ai_summary, ai_fit_score, ai_skills, ai_recommendation,
            external_message_id, application_code: '',
          });
          return { meta: { last_row_id: id } };
        }
        if (norm.startsWith('UPDATE candidates SET application_code = ? WHERE id = ?')) {
          const row = state.candidates.find(c => c.id === Number(stmt.params[1]));
          if (row) row.application_code = stmt.params[0];
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 0 } };
      },
    };
    return stmt;
  }

  return { state, prepare, async exec() { return { count: 1 }; } };
}

async function runTests() {
  resetRecruitmentSchemaCache();
  const db = createInboundMockD1();
  const env = { DB: db, USER_ID: 1 };
  const admin = { id: 1, full_name: 'Admin', role: 'admin', department: 'Ban Giám Đốc' };

  // 1. Admin fetches auto-generated inbound_api_key
  const getRes = await handleRecruitmentRoutes(
    new Request('https://hr.local/api/recruitment/automation'),
    env,
    admin,
    '/api/recruitment/automation',
    new URL('https://hr.local/api/recruitment/automation')
  );
  assert.equal(getRes.status, 200);
  const { settings } = await getRes.json();
  assert.match(settings.inbound_api_key, /^nv_in_[0-9a-f]{48}$/);

  // 2. Reject invalid X-NetViet-Inbound-Key -> 401
  const badRes = await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/integrations/n8n/candidates/inbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'wrong-key' },
      body: JSON.stringify({ name: 'Hacker' }),
    }),
    env,
    '/api/integrations/n8n/candidates/inbound',
    null
  );
  assert.equal(badRes.status, 401);

  // 3. Valid Gmail + AI Scan payload -> 201 + saved AI fields + reply_email returned
  const okRes = await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/integrations/n8n/candidates/inbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': settings.inbound_api_key },
      body: JSON.stringify({
        external_message_id: 'gmail-msg-999',
        name: 'Phạm Thảo Vy',
        email: 'thaovy@gmail.com',
        phone: '0908111222',
        position: 'Chuyên viên Performance Marketing',
        department: 'Phòng Marketing',
        experience_years: '3 năm',
        expected_salary: '20 triệu',
        ai_skills: ['Facebook Ads', 'TikTok Ads', 'GA4'],
        ai_summary: '- 3 năm chạy Meta/TikTok Ads ROAS > 4.2\n- Từng quản lý ngân sách 500tr/tháng',
        ai_fit_score: 91,
        ai_recommendation: 'Nên phỏng vấn',
      }),
    }),
    env,
    '/api/integrations/n8n/candidates/inbound',
    null
  );
  assert.equal(okRes.status, 201);
  const okData = await okRes.json();
  assert.equal(okData.ok, true);
  assert.match(okData.application_code, /^APP-\d{4}-0001$/);
  assert.equal(okData.ai_fit_score, 91);
  assert.equal(okData.reply_email.to, 'thaovy@gmail.com');
  assert.ok(okData.reply_email.html.includes(okData.application_code));
  assert.equal(db.state.candidates[0].ai_skills, 'Facebook Ads, TikTok Ads, GA4');

  // 4. Idempotency: same external_message_id -> duplicate: true, no second row created
  const dupRes = await handlePublicRecruitmentRoutes(
    new Request('https://hr.local/api/integrations/n8n/candidates/inbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': settings.inbound_api_key },
      body: JSON.stringify({ external_message_id: 'gmail-msg-999', name: 'Phạm Thảo Vy', email: 'thaovy@gmail.com' }),
    }),
    env,
    '/api/integrations/n8n/candidates/inbound',
    null
  );
  assert.equal(dupRes.status, 200);
  const dupData = await dupRes.json();
  assert.equal(dupData.duplicate, true);
  assert.equal(db.state.candidates.length, 1);

  console.log('✅ All 4 Inbound Gmail CV + AI Scan tests PASSED!');
}

runTests().catch(err => {
  console.error('❌ Inbound Gmail AI tests failed:', err);
  process.exit(1);
});
