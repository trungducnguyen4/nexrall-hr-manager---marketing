import { json, err } from '../lib/response.js';
import { LeaveService } from '../services/leave.service.js';
import { recordAuditEvent } from '../services/audit-log.service.js';

export const LeaveController = {
  async listTypes(ctx) {
    const url = new URL(ctx.request.url);
    const res = await LeaveService.listTypes(ctx.env, url);
    return json(res);
  },

  async createType(ctx, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await LeaveService.createType(ctx.env, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async updateType(ctx, id, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await LeaveService.updateType(ctx.env, id, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async deleteType(ctx, id, deps) {
    const res = await LeaveService.deleteType(ctx.env, id, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async getBalances(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await LeaveService.getBalances(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async adjustBalance(ctx, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await LeaveService.adjustBalance(ctx.env, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'leave',
      action: 'leave.balance_adjusted',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'leave_balance',
      target_id: b.user_id,
      target_label: `Quỹ phép User #${b.user_id} (${b.leave_type_code || 'annual'})`,
      summary: `${ctx.me?.full_name} điều chỉnh quỹ phép của nhân sự #${b.user_id} (${b.delta_days ?? b.available_days ?? ''} ngày)`,
      after: b,
      request: ctx.request,
    });
    return json(res);
  },

  async uploadDocument(ctx, deps) {
    const form = await ctx.request.formData().catch(() => null);
    const res = await LeaveService.uploadDocument(ctx.env, form, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async listRequests(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await LeaveService.listRequests(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async createRequest(ctx, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await LeaveService.createRequest(ctx.env, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'leave',
      action: 'leave.request_created',
      severity: 'info',
      status: 'success',
      actor: ctx.me,
      target_type: 'leave_request',
      target_id: res.id || res.request?.id,
      target_label: `Đơn nghỉ phép ${b.start_date || ''} → ${b.end_date || ''}`,
      summary: `${ctx.me?.full_name} nộp đơn xin nghỉ phép (${b.type || 'annual'}) từ ${b.start_date || ''} đến ${b.end_date || ''}`,
      after: { type: b.type, start_date: b.start_date, end_date: b.end_date, reason: b.reason },
      request: ctx.request,
    });
    return json(res);
  },

  async listDocuments(ctx, leaveId, deps) {
    const res = await LeaveService.listDocuments(ctx.env, leaveId, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async getDocumentFile(ctx, leaveId, documentId, deps) {
    const url = new URL(ctx.request.url);
    const res = await LeaveService.getDocumentFile(ctx.env, url, leaveId, documentId, ctx.me, deps);
    if (res instanceof Response) return res;
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async updateRequest(ctx, id, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const beforeLeave = await ctx.env.DB.prepare('SELECT id, employee_id, type, start_date, end_date, status, approval_level FROM leave_requests WHERE id = ?').bind(id).first().catch(() => null);
    const res = await LeaveService.updateRequest(ctx.env, id, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    const afterLeave = await ctx.env.DB.prepare('SELECT id, employee_id, type, start_date, end_date, status, approval_level FROM leave_requests WHERE id = ?').bind(id).first().catch(() => null);
    const statusAction = b.status || b.action || afterLeave?.status || 'updated';
    await recordAuditEvent(ctx.env, {
      category: 'leave',
      action: `leave.request_${statusAction}`,
      severity: statusAction === 'rejected' ? 'warning' : 'info',
      status: 'success',
      actor: ctx.me,
      target_type: 'leave_request',
      target_id: id,
      target_label: `Đơn nghỉ phép #${id}`,
      summary: `${ctx.me?.full_name} cập nhật/xét duyệt đơn nghỉ phép #${id} → trạng thái "${afterLeave?.status || statusAction}"`,
      before: beforeLeave,
      after: afterLeave,
      request: ctx.request,
    });
    return json(res);
  },

  async deleteRequest(ctx, id, deps) {
    const beforeLeave = await ctx.env.DB.prepare('SELECT id, employee_id, type, start_date, end_date, status FROM leave_requests WHERE id = ?').bind(id).first().catch(() => null);
    const res = await LeaveService.deleteRequest(ctx.env, id, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'leave',
      action: 'leave.request_deleted',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'leave_request',
      target_id: id,
      target_label: `Đơn nghỉ phép #${id}`,
      summary: `${ctx.me?.full_name} đã xóa đơn nghỉ phép #${id}`,
      before: beforeLeave,
      request: ctx.request,
    });
    return json(res);
  },

  async listHolidays(ctx) {
    const res = await LeaveService.listHolidays(ctx.env);
    return json(res);
  },

  async createHoliday(ctx) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const b = await ctx.request.json().catch(() => ({}));
    const res = await LeaveService.createHoliday(ctx.env, b, ctx.me);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async updateHoliday(ctx, id) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const b = await ctx.request.json().catch(() => ({}));
    const res = await LeaveService.updateHoliday(ctx.env, id, b, ctx.me);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async deleteHoliday(ctx, id) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const res = await LeaveService.deleteHoliday(ctx.env, id, ctx.me);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  }
};
