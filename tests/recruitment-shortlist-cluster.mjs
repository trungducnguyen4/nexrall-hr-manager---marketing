// ════════════════════════════════════════════════════════════════════════════
//  Unit & Integration Tests: Duplicate Clustering + Auto-Shortlist & n8n Hard Delete
// ════════════════════════════════════════════════════════════════════════════
import assert from 'node:assert/strict';
import {
  normalizeEmail,
  normalizePhone,
  clusterDuplicateCandidates,
  evaluateCandidateShortlist,
  resetRecruitmentSchemaCache,
} from '../server/services/recruitment-automation.service.js';
import { handlePublicRecruitmentRoutes } from '../server/controllers/recruitment.controller.js';

// 1. Contact normalization tests
assert.equal(normalizeEmail('  TrungDuc.HR@Gmail.COM  '), 'trungduc.hr@gmail.com');
assert.equal(normalizePhone('+84 909-888-777'), '0909888777');
assert.equal(normalizePhone('84909888777'), '0909888777');
assert.equal(normalizePhone('0909 888 777'), '0909888777');
console.log('  ok normalizeEmail & normalizePhone');

// 2. Duplicate clustering tests (email, phone, transitive A-B-C, unique)
const sampleRows = [
  { id: 10, name: 'Nguyễn Văn A (lần 2)', email: 'a@gmail.com', phone: '0901111111' },
  { id: 9,  name: 'Trần Thị Unique',      email: 'unique@gmail.com', phone: '0988888888' },
  { id: 8,  name: 'Nguyen Van A (lần 1)', email: 'A@GMAIL.COM', phone: '+84 902-222-222' },
  { id: 7,  name: 'Văn A (nộp bằng SĐT)', email: 'other@gmail.com', phone: '0902222222' },
  { id: 6,  name: 'Lê Thị B (lần 2)',     email: 'b2@gmail.com', phone: '0913333333' },
  { id: 5,  name: 'Lê Thị B (lần 1)',     email: 'b1@gmail.com', phone: '84913333333' },
];
const clustered = clusterDuplicateCandidates(sampleRows);
assert.equal(clustered.length, 6);

// Transitive cluster A (ids 10, 8, 7) must be grouped adjacently at index 0, 1, 2
assert.deepEqual(clustered.slice(0, 3).map(c => c.id), [10, 8, 7]);
assert.equal(clustered[0].duplicate_count, 3);
assert.equal(clustered[0].duplicate_match_type, 'both');
assert.equal(clustered[0].is_primary_in_cluster, true);
assert.equal(clustered[1].is_primary_in_cluster, false);
assert.equal(clustered[2].duplicate_group_key, clustered[0].duplicate_group_key);

// Unique candidate (id 9) stays untouched
assert.equal(clustered[3].id, 9);
assert.equal(clustered[3].duplicate_count, 1);
assert.equal(clustered[3].duplicate_match_type, 'none');

// Phone-only cluster B (ids 6, 5) grouped adjacently at index 4, 5
assert.deepEqual(clustered.slice(4, 6).map(c => c.id), [6, 5]);
assert.equal(clustered[4].duplicate_count, 2);
assert.equal(clustered[4].duplicate_match_type, 'phone');
assert.equal(clustered[4].is_primary_in_cluster, true);
assert.equal(clustered[5].is_primary_in_cluster, false);
console.log('  ok clusterDuplicateCandidates (email, phone, transitive A-B-C, adjacency)');

// 3. Auto-shortlist & disqualification rules tests
const seniorJob = {
  auto_screen_enabled: 1,
  reject_current_students: 1,
  min_hands_on_months: 12,
  min_ai_fit_shortlist: 75,
  max_ai_fit_auto_reject: 40,
  auto_reject_delay_hours: 24,
};
const internJob = {
  auto_screen_enabled: 1,
  reject_current_students: 0,
  min_hands_on_months: 0,
  min_ai_fit_shortlist: 70,
  max_ai_fit_auto_reject: 35,
  auto_reject_delay_hours: 12,
};

// Case 3a: College student with no hands-on experience applying to Senior role -> auto reject pending
const resStudent = evaluateCandidateShortlist(
  { education_status: 'student', hands_on_months: 0, has_relevant_experience: 0, ai_fit_score: 52 },
  seniorJob
);
assert.equal(resStudent.shortlist_status, 'auto_reject_pending');
assert.equal(resStudent.should_auto_reject, true);
assert.equal(resStudent.reject_delay_hours, 24);
assert.deepEqual(resStudent.disqualification_reasons, ['current_student', 'no_hands_on_experience']);

// Case 3b: Same student applying to Intern role -> NOT auto-rejected
const resIntern = evaluateCandidateShortlist(
  { education_status: 'student', hands_on_months: 0, has_relevant_experience: 0, ai_fit_score: 72 },
  internJob
);
assert.equal(resIntern.shortlist_status, 'shortlisted');
assert.equal(resIntern.should_auto_reject, false);

// Case 3c: Strong experienced candidate -> Shortlisted
const resStrong = evaluateCandidateShortlist(
  { education_status: 'graduated', hands_on_months: 24, has_relevant_experience: 1, ai_fit_score: 88 },
  seniorJob
);
assert.equal(resStrong.shortlist_status, 'shortlisted');
assert.equal(resStrong.should_auto_reject, false);

// Case 3d: Low AI fit score -> auto reject pending
const resLowAi = evaluateCandidateShortlist(
  { education_status: 'graduated', hands_on_months: 18, has_relevant_experience: 1, ai_fit_score: 28 },
  seniorJob
);
assert.equal(resLowAi.shortlist_status, 'auto_reject_pending');
assert.deepEqual(resLowAi.disqualification_reasons, ['low_ai_fit']);
console.log('  ok evaluateCandidateShortlist (student, hands-on exp, low AI, shortlisted)');

// 4. n8n Wait node callback (POST /api/integrations/recruitment/auto-reject-complete) -> hard delete vs manual_override
function createCallbackMockEnv() {
  const state = {
    candidates: [
      { id: 101, name: 'Sinh Viên A', email: 'sv@edu.vn', stage: 'received', shortlist_status: 'auto_reject_pending', cv_storage_key: 'd1:candidate_cv:101', application_code: 'APP-2026-0101' },
      { id: 102, name: 'Ứng Viên Được Giữ Lại', email: 'keep@gmail.com', stage: 'received', shortlist_status: 'manual_override', cv_storage_key: 'd1:candidate_cv:102', application_code: 'APP-2026-0102' },
    ],
    cvFiles: [{ candidate_id: 101 }, { candidate_id: 102 }],
    settings: { id: 1, inbound_api_key: 'nv_in_test_secret_key', webhook_secret: 'whsec_test' },
  };
  const DB = {
    prepare(sql) {
      const norm = sql.replace(/\s+/g, ' ').trim();
      const stmt = {
        params: [],
        bind(...args) { stmt.params = args; return stmt; },
        async first() {
          if (norm.startsWith('SELECT * FROM recruitment_automation_settings WHERE id = 1')) return state.settings;
          if (norm.startsWith('SELECT id FROM recruitment_automation_settings WHERE id = 1')) return state.settings;
          if (norm.startsWith('SELECT inbound_api_key FROM recruitment_automation_settings WHERE id = 1')) return state.settings;
          if (norm.startsWith('SELECT COUNT(*) AS cnt FROM job_openings')) return { cnt: 1 };
          if (norm.startsWith('SELECT * FROM candidates WHERE id = ?')) {
            return state.candidates.find(c => c.id === Number(stmt.params[0])) || null;
          }
          return null;
        },
        async all() { return { results: [] }; },
        async run() {
          if (norm.startsWith('DELETE FROM candidate_cv_files WHERE candidate_id = ?')) {
            state.cvFiles = state.cvFiles.filter(f => f.candidate_id !== Number(stmt.params[0]));
          } else if (norm.startsWith('DELETE FROM candidates WHERE id = ?')) {
            state.candidates = state.candidates.filter(c => c.id !== Number(stmt.params[0]));
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  return { env: { DB }, state };
}

resetRecruitmentSchemaCache();
const { env, state } = createCallbackMockEnv();

// 4a. Unauthorized request -> 401
const unauthRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/recruitment/auto-reject-complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: 101 }),
  }),
  env,
  '/api/integrations/recruitment/auto-reject-complete'
);
assert.equal(unauthRes.status, 401);

// 4b. Pre-send check (check_only: true) -> should_proceed: true, does NOT delete yet
const checkRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/recruitment/auto-reject-complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_test_secret_key' },
    body: JSON.stringify({ candidate_id: 101, check_only: true }),
  }),
  env,
  '/api/integrations/recruitment/auto-reject-complete'
);
const checkJson = await checkRes.json();
assert.equal(checkRes.status, 200);
assert.equal(checkJson.should_proceed, true);
assert.equal(state.candidates.length, 2);

// 4c. Completion callback -> hard-deletes candidate 101 and its CV file
const delRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/recruitment/auto-reject-complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_test_secret_key' },
    body: JSON.stringify({ candidate_id: 101 }),
  }),
  env,
  '/api/integrations/recruitment/auto-reject-complete'
);
const delJson = await delRes.json();
assert.equal(delRes.status, 200);
assert.equal(delJson.deleted, true);
assert.equal(state.candidates.some(c => c.id === 101), false);
assert.equal(state.cvFiles.some(f => f.candidate_id === 101), false);

// 4d. Manual override candidate 102 -> skipped, NOT hard-deleted
const skipRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/recruitment/auto-reject-complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_test_secret_key' },
    body: JSON.stringify({ candidate_id: 102 }),
  }),
  env,
  '/api/integrations/recruitment/auto-reject-complete'
);
const skipJson = await skipRes.json();
assert.equal(skipRes.status, 200);
assert.equal(skipJson.skipped, true);
assert.equal(skipJson.deleted, false);
assert.equal(skipJson.should_proceed, false);
assert.equal(state.candidates.some(c => c.id === 102), true);
console.log('  ok n8n Wait callback (check_only, hard-delete, manual_override protection)');

console.log('✅ All Duplicate Clustering & Auto-Shortlist / n8n Hard-Delete tests PASSED!');
