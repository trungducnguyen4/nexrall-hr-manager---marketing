import { json, err } from '../lib/response.js';
import { WifiService, isPrivateNetworkRule } from '../services/wifi.service.js';
import { recordAuditEvent } from '../services/audit-log.service.js';

export const WifiController = {
  async list(ctx) {
    const list = await WifiService.getWhitelist(ctx.env);
    return json({ whitelist: list });
  },

  async create(ctx, currentIpInfoFn, ipMatchesRuleFn) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const b = await ctx.request.json().catch(() => ({}));
    const ipInfo = await currentIpInfoFn(ctx.env, ctx.request);
    const requestedIp = String(b.ip_range || ipInfo.ip).trim();
    const rules = String(requestedIp || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!rules.length) return err(400, 'Nhập ít nhất một Public IP hoặc dải mạng công khai.');
    if (rules.some(isPrivateNetworkRule)) return err(400, 'Không sử dụng IP nội bộ, router hoặc dải private cho mạng văn phòng.');
    const hasCurrentIp = rules.some(rule => ipMatchesRuleFn(ipInfo.ip, rule));
    const warning = hasCurrentIp ? null : `IP backend đang nhận là ${ipInfo.ip} — không nằm trong dải vừa lưu. Nếu IP này không phải IP văn phòng, việc chấm công có thể bị gián đoạn.`;
    
    const id = await WifiService.addWhitelist(ctx.env, {
      wifi_name: b.wifi_name,
      ip_range: requestedIp || ipInfo.ip,
      description: b.description
    });
    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'wifi.whitelist_created',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'wifi_whitelist',
      target_id: id,
      target_label: `${b.wifi_name || 'Mạng VP'} (${requestedIp || ipInfo.ip})`,
      summary: `${ctx.me?.full_name} thêm dải IP mạng văn phòng "${b.wifi_name || ''}": ${requestedIp || ipInfo.ip}`,
      after: { id, wifi_name: b.wifi_name, ip_range: requestedIp || ipInfo.ip },
      request: ctx.request,
    });
    return json({ ok: true, id, warning });
  },

  async update(ctx, id) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const b = await ctx.request.json().catch(() => ({}));
    const requestedIp = String(b.ip_range || '').trim();
    if (!requestedIp || requestedIp.split(',').some(isPrivateNetworkRule)) {
      return err(400, 'Nhập Public IP/dải mạng hợp lệ; không sử dụng IP nội bộ, router hoặc dải private.');
    }
    const beforeWifi = await ctx.env.DB.prepare('SELECT * FROM wifi_whitelist WHERE id = ?').bind(id).first().catch(() => null);
    await WifiService.updateWhitelist(ctx.env, id, b);
    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'wifi.whitelist_updated',
      severity: 'warning',
      status: 'success',
      actor: ctx.me,
      target_type: 'wifi_whitelist',
      target_id: id,
      target_label: `${b.wifi_name || beforeWifi?.wifi_name || 'Mạng VP'} (${requestedIp})`,
      summary: `${ctx.me?.full_name} cập nhật dải IP mạng văn phòng #${id}: ${requestedIp}`,
      before: beforeWifi,
      after: b,
      request: ctx.request,
    });
    return json({ ok: true });
  },

  async remove(ctx, id) {
    if (!ctx.isAdmin) return err(403, 'Không có quyền');
    const beforeWifi = await ctx.env.DB.prepare('SELECT * FROM wifi_whitelist WHERE id = ?').bind(id).first().catch(() => null);
    await WifiService.deleteWhitelist(ctx.env, id);
    await recordAuditEvent(ctx.env, {
      category: 'security',
      action: 'wifi.whitelist_deleted',
      severity: 'critical',
      status: 'success',
      actor: ctx.me,
      target_type: 'wifi_whitelist',
      target_id: id,
      target_label: `${beforeWifi?.wifi_name || 'Mạng VP'} (${beforeWifi?.ip_range || id})`,
      summary: `${ctx.me?.full_name} xóa dải IP mạng văn phòng "${beforeWifi?.wifi_name || id}"`,
      before: beforeWifi,
      request: ctx.request,
    });
    return json({ ok: true });
  }
};
