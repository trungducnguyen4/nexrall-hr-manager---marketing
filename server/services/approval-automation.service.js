// ════════════════════════════════════════════════════════════════════════════
//  Approval Auto-Escalation (n8n Wait 24h/48h) & Attendance Calendar Sync
// ════════════════════════════════════════════════════════════════════════════
import { recordAuditEvent } from './audit-log.service.js';
import { getAutomationSettings, signWebhookPayload } from './recruitment-automation.service.js';
import { deptNormKey } from './departments.service.js';

let _approvalSchemaReady = false;

export function resetApprovalAutomationSchemaCache() {
  _approvalSchemaReady = false;
}

export async function ensureApprovalAutomationSchema(env) {
  if (_approvalSchemaReady || !env?.DB) return;

  const alterStatements = [
    // Ensure base leave_requests columns on older D1 snapshots
    "ALTER TABLE leave_requests ADD COLUMN leave_session TEXT DEFAULT 'full'",
    'ALTER TABLE leave_requests ADD COLUMN total_days REAL DEFAULT 1',
    'ALTER TABLE leave_requests ADD COLUMN handover_user_id INTEGER',
    'ALTER TABLE leave_requests ADD COLUMN handover_user_name TEXT',
    "ALTER TABLE leave_requests ADD COLUMN approval_flow TEXT DEFAULT 'two_step'",
    'ALTER TABLE leave_requests ADD COLUMN balance_reserved_days REAL DEFAULT 0',
    'ALTER TABLE leave_requests ADD COLUMN submitted_at TEXT',
    'ALTER TABLE leave_requests ADD COLUMN current_approver TEXT',
    'ALTER TABLE leave_requests ADD COLUMN approval_level INTEGER DEFAULT 1',
    'ALTER TABLE leave_requests ADD COLUMN approved_by INTEGER',
    'ALTER TABLE leave_requests ADD COLUMN approved_by_name TEXT',
    'ALTER TABLE leave_requests ADD COLUMN approved_at TEXT',
    'ALTER TABLE leave_requests ADD COLUMN rejected_by INTEGER',
    'ALTER TABLE leave_requests ADD COLUMN rejected_by_name TEXT',
    'ALTER TABLE leave_requests ADD COLUMN rejected_at TEXT',
    'ALTER TABLE leave_requests ADD COLUMN rejection_note TEXT',
    // Ensure leave_types policy columns on older D1 snapshots
    "ALTER TABLE leave_types ADD COLUMN paid_policy TEXT DEFAULT 'paid'",
    'ALTER TABLE leave_types ADD COLUMN deducts_annual_leave INTEGER DEFAULT 0',
    'ALTER TABLE leave_types ADD COLUMN requires_evidence INTEGER DEFAULT 0',
    'ALTER TABLE leave_types ADD COLUMN requires_bod_approval INTEGER DEFAULT 0',
    'ALTER TABLE leave_types ADD COLUMN max_days INTEGER DEFAULT 0',
    "ALTER TABLE leave_types ADD COLUMN short_description TEXT DEFAULT ''",
    "ALTER TABLE leave_types ADD COLUMN policy_description TEXT DEFAULT ''",
    'ALTER TABLE leave_types ADD COLUMN notice_hours INTEGER DEFAULT 0',
    "ALTER TABLE leave_types ADD COLUMN required_documents TEXT DEFAULT ''",
    'ALTER TABLE leave_types ADD COLUMN requires_handover INTEGER DEFAULT 0',
    // Leave requests SLA + Attendance sync columns
    "ALTER TABLE leave_requests ADD COLUMN sla_remind_at TEXT DEFAULT ''",
    "ALTER TABLE leave_requests ADD COLUMN sla_escalate_at TEXT DEFAULT ''",
    'ALTER TABLE leave_requests ADD COLUMN escalation_level INTEGER DEFAULT 0',
    "ALTER TABLE leave_requests ADD COLUMN reminded_at TEXT DEFAULT ''",
    "ALTER TABLE leave_requests ADD COLUMN escalated_at TEXT DEFAULT ''",
    "ALTER TABLE leave_requests ADD COLUMN escalated_to TEXT DEFAULT ''",
    'ALTER TABLE leave_requests ADD COLUMN attendance_synced INTEGER DEFAULT 0',
    'ALTER TABLE leave_requests ADD COLUMN attendance_synced_days REAL DEFAULT 0',
    // Overtime requests SLA columns
    "ALTER TABLE overtime_requests ADD COLUMN sla_remind_at TEXT DEFAULT ''",
    "ALTER TABLE overtime_requests ADD COLUMN sla_escalate_at TEXT DEFAULT ''",
    'ALTER TABLE overtime_requests ADD COLUMN escalation_level INTEGER DEFAULT 0',
    "ALTER TABLE overtime_requests ADD COLUMN reminded_at TEXT DEFAULT ''",
    "ALTER TABLE overtime_requests ADD COLUMN escalated_at TEXT DEFAULT ''",
    "ALTER TABLE overtime_requests ADD COLUMN escalated_to TEXT DEFAULT ''",
    // Attendance WFH SLA columns
    "ALTER TABLE attendance ADD COLUMN wfh_sla_remind_at TEXT DEFAULT ''",
    "ALTER TABLE attendance ADD COLUMN wfh_sla_escalate_at TEXT DEFAULT ''",
    'ALTER TABLE attendance ADD COLUMN wfh_escalation_level INTEGER DEFAULT 0',
    "ALTER TABLE attendance ADD COLUMN wfh_reminded_at TEXT DEFAULT ''",
    "ALTER TABLE attendance ADD COLUMN wfh_escalated_at TEXT DEFAULT ''",
    'ALTER TABLE attendance ADD COLUMN late_minutes INTEGER DEFAULT 0',
    "ALTER TABLE attendance ADD COLUMN work_type TEXT DEFAULT 'office'",
  ];

  for (const sql of alterStatements) {
    try { await env.DB.prepare(sql).run(); } catch (_) {}
  }

  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS leave_balances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        leave_type_code TEXT NOT NULL,
        balance_year INTEGER NOT NULL,
        available_days REAL NOT NULL DEFAULT 12,
        updated_by INTEGER,
        updated_at TEXT DEFAULT (datetime('now','localtime')),
        UNIQUE(user_id, leave_type_code, balance_year)
      )
    `).run();
  } catch (_) {}

  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS leave_balance_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        leave_type_code TEXT NOT NULL,
        balance_year INTEGER NOT NULL,
        leave_request_id INTEGER,
        delta_days REAL NOT NULL,
        entry_type TEXT NOT NULL,
        note TEXT DEFAULT '',
        created_by INTEGER,
        created_by_name TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now','localtime'))
      )
    `).run();
  } catch (_) {}

  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS leave_request_documents (
        id TEXT PRIMARY KEY,
        owner_id INTEGER NOT NULL,
        leave_request_id INTEGER,
        original_filename TEXT NOT NULL,
        content_type TEXT DEFAULT 'application/octet-stream',
        byte_size INTEGER DEFAULT 0,
        storage_key TEXT NOT NULL,
        required_label TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now','localtime'))
      )
    `).run();
  } catch (_) {}

  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS approval_escalation_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        step TEXT NOT NULL,
        escalation_level INTEGER NOT NULL DEFAULT 1,
        recipients TEXT DEFAULT '',
        webhook_status TEXT DEFAULT 'skipped',
        created_at TEXT DEFAULT (datetime('now','localtime'))
      )
    `).run();
  } catch (_) {}

  _approvalSchemaReady = true;
}

/**
 * Enumerates working dates (YYYY-MM-DD) between startDate and endDate inclusive,
 * skipping Sundays (day === 0) to match Vietnamese Mon-Sat / standard HR schedules.
 */
export function enumerateWorkingDates(startDate, endDate, { skipSaturday = false } = {}) {
  const s = String(startDate || '').slice(0, 10);
  const e = String(endDate || startDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e) || s > e) return [];
  const dates = [];
  const cur = new Date(`${s}T00:00:00Z`);
  const end = new Date(`${e}T00:00:00Z`);
  let guard = 0;
  while (cur <= end && guard < 120) {
    const dow = cur.getUTCDay();
    if (dow !== 0 && (!skipSaturday || dow !== 6)) {
      dates.push(cur.toISOString().slice(0, 10));
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard += 1;
  }
  return dates;
}

/**
 * Syncs an approved Leave or WFH request directly into the `attendance` table
 * for every working day in [start_date..end_date], preventing late/absent penalties.
 */
export async function syncApprovedLeaveToAttendance(env, leaveReq, actor = null) {
  await ensureApprovalAutomationSchema(env);
  if (!leaveReq || !leaveReq.id || !leaveReq.employee_id) {
    return { ok: false, synced_dates: [], synced_days: 0 };
  }

  const dates = enumerateWorkingDates(leaveReq.start_date, leaveReq.end_date);
  if (!dates.length) return { ok: true, synced_dates: [], synced_days: 0 };

  const typeCode = String(leaveReq.type || 'annual').toLowerCase();
  const isWfh = typeCode === 'wfh' || typeCode === 'work_from_home';
  const session = String(leaveReq.leave_session || 'full').toLowerCase();
  const hoursPerDay = session === 'full' ? 8 : 4;
  const targetStatus = isWfh ? 'wfh' : 'leave';
  const targetWorkType = isWfh ? 'wfh' : 'leave';
  const syncNote = isWfh
    ? `WFH đã duyệt (Đơn #${leaveReq.id})`
    : `Nghỉ phép đã duyệt (${leaveReq.type || 'annual'} · Đơn #${leaveReq.id})`;

  for (const dateStr of dates) {
    const existing = await env.DB.prepare(
      'SELECT id, work_hours, note FROM attendance WHERE user_id = ? AND date = ? LIMIT 1'
    ).bind(leaveReq.employee_id, dateStr).first().catch(() => null);

    if (existing) {
      const nextHours = Math.max(Number(existing.work_hours || 0), hoursPerDay);
      const nextNote = existing.note && !String(existing.note).includes(`Đơn #${leaveReq.id}`)
        ? `${existing.note} | ${syncNote}`
        : syncNote;
      await env.DB.prepare(`
        UPDATE attendance
        SET status = ?, work_type = ?, late_minutes = 0, work_hours = ?, note = ?,
            wfh_status = CASE WHEN ? = 'wfh' THEN 'approved' ELSE wfh_status END
        WHERE id = ?
      `).bind(targetStatus, targetWorkType, nextHours, nextNote, targetWorkType, existing.id).run();
    } else {
      await env.DB.prepare(`
        INSERT INTO attendance (user_id, date, status, work_type, late_minutes, work_hours, note, wfh_status)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?)
      `).bind(
        leaveReq.employee_id,
        dateStr,
        targetStatus,
        targetWorkType,
        hoursPerDay,
        syncNote,
        isWfh ? 'approved' : null
      ).run();
    }
  }

  const syncedDays = session === 'full' ? dates.length : 0.5;
  await env.DB.prepare(
    'UPDATE leave_requests SET attendance_synced = 1, attendance_synced_days = ? WHERE id = ?'
  ).bind(syncedDays, leaveReq.id).run().catch(() => {});

  // Record finalized ledger entry if balance was reserved on submit
  if (Number(leaveReq.balance_reserved_days || 0) > 0) {
    const balanceType = typeCode === 'annual' ? 'annual' : 'compensatory';
    const year = Number(String(leaveReq.start_date || '').slice(0, 4)) || new Date().getFullYear();
    try {
      await env.DB.prepare(
        'INSERT INTO leave_balance_ledger (user_id, leave_type_code, balance_year, leave_request_id, delta_days, entry_type, note, created_by, created_by_name) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)'
      ).bind(
        leaveReq.employee_id,
        balanceType,
        year,
        leaveReq.id,
        'approved_confirmed',
        `Xác nhận trừ ${leaveReq.balance_reserved_days} ngày phép & đồng bộ ${syncedDays} ngày chấm công`,
        actor?.id || null,
        actor?.full_name || 'System'
      ).run();
    } catch (_) {}
  }

  try {
    await recordAuditEvent(env, {
      category: 'attendance',
      action: 'attendance.leave_auto_synced',
      severity: 'info',
      status: 'success',
      actor: actor || { id: null, full_name: 'Approval Automation', role: 'system' },
      target_type: 'leave_request',
      target_id: leaveReq.id,
      target_label: `Đồng bộ chấm công Đơn #${leaveReq.id}`,
      summary: `Tự động đồng bộ ${syncedDays} ngày (${targetStatus.toUpperCase()}) từ Đơn #${leaveReq.id} sang bảng chấm công (${dates.join(', ')})`,
      after: { dates, status: targetStatus, synced_days: syncedDays },
    });
  } catch (_) {}

  return { ok: true, synced_dates: dates, synced_days: syncedDays, status: targetStatus };
}

async function resolveApproverEmails(env, department) {
  const { results: users = [] } = await env.DB.prepare(
    "SELECT id, full_name, email, role, department FROM users WHERE is_active = 1 AND email IS NOT NULL AND email != ''"
  ).all().catch(() => ({ results: [] }));

  const targetDeptKey = deptNormKey(department || '');
  const managers = users.filter(u => u.role === 'manager' && (!targetDeptKey || deptNormKey(u.department || '') === targetDeptKey));
  const hcnsBgd = users.filter(u =>
    u.role === 'admin' ||
    u.role === 'director' ||
    deptNormKey(u.department || '').includes('hcns') ||
    deptNormKey(u.department || '').includes('nhansu')
  );

  return {
    managers: managers.map(u => ({ id: u.id, name: u.full_name, email: u.email })),
    hcns_bgd: hcnsBgd.map(u => ({ id: u.id, name: u.full_name, email: u.email })),
  };
}

async function dispatchApprovalWebhook(env, eventType, payloadObj, fetchImpl = fetch) {
  const settings = await getAutomationSettings(env).catch(() => null);
  const webhookUrl = String(settings?.webhook_url || '').trim();
  if (!webhookUrl) return { ok: false, status: 'skipped', reason: 'no_webhook_url' };

  try {
    const bodyText = JSON.stringify({
      event: eventType,
      event_type: eventType,
      timestamp: new Date().toISOString(),
      ...payloadObj,
    });
    const sig = await signWebhookPayload(settings.webhook_secret || '', bodyText);
    const headers = {
      'Content-Type': 'application/json',
      'X-NetViet-Event': eventType,
    };
    if (sig) headers['X-NetViet-Signature'] = `sha256=${sig}`;

    const res = await fetchImpl(webhookUrl, { method: 'POST', headers, body: bodyText });
    return { ok: res.ok, status: res.ok ? 'sent' : 'failed', http_status: res.status };
  } catch (err) {
    return { ok: false, status: 'failed', error: String(err?.message || err) };
  }
}

/**
 * Schedules 24h Manager Reminder + 48h HCNS/BGD Escalation on newly submitted
 * Leave, WFH, or OT requests and dispatches `approval.submitted` to n8n Wait workflow.
 */
export async function scheduleApprovalSla(env, {
  entityType,
  entityId,
  applicant,
  summary = '',
  startDate = '',
  endDate = '',
  remindHours = 24,
  escalateHours = 48,
  fetchImpl = fetch,
}) {
  await ensureApprovalAutomationSchema(env);
  const nowMs = Date.now();
  const remindAt = new Date(nowMs + remindHours * 3600_000).toISOString();
  const escalateAt = new Date(nowMs + escalateHours * 3600_000).toISOString();

  if (entityType === 'leave') {
    await env.DB.prepare(
      'UPDATE leave_requests SET sla_remind_at = ?, sla_escalate_at = ?, escalation_level = 0 WHERE id = ?'
    ).bind(remindAt, escalateAt, entityId).run().catch(() => {});
  } else if (entityType === 'overtime') {
    await env.DB.prepare(
      'UPDATE overtime_requests SET sla_remind_at = ?, sla_escalate_at = ?, escalation_level = 0 WHERE id = ?'
    ).bind(remindAt, escalateAt, entityId).run().catch(() => {});
  } else if (entityType === 'wfh') {
    await env.DB.prepare(
      'UPDATE attendance SET wfh_sla_remind_at = ?, wfh_sla_escalate_at = ?, wfh_escalation_level = 0 WHERE id = ?'
    ).bind(remindAt, escalateAt, entityId).run().catch(() => {});
  }

  const approvers = await resolveApproverEmails(env, applicant?.department || '');
  const webhookResult = await dispatchApprovalWebhook(env, 'approval.submitted', {
    entity_type: entityType,
    entity_id: entityId,
    remind_delay_hours: remindHours,
    escalate_delay_hours: escalateHours,
    sla_remind_at: remindAt,
    sla_escalate_at: escalateAt,
    callback_url_path: '/api/integrations/approvals/escalation-step',
    applicant: {
      id: applicant?.id || null,
      name: applicant?.full_name || '',
      employee_code: applicant?.employee_code || '',
      department: applicant?.department || '',
      email: applicant?.email || '',
    },
    request_summary: summary,
    start_date: startDate,
    end_date: endDate,
    manager_recipients: approvers.managers,
    escalation_recipients: approvers.hcns_bgd,
  }, fetchImpl);

  return {
    ok: true,
    sla_remind_at: remindAt,
    sla_escalate_at: escalateAt,
    webhook: webhookResult,
  };
}

/**
 * Processes a 24h Reminder or 48h Escalation step (triggered by n8n Wait callback
 * or by automatic overdue sweep). Skips cleanly if the request is already resolved.
 */
export async function processEscalationStep(env, { entityType, entityId, step, fetchImpl = fetch }) {
  await ensureApprovalAutomationSchema(env);
  if (!['leave', 'overtime', 'wfh'].includes(entityType)) {
    return { ok: false, error: 'entity_type không hợp lệ (leave | overtime | wfh)', status: 400 };
  }
  if (!['remind_24h', 'escalate_48h'].includes(step)) {
    return { ok: false, error: 'step không hợp lệ (remind_24h | escalate_48h)', status: 400 };
  }

  let row = null;
  let isPending = false;
  let currentLevel = 0;
  let dept = '';
  let applicantName = '';
  let label = '';

  if (entityType === 'leave') {
    row = await env.DB.prepare(
      'SELECT lr.*, u.full_name AS employee_name, u.department FROM leave_requests lr LEFT JOIN users u ON u.id = lr.employee_id WHERE lr.id = ?'
    ).bind(entityId).first();
    if (!row) return { ok: false, error: 'Không tìm thấy đơn nghỉ phép', status: 404 };
    isPending = row.status === 'pending' || row.status === 'pending_director';
    currentLevel = Number(row.escalation_level || 0);
    dept = row.department || '';
    applicantName = row.employee_name || `Nhân viên #${row.employee_id}`;
    label = `Đơn nghỉ phép/WFH #${entityId} (${row.start_date} → ${row.end_date})`;
  } else if (entityType === 'overtime') {
    row = await env.DB.prepare(
      'SELECT o.*, u.full_name AS employee_name, u.department FROM overtime_requests o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
    ).bind(entityId).first();
    if (!row) return { ok: false, error: 'Không tìm thấy đơn OT', status: 404 };
    isPending = row.status === 'pending';
    currentLevel = Number(row.escalation_level || 0);
    dept = row.department || '';
    applicantName = row.employee_name || `Nhân viên #${row.user_id}`;
    label = `Đơn làm thêm giờ (OT) #${entityId}`;
  } else if (entityType === 'wfh') {
    row = await env.DB.prepare(
      'SELECT a.*, u.full_name AS employee_name, u.department FROM attendance a LEFT JOIN users u ON u.id = a.user_id WHERE a.id = ?'
    ).bind(entityId).first();
    if (!row) return { ok: false, error: 'Không tìm thấy đăng ký WFH', status: 404 };
    isPending = row.wfh_status === 'pending';
    currentLevel = Number(row.wfh_escalation_level || 0);
    dept = row.department || '';
    applicantName = row.employee_name || `Nhân viên #${row.user_id}`;
    label = `Đơn đăng ký WFH #${entityId} (ngày ${row.date})`;
  }

  if (!isPending) {
    return {
      ok: true,
      skipped: true,
      should_send_email: false,
      reason: 'already_resolved',
      entity_type: entityType,
      entity_id: entityId,
    };
  }

  const targetLevel = step === 'escalate_48h' ? 2 : 1;
  if (currentLevel >= targetLevel) {
    return {
      ok: true,
      skipped: true,
      should_send_email: false,
      reason: 'already_processed_level',
      escalation_level: currentLevel,
    };
  }

  const nowIso = new Date().toISOString();
  const approvers = await resolveApproverEmails(env, dept);
  const recipients = targetLevel === 1
    ? (approvers.managers.length ? approvers.managers : approvers.hcns_bgd)
    : approvers.hcns_bgd;
  const recipientEmails = recipients.map(r => r.email).filter(Boolean);

  if (entityType === 'leave') {
    if (targetLevel === 1) {
      await env.DB.prepare(
        'UPDATE leave_requests SET escalation_level = 1, reminded_at = ? WHERE id = ?'
      ).bind(nowIso, entityId).run();
    } else {
      await env.DB.prepare(
        "UPDATE leave_requests SET escalation_level = 2, escalated_at = ?, escalated_to = 'HCNS / BGĐ', current_approver = 'HCNS / BGĐ (Leo thang 48h)' WHERE id = ?"
      ).bind(nowIso, entityId).run();
    }
  } else if (entityType === 'overtime') {
    if (targetLevel === 1) {
      await env.DB.prepare(
        'UPDATE overtime_requests SET escalation_level = 1, reminded_at = ? WHERE id = ?'
      ).bind(nowIso, entityId).run();
    } else {
      await env.DB.prepare(
        "UPDATE overtime_requests SET escalation_level = 2, escalated_at = ?, escalated_to = 'HCNS / BGĐ' WHERE id = ?"
      ).bind(nowIso, entityId).run();
    }
  } else if (entityType === 'wfh') {
    if (targetLevel === 1) {
      await env.DB.prepare(
        'UPDATE attendance SET wfh_escalation_level = 1, wfh_reminded_at = ? WHERE id = ?'
      ).bind(nowIso, entityId).run();
    } else {
      await env.DB.prepare(
        'UPDATE attendance SET wfh_escalation_level = 2, wfh_escalated_at = ? WHERE id = ?'
      ).bind(nowIso, entityId).run();
    }
  }

  const subject = targetLevel === 1
    ? `[Nhắc duyệt 24h] ${label} của ${applicantName} đang chờ phê duyệt`
    : `[Leo thang 48h → HCNS/BGĐ] ${label} của ${applicantName} quá hạn duyệt`;
  const message = targetLevel === 1
    ? `${label} do ${applicantName} (${dept || '—'}) gửi đã quá 24 giờ chưa được phê duyệt. Vui lòng xem xét và xử lý sớm trên NetViet HR.`
    : `${label} do ${applicantName} (${dept || '—'}) gửi đã quá 48 giờ chưa được Quản lý bộ phận xử lý và đã tự động leo thang lên HCNS / Ban Giám Đốc.`;

  // Create in-app notifications for recipients (best-effort)
  for (const r of recipients) {
    try {
      await env.DB.prepare(
        "INSERT INTO notifications (user_id, type, title, message, is_read, created_at) VALUES (?, ?, ?, ?, 0, datetime('now','localtime'))"
      ).bind(r.id, targetLevel === 2 ? 'approval_escalation' : 'approval_reminder', subject, message).run();
    } catch (_) {}
  }

  // Log escalation event
  try {
    await env.DB.prepare(
      'INSERT INTO approval_escalation_logs (entity_type, entity_id, step, escalation_level, recipients, webhook_status) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(entityType, entityId, step, targetLevel, recipientEmails.join(', '), 'ready').run();
  } catch (_) {}

  try {
    await recordAuditEvent(env, {
      category: entityType === 'overtime' ? 'overtime' : 'leave',
      action: targetLevel === 2 ? 'approval.escalated_48h' : 'approval.reminded_24h',
      severity: targetLevel === 2 ? 'warning' : 'info',
      status: 'success',
      actor: { id: null, full_name: 'Approval Escalation Bot', role: 'system' },
      target_type: entityType,
      target_id: entityId,
      target_label: label,
      summary: message,
      after: { step, escalation_level: targetLevel, recipients: recipientEmails },
    });
  } catch (_) {}

  return {
    ok: true,
    skipped: false,
    should_send_email: recipientEmails.length > 0,
    entity_type: entityType,
    entity_id: entityId,
    step,
    escalation_level: targetLevel,
    recipients: recipientEmails,
    email_payload: {
      to: recipientEmails.join(', '),
      subject,
      text: message,
    },
  };
}

/**
 * Lazy sweep: checks pending Leave & OT requests whose 24h or 48h SLA has elapsed
 * and advances them automatically so UI and in-app notifications stay accurate.
 */
export async function sweepOverdueApprovals(env) {
  await ensureApprovalAutomationSchema(env);
  const nowIso = new Date().toISOString();
  let updated = 0;

  // 1. Leave requests overdue 48h
  const { results: leaveEsc = [] } = await env.DB.prepare(
    "SELECT id FROM leave_requests WHERE status IN ('pending','pending_director') AND escalation_level < 2 AND sla_escalate_at != '' AND sla_escalate_at <= ?"
  ).bind(nowIso).all().catch(() => ({ results: [] }));
  for (const r of leaveEsc) {
    const res = await processEscalationStep(env, { entityType: 'leave', entityId: r.id, step: 'escalate_48h' });
    if (res.ok && !res.skipped) updated += 1;
  }

  // 2. Leave requests overdue 24h
  const { results: leaveRem = [] } = await env.DB.prepare(
    "SELECT id FROM leave_requests WHERE status IN ('pending','pending_director') AND escalation_level = 0 AND sla_remind_at != '' AND sla_remind_at <= ?"
  ).bind(nowIso).all().catch(() => ({ results: [] }));
  for (const r of leaveRem) {
    const res = await processEscalationStep(env, { entityType: 'leave', entityId: r.id, step: 'remind_24h' });
    if (res.ok && !res.skipped) updated += 1;
  }

  // 3. Overtime requests overdue 48h & 24h
  const { results: otEsc = [] } = await env.DB.prepare(
    "SELECT id FROM overtime_requests WHERE status = 'pending' AND escalation_level < 2 AND sla_escalate_at != '' AND sla_escalate_at <= ?"
  ).bind(nowIso).all().catch(() => ({ results: [] }));
  for (const r of otEsc) {
    const res = await processEscalationStep(env, { entityType: 'overtime', entityId: r.id, step: 'escalate_48h' });
    if (res.ok && !res.skipped) updated += 1;
  }

  const { results: otRem = [] } = await env.DB.prepare(
    "SELECT id FROM overtime_requests WHERE status = 'pending' AND escalation_level = 0 AND sla_remind_at != '' AND sla_remind_at <= ?"
  ).bind(nowIso).all().catch(() => ({ results: [] }));
  for (const r of otRem) {
    const res = await processEscalationStep(env, { entityType: 'overtime', entityId: r.id, step: 'remind_24h' });
    if (res.ok && !res.skipped) updated += 1;
  }

  return updated;
}
