import { json, err } from '../lib/response.js';
import { recordAuditEvent } from '../services/audit-log.service.js';
import {
  listAssets,
  createAsset,
  revealAssetCredential,
  getAssetHistory,
  updateAsset,
  deleteAsset,
} from '../services/assets.service.js';

export const AssetsController = {
  async list({ env, me }) {
    const assets = await listAssets(env, me);
    return json({ assets });
  },

  async create({ env, request, me }) {
    const b = await request.json().catch(() => ({}));
    const result = await createAsset(env, me, b);
    if (result.error) return err(result.status || 400, result.error);
    await recordAuditEvent(env, {
      category: 'assets',
      action: 'assets.created',
      severity: 'info',
      status: 'success',
      actor: me,
      target_type: 'asset',
      target_id: result.id || result.asset?.id,
      target_label: b.asset_name || 'Tài sản bàn giao',
      summary: `${me?.full_name} tạo mới hạng mục bàn giao tài sản "${b.asset_name || ''}"`,
      after: { asset_name: b.asset_name, platform: b.platform, user_id: b.user_id },
      request,
    });
    return json(result);
  },

  async revealCredential({ env, request, me }, aid) {
    const result = await revealAssetCredential(env, me, aid);
    if (result.error) return err(result.status || 400, result.error);
    await recordAuditEvent(env, {
      category: 'security',
      action: 'assets.credential_revealed',
      severity: 'critical',
      status: 'success',
      actor: me,
      target_type: 'asset',
      target_id: aid,
      target_label: `Tài sản #${aid}`,
      summary: `${me?.full_name} giải mã & xem thông tin mật khẩu tài khoản bàn giao #${aid}`,
      request,
    });
    return json(result);
  },

  async history({ env, me }, aid) {
    const result = await getAssetHistory(env, me, aid);
    if (result.error) return err(result.status || 400, result.error);
    return json(result);
  },

  async update({ env, request, me }, aid) {
    const b = await request.json().catch(() => ({}));
    const result = await updateAsset(env, me, aid, b);
    if (result.error) return err(result.status || 400, result.error);
    await recordAuditEvent(env, {
      category: 'assets',
      action: 'assets.updated',
      severity: 'info',
      status: 'success',
      actor: me,
      target_type: 'asset',
      target_id: aid,
      target_label: b.asset_name || `Tài sản #${aid}`,
      summary: `${me?.full_name} cập nhật hạng mục bàn giao tài sản #${aid}`,
      after: { asset_name: b.asset_name, status: b.status },
      request,
    });
    return json(result);
  },

  async delete({ env, request, me }, aid) {
    const beforeAsset = await env.DB.prepare('SELECT id, asset_name, platform, user_id FROM asset_handovers WHERE id = ?').bind(aid).first().catch(() => null);
    const result = await deleteAsset(env, me, aid);
    if (result.error) return err(result.status || 400, result.error);
    await recordAuditEvent(env, {
      category: 'assets',
      action: 'assets.deleted',
      severity: 'warning',
      status: 'success',
      actor: me,
      target_type: 'asset',
      target_id: aid,
      target_label: beforeAsset?.asset_name || `Tài sản #${aid}`,
      summary: `${me?.full_name} đã xóa hạng mục bàn giao tài sản "${beforeAsset?.asset_name || aid}"`,
      before: beforeAsset,
      request,
    });
    return json(result);
  }
};
