import { json, err } from '../lib/response.js';
import {
  AUDIT_SHARED_SECRET,
  saveIngestedLog,
  fetchAuditLogs,
  clearAuditLogs,
  renderAuditUiHtml
} from '../services/security-audit.service.js';
import {
  queryEnterpriseAuditLogs,
  getEnterpriseAuditLogById,
  exportEnterpriseAuditLogsCsv,
  recordAuditEvent,
} from '../services/audit-log.service.js';

export const AuditController = {
  /**
   * Endpoint nhận log từ Production chuyển sang Demo (giữ nguyên tương thích ngược)
   * POST /api/audit/ingest
   */
  async ingest(ctx) {
    const secret = ctx.request.headers.get('x-audit-secret');
    if (secret !== AUDIT_SHARED_SECRET) {
      return err(403, 'Forbidden: Invalid audit secret');
    }
    const log = await ctx.request.json().catch(() => null);
    if (!log) return err(400, 'Invalid log payload');

    const res = await saveIngestedLog(ctx.env, log);
    if (res.error) return err(500, res.error);
    return json({ ok: true, id: res.id });
  },

  /**
   * Endpoint lấy danh sách security log trên Demo (giữ nguyên tương thích ngược)
   * GET /api/audit/logs
   */
  async getLogs(ctx) {
    const url = new URL(ctx.request.url);
    const limit = Number(url.searchParams.get('limit')) || 100;
    const offset = Number(url.searchParams.get('offset')) || 0;
    const eventType = url.searchParams.get('eventType') || '';
    const search = url.searchParams.get('search') || '';

    const logs = await fetchAuditLogs(ctx.env, { limit, offset, eventType, search });
    return json({ success: true, count: logs.length, logs });
  },

  /**
   * Endpoint xoá security logs trên Demo
   * DELETE /api/audit/logs
   */
  async clearLogs(ctx) {
    await clearAuditLogs(ctx.env);
    return json({ ok: true, message: 'Audit logs cleared' });
  },

  /**
   * Trả về giao diện Security Audit Dashboard độc lập trên Demo
   * GET /audit
   */
  renderUi() {
    return new Response(renderAuditUiHtml(), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  },

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * ENTERPRISE AUDIT LOGS API (Phân quyền 5-Tier Role Matrix: Admin, BGD, HCNS)
   * ═══════════════════════════════════════════════════════════════════════
   */
  resolveViewerScope(me, { isAdmin = false, isBgd = () => false, isHcns = () => false } = {}) {
    if (!me) return null;
    if (isAdmin || me.role === 'admin' || isBgd(me)) return 'all';
    if (isHcns(me)) return 'hr';
    return null;
  },

  /**
   * GET /api/audit-logs
   */
  async listEnterpriseLogs(ctx, roleDeps = {}) {
    const scope = this.resolveViewerScope(ctx.me, { isAdmin: ctx.isAdmin, ...roleDeps });
    if (!scope) {
      await recordAuditEvent(ctx.env, {
        category: 'security',
        action: 'security.unauthorized_audit_access',
        severity: 'critical',
        status: 'blocked',
        actor: ctx.me,
        target_type: 'audit_logs',
        summary: `Chặn truy cập trái phép vào Nhật ký kiểm toán từ ${ctx.me?.full_name || 'Unknown'} (${ctx.me?.role || ''})`,
        request: ctx.request,
      });
      return err(403, 'Chỉ Quản trị viên, Ban Giám Đốc hoặc Phòng HCNS mới có quyền truy cập Nhật ký kiểm toán');
    }

    const url = new URL(ctx.request.url);
    const filters = {
      page: url.searchParams.get('page') || '1',
      page_size: url.searchParams.get('page_size') || url.searchParams.get('limit') || '25',
      category: url.searchParams.get('category') || 'all',
      severity: url.searchParams.get('severity') || 'all',
      status: url.searchParams.get('status') || 'all',
      action: url.searchParams.get('action') || '',
      actor_id: url.searchParams.get('actor_id') || '',
      date_from: url.searchParams.get('date_from') || '',
      date_to: url.searchParams.get('date_to') || '',
      search: url.searchParams.get('search') || '',
    };

    const data = await queryEnterpriseAuditLogs(ctx.env, filters, scope);
    return json({ success: true, viewer_scope: scope, ...data });
  },

  /**
   * GET /api/audit-logs/:id
   */
  async getEnterpriseLogDetail(ctx, logId, roleDeps = {}) {
    const scope = this.resolveViewerScope(ctx.me, { isAdmin: ctx.isAdmin, ...roleDeps });
    if (!scope) {
      return err(403, 'Không có quyền xem chi tiết nhật ký kiểm toán');
    }

    const log = await getEnterpriseAuditLogById(ctx.env, logId, scope);
    if (!log) return err(404, 'Không tìm thấy bản ghi nhật ký kiểm toán');
    return json({ success: true, log });
  },

  /**
   * GET /api/audit-logs/export.csv
   */
  async exportEnterpriseLogsCsv(ctx, roleDeps = {}) {
    const scope = this.resolveViewerScope(ctx.me, { isAdmin: ctx.isAdmin, ...roleDeps });
    if (!scope) {
      return err(403, 'Chỉ Quản trị viên, Ban Giám Đốc hoặc Phòng HCNS được xuất dữ liệu kiểm toán');
    }

    const url = new URL(ctx.request.url);
    const filters = {
      category: url.searchParams.get('category') || 'all',
      severity: url.searchParams.get('severity') || 'all',
      status: url.searchParams.get('status') || 'all',
      action: url.searchParams.get('action') || '',
      actor_id: url.searchParams.get('actor_id') || '',
      date_from: url.searchParams.get('date_from') || '',
      date_to: url.searchParams.get('date_to') || '',
      search: url.searchParams.get('search') || '',
      max_rows: url.searchParams.get('max_rows') || '2000',
    };

    const csv = await exportEnterpriseAuditLogsCsv(ctx.env, filters, scope);
    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');

    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'audit.exported_csv',
      severity: 'info',
      status: 'success',
      actor: ctx.me,
      target_type: 'audit_logs',
      target_label: `nhat-ky-kiem-toan-${dateTag}.csv`,
      summary: `${ctx.me?.full_name} xuất báo cáo CSV Nhật ký kiểm toán hệ thống`,
      metadata: filters,
      request: ctx.request,
    });

    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="nhat-ky-kiem-toan-${dateTag}.csv"`,
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};
