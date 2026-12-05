import { json, err } from '../lib/response.js';
import { AttendanceService } from '../services/attendance.service.js';
import { recordAuditEvent } from '../services/audit-log.service.js';

export const AttendanceController = {
  async list(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.list(ctx.env, url, ctx.me, deps);
    return json(res);
  },

  async listEmployees(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.listEmployees(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async myCompliance(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.myCompliance(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async today(ctx, deps) {
    const res = await AttendanceService.today(ctx.env, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async register(ctx, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.register(ctx.env, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async checkin(ctx, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.checkin(ctx.env, b, ctx.me, ctx.request, deps);
    if (res.error) return err(res.status || 400, res.error);
    const flagged = Boolean(res.requires_review || res.attendance?.checkin_requires_review);
    if (flagged) {
      await recordAuditEvent(ctx.env, {
        category: 'attendance',
        action: 'attendance.checkin_outside_geofence',
        severity: 'warning',
        status: 'success',
        actor: ctx.me,
        target_type: 'attendance',
        target_id: res.attendance?.id || res.id,
        target_label: `${ctx.me?.full_name || ''} (${res.attendance?.date || ''})`.trim(),
        summary: `${ctx.me?.full_name} chấm công vào ngoài bán kính cho phép — cần quản trị viên duyệt vị trí`,
        after: { distance_meters: res.attendance?.checkin_distance_meters, geofence_status: res.attendance?.checkin_geofence_status },
        request: ctx.request,
      });
    }
    return json(res);
  },

  async checkout(ctx, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.checkout(ctx.env, b, ctx.me, ctx.request, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async checkinPoints(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.checkinPoints(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async locationReview(ctx, aid, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.locationReview(ctx.env, aid, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'attendance',
      action: `attendance.location_review_${b.decision || b.status || 'updated'}`,
      severity: 'info',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance',
      target_id: aid,
      target_label: `Chấm công #${aid}`,
      summary: `${ctx.me?.full_name} xét duyệt vị trí GPS chấm công #${aid} (${b.decision || b.status || 'reviewed'})`,
      after: { decision: b.decision || b.status, note: b.note || '' },
      request: ctx.request,
    });
    return json(res);
  },

  async uploadWfhProof(ctx, deps) {
    const form = await ctx.request.formData().catch(() => null);
    const res = await AttendanceService.uploadWfhProof(ctx.env, form, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async serveWfhProof(ctx, docId, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.getWfhProofFile(ctx.env, url, docId, ctx.me, deps);
    if (res instanceof Response) return res;
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async updateWfhProof(ctx, aid, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.updateWfhProof(ctx.env, aid, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async listWfhRequests(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.listWfhRequests(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async decideWfh(ctx, aid, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.decideWfh(ctx.env, aid, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    const decision = b.decision || b.status || 'updated';
    await recordAuditEvent(ctx.env, {
      category: 'attendance',
      action: `attendance.wfh_${decision}`,
      severity: decision === 'rejected' ? 'warning' : 'info',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance',
      target_id: aid,
      target_label: `Đơn WFH #${aid}`,
      summary: `${ctx.me?.full_name} ${decision === 'approved' ? 'phê duyệt' : 'từ chối'} đơn WFH #${aid}`,
      after: { decision, note: b.note || b.review_note || '' },
      request: ctx.request,
    });
    return json(res);
  },

  async updateRecord(ctx, aid, deps) {
    const b = await ctx.request.json().catch(() => ({}));
    const beforeRec = await ctx.env.DB.prepare(
      'SELECT id, user_id, date, checkin_time, checkout_time, status, work_hours, work_type, note FROM attendance WHERE id = ?'
    ).bind(aid).first().catch(() => null);
    const res = await AttendanceService.updateRecord(ctx.env, aid, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    const afterRec = await ctx.env.DB.prepare(
      'SELECT id, user_id, date, checkin_time, checkout_time, status, work_hours, work_type, note FROM attendance WHERE id = ?'
    ).bind(aid).first().catch(() => null);
    await recordAuditEvent(ctx.env, {
      category: 'attendance',
      action: 'attendance.record_updated',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance',
      target_id: aid,
      target_label: `Chấm công #${aid} (${afterRec?.date || beforeRec?.date || ''})`,
      summary: `${ctx.me?.full_name} điều chỉnh dữ liệu chấm công #${aid} ngày ${afterRec?.date || beforeRec?.date || ''}`,
      before: beforeRec,
      after: afterRec,
      request: ctx.request,
    });
    return json(res);
  },

  async deleteRecord(ctx, aid, deps) {
    const beforeRec = await ctx.env.DB.prepare(
      'SELECT id, user_id, date, checkin_time, checkout_time, status, work_hours, work_type FROM attendance WHERE id = ?'
    ).bind(aid).first().catch(() => null);
    const res = await AttendanceService.deleteRecord(ctx.env, aid, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'attendance',
      action: 'attendance.record_deleted',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance',
      target_id: aid,
      target_label: `Chấm công #${aid} (${beforeRec?.date || ''})`,
      summary: `${ctx.me?.full_name} đã xóa bản ghi chấm công #${aid} (${beforeRec?.date || ''})`,
      before: beforeRec,
      request: ctx.request,
    });
    return json(res);
  },

  async summary(ctx, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.summary(ctx.env, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async employeeSummary(ctx, eid, deps) {
    const url = new URL(ctx.request.url);
    const res = await AttendanceService.employeeSummary(ctx.env, eid, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    return json(res);
  },

  async batchAdd(ctx, deps) {
    const url = new URL(ctx.request.url);
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.batchAdd(ctx.env, b, url, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'attendance',
      action: 'attendance.batch_added',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance',
      target_label: `Cập nhật hàng loạt chấm công`,
      summary: `${ctx.me?.full_name} thực hiện thêm/chỉnh chấm công hàng loạt`,
      after: { count: Array.isArray(b.records || b.items) ? (b.records || b.items).length : undefined },
      request: ctx.request,
    });
    return json(res);
  },

  async listLocations(ctx) {
    const res = await AttendanceService.listLocations(ctx.env);
    if (res.error) return err(res.status || 400, res.error);
    return json(res, res.status || 200);
  },

  async verifyLocation(ctx) {
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.verifyLocation(ctx.env, b);
    return json(res);
  },

  async createLocation(ctx, deps) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const b = await ctx.request.json().catch(() => ({}));
    const res = await AttendanceService.createLocation(ctx.env, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'geofence.location_created',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance_location',
      target_id: res.id || res.location?.id,
      target_label: b.name || 'Địa điểm chấm công',
      summary: `${ctx.me?.full_name} thêm mới địa điểm chấm công GPS "${b.name || ''}" (bán kính ${b.radius_meters || 100}m)`,
      after: b,
      request: ctx.request,
    });
    return json(res);
  },

  async updateLocation(ctx, id, deps) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const b = await ctx.request.json().catch(() => ({}));
    const beforeLoc = await ctx.env.DB.prepare('SELECT * FROM attendance_locations WHERE id = ?').bind(id).first().catch(() => null);
    const res = await AttendanceService.updateLocation(ctx.env, id, b, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'geofence.location_updated',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance_location',
      target_id: id,
      target_label: b.name || beforeLoc?.name || `Địa điểm #${id}`,
      summary: `${ctx.me?.full_name} cập nhật cấu hình Geofence địa điểm "${b.name || beforeLoc?.name || id}"`,
      before: beforeLoc,
      after: b,
      request: ctx.request,
    });
    return json(res);
  },

  async deleteLocation(ctx, id, deps) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const beforeLoc = await ctx.env.DB.prepare('SELECT * FROM attendance_locations WHERE id = ?').bind(id).first().catch(() => null);
    const res = await AttendanceService.deleteLocation(ctx.env, id, ctx.me, deps);
    if (res.error) return err(res.status || 400, res.error);
    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'geofence.location_deleted',
      severity: 'critical',
      status: 'success',
      actor: ctx.me,
      target_type: 'attendance_location',
      target_id: id,
      target_label: beforeLoc?.name || `Địa điểm #${id}`,
      summary: `${ctx.me?.full_name} đã xóa địa điểm chấm công GPS "${beforeLoc?.name || id}"`,
      before: beforeLoc,
      request: ctx.request,
    });
    return json(res);
  }
};
