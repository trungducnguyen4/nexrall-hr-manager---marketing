import { api } from '../api.js';
import { esc, toast, openModal, closeModal, loadingHTML, emptyHTML, canAccessAuditLogs } from '../utils.js';
import { icon } from '../icons.js';

const PAGE_SIZE = 20;

const CATEGORY_META = {
  all: { label: 'Tất cả phân hệ', icon: 'list' },
  auth: { label: 'Xác thực & Phiên', icon: 'keyRound' },
  users: { label: 'Hồ sơ & Phân quyền', icon: 'users' },
  attendance: { label: 'Chấm công & Vị trí', icon: 'clock3' },
  leave: { label: 'Nghỉ phép', icon: 'calendarDays' },
  overtime: { label: 'Làm thêm giờ (OT)', icon: 'hourglass' },
  payroll: { label: 'Bảng lương & Phiếu lương', icon: 'banknote' },
  assets: { label: 'Tài sản & Bàn giao', icon: 'link' },
  ai: { label: 'AI Copilot Actions', icon: 'sparkles' },
  security: { label: 'An ninh & Mạng', icon: 'shieldAlert' },
  system: { label: 'Cấu hình & Sao lưu', icon: 'settings' },
  db_admin: { label: 'Database Admin', icon: 'database' },
};

const SEVERITY_META = {
  info: { label: 'Thông tin', cls: 'audit-badge-info', icon: 'circleInfo' },
  warning: { label: 'Cảnh báo', cls: 'audit-badge-warning', icon: 'triangleAlert' },
  critical: { label: 'Trọng yếu', cls: 'audit-badge-critical', icon: 'shieldAlert' },
};

const STATUS_META = {
  success: { label: 'Thành công', cls: 'audit-status-success' },
  failed: { label: 'Thất bại', cls: 'audit-status-failed' },
  blocked: { label: 'Đã chặn', cls: 'audit-status-blocked' },
};

function formatAuditTime(ts) {
  if (!ts) return '—';
  const str = String(ts).trim();
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}:\d{2}:\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}`;
  const d = new Date(str);
  if (isNaN(d)) return esc(str);
  return d.toLocaleString('vi-VN', { hour12: false });
}

function renderSeverityBadge(sev) {
  const m = SEVERITY_META[sev] || SEVERITY_META.info;
  return `<span class="audit-sev-badge ${m.cls}">${icon(m.icon, 'xs')} <span>${esc(m.label)}</span></span>`;
}

function renderStatusBadge(st) {
  const m = STATUS_META[st] || STATUS_META.success;
  return `<span class="audit-st-pill ${m.cls}">${esc(m.label)}</span>`;
}

function renderCategoryChip(cat) {
  const m = CATEGORY_META[cat] || { label: cat || 'Hệ thống', icon: 'activity' };
  return `<span class="audit-cat-chip">${icon(m.icon, 'xs')} <span>${esc(m.label)}</span></span>`;
}

function computeChangedKeys(beforeObj, afterObj) {
  if (!beforeObj || !afterObj || typeof beforeObj !== 'object' || typeof afterObj !== 'object' || Array.isArray(beforeObj) || Array.isArray(afterObj)) {
    return [];
  }
  const keys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]);
  const diffs = [];
  for (const k of keys) {
    if (k === 'updated_at' || k === 'created_at' || k === 'source_synced_at') continue;
    const bv = beforeObj[k];
    const av = afterObj[k];
    if (JSON.stringify(bv ?? null) !== JSON.stringify(av ?? null)) {
      diffs.push({ key: k, before: bv, after: av });
    }
  }
  return diffs;
}

function formatJsonPretty(val) {
  if (val == null) return '—';
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch (_) {
    return String(val);
  }
}

export async function renderAuditLogs(el, me) {
  el._cleanup = () => {};

  if (!canAccessAuditLogs(me)) {
    el.innerHTML = `
      <div class="empty-state" style="padding:56px 20px;">
        <div class="empty-icon">${icon('lock', 'xl')}</div>
        <div class="empty-text" style="font-weight:600;color:var(--text);">Không có quyền truy cập Nhật ký kiểm toán</div>
        <div style="font-size:12.5px;color:var(--text-2);margin-top:6px;">Chức năng này chỉ dành cho Quản trị viên, Ban Giám Đốc và Phòng HCNS.</div>
      </div>
    `;
    return;
  }

  let state = {
    page: 1,
    category: 'all',
    severity: 'all',
    status: 'all',
    date_from: '',
    date_to: '',
    search: '',
  };

  let logs = [];
  let pagination = { page: 1, page_size: PAGE_SIZE, total: 0, total_pages: 1 };
  let stats = { total: 0, today: 0, info: 0, warning: 0, critical: 0, failed: 0 };
  let viewerScope = 'all';
  let searchTimer = null;

  const allowedCategories = Object.entries(CATEGORY_META).filter(([key]) => {
    if (me.role !== 'admin' && key === 'db_admin') return false;
    return true;
  });

  el.innerHTML = `
    <div class="audit-page-wrap">
      <div class="page-header audit-header-bar">
        <div>
          <div class="page-title" style="display:flex;align-items:center;gap:8px;">
            <span style="color:var(--primary);display:inline-flex;">${icon('shield', 'lg')}</span>
            <span>Nhật ký Kiểm toán Hệ thống</span>
          </div>
          <div class="page-sub">Truy vết bất biến toàn bộ sự kiện xác thực, phân quyền, chấm công, bảng lương &amp; an ninh dữ liệu</div>
        </div>
        <div class="audit-header-actions">
          <button id="audit-btn-export" class="btn-secondary btn-sm" type="button">
            ${icon('download', 'xs')} <span>Xuất CSV</span>
          </button>
          <button id="audit-btn-refresh" class="btn-primary btn-sm" type="button">
            ${icon('refreshCw', 'xs')} <span>Làm mới</span>
          </button>
        </div>
      </div>

      <!-- KPI Summary Strip -->
      <div class="audit-kpi-grid" id="audit-kpi-grid">
        <div class="audit-kpi-card">
          <div class="audit-kpi-label">Tổng sự kiện ghi nhận</div>
          <div class="audit-kpi-val tabular-nums" id="kpi-audit-total">—</div>
          <div class="audit-kpi-foot">Lưu trữ bất biến trên Cloudflare D1</div>
        </div>
        <div class="audit-kpi-card">
          <div class="audit-kpi-label">Phát sinh hôm nay</div>
          <div class="audit-kpi-val tabular-nums" style="color:var(--info);" id="kpi-audit-today">—</div>
          <div class="audit-kpi-foot">Theo múi giờ Việt Nam (GMT+7)</div>
        </div>
        <div class="audit-kpi-card">
          <div class="audit-kpi-label">Cảnh báo nghiệp vụ</div>
          <div class="audit-kpi-val tabular-nums" style="color:var(--warning);" id="kpi-audit-warning">—</div>
          <div class="audit-kpi-foot">Điều chỉnh lương, công, mật khẩu</div>
        </div>
        <div class="audit-kpi-card">
          <div class="audit-kpi-label">Sự kiện trọng yếu / Chặn</div>
          <div class="audit-kpi-val tabular-nums" style="color:var(--danger);" id="kpi-audit-critical">—</div>
          <div class="audit-kpi-foot" id="kpi-audit-failed-sub">Đổi quyền, xóa dữ liệu, truy cập trái phép</div>
        </div>
      </div>

      <!-- Filter Bar -->
      <div class="card audit-filter-card">
        <div class="audit-filter-grid">
          <div class="audit-search-box">
            <span class="audit-search-icon">${icon('search', 'sm')}</span>
            <input id="audit-search-input" type="text" placeholder="Tìm người thực hiện, mã NV, hành động, đối tượng, IP..." autocomplete="off" />
          </div>
          <select id="audit-cat-select" aria-label="Phân hệ">
            ${allowedCategories.map(([k, v]) => `<option value="${esc(k)}">${esc(v.label)}</option>`).join('')}
          </select>
          <select id="audit-sev-select" aria-label="Mức độ">
            <option value="all">Tất cả mức độ</option>
            <option value="info">Thông tin (Info)</option>
            <option value="warning">Cảnh báo (Warning)</option>
            <option value="critical">Trọng yếu (Critical)</option>
          </select>
          <select id="audit-status-select" aria-label="Trạng thái">
            <option value="all">Mọi trạng thái</option>
            <option value="success">Thành công</option>
            <option value="failed">Thất bại</option>
            <option value="blocked">Đã chặn (Blocked)</option>
          </select>
          <input id="audit-date-from" type="date" title="Từ ngày" aria-label="Từ ngày" />
          <input id="audit-date-to" type="date" title="Đến ngày" aria-label="Đến ngày" />
          <button id="audit-btn-reset" class="btn-secondary btn-sm" type="button" title="Xóa bộ lọc">Đặt lại</button>
        </div>
      </div>

      <!-- Table / Mobile List Container -->
      <div class="card audit-table-card" style="padding:0;overflow:hidden;">
        <div id="audit-list-container">${loadingHTML()}</div>
        <div id="audit-pagination-bar" class="audit-pagination-bar"></div>
      </div>
    </div>
  `;

  el._cleanup = () => {
    if (searchTimer) clearTimeout(searchTimer);
  };

  const searchInput = el.querySelector('#audit-search-input');
  const catSelect = el.querySelector('#audit-cat-select');
  const sevSelect = el.querySelector('#audit-sev-select');
  const statusSelect = el.querySelector('#audit-status-select');
  const dateFromInput = el.querySelector('#audit-date-from');
  const dateToInput = el.querySelector('#audit-date-to');
  const listContainer = el.querySelector('#audit-list-container');
  const paginationBar = el.querySelector('#audit-pagination-bar');

  el.querySelector('#audit-btn-refresh')?.addEventListener('click', () => fetchLogs(state.page));
  el.querySelector('#audit-btn-export')?.addEventListener('click', () => {
    const url = api.getAuditLogsExportUrl({
      category: state.category,
      severity: state.severity,
      status: state.status,
      date_from: state.date_from,
      date_to: state.date_to,
      search: state.search,
    });
    window.open(url, '_blank', 'noopener');
    toast('Đang tải tệp báo cáo CSV Nhật ký kiểm toán...', 'info');
  });

  el.querySelector('#audit-btn-reset')?.addEventListener('click', () => {
    state = { page: 1, category: 'all', severity: 'all', status: 'all', date_from: '', date_to: '', search: '' };
    if (searchInput) searchInput.value = '';
    if (catSelect) catSelect.value = 'all';
    if (sevSelect) sevSelect.value = 'all';
    if (statusSelect) statusSelect.value = 'all';
    if (dateFromInput) dateFromInput.value = '';
    if (dateToInput) dateToInput.value = '';
    fetchLogs(1);
  });

  searchInput?.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = searchInput.value.trim();
      fetchLogs(1);
    }, 260);
  });

  catSelect?.addEventListener('change', () => { state.category = catSelect.value; fetchLogs(1); });
  sevSelect?.addEventListener('change', () => { state.severity = sevSelect.value; fetchLogs(1); });
  statusSelect?.addEventListener('change', () => { state.status = statusSelect.value; fetchLogs(1); });
  dateFromInput?.addEventListener('change', () => { state.date_from = dateFromInput.value; fetchLogs(1); });
  dateToInput?.addEventListener('change', () => { state.date_to = dateToInput.value; fetchLogs(1); });

  function renderStats() {
    const totalEl = el.querySelector('#kpi-audit-total');
    const todayEl = el.querySelector('#kpi-audit-today');
    const warnEl = el.querySelector('#kpi-audit-warning');
    const critEl = el.querySelector('#kpi-audit-critical');
    const failedSub = el.querySelector('#kpi-audit-failed-sub');
    if (totalEl) totalEl.textContent = Number(stats.total || 0).toLocaleString('vi-VN');
    if (todayEl) todayEl.textContent = Number(stats.today || 0).toLocaleString('vi-VN');
    if (warnEl) warnEl.textContent = Number(stats.warning || 0).toLocaleString('vi-VN');
    if (critEl) critEl.textContent = Number(stats.critical || 0).toLocaleString('vi-VN');
    if (failedSub && Number(stats.failed || 0) > 0) {
      failedSub.textContent = `${Number(stats.failed).toLocaleString('vi-VN')} tác vụ thất bại / bị chặn`;
    }
  }

  function openDetailDrawer(log) {
    const diffs = computeChangedKeys(log.before_data, log.after_data);
    const diffRowsHtml = diffs.length ? `
      <div class="audit-detail-section">
        <div class="audit-detail-section-title">${icon('activity', 'xs')} <span>Các trường dữ liệu thay đổi (${diffs.length})</span></div>
        <div class="audit-diff-table-wrap">
          <table class="audit-diff-table">
            <thead>
              <tr>
                <th>Trường</th>
                <th>Giá trị cũ (Before)</th>
                <th>Giá trị mới (After)</th>
              </tr>
            </thead>
            <tbody>
              ${diffs.map(d => `
                <tr>
                  <td class="audit-mono font-semi">${esc(d.key)}</td>
                  <td class="audit-diff-old audit-mono">${esc(d.before == null ? '—' : typeof d.before === 'object' ? JSON.stringify(d.before) : String(d.before))}</td>
                  <td class="audit-diff-new audit-mono">${esc(d.after == null ? '—' : typeof d.after === 'object' ? JSON.stringify(d.after) : String(d.after))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : '';

    const hasRawSnapshots = log.before_data != null || log.after_data != null || log.metadata != null;

    const bodyHtml = `
      <div class="audit-detail-modal">
        <div class="audit-detail-summary-banner">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
            ${renderSeverityBadge(log.severity)}
            ${renderStatusBadge(log.status)}
            ${renderCategoryChip(log.category)}
            <span class="audit-mono" style="font-size:11.5px;color:var(--text-2);">${esc(log.action)}</span>
          </div>
          <div style="font-size:14px;font-weight:600;color:var(--text);line-height:1.45;">${esc(log.summary)}</div>
        </div>

        <div class="audit-detail-meta-grid">
          <div class="audit-meta-item">
            <span class="audit-meta-label">Thời gian ghi nhận</span>
            <span class="audit-meta-val tabular-nums">${esc(formatAuditTime(log.created_at))}</span>
          </div>
          <div class="audit-meta-item">
            <span class="audit-meta-label">Mã định danh sự kiện</span>
            <span class="audit-meta-val audit-mono" style="font-size:11.5px;">${esc(log.event_uuid || `#${log.id}`)}</span>
          </div>
          <div class="audit-meta-item">
            <span class="audit-meta-label">Người thực hiện</span>
            <span class="audit-meta-val">${esc(log.actor_name || log.actor_email || 'Hệ thống')} ${log.actor_code ? `<span class="audit-mono text-muted">(${esc(log.actor_code)})</span>` : ''}</span>
          </div>
          <div class="audit-meta-item">
            <span class="audit-meta-label">Vai trò / Phòng ban</span>
            <span class="audit-meta-val">${esc(log.actor_role || 'system')}${log.actor_department ? ` · ${esc(log.actor_department)}` : ''}</span>
          </div>
          <div class="audit-meta-item">
            <span class="audit-meta-label">Đối tượng tác động</span>
            <span class="audit-meta-val">${esc(log.target_label || log.target_id || '—')} ${log.target_type ? `<span class="text-muted">(${esc(log.target_type)})</span>` : ''}</span>
          </div>
          <div class="audit-meta-item">
            <span class="audit-meta-label">Địa chỉ IP &amp; Thiết bị</span>
            <span class="audit-meta-val audit-mono" style="font-size:11.5px;">${esc(log.ip_address || '—')}</span>
          </div>
        </div>

        ${log.user_agent ? `
          <div style="font-size:11.5px;color:var(--text-2);background:var(--surface-2);padding:8px 12px;border-radius:8px;word-break:break-all;">
            <strong>User-Agent:</strong> <span class="audit-mono">${esc(log.user_agent)}</span>
          </div>
        ` : ''}

        ${diffRowsHtml}

        ${hasRawSnapshots ? `
          <div class="audit-json-split">
            ${log.before_data != null ? `
              <div class="audit-json-panel">
                <div class="audit-json-head">Dữ liệu trước (Before Snapshot)</div>
                <pre class="audit-json-pre">${esc(formatJsonPretty(log.before_data))}</pre>
              </div>
            ` : ''}
            ${log.after_data != null ? `
              <div class="audit-json-panel">
                <div class="audit-json-head">Dữ liệu sau / Payload (After Snapshot)</div>
                <pre class="audit-json-pre">${esc(formatJsonPretty(log.after_data))}</pre>
              </div>
            ` : ''}
          </div>
          ${log.metadata != null ? `
            <div class="audit-json-panel" style="margin-top:10px;">
              <div class="audit-json-head">Thông tin bổ sung (Metadata)</div>
              <pre class="audit-json-pre">${esc(formatJsonPretty(log.metadata))}</pre>
            </div>
          ` : ''}
        ` : ''}
      </div>
    `;

    openModal(
      `Chi tiết Nhật ký Kiểm toán #${log.id}`,
      bodyHtml,
      `<button type="button" class="btn-secondary btn-sm" id="audit-modal-close-btn">Đóng</button>`
    );
    document.getElementById('modal')?.classList.add('modal--audit-detail');
    document.getElementById('audit-modal-close-btn')?.addEventListener('click', closeModal);
  }

  function renderTable() {
    if (!logs.length) {
      listContainer.innerHTML = `
        <div class="empty-state" style="padding:48px 20px;">
          <div class="empty-icon">${icon('clipboardCheck', 'xl')}</div>
          <div class="empty-text" style="font-weight:600;color:var(--text);">Không tìm thấy bản ghi nhật ký phù hợp</div>
          <div style="font-size:12.5px;color:var(--text-2);margin-top:4px;">Hãy thử điều chỉnh bộ lọc thời gian, phân hệ hoặc từ khóa tìm kiếm.</div>
        </div>
      `;
      paginationBar.innerHTML = '';
      return;
    }

    listContainer.innerHTML = `
      <div class="audit-desktop-table-wrap">
        <table class="audit-data-table">
          <thead>
            <tr>
              <th style="width:152px;">Thời gian</th>
              <th style="width:170px;">Phân hệ &amp; Hành động</th>
              <th style="width:190px;">Người thực hiện</th>
              <th>Nội dung &amp; Đối tượng tác động</th>
              <th style="width:115px;text-align:center;">Mức độ</th>
              <th style="width:115px;">IP nguồn</th>
              <th style="width:76px;text-align:center;">Chi tiết</th>
            </tr>
          </thead>
          <tbody>
            ${logs.map((row, idx) => `
              <tr class="audit-row" data-idx="${idx}">
                <td class="tabular-nums audit-mono" style="font-size:12px;color:var(--text-2);white-space:nowrap;">
                  ${esc(formatAuditTime(row.created_at))}
                </td>
                <td>
                  <div>${renderCategoryChip(row.category)}</div>
                  <div class="audit-mono" style="font-size:11px;color:var(--text-2);margin-top:3px;">${esc(row.action)}</div>
                </td>
                <td>
                  <div style="font-weight:600;color:var(--text);">${esc(row.actor_name || row.actor_email || 'Hệ thống')}</div>
                  <div style="font-size:11.5px;color:var(--text-2);">
                    ${row.actor_code ? `<span class="audit-mono">${esc(row.actor_code)}</span> · ` : ''}${esc(row.actor_department || row.actor_role || 'system')}
                  </div>
                </td>
                <td>
                  <div style="color:var(--text);font-weight:500;line-height:1.4;">${esc(row.summary)}</div>
                  <div style="display:flex;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap;">
                    ${renderStatusBadge(row.status)}
                    ${row.target_label ? `<span style="font-size:11.5px;color:var(--text-2);">Đối tượng: <strong>${esc(row.target_label)}</strong></span>` : ''}
                  </div>
                </td>
                <td style="text-align:center;">
                  ${renderSeverityBadge(row.severity)}
                </td>
                <td class="audit-mono tabular-nums" style="font-size:11.5px;color:var(--text-2);">
                  ${esc(row.ip_address || '—')}
                </td>
                <td style="text-align:center;">
                  <button type="button" class="btn-secondary btn-xs audit-view-btn" data-idx="${idx}" title="Xem đối chiếu Before/After">
                    ${icon('eye', 'xs')}
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <!-- Mobile Card Stack -->
      <div class="audit-mobile-list">
        ${logs.map((row, idx) => `
          <div class="audit-mobile-card" data-idx="${idx}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              ${renderCategoryChip(row.category)}
              ${renderSeverityBadge(row.severity)}
            </div>
            <div style="font-weight:600;color:var(--text);font-size:13.5px;line-height:1.4;margin-bottom:6px;">
              ${esc(row.summary)}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--text-2);gap:8px;flex-wrap:wrap;">
              <span><strong>${esc(row.actor_name || row.actor_email || 'Hệ thống')}</strong> · <span class="tabular-nums">${esc(formatAuditTime(row.created_at))}</span></span>
              <span class="audit-mono">${esc(row.ip_address || '')}</span>
            </div>
          </div>
        `).join('')}
      </div>
    `;

    // Pagination footer
    const { page, total_pages, total } = pagination;
    paginationBar.innerHTML = `
      <div style="font-size:12px;color:var(--text-2);" class="tabular-nums">
        Hiển thị <strong>${logs.length}</strong> / <strong>${Number(total || 0).toLocaleString('vi-VN')}</strong> bản ghi · Phạm vi: <strong>${viewerScope === 'all' ? 'Toàn hệ thống' : 'Nghiệp vụ Nhân sự (HCNS)'}</strong>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button type="button" class="btn-secondary btn-sm" id="audit-prev-page" ${page <= 1 ? 'disabled' : ''}>Trước</button>
        <span class="tabular-nums" style="font-size:12.5px;font-weight:600;color:var(--text);">Trang ${page} / ${total_pages}</span>
        <button type="button" class="btn-secondary btn-sm" id="audit-next-page" ${page >= total_pages ? 'disabled' : ''}>Sau</button>
      </div>
    `;

    listContainer.querySelectorAll('.audit-view-btn, .audit-row, .audit-mobile-card').forEach(node => {
      node.addEventListener('click', (e) => {
        const btn = e.target.closest('.audit-view-btn');
        if (!btn && e.target.closest('a, button, input, select')) return;
        const idx = Number(node.dataset.idx);
        if (Number.isInteger(idx) && logs[idx]) {
          openDetailDrawer(logs[idx]);
        }
      });
    });

    paginationBar.querySelector('#audit-prev-page')?.addEventListener('click', () => {
      if (pagination.page > 1) fetchLogs(pagination.page - 1);
    });
    paginationBar.querySelector('#audit-next-page')?.addEventListener('click', () => {
      if (pagination.page < pagination.total_pages) fetchLogs(pagination.page + 1);
    });
  }

  async function fetchLogs(targetPage = 1) {
    state.page = targetPage;
    listContainer.innerHTML = loadingHTML();
    try {
      const res = await api.getAuditLogs({
        page: state.page,
        page_size: PAGE_SIZE,
        category: state.category,
        severity: state.severity,
        status: state.status,
        date_from: state.date_from,
        date_to: state.date_to,
        search: state.search,
      });
      logs = res.logs || [];
      pagination = res.pagination || { page: state.page, page_size: PAGE_SIZE, total: logs.length, total_pages: 1 };
      if (res.stats) stats = res.stats;
      viewerScope = res.viewer_scope || 'all';
      renderStats();
      renderTable();
      if (typeof window.normalizeIcons === 'function') window.normalizeIcons(el);
    } catch (err) {
      listContainer.innerHTML = emptyHTML('triangleAlert', err.message || 'Không thể tải dữ liệu Nhật ký kiểm toán');
      paginationBar.innerHTML = '';
    }
  }

  await fetchLogs(1);
}
