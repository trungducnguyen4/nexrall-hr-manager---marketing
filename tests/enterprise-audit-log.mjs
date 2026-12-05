import assert from 'node:assert/strict';
import {
  redactAuditData,
  recordAuditEvent,
  queryEnterpriseAuditLogs,
  getEnterpriseAuditLogById,
  exportEnterpriseAuditLogsCsv,
  resetAuditSchemaCacheForTest,
} from '../server/services/audit-log.service.js';
import { AuditController } from '../server/controllers/audit.controller.js';
import { isBgd, isHcns } from '../server/lib/roles.js';

console.log('Testing Enterprise Audit Log Service & Role Matrix...');

// 1. Sensitive data redaction
const redacted = redactAuditData({
  username: 'admin@company.com',
  password: 'SuperSecretPassword123!',
  nested: {
    auth_token: 'abc-xyz-999',
    api_key: 'sk-live-1234',
    safe_field: 'Phòng HCNS',
  },
});
assert.equal(redacted.password, '[REDACTED]', 'Password must be redacted');
assert.equal(redacted.nested.auth_token, '[REDACTED]', 'Token must be redacted');
assert.equal(redacted.nested.api_key, '[REDACTED]', 'API key must be redacted');
assert.equal(redacted.nested.safe_field, 'Phòng HCNS', 'Safe field must be preserved');
console.log('  ok redactAuditData strips passwords, tokens, and API keys');

// 2. Role Matrix authorization (Admin, BGD, HCNS vs Manager, Employee)
assert.equal(
  AuditController.resolveViewerScope({ id: 1, role: 'admin', department: 'Phòng IT' }, { isAdmin: true, isBgd, isHcns }),
  'all',
  'Admin must have full audit scope'
);
assert.equal(
  AuditController.resolveViewerScope({ id: 2, role: 'manager', department: 'Ban Giám Đốc' }, { isAdmin: false, isBgd, isHcns }),
  'all',
  'Ban Giám Đốc must have full audit scope'
);
assert.equal(
  AuditController.resolveViewerScope({ id: 3, role: 'manager', department: 'Phòng HCNS' }, { isAdmin: false, isBgd, isHcns }),
  'hr',
  'Phòng HCNS must have HR-scoped audit access'
);
assert.equal(
  AuditController.resolveViewerScope({ id: 4, role: 'manager', department: 'Phòng Marketing' }, { isAdmin: false, isBgd, isHcns }),
  null,
  'Department Manager (non-HCNS/BGD) must be denied audit access'
);
assert.equal(
  AuditController.resolveViewerScope({ id: 5, role: 'employee', department: 'Phòng Kinh Doanh' }, { isAdmin: false, isBgd, isHcns }),
  null,
  'Regular employee must be denied audit access'
);
console.log('  ok Role Matrix enforces 5-tier access scope');

// 3. In-memory mock D1 for record, query, detail, HR scoping, and CSV export
resetAuditSchemaCacheForTest();
const rows = [];
let autoId = 1;

const mockDb = {
  async exec() { return { success: true }; },
  prepare(sql) {
    const runQuery = (args = []) => {
      const s = sql.replace(/\s+/g, ' ').trim();
      if (s.startsWith('CREATE TABLE') || s.startsWith('CREATE INDEX')) {
        return { run: async () => ({ success: true }) };
      }
      if (s.startsWith('INSERT INTO audit_logs')) {
        return {
          run: async () => {
            const row = {
              id: autoId++,
              event_uuid: args[0],
              category: args[1],
              action: args[2],
              severity: args[3],
              status: args[4],
              actor_id: args[5],
              actor_name: args[6],
              actor_email: args[7],
              actor_code: args[8],
              actor_role: args[9],
              actor_department: args[10],
              target_type: args[11],
              target_id: args[12],
              target_label: args[13],
              summary: args[14],
              before_json: args[15],
              after_json: args[16],
              metadata_json: args[17],
              ip_address: args[18],
              user_agent: args[19],
              created_at: '2026-12-05 17:00:00',
            };
            rows.push(row);
            return { success: true, meta: { last_row_id: row.id } };
          },
        };
      }
      if (s.includes('SELECT COUNT(*) AS total FROM audit_logs')) {
        const filtered = s.includes("category != 'db_admin'")
          ? rows.filter(r => r.category !== 'db_admin')
          : rows;
        return { first: async () => ({ total: filtered.length }) };
      }
      if (s.includes('SUM(CASE WHEN severity')) {
        const filtered = s.includes("category != 'db_admin'")
          ? rows.filter(r => r.category !== 'db_admin')
          : rows;
        return {
          first: async () => ({
            total_all: filtered.length,
            info_count: filtered.filter(r => r.severity === 'info').length,
            warning_count: filtered.filter(r => r.severity === 'warning').length,
            critical_count: filtered.filter(r => r.severity === 'critical').length,
            failed_count: filtered.filter(r => r.status === 'failed' || r.status === 'blocked').length,
            today_count: filtered.length,
          }),
        };
      }
      if (s.includes('GROUP BY category')) {
        return { all: async () => ({ results: [] }) };
      }
      if (s.includes('SELECT * FROM audit_logs WHERE id = ?')) {
        return { first: async () => rows.find(r => r.id === Number(args[0])) || null };
      }
      if (s.startsWith('SELECT') && s.includes('FROM audit_logs')) {
        const filtered = s.includes("category != 'db_admin'")
          ? rows.filter(r => r.category !== 'db_admin')
          : rows;
        return { all: async () => ({ results: [...filtered].reverse() }) };
      }
      return { run: async () => ({ success: true }), first: async () => null, all: async () => ({ results: [] }) };
    };

    return {
      run: () => runQuery().run(),
      first: () => runQuery().first(),
      all: () => runQuery().all(),
      bind: (...args) => runQuery(args),
    };
  },
};

const mockEnv = { DB: mockDb };
const fakeReq = new Request('https://hr.netviet.live/api/users/10', {
  method: 'PUT',
  headers: {
    'cf-connecting-ip': '203.113.140.55',
    'user-agent': 'NetViet-Audit-Test/1.0',
  },
});

const rec1 = await recordAuditEvent(mockEnv, {
  category: 'users',
  action: 'users.role_changed',
  severity: 'critical',
  status: 'success',
  actor: { id: 1, full_name: 'Admin NetViet', email: 'admin@company.com', employee_code: 'ADMIN001', role: 'admin', department: 'Phòng IT' },
  target_type: 'user',
  target_id: 10,
  target_label: 'Nguyễn Văn A (NV-MKT-001)',
  summary: 'Admin NetViet thay đổi vai trò từ employee sang manager',
  before: { role: 'employee', password: 'secret' },
  after: { role: 'manager' },
  request: fakeReq,
});
assert.equal(rec1.id, 1);
assert.equal(rec1.ip_address, '203.113.140.55');
assert.ok(rec1.before_json.includes('[REDACTED]'), 'Sensitive fields in before snapshot must be redacted');

await recordAuditEvent(mockEnv, {
  category: 'db_admin',
  action: 'db_admin.row_deleted',
  severity: 'critical',
  status: 'success',
  actor: { id: 1, full_name: 'Admin NetViet', role: 'admin' },
  target_type: 'settings',
  target_id: 'maintenance_mode',
  summary: 'Admin xóa cấu hình trong Database Admin',
  request: fakeReq,
});

// Query as Admin ('all') vs HCNS ('hr')
const adminList = await queryEnterpriseAuditLogs(mockEnv, { page: 1, page_size: 20 }, 'all');
assert.equal(adminList.logs.length, 2, 'Admin sees both users and db_admin events');
assert.equal(adminList.stats.critical, 2);

const hrList = await queryEnterpriseAuditLogs(mockEnv, { page: 1, page_size: 20 }, 'hr');
assert.equal(hrList.logs.length, 1, 'HCNS must NOT see db_admin events');
assert.equal(hrList.logs[0].category, 'users');

// Detail check for HR trying to read db_admin event #2
const hrBlockedDetail = await getEnterpriseAuditLogById(mockEnv, 2, 'hr');
assert.equal(hrBlockedDetail, null, 'HCNS must not fetch db_admin detail by ID');

// CSV Export check
const csv = await exportEnterpriseAuditLogsCsv(mockEnv, {}, 'all');
assert.ok(csv.startsWith('\uFEFF'), 'CSV must include UTF-8 BOM for Vietnamese Excel compatibility');
assert.ok(csv.includes('users.role_changed'), 'CSV must contain recorded action');
assert.ok(csv.includes('203.113.140.55'), 'CSV must contain IP address');
console.log('  ok record, query, HR scoping, detail guard, and UTF-8 CSV export');

// 4. Controller 403 check for unauthorized Employee
const unauthorizedRes = await AuditController.listEnterpriseLogs(
  {
    env: mockEnv,
    request: fakeReq,
    isAdmin: false,
    me: { id: 576, full_name: 'Nhân viên Demo', role: 'employee', department: 'Phòng Marketing' },
  },
  { isBgd, isHcns }
);
assert.equal(unauthorizedRes.status, 403, 'Employee calling GET /api/audit-logs must receive 403');
assert.equal(rows.length, 3, 'Unauthorized access attempt must itself be logged as security.unauthorized_audit_access');
assert.equal(rows[2].action, 'security.unauthorized_audit_access');
assert.equal(rows[2].status, 'blocked');
console.log('  ok unauthorized employee request returns 403 and logs blocked security event');

console.log('PASS: All Enterprise Audit Log tests passed!');
