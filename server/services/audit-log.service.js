/**
 * Enterprise Audit Service — NetViet HR Marketing Pro
 * Hệ thống ghi nhận, truy vết, đối chiếu Before/After và xuất báo cáo Audit Log toàn diện
 * trên Cloudflare D1 SQLite (hỗ trợ 5-Tier Role Matrix: Admin, Ban Giám Đốc, HCNS).
 */

const SENSITIVE_KEY_PATTERN = /(password|secret|token|credential|authorization|cookie|api_key|apikey|private_key)/i;

let _auditSchemaReady = false;

/**
 * Tự động khởi tạo bảng `audit_logs` và các index một cách an toàn, bất biến (idempotent).
 */
export async function ensureEnterpriseAuditSchema(env) {
  if (_auditSchemaReady || !env?.DB) return;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_uuid TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      action TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      status TEXT NOT NULL DEFAULT 'success',
      actor_id INTEGER,
      actor_name TEXT,
      actor_email TEXT,
      actor_code TEXT,
      actor_role TEXT,
      actor_department TEXT,
      target_type TEXT,
      target_id TEXT,
      target_label TEXT,
      summary TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      metadata_json TEXT,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    )`).run();

    const indexStmts = [
      'CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC, id DESC)',
      'CREATE INDEX IF NOT EXISTS idx_audit_logs_category_created ON audit_logs(category, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_audit_logs_severity_created ON audit_logs(severity, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON audit_logs(actor_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action)',
    ];
    for (const stmt of indexStmts) {
      try { await env.DB.prepare(stmt).run(); } catch (_) {}
    }

    // Additive columns if an older audit_logs table already existed in D1
    const additiveCols = {
      event_uuid: 'TEXT',
      category: "TEXT DEFAULT 'system'",
      action: "TEXT DEFAULT 'unknown'",
      severity: "TEXT DEFAULT 'info'",
      status: "TEXT DEFAULT 'success'",
      actor_id: 'INTEGER',
      actor_name: 'TEXT',
      actor_email: 'TEXT',
      actor_code: 'TEXT',
      actor_role: 'TEXT',
      actor_department: 'TEXT',
      target_type: 'TEXT',
      target_id: 'TEXT',
      target_label: 'TEXT',
      summary: "TEXT DEFAULT ''",
      before_json: 'TEXT',
      after_json: 'TEXT',
      metadata_json: 'TEXT',
      ip_address: 'TEXT',
      user_agent: 'TEXT',
      created_at: "TEXT DEFAULT (datetime('now','localtime'))",
    };
    for (const [col, colType] of Object.entries(additiveCols)) {
      try {
        if (typeof env.DB.exec === 'function') {
          await env.DB.exec(`ALTER TABLE audit_logs ADD COLUMN ${col} ${colType}`);
        }
      } catch (_) {}
    }

    _auditSchemaReady = true;
  } catch (err) {
    console.error('ensureEnterpriseAuditSchema warning:', err?.message || err);
  }
}

export function resetAuditSchemaCacheForTest() {
  _auditSchemaReady = false;
}

/**
 * Ẩn/loại bỏ tự động mật khẩu, token, mã bí mật khỏi payload trước khi lưu vào D1.
 */
export function redactAuditData(input, depth = 0) {
  if (input == null) return null;
  if (depth > 4) return '[Truncated]';
  if (typeof input === 'string') {
    return input.length > 4000 ? input.slice(0, 4000) + '…' : input;
  }
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 50).map(item => redactAuditData(item, depth + 1));
  }
  const clean = {};
  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = '[REDACTED]';
    } else {
      clean[key] = redactAuditData(val, depth + 1);
    }
  }
  return clean;
}

function serializeAuditJson(value) {
  if (value == null) return null;
  try {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return null;
      try {
        return JSON.stringify(redactAuditData(JSON.parse(trimmed)));
      } catch (_) {
        return JSON.stringify(trimmed.slice(0, 4000));
      }
    }
    return JSON.stringify(redactAuditData(value));
  } catch (_) {
    return null;
  }
}

export function extractRequestContext(request) {
  if (!request?.headers) {
    return { ipAddress: 'internal', userAgent: 'system' };
  }
  const rawIp =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('x-forwarded-for') ||
    request.headers.get('X-Forwarded-For') ||
    request.headers.get('x-real-ip') ||
    '';
  const ipAddress = String(rawIp).split(',')[0].trim() || '127.0.0.1';
  const userAgent = String(request.headers.get('user-agent') || request.headers.get('User-Agent') || '').slice(0, 500);
  return { ipAddress, userAgent };
}

/**
 * Ghi một bản ghi Audit Log nghiệp vụ vào bảng `audit_logs`.
 * Không bao giờ ném lỗi làm gián đoạn luồng API chính (Fail-safe).
 */
export async function recordAuditEvent(env, event = {}, executionCtx = null) {
  if (!env?.DB) return null;

  const writePromise = (async () => {
    try {
      await ensureEnterpriseAuditSchema(env);

      const actor = event.actor || null;
      const { ipAddress: reqIp, userAgent: reqUa } = extractRequestContext(event.request);

      const entry = {
        event_uuid: event.event_uuid || crypto.randomUUID(),
        category: String(event.category || 'system').toLowerCase().trim(),
        action: String(event.action || 'system.event').trim(),
        severity: ['info', 'warning', 'critical'].includes(event.severity) ? event.severity : 'info',
        status: ['success', 'failed', 'blocked'].includes(event.status) ? event.status : 'success',
        actor_id: actor?.id ?? actor?.uid ?? event.actor_id ?? null,
        actor_name: actor?.full_name ?? event.actor_name ?? null,
        actor_email: actor?.email ?? event.actor_email ?? null,
        actor_code: actor?.employee_code ?? event.actor_code ?? null,
        actor_role: actor?.role ?? event.actor_role ?? (actor ? 'employee' : 'system'),
        actor_department: actor?.department ?? event.actor_department ?? null,
        target_type: event.target_type ? String(event.target_type) : null,
        target_id: event.target_id != null ? String(event.target_id) : null,
        target_label: event.target_label ? String(event.target_label).slice(0, 300) : null,
        summary: String(event.summary || event.action || 'Thao tác hệ thống').slice(0, 1000),
        before_json: serializeAuditJson(event.before),
        after_json: serializeAuditJson(event.after),
        metadata_json: serializeAuditJson(event.metadata),
        ip_address: event.ip_address || reqIp || 'unknown',
        user_agent: event.user_agent || reqUa || '',
      };

      const res = await env.DB.prepare(`
        INSERT INTO audit_logs (
          event_uuid, category, action, severity, status,
          actor_id, actor_name, actor_email, actor_code, actor_role, actor_department,
          target_type, target_id, target_label, summary,
          before_json, after_json, metadata_json, ip_address, user_agent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        entry.event_uuid,
        entry.category,
        entry.action,
        entry.severity,
        entry.status,
        entry.actor_id,
        entry.actor_name,
        entry.actor_email,
        entry.actor_code,
        entry.actor_role,
        entry.actor_department,
        entry.target_type,
        entry.target_id,
        entry.target_label,
        entry.summary,
        entry.before_json,
        entry.after_json,
        entry.metadata_json,
        entry.ip_address,
        entry.user_agent
      ).run();

      return { ...entry, id: res?.meta?.last_row_id || null };
    } catch (err) {
      console.error('recordAuditEvent error:', err?.message || err);
      return null;
    }
  })();

  if (executionCtx && typeof executionCtx.waitUntil === 'function') {
    executionCtx.waitUntil(writePromise);
    return { queued: true };
  }
  return writePromise;
}

/**
 * Xây dựng mệnh đề WHERE theo bộ lọc và phân quyền Role Scope:
 * - Admin & Ban Giám Đốc: Xem toàn bộ sự kiện (bao gồm security, system, db_admin, settings).
 * - Phòng HCNS: Xem các sự kiện vận hành nhân sự (users, attendance, leave, overtime, payroll, assets, ai, auth),
 *   ẩn các thao tác cấu hình hạ tầng cấp hệ thống của Admin (`db_admin`).
 */
function buildAuditFilterClause(filters = {}, viewerScope = 'all') {
  const clauses = [];
  const binds = [];

  if (viewerScope === 'hr') {
    clauses.push("category != 'db_admin'");
  }

  const category = String(filters.category || '').trim().toLowerCase();
  if (category && category !== 'all') {
    clauses.push('category = ?');
    binds.push(category);
  }

  const severity = String(filters.severity || '').trim().toLowerCase();
  if (severity && severity !== 'all') {
    clauses.push('severity = ?');
    binds.push(severity);
  }

  const status = String(filters.status || '').trim().toLowerCase();
  if (status && status !== 'all') {
    clauses.push('status = ?');
    binds.push(status);
  }

  const action = String(filters.action || '').trim();
  if (action && action !== 'all') {
    clauses.push('action = ?');
    binds.push(action);
  }

  if (filters.actor_id != null && String(filters.actor_id).trim() !== '') {
    clauses.push('actor_id = ?');
    binds.push(Number(filters.actor_id));
  }

  const dateFrom = String(filters.date_from || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    clauses.push('date(created_at) >= date(?)');
    binds.push(dateFrom);
  }

  const dateTo = String(filters.date_to || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    clauses.push('date(created_at) <= date(?)');
    binds.push(dateTo);
  }

  const search = String(filters.search || '').trim();
  if (search) {
    const kw = `%${search}%`;
    clauses.push('(summary LIKE ? OR actor_name LIKE ? OR actor_email LIKE ? OR actor_code LIKE ? OR action LIKE ? OR target_label LIKE ? OR ip_address LIKE ?)');
    binds.push(kw, kw, kw, kw, kw, kw, kw);
  }

  const whereSql = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  return { whereSql, binds };
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch (_) { return raw; }
}

function hydrateAuditRow(row) {
  if (!row) return null;
  return {
    ...row,
    before_data: parseJsonSafe(row.before_json),
    after_data: parseJsonSafe(row.after_json),
    metadata: parseJsonSafe(row.metadata_json),
  };
}

/**
 * Truy vấn danh sách Audit Logs có phân trang + Thống kê KPI tổng quan.
 */
export async function queryEnterpriseAuditLogs(env, filters = {}, viewerScope = 'all') {
  await ensureEnterpriseAuditSchema(env);

  const page = Math.max(1, parseInt(filters.page || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(filters.page_size || filters.limit || '25', 10) || 25));
  const offset = filters.offset != null ? Math.max(0, parseInt(filters.offset, 10) || 0) : (page - 1) * pageSize;

  const { whereSql, binds } = buildAuditFilterClause(filters, viewerScope);

  const countStmt = env.DB.prepare(`SELECT COUNT(*) AS total FROM audit_logs${whereSql}`);
  const countRow = await (binds.length ? countStmt.bind(...binds) : countStmt).first();
  const total = Number(countRow?.total || 0);

  const listStmt = env.DB.prepare(
    `SELECT * FROM audit_logs${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`
  );
  const { results = [] } = await listStmt.bind(...binds, pageSize, offset).all();

  // Thống kê nhanh theo mức độ (trên cùng phạm vi viewerScope)
  const scopeWhere = viewerScope === 'hr' ? " WHERE category != 'db_admin'" : '';
  const statsRow = await env.DB.prepare(`
    SELECT
      COUNT(*) AS total_all,
      SUM(CASE WHEN severity = 'info' THEN 1 ELSE 0 END) AS info_count,
      SUM(CASE WHEN severity = 'warning' THEN 1 ELSE 0 END) AS warning_count,
      SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END) AS critical_count,
      SUM(CASE WHEN status IN ('failed', 'blocked') THEN 1 ELSE 0 END) AS failed_count,
      SUM(CASE WHEN date(created_at) = date('now','localtime') THEN 1 ELSE 0 END) AS today_count
    FROM audit_logs${scopeWhere}
  `).first().catch(() => ({}));

  const categoryRows = await env.DB.prepare(`
    SELECT category, COUNT(*) AS count
    FROM audit_logs${scopeWhere}
    GROUP BY category
    ORDER BY count DESC
  `).all().then(r => r.results || []).catch(() => []);

  return {
    logs: results.map(hydrateAuditRow),
    pagination: {
      page,
      page_size: pageSize,
      total,
      total_pages: Math.max(1, Math.ceil(total / pageSize)),
    },
    stats: {
      total: Number(statsRow?.total_all || 0),
      today: Number(statsRow?.today_count || 0),
      info: Number(statsRow?.info_count || 0),
      warning: Number(statsRow?.warning_count || 0),
      critical: Number(statsRow?.critical_count || 0),
      failed: Number(statsRow?.failed_count || 0),
      by_category: categoryRows,
    },
  };
}

/**
 * Lấy chi tiết 1 bản ghi Audit Log theo ID
 */
export async function getEnterpriseAuditLogById(env, id, viewerScope = 'all') {
  await ensureEnterpriseAuditSchema(env);
  const row = await env.DB.prepare('SELECT * FROM audit_logs WHERE id = ?').bind(Number(id)).first();
  if (!row) return null;
  if (viewerScope === 'hr' && row.category === 'db_admin') return null;
  return hydrateAuditRow(row);
}

/**
 * Xuất dữ liệu Audit Log ra định dạng CSV chuẩn UTF-8 BOM (mở trực tiếp bằng Excel tiếng Việt không lỗi font).
 */
export async function exportEnterpriseAuditLogsCsv(env, filters = {}, viewerScope = 'all') {
  await ensureEnterpriseAuditSchema(env);
  const { whereSql, binds } = buildAuditFilterClause(filters, viewerScope);
  const maxRows = Math.min(5000, Math.max(1, parseInt(filters.max_rows || '2000', 10) || 2000));

  const stmt = env.DB.prepare(
    `SELECT id, event_uuid, created_at, category, action, severity, status,
            actor_code, actor_name, actor_email, actor_role, actor_department,
            target_type, target_id, target_label, summary, ip_address, before_json, after_json
       FROM audit_logs${whereSql}
      ORDER BY id DESC
      LIMIT ?`
  );
  const { results = [] } = await stmt.bind(...binds, maxRows).all();

  const escapeCsv = (val) => {
    if (val == null) return '';
    const s = String(val).replace(/\r?\n/g, ' ');
    if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const headers = [
    'ID', 'Mã sự kiện (UUID)', 'Thời gian', 'Phân hệ', 'Hành động', 'Mức độ', 'Trạng thái',
    'Mã NV thực hiện', 'Người thực hiện', 'Email', 'Vai trò', 'Phòng ban',
    'Loại đối tượng', 'ID đối tượng', 'Tên đối tượng', 'Mô tả chi tiết', 'Địa chỉ IP',
    'Dữ liệu trước (Before)', 'Dữ liệu sau (After)'
  ];

  const lines = [headers.map(escapeCsv).join(',')];
  for (const r of results) {
    lines.push([
      r.id, r.event_uuid, r.created_at, r.category, r.action, r.severity, r.status,
      r.actor_code, r.actor_name, r.actor_email, r.actor_role, r.actor_department,
      r.target_type, r.target_id, r.target_label, r.summary, r.ip_address,
      r.before_json, r.after_json
    ].map(escapeCsv).join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}
