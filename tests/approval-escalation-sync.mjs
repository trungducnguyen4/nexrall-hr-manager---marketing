// ════════════════════════════════════════════════════════════════════════════
//  Unit & Integration Tests: Approval Auto-Escalation (n8n Wait 24h/48h) + Attendance Sync
// ════════════════════════════════════════════════════════════════════════════
import assert from 'node:assert/strict';
import {
  enumerateWorkingDates,
  syncApprovedLeaveToAttendance,
  scheduleApprovalSla,
  resetApprovalAutomationSchemaCache,
} from '../server/services/approval-automation.service.js';
import { resetRecruitmentSchemaCache } from '../server/services/recruitment-automation.service.js';
import { handlePublicRecruitmentRoutes } from '../server/controllers/recruitment.controller.js';

// 1. enumerateWorkingDates skips Sundays
const dates = enumerateWorkingDates('2026-12-11', '2026-12-14'); // Fri, Sat, Sun(skip), Mon
assert.deepEqual(dates, ['2026-12-11', '2026-12-12', '2026-12-14']);
assert.deepEqual(enumerateWorkingDates('2026-12-14', '2026-12-11'), []);
console.log('  ok enumerateWorkingDates');

// Mock D1 for approval automation + attendance sync
function createMockEnv() {
  const state = {
    users: [
      { id: 1, full_name: 'Admin HCNS', email: 'hcns@netviet.vn', role: 'admin', department: 'Phòng HCNS', is_active: 1 },
      { id: 2, full_name: 'Anh Hậu BGĐ', email: 'bgd@netviet.vn', role: 'director', department: 'Ban Giám Đốc', is_active: 1 },
      { id: 3, full_name: 'Quản Lý Marketing', email: 'mgr.mkt@netviet.vn', role: 'manager', department: 'Phòng Marketing', is_active: 1 },
      { id: 4, full_name: 'Nhân Viên A', email: 'nva@netviet.vn', role: 'employee', department: 'Phòng Marketing', is_active: 1 },
    ],
    leave_requests: [
      {
        id: 11, employee_id: 4, type: 'annual', start_date: '2026-12-11', end_date: '2026-12-14',
        leave_session: 'full', status: 'pending', balance_reserved_days: 3, escalation_level: 0,
        sla_remind_at: '', sla_escalate_at: '', attendance_synced: 0, attendance_synced_days: 0,
      },
      {
        id: 12, employee_id: 4, type: 'wfh', start_date: '2026-12-15', end_date: '2026-12-15',
        leave_session: 'full', status: 'approved', balance_reserved_days: 0, escalation_level: 0,
        sla_remind_at: '', sla_escalate_at: '', attendance_synced: 0, attendance_synced_days: 0,
      },
    ],
    overtime_requests: [
      { id: 21, user_id: 4, status: 'pending', escalation_level: 0, sla_remind_at: '', sla_escalate_at: '' },
    ],
    attendance: [
      // Pre-existing late row on 2026-12-11 that should be cleared to status='leave', late_minutes=0
      { id: 501, user_id: 4, date: '2026-12-11', status: 'late', work_type: 'office', late_minutes: 25, work_hours: 4, note: 'Đi muộn 25p', wfh_status: null },
    ],
    notifications: [],
    escalation_logs: [],
    ledger: [],
    settings: {
      id: 1,
      inbound_api_key: 'nv_in_approval_test_key',
      webhook_url: 'https://n8n.netviet.local/webhook/hr',
      webhook_secret: 'whsec_approval',
    },
  };

  const DB = {
    prepare(sql) {
      const norm = sql.replace(/\s+/g, ' ').trim();
      const stmt = {
        params: [],
        bind(...args) { stmt.params = args; return stmt; },
        async first() {
          if (norm.includes('FROM recruitment_automation_settings WHERE id = 1')) return state.settings;
          if (norm.startsWith('SELECT COUNT(*) AS cnt FROM job_openings')) return { cnt: 1 };
          if (norm.startsWith('SELECT id, work_hours, note FROM attendance WHERE user_id = ? AND date = ?')) {
            return state.attendance.find(a => a.user_id === Number(stmt.params[0]) && a.date === String(stmt.params[1])) || null;
          }
          if (norm.includes('FROM leave_requests lr') && norm.includes('WHERE lr.id = ?')) {
            const lr = state.leave_requests.find(x => x.id === Number(stmt.params[0]));
            if (!lr) return null;
            const u = state.users.find(u => u.id === lr.employee_id);
            return { ...lr, employee_name: u?.full_name, department: u?.department };
          }
          if (norm.includes('FROM overtime_requests o') && norm.includes('WHERE o.id = ?')) {
            const ot = state.overtime_requests.find(x => x.id === Number(stmt.params[0]));
            if (!ot) return null;
            const u = state.users.find(u => u.id === ot.user_id);
            return { ...ot, employee_name: u?.full_name, department: u?.department };
          }
          return null;
        },
        async all() {
          if (norm.includes('FROM users WHERE is_active = 1')) return { results: state.users };
          return { results: [] };
        },
        async run() {
          if (norm.startsWith('UPDATE attendance SET status = ?')) {
            const row = state.attendance.find(a => a.id === Number(stmt.params[5]));
            if (row) {
              row.status = stmt.params[0];
              row.work_type = stmt.params[1];
              row.late_minutes = 0;
              row.work_hours = stmt.params[2];
              row.note = stmt.params[3];
              if (stmt.params[4] === 'wfh') row.wfh_status = 'approved';
            }
          } else if (norm.startsWith('INSERT INTO attendance (user_id, date, status, work_type')) {
            state.attendance.push({
              id: 500 + state.attendance.length + 1,
              user_id: stmt.params[0],
              date: stmt.params[1],
              status: stmt.params[2],
              work_type: stmt.params[3],
              late_minutes: 0,
              work_hours: stmt.params[4],
              note: stmt.params[5],
              wfh_status: stmt.params[6],
            });
          } else if (norm.startsWith('UPDATE leave_requests SET attendance_synced = 1')) {
            const lr = state.leave_requests.find(x => x.id === Number(stmt.params[1]));
            if (lr) { lr.attendance_synced = 1; lr.attendance_synced_days = stmt.params[0]; }
          } else if (norm.startsWith('UPDATE leave_requests SET sla_remind_at = ?')) {
            const lr = state.leave_requests.find(x => x.id === Number(stmt.params[2]));
            if (lr) { lr.sla_remind_at = stmt.params[0]; lr.sla_escalate_at = stmt.params[1]; lr.escalation_level = 0; }
          } else if (norm.startsWith('UPDATE leave_requests SET escalation_level = 1')) {
            const lr = state.leave_requests.find(x => x.id === Number(stmt.params[1]));
            if (lr) { lr.escalation_level = 1; lr.reminded_at = stmt.params[0]; }
          } else if (norm.startsWith('UPDATE leave_requests SET escalation_level = 2')) {
            const lr = state.leave_requests.find(x => x.id === Number(stmt.params[1]));
            if (lr) { lr.escalation_level = 2; lr.escalated_at = stmt.params[0]; lr.escalated_to = 'HCNS / BGĐ'; }
          } else if (norm.startsWith('UPDATE overtime_requests SET escalation_level = 2')) {
            const ot = state.overtime_requests.find(x => x.id === Number(stmt.params[1]));
            if (ot) { ot.escalation_level = 2; ot.escalated_at = stmt.params[0]; }
          } else if (norm.startsWith('INSERT INTO notifications')) {
            state.notifications.push({ user_id: stmt.params[0], type: stmt.params[1], title: stmt.params[2], message: stmt.params[3] });
          } else if (norm.startsWith('INSERT INTO approval_escalation_logs')) {
            state.escalation_logs.push({ entity_type: stmt.params[0], entity_id: stmt.params[1], step: stmt.params[2] });
          } else if (norm.startsWith('INSERT INTO leave_balance_ledger')) {
            state.ledger.push({ user_id: stmt.params[0], entry_type: stmt.params[4] });
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  return { env: { DB }, state };
}

resetApprovalAutomationSchemaCache();
resetRecruitmentSchemaCache();
const { env, state } = createMockEnv();

// 2. Test scheduleApprovalSla dispatches n8n Wait payload with 24h & 48h delays
let capturedWebhook = null;
const mockFetch = async (url, init) => {
  capturedWebhook = { url, body: JSON.parse(init.body) };
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};
const slaRes = await scheduleApprovalSla(env, {
  entityType: 'leave',
  entityId: 11,
  applicant: state.users[3],
  summary: 'Nghỉ phép năm 3 ngày',
  startDate: '2026-12-11',
  endDate: '2026-12-14',
  fetchImpl: mockFetch,
});
assert.equal(slaRes.ok, true);
assert.equal(capturedWebhook.body.event, 'approval.submitted');
assert.equal(capturedWebhook.body.remind_delay_hours, 24);
assert.equal(capturedWebhook.body.escalate_delay_hours, 48);
assert.equal(capturedWebhook.body.manager_recipients[0].email, 'mgr.mkt@netviet.vn');
assert.equal(capturedWebhook.body.escalation_recipients.length, 2);
console.log('  ok scheduleApprovalSla (n8n Wait 24h/48h webhook payload)');

// 3. Test n8n callback: unauthorized -> 401
const unauth = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/approvals/escalation-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entity_type: 'leave', entity_id: 11, step: 'remind_24h' }),
  }),
  env,
  '/api/integrations/approvals/escalation-step'
);
assert.equal(unauth.status, 401);

// 4. Test n8n callback: 24h Reminder to Manager
const remRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/approvals/escalation-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_approval_test_key' },
    body: JSON.stringify({ entity_type: 'leave', entity_id: 11, step: 'remind_24h' }),
  }),
  env,
  '/api/integrations/approvals/escalation-step'
);
const remJson = await remRes.json();
assert.equal(remRes.status, 200);
assert.equal(remJson.should_send_email, true);
assert.equal(remJson.escalation_level, 1);
assert.deepEqual(remJson.recipients, ['mgr.mkt@netviet.vn']);
assert.equal(state.leave_requests[0].escalation_level, 1);

// 5. Test n8n callback: 48h Escalation to HCNS / BGĐ
const escRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/approvals/escalation-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_approval_test_key' },
    body: JSON.stringify({ entity_type: 'leave', entity_id: 11, step: 'escalate_48h' }),
  }),
  env,
  '/api/integrations/approvals/escalation-step'
);
const escJson = await escRes.json();
assert.equal(escRes.status, 200);
assert.equal(escJson.should_send_email, true);
assert.equal(escJson.escalation_level, 2);
assert.deepEqual(escJson.recipients.sort(), ['bgd@netviet.vn', 'hcns@netviet.vn']);
assert.equal(state.leave_requests[0].escalation_level, 2);
console.log('  ok n8n Wait callbacks (24h Manager Reminder + 48h HCNS/BGĐ Escalation)');

// 6. Test n8n callback on ALREADY APPROVED request (#12) -> skipped cleanly
const skipRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/approvals/escalation-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_approval_test_key' },
    body: JSON.stringify({ entity_type: 'leave', entity_id: 12, step: 'remind_24h' }),
  }),
  env,
  '/api/integrations/approvals/escalation-step'
);
const skipJson = await skipRes.json();
assert.equal(skipJson.skipped, true);
assert.equal(skipJson.should_send_email, false);
assert.equal(skipJson.reason, 'already_resolved');

// 7. Test n8n callback on pending OT request (#21) -> escalates to HCNS/BGĐ
const otRes = await handlePublicRecruitmentRoutes(
  new Request('https://demo.local/api/integrations/approvals/escalation-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-NetViet-Inbound-Key': 'nv_in_approval_test_key' },
    body: JSON.stringify({ entity_type: 'overtime', entity_id: 21, step: 'escalate_48h' }),
  }),
  env,
  '/api/integrations/approvals/escalation-step'
);
const otJson = await otRes.json();
assert.equal(otJson.ok, true);
assert.equal(otJson.escalation_level, 2);
console.log('  ok resolved-request skip & OT 48h escalation');

// 8. Test syncApprovedLeaveToAttendance (Annual Leave clears late row + inserts missing days, WFH marks status='wfh')
const syncLeave = await syncApprovedLeaveToAttendance(env, state.leave_requests[0], state.users[1]);
assert.equal(syncLeave.ok, true);
assert.equal(syncLeave.synced_days, 3);
assert.deepEqual(syncLeave.synced_dates, ['2026-12-11', '2026-12-12', '2026-12-14']);
// Check pre-existing late row on 2026-12-11 was cleared to status='leave', late_minutes=0
const day1 = state.attendance.find(a => a.date === '2026-12-11');
assert.equal(day1.status, 'leave');
assert.equal(day1.late_minutes, 0);
assert.equal(day1.work_hours, 8);
assert.equal(state.leave_requests[0].attendance_synced, 1);

const syncWfh = await syncApprovedLeaveToAttendance(env, state.leave_requests[1], state.users[1]);
assert.equal(syncWfh.ok, true);
assert.equal(syncWfh.status, 'wfh');
const wfhDay = state.attendance.find(a => a.date === '2026-12-15');
assert.equal(wfhDay.status, 'wfh');
assert.equal(wfhDay.work_type, 'wfh');
assert.equal(wfhDay.wfh_status, 'approved');
assert.equal(wfhDay.late_minutes, 0);
console.log('  ok syncApprovedLeaveToAttendance (Leave clears late penalty + WFH calendar sync)');

console.log('✅ All Approval Auto-Escalation (24h/48h) & Attendance Sync tests PASSED!');
