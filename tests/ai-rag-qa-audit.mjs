/**
 * Automated AI Chat Q&A, RAG Grounding & Anti-Hallucination Audit Suite
 *
 * Verifies that Director Insights / HR Copilot answers match live D1 database records
 * 100% faithfully and never hallucinate employee names, fake codes (NV001..NV005),
 * or invented company statistics.
 */
import assert from 'node:assert/strict';
import {
  extractEmployeeLookupIntent,
  executeDeepEmployeeLookup,
  buildPersonaSystemPrompt,
  runCopilotTurn,
} from '../server/services/agent.service.js';
import { verifyFactualGrounding } from '../server/services/agent/postprocessing/text-cleaner.js';
import { seedInitialKnowledge, hybridSearch } from '../server/services/rag.service.js';

// ── In-memory D1 SQLite fixture mirroring real NetViet HR Phòng IT data ──
const REAL_USERS = [
  { id: 101, employee_code: 'ANHPH', full_name: 'Phạm Hoàng Anh', department: 'Phòng IT', position: 'CTV', email: 'phamhoanganh2516@gmail.com', phone: '0901000001', role: 'employee', status: 'active', is_active: 1, work_location: 'HCM', lifecycle_status: 'Chính thức', contract_type: 'CTV' },
  { id: 102, employee_code: 'DUCNT', full_name: 'Nguyễn Trung Đức', department: 'Phòng IT', position: 'TTS', email: 'ducnt.netviet@gmail.com', phone: '0901000002', role: 'employee', status: 'active', is_active: 1, work_location: 'HCM', lifecycle_status: 'Thực tập sinh', contract_type: 'TTS' },
  { id: 103, employee_code: 'KHOANHV', full_name: 'Nguyễn Hồ Việt Khoa', department: 'Phòng IT', position: 'TTS', email: 'khoanhv.netviet@gmail.com', phone: '0901000003', role: 'employee', status: 'active', is_active: 1, work_location: 'HCM', lifecycle_status: 'Thực tập sinh', contract_type: 'TTS' },
  { id: 104, employee_code: 'QUANGLV', full_name: 'Lữ Vĩnh Quang', department: 'Phòng IT', position: 'TTS', email: 'trc15122004@gmail.com', phone: '0901000004', role: 'employee', status: 'active', is_active: 1, work_location: 'HCM', lifecycle_status: 'Thực tập sinh', contract_type: 'TTS' },
  { id: 201, employee_code: 'MKT01', full_name: 'Lê Minh Thư', department: 'Phòng Marketing', position: 'Trưởng phòng', email: 'thu.mkt@netviet.vn', phone: '0902000001', role: 'manager', status: 'active', is_active: 1, work_location: 'HCM', lifecycle_status: 'Chính thức', contract_type: 'Chính thức' },
  { id: 301, employee_code: 'ADM01', full_name: 'Quản trị viên', department: 'Ban Giám Đốc', position: 'Admin', email: 'admin@company.com', phone: '0903000001', role: 'admin', status: 'active', is_active: 1, work_location: 'HCM', lifecycle_status: 'Chính thức', contract_type: 'Chính thức' },
];

const HALLUCINATED_NAMES = ['Nguyễn Duy Vĩnh Sơn', 'Lê Văn Minh', 'Trần Thị Mai', 'Nguyễn Văn Thắng'];
const HALLUCINATED_CODES = ['NV001', 'NV002', 'NV003', 'NV004', 'NV005'];

function createAuditMockEnv() {
  const knowledgeDocs = [];
  const knowledgeChunks = [];
  const aiLogs = [];
  let nextDocId = 1;
  let nextChunkId = 1;

  const DB = {
    prepare(sql) {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      return {
        _binds: [],
        bind(...args) {
          this._binds = args;
          return this;
        },
        async first() {
          if (/SELECT COUNT\(\*\) as c FROM knowledge_documents/i.test(q)) {
            return { c: knowledgeDocs.length };
          }
          if (/FROM attendance/i.test(q)) return null;
          if (/FROM leave_requests/i.test(q)) return null;
          if (/FROM leave_balances/i.test(q)) return { available_days: 12 };
          if (/SELECT .* FROM users WHERE id = \?/i.test(q)) {
            return REAL_USERS.find(u => Number(u.id) === Number(this._binds[0])) || null;
          }
          return null;
        },
        async all() {
          if (/FROM users/i.test(q)) {
            return { results: REAL_USERS };
          }
          if (/FROM knowledge_chunks/i.test(q)) {
            return {
              results: knowledgeChunks.map(ch => {
                const doc = knowledgeDocs.find(d => d.id === ch.document_id) || {};
                return {
                  ...ch,
                  doc_title: doc.title || '',
                  category: doc.category || 'hr_policy',
                  visibility: doc.visibility || 'all',
                  allowed_roles: doc.allowed_roles || '[]',
                  target_department: doc.target_department || null,
                };
              }),
            };
          }
          return { results: [] };
        },
        async run() {
          if (/INSERT INTO knowledge_documents/i.test(q)) {
            const id = nextDocId++;
            knowledgeDocs.push({
              id,
              title: this._binds[0],
              category: this._binds[1],
              version: this._binds[2],
              effective_date: this._binds[3],
              raw_content: this._binds[4],
              created_by: this._binds[5],
              visibility: this._binds[6] || 'all',
              allowed_roles: this._binds[7] || '[]',
              target_department: this._binds[8] || null,
            });
            return { meta: { last_row_id: id } };
          }
          if (/INSERT INTO knowledge_chunks/i.test(q)) {
            const id = nextChunkId++;
            knowledgeChunks.push({
              id,
              document_id: this._binds[0],
              chunk_index: this._binds[1],
              section_title: this._binds[2],
              content: this._binds[3],
              embedding_json: this._binds[4],
              token_count: this._binds[5],
            });
            return { meta: { last_row_id: id } };
          }
          if (/INSERT INTO ai_interaction_logs/i.test(q)) {
            aiLogs.push({ sql: q, binds: this._binds });
            return { meta: { last_row_id: aiLogs.length } };
          }
          return { meta: { last_row_id: 1 } };
        },
      };
    },
  };

  return { DB };
}

const ADMIN = REAL_USERS.find(u => u.role === 'admin');
const MKT_MANAGER = REAL_USERS.find(u => u.role === 'manager');
const IT_EMPLOYEE = REAL_USERS.find(u => u.employee_code === 'DUCNT');

async function runAudit() {
  const env = createAuditMockEnv();
  let passed = 0;

  const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  };

  console.log('Running NetViet HR AI Chat & RAG Fidelity Q&A Audit Suite...');

  // 1. Department roster intent detection across natural Vietnamese phrasings
  await check('Q1-Q4: Department intent matcher catches all natural Vietnamese IT queries', async () => {
    const phrasings = [
      'nhân viên trong Phòng IT',
      'Phòng IT có những ai?',
      'liệt kê nhân viên phòng IT',
      'Phòng IT có bao nhiêu người?',
      'cho tôi xem nhân viên phòng IT',
    ];
    for (const q of phrasings) {
      const intent = extractEmployeeLookupIntent(q, ADMIN);
      assert.ok(intent, `Expected intent for "${q}", got null`);
      assert.equal(intent.type, 'department', `Expected department intent for "${q}", got ${intent.type}`);
      assert.match(intent.departmentTarget, /IT/i);
    }
  });

  // 2. Live D1 fidelity for "nhân viên trong Phòng IT" (exact user-reported bug)
  await check('Q5: "nhân viên trong Phòng IT" returns exact 4 real IT employees & zero hallucinations', async () => {
    const res = await executeDeepEmployeeLookup(env, {
      query: 'nhân viên trong Phòng IT',
      me: ADMIN,
      todayYMD: '2026-12-11',
      todayFormatted: '11/12/2026',
      currentYear: 2026,
      currentMonthNum: '12',
      isStream: false,
    });
    assert.equal(res.handled, true);
    const content = res.result.content;

    for (const emp of REAL_USERS.filter(u => u.department === 'Phòng IT')) {
      assert.ok(content.includes(emp.full_name), `Missing real IT employee: ${emp.full_name}`);
      assert.ok(content.includes(emp.employee_code), `Missing real code: ${emp.employee_code}`);
    }
    assert.ok(!content.includes('Lê Minh Thư'), 'Leaked Marketing employee into Phòng IT result');
    for (const fake of [...HALLUCINATED_NAMES, ...HALLUCINATED_CODES]) {
      assert.ok(!content.includes(fake), `HALLUCINATION DETECTED: "${fake}" appeared in output!`);
    }
  });

  // 3. Company-wide roster intent
  await check('Q6: "Tổng nhân sự công ty hiện tại" returns all 6 real active employees', async () => {
    const intent = extractEmployeeLookupIntent('Tổng nhân sự công ty hiện tại', ADMIN);
    assert.equal(intent?.type, 'company_roster');
    const res = await executeDeepEmployeeLookup(env, {
      query: 'Tổng nhân sự công ty hiện tại',
      me: ADMIN,
      todayYMD: '2026-12-11',
      todayFormatted: '11/12/2026',
      currentYear: 2026,
      currentMonthNum: '12',
      isStream: false,
    });
    assert.equal(res.handled, true);
    for (const emp of REAL_USERS) {
      assert.ok(res.result.content.includes(emp.full_name), `Missing company employee: ${emp.full_name}`);
    }
  });

  // 4. Single real employee vs nonexistent employee
  await check('Q7: Single lookup matches real employee (Nguyễn Trung Đức / DUCNT)', async () => {
    const res = await executeDeepEmployeeLookup(env, {
      query: 'Nguyễn Trung Đức là ai?',
      me: ADMIN,
      todayYMD: '2026-12-11',
      todayFormatted: '11/12/2026',
      currentYear: 2026,
      currentMonthNum: '12',
      isStream: false,
    });
    assert.equal(res.handled, true);
    assert.ok(res.result.content.includes('Nguyễn Trung Đức'));
    assert.ok(res.result.content.includes('DUCNT'));
    assert.ok(res.result.content.includes('Phòng IT'));
  });

  await check('Q8: Nonexistent employee lookup returns honest not-found (zero fabrication)', async () => {
    const res = await executeDeepEmployeeLookup(env, {
      query: 'Nguyễn Văn Ảo Giác là ai?',
      me: ADMIN,
      todayYMD: '2026-12-11',
      todayFormatted: '11/12/2026',
      currentYear: 2026,
      currentMonthNum: '12',
      isStream: false,
    });
    assert.equal(res.handled, true);
    assert.match(res.result.content, /Không tìm thấy/i);
    for (const fake of HALLUCINATED_CODES) {
      assert.ok(!res.result.content.includes(fake));
    }
  });

  // 5. System prompt must NOT contain poisoned fake examples
  await check('Q9: System prompt contains zero poisoned fake names/codes & aligns 08:30-17:30 hours', async () => {
    const sysPrompt = buildPersonaSystemPrompt('director', ADMIN, '00:30 ngày 11/12/2026', 2026, null, null, null);
    for (const banned of ['NV001', 'NV002', 'Nguyễn Duy Vĩnh Sơn', 'Phạm Hoàng Anh']) {
      assert.ok(!sysPrompt.includes(banned), `Poisoned example "${banned}" still in system prompt!`);
    }
    assert.ok(sysPrompt.includes('08:30-17:30'), 'Working hours in prompt should match RAG DOC_1 (08:30-17:30)');
  });

  // 6. RAG Policy Knowledge Base accuracy
  await check('Q10: RAG hybridSearch retrieves exact policy clauses (late penalty & 2-step leave)', async () => {
    await seedInitialKnowledge(env, ADMIN.id);
    const lateRes = await hybridSearch(env, { query: 'Mốc giờ đi muộn và mức phạt đi muộn là bao nhiêu?', limit: 3, me: ADMIN });
    assert.ok(lateRes.results.length > 0, 'Expected RAG chunks for late policy');
    assert.ok(lateRes.contextText.includes('08:35'), 'Missing 08:35 on-time threshold in RAG');
    assert.ok(lateRes.contextText.includes('20.000'), 'Missing 20.000 VND penalty in RAG');

    const leaveRes = await hybridSearch(env, { query: 'Quy trình duyệt đơn nghỉ phép gồm mấy bước và mấy ngày phép năm?', limit: 3, me: ADMIN });
    assert.ok(leaveRes.results.length > 0, 'Expected RAG chunks for leave policy');
    assert.ok(leaveRes.contextText.includes('12 ngày'), 'Missing 12 annual leave days in RAG');
  });

  // 7. Post-generation Zero-Hallucination Guard
  await check('Q11: verifyFactualGrounding blocks fabricated NV001..NV005 list & ungrounded turnover stats', async () => {
    const fakeList = 'Dưới đây là danh sách 5 nhân viên trong Phòng IT:\n1. Phạm Hoàng Anh (NV001)\n2. Nguyễn Duy Vĩnh Sơn (NV002)\n3. Lê Văn Minh (NV003)';
    const g1 = verifyFactualGrounding(fakeList, { toolData: null, ragResult: null, query: 'nhân viên trong Phòng IT' });
    assert.equal(g1.flagged, true, 'Must flag fabricated NV001/NV002 codes');
    assert.ok(!g1.text.includes('NV001'));

    const fakeStats = '- Tỷ lệ nghỉ việc (Turnover) cao nhất là 12% trong quý II/2026.\n- Số giờ làm thêm (OT) trung bình là 15 giờ/tháng.';
    const g2 = verifyFactualGrounding(fakeStats, { toolData: null, ragResult: null, query: 'Tỷ lệ nghỉ việc turnover và giờ OT' });
    assert.equal(g2.flagged, true, 'Must flag invented turnover/OT percentages when toolData is null');

    const groundedStats = 'Tổng nhân sự công ty là 6 người, tỷ lệ nghỉ việc là 0%.';
    const g3 = verifyFactualGrounding(groundedStats, {
      toolData: { headcount: 6, turnover_rate: 0 },
      ragResult: null,
      query: 'Tỷ lệ nghỉ việc turnover',
    });
    assert.equal(g3.flagged, false, 'Must allow responses grounded in real toolData');
  });

  // 8. RBAC Privacy & Department Scope Guardrails
  await check('Q12: RBAC blocks employee from directory/salary & blocks Marketing manager from IT roster', async () => {
    const empBlocked = await runCopilotTurn(env, {
      userMessage: 'lương của Phạm Hoàng Anh là bao nhiêu?',
      me: IT_EMPLOYEE,
    });
    assert.match(empBlocked.content, /Bảo mật Dữ liệu|từ chối/i);

    const mgrBlocked = await executeDeepEmployeeLookup(env, {
      query: 'nhân viên trong Phòng IT',
      me: MKT_MANAGER,
      todayYMD: '2026-12-11',
      todayFormatted: '11/12/2026',
      currentYear: 2026,
      currentMonthNum: '12',
      isStream: false,
    });
    assert.equal(mgrBlocked.handled, true);
    assert.match(mgrBlocked.result.content, /Giới hạn Phạm vi Quản lý/i);
    assert.ok(!mgrBlocked.result.content.includes('Phạm Hoàng Anh'), 'Marketing manager must not see IT roster');
  });

  console.log(`\n✅ ALL ${passed}/${passed} AI Chat Q&A, RAG Grounding & Anti-Hallucination Audit checks PASSED!`);
}

runAudit().catch((err) => {
  console.error('\n❌ AI RAG Q&A AUDIT FAILED:', err);
  process.exit(1);
});
