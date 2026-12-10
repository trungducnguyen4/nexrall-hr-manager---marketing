// ════════════════════════════════════════════════════════════════════════════
//  Split-Screen Candidate Detail Drawer (85% Width) + Anti-Misclick Email Popup
// ════════════════════════════════════════════════════════════════════════════
import { api } from '../api.js?v=20261209-recruitment-v1';
import { esc, toast, fmtDate, openModal, closeModal } from '../utils.js?v=20261209-recruitment-v1';
import { icon } from '../icons.js';

const DRAWER_ID = 'nv-recruit-drawer-root';
const CONFIRM_ID = 'nv-recruit-confirm-root';

const STAGES = [
  { key: 'received',   label: 'Mới tiếp nhận', color: '#64748B', bg: '#F1F5F9' },
  { key: 'screening',  label: 'Sàng lọc',       color: '#3B82F6', bg: '#DBEAFE' },
  { key: 'interview1', label: 'PV vòng 1',      color: '#F59E0B', bg: '#FEF3C7' },
  { key: 'interview2', label: 'PV vòng 2',      color: '#F97316', bg: '#FFEDD5' },
  { key: 'offer',      label: 'Đề xuất (Offer)',color: '#8B5CF6', bg: '#EDE9FE' },
  { key: 'hired',      label: 'Đã tuyển',       color: '#10B981', bg: '#D1FAE5' },
  { key: 'rejected',   label: 'Từ chối',        color: '#EF4444', bg: '#FEE2E2' },
];

function stageMeta(key) {
  return STAGES.find(s => s.key === key) || STAGES[0];
}

function toEmbedUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  const driveMatch = s.match(/drive\.google\.com\/file\/d\/([^/]+)/i);
  if (driveMatch) return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
  return s;
}

function cleanZaloPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('84')) return '0' + digits.slice(2);
  return digits;
}

export function closeCandidateDrawer() {
  document.getElementById(DRAWER_ID)?.remove();
  document.getElementById(CONFIRM_ID)?.remove();
}

export async function openCandidateDrawer(candSummary, me, canManageAll, onUpdated) {
  closeCandidateDrawer();

  const root = document.createElement('div');
  root.id = DRAWER_ID;
  root.innerHTML = `
    <style>
      #${DRAWER_ID} { position:fixed; inset:0; z-index:10050; display:flex; justify-content:flex-end; background:rgba(15,23,42,0.48); backdrop-filter:blur(2px); }
      .nv-drawer-panel { width:min(85vw, 1280px); max-width:100vw; height:100vh; background:#FFFFFF; display:flex; flex-direction:column; box-shadow:-12px 0 40px rgba(15,23,42,0.2); animation:nvDrawerIn 0.18s ease-out; box-sizing:border-box; overflow:hidden; }
      .nv-drawer-panel *, .nv-drawer-panel *::before, .nv-drawer-panel *::after { box-sizing:border-box; }
      @keyframes nvDrawerIn { from { transform:translateX(36px); opacity:0.6; } to { transform:translateX(0); opacity:1; } }
      .nv-drawer-head { padding:14px 20px; border-bottom:1px solid #E2E8F0; background:#FFFFFF; flex-shrink:0; display:flex; flex-direction:column; gap:10px; }
      .nv-drawer-split { flex:1; min-height:0; display:grid; grid-template-columns:58% 42%; overflow:hidden; }
      .nv-drawer-left { border-right:1px solid #E2E8F0; display:flex; flex-direction:column; min-height:0; min-width:0; background:#F8FAFC; }
      .nv-drawer-right { display:flex; flex-direction:column; min-height:0; min-width:0; background:#FFFFFF; }
      .nv-drawer-tabs { display:flex; gap:4px; padding:10px 16px 0; border-bottom:1px solid #E2E8F0; background:#FFFFFF; flex-shrink:0; overflow-x:auto; }
      .nv-drawer-tab { border:none; background:transparent; padding:8px 12px; font-size:12.5px; font-weight:600; color:#64748B; border-bottom:2px solid transparent; cursor:pointer; display:inline-flex; align-items:center; gap:6px; white-space:nowrap; }
      .nv-drawer-tab.active { color:#EE4D2D; border-bottom-color:#EE4D2D; }
      .nv-drawer-scroll { flex:1; min-height:0; overflow-y:auto; overflow-x:hidden; padding:16px 18px; }
      .nv-drawer-grid-2 { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
      .nv-cv-iframe { width:100%; flex:1; min-height:540px; border:1px solid #CBD5E1; border-radius:10px; background:#FFFFFF; }
      @media (max-width: 960px) {
        .nv-drawer-panel { width:100vw; max-width:100vw; overflow-y:auto; overflow-x:hidden; }
        .nv-drawer-head { padding:12px 14px; }
        .nv-drawer-split { display:flex; flex-direction:column; overflow:visible; flex:none; }
        .nv-drawer-left { border-right:none; border-bottom:1px solid #E2E8F0; flex:none; min-height:0; }
        .nv-drawer-right { flex:none; min-height:0; }
        .nv-drawer-scroll { overflow:visible; padding:12px 14px; }
        .nv-cv-iframe { display:none; }
        .nv-drawer-grid-2 { grid-template-columns:1fr; }
      }
    </style>
    <div class="nv-drawer-panel" role="dialog" aria-modal="true">
      <div style="padding:32px;text-align:center;color:#64748B;font-size:13.5px;">Đang tải hồ sơ chi tiết...</div>
    </div>
  `;
  document.body.appendChild(root);

  root.addEventListener('click', (e) => {
    if (e.target === root) closeCandidateDrawer();
  });
  const onEsc = (e) => {
    if (e.key === 'Escape') {
      closeCandidateDrawer();
      window.removeEventListener('keydown', onEsc);
    }
  };
  window.addEventListener('keydown', onEsc);

  let detail = null;
  try {
    detail = await api.getCandidateDetail(candSummary.id);
  } catch (err) {
    toast(err.message || 'Không thể tải chi tiết ứng viên', 'error');
    closeCandidateDrawer();
    return;
  }

  let cand = detail.candidate || candSummary;
  const duplicates = detail.duplicates || [];
  let emailLogs = detail.email_logs || [];
  const interviewers = detail.interviewers || [];

  let leftTab = 'cv';
  let rightTab = 'eval';
  let showDupBox = false;

  const panel = root.querySelector('.nv-drawer-panel');

  function renderDrawer() {
    const appCode = cand.application_code || `APP-${cand.id}`;
    const zaloPhone = cleanZaloPhone(cand.phone);
    const isHired = cand.stage === 'hired';
    const cvEmbed = cand.cv_storage_key
      ? `/api/candidates/${cand.id}/cv`
      : toEmbedUrl(cand.cv_url);
    const portfolioList = String(cand.portfolio_links || '')
      .split(/[\n,]+/)
      .map(s => s.trim())
      .filter(Boolean);

    panel.innerHTML = `
      <!-- FIXED HEADER -->
      <div class="nv-drawer-head">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:17px;color:#0F172A;">${esc(cand.name)}</strong>
              <span style="padding:2px 8px;border-radius:6px;background:#FFF3F0;color:#EE4D2D;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;">${esc(appCode)}</span>
              ${duplicates.length ? `
                <button type="button" id="nv-btn-dup" style="border:1px solid #F59E0B;background:#FEF3C7;color:#92400E;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:4px;">
                  ${icon('triangleAlert', 'xs')} <span>Trùng SĐT/Email: ${duplicates.length} hồ sơ cũ</span>
                </button>
              ` : ''}
            </div>
            <div style="font-size:13px;color:#475569;margin-top:4px;">
              Vị trí: <strong>${esc(cand.position || '—')}</strong> · <span>${esc(cand.department || '—')}</span> · Nguồn: <strong>${esc(cand.source || 'Trang tuyển dụng NetViet')}</strong>
            </div>
          </div>
          <button type="button" id="nv-drawer-close" class="btn-secondary btn-sm" style="padding:6px 8px;" title="Đóng (Esc)">${icon('x', 'sm')}</button>
        </div>

        ${showDupBox && duplicates.length ? `
          <div style="padding:10px 12px;border-radius:10px;background:#FFFBEB;border:1px solid #FDE68A;font-size:12.5px;color:#78350F;">
            <div style="font-weight:700;margin-bottom:6px;">Lịch sử ứng tuyển trùng khớp (${duplicates.length} hồ sơ):</div>
            <div style="display:flex;flex-direction:column;gap:5px;">
              ${duplicates.map(d => {
                const sm = stageMeta(d.stage);
                return `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:5px 8px;background:#FFFFFF;border-radius:6px;border:1px solid #FEF3C7;">
                  <span><strong>${esc(d.application_code || '#' + d.id)}</strong> — ${esc(d.position || '—')} (${fmtDate(d.apply_date)})</span>
                  <span style="padding:1px 7px;border-radius:999px;background:${sm.bg};color:${sm.color};font-weight:700;font-size:11px;">${esc(sm.label)}</span>
                </div>`;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${zaloPhone ? `<a href="https://zalo.me/${encodeURIComponent(zaloPhone)}" target="_blank" rel="noopener" class="btn-secondary btn-sm" style="text-decoration:none;display:inline-flex;align-items:center;gap:5px;">${icon('messageSquare', 'xs')} <span>Mở Zalo</span></a>` : ''}
            ${cand.phone ? `<a href="tel:${encodeURIComponent(cand.phone)}" class="btn-secondary btn-sm" style="text-decoration:none;display:inline-flex;align-items:center;gap:5px;font-variant-numeric:tabular-nums;">${icon('smartPhone', 'xs')} <span>${esc(cand.phone)}</span></a>` : ''}
            ${cand.email ? `<span style="font-size:12.5px;color:#475569;display:inline-flex;align-items:center;gap:5px;">${icon('mail', 'xs')} ${esc(cand.email)}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <label style="font-size:12px;font-weight:600;color:#64748B;">Trạng thái:</label>
            <select id="nv-drawer-stage" class="input" style="padding:6px 10px;font-size:12.5px;font-weight:700;min-width:160px;">
              ${STAGES.map(s => `<option value="${s.key}" ${cand.stage === s.key ? 'selected' : ''}>${s.label}</option>`).join('')}
            </select>
            ${canManageAll ? `
              <button type="button" id="nv-btn-onboard" class="${isHired ? 'btn-primary' : 'btn-secondary'} btn-sm" style="display:inline-flex;align-items:center;gap:5px;${isHired ? 'background:#10B981;border-color:#10B981;' : 'opacity:0.55;'}" ${!isHired ? 'disabled title="Chuyển trạng thái sang Đã tuyển để mở khóa nút Nhận việc"' : ''}>
                ${icon('userPlus', 'xs')} <span>Nhận việc</span>
              </button>
            ` : ''}
          </div>
        </div>
      </div>

      <!-- SPLIT-SCREEN BODY (58% LEFT / 42% RIGHT) -->
      <div class="nv-drawer-split">
        <!-- LEFT COLUMN: CV PDF & PORTFOLIO -->
        <div class="nv-drawer-left">
          <div class="nv-drawer-tabs">
            <button type="button" class="nv-drawer-tab ${leftTab === 'cv' ? 'active' : ''}" data-left-tab="cv">${icon('fileText', 'xs')} <span>File CV (PDF)</span></button>
            <button type="button" class="nv-drawer-tab ${leftTab === 'portfolio' ? 'active' : ''}" data-left-tab="portfolio">${icon('link2', 'xs')} <span>Portfolio / Bài test</span></button>
          </div>
          <div class="nv-drawer-scroll" style="display:flex;flex-direction:column;gap:12px;">
            ${leftTab === 'cv' ? `
              ${cvEmbed ? `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span style="font-size:12px;color:#64748B;">Xem trực tiếp tài liệu CV ứng viên</span>
                  <a href="${esc(cand.cv_storage_key ? `/api/candidates/${cand.id}/cv?disposition=attachment` : cand.cv_url)}" target="_blank" rel="noopener" class="btn-secondary btn-sm" style="text-decoration:none;display:inline-flex;align-items:center;gap:4px;">${icon('externalLink', 'xs')} <span>Mở tab mới / Tải về</span></a>
                </div>
                <iframe src="${esc(cvEmbed)}" class="nv-cv-iframe" title="CV Preview"></iframe>
              ` : `
                <div style="padding:36px 20px;text-align:center;background:#FFFFFF;border:1px dashed #CBD5E1;border-radius:12px;color:#64748B;">
                  <div style="margin-bottom:8px;">${icon('fileText', 'lg')}</div>
                  <div style="font-weight:700;color:#334155;margin-bottom:4px;">Chưa có tệp CV hoặc Link PDF</div>
                  <div style="font-size:12.5px;">Ứng viên này chưa đính kèm file CV. Bạn có thể bổ sung Link CV / Portfolio ở tab bên cạnh.</div>
                </div>
              `}
            ` : `
              <form id="nv-portfolio-form" style="display:flex;flex-direction:column;gap:12px;">
                <div>
                  <label class="field-label">Link CV chính (PDF / Google Drive)</label>
                  <input id="nv-pf-cv" class="input" type="url" value="${esc(cand.cv_url || '')}" placeholder="https://drive.google.com/file/d/..." style="width:100%;"/>
                </div>
                <div>
                  <label class="field-label">Danh sách Link Portfolio / Video / Case Study (mỗi dòng 1 link)</label>
                  <textarea id="nv-pf-links" class="input" rows="4" placeholder="https://behance.net/...\nhttps://tiktok.com/..." style="width:100%;">${esc(cand.portfolio_links || '')}</textarea>
                </div>
                ${portfolioList.length ? `
                  <div style="display:flex;flex-direction:column;gap:6px;">
                    <div style="font-size:12px;font-weight:700;color:#334155;">Mở nhanh Portfolio:</div>
                    ${portfolioList.map((lk, idx) => `
                      <a href="${esc(lk)}" target="_blank" rel="noopener" style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:8px;text-decoration:none;color:#0F172A;font-size:12.5px;">
                        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${idx + 1}. ${esc(lk)}</span>
                        <span style="color:#EE4D2D;font-weight:600;flex-shrink:0;margin-left:8px;">Mở &rarr;</span>
                      </a>
                    `).join('')}
                  </div>
                ` : ''}
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                  <div>
                    <label class="field-label">Trạng thái bài test</label>
                    <select id="nv-pf-test-status" class="input" style="width:100%;">
                      ${['', 'Chưa giao', 'Đã giao', 'Đã nộp', 'Đạt', 'Chưa đạt'].map(st => `<option value="${esc(st)}" ${(cand.test_status || '') === st ? 'selected' : ''}>${st || '— Chọn trạng thái —'}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="field-label">Link bài test ứng viên nộp</label>
                    <input id="nv-pf-test-url" class="input" type="url" value="${esc(cand.test_url || '')}" placeholder="https://..." style="width:100%;"/>
                  </div>
                </div>
                <div style="display:flex;justify-content:flex-end;">
                  <button type="submit" class="btn-primary btn-sm">Lưu Portfolio &amp; Bài test</button>
                </div>
              </form>
            `}
          </div>
        </div>

        <!-- RIGHT COLUMN: EVALUATION / INTERVIEW & OFFER / LOGS -->
        <div class="nv-drawer-right">
          <div class="nv-drawer-tabs">
            <button type="button" class="nv-drawer-tab ${rightTab === 'eval' ? 'active' : ''}" data-right-tab="eval">${icon('clipboardCheck', 'xs')} <span>Hồ sơ &amp; Đánh giá</span></button>
            <button type="button" class="nv-drawer-tab ${rightTab === 'schedule' ? 'active' : ''}" data-right-tab="schedule">${icon('calendarDays', 'xs')} <span>Lịch PV &amp; Offer</span></button>
            <button type="button" class="nv-drawer-tab ${rightTab === 'logs' ? 'active' : ''}" data-right-tab="logs">${icon('mail', 'xs')} <span>Nhật ký &amp; Email (${emailLogs.length})</span></button>
          </div>
          <div class="nv-drawer-scroll">
            ${rightTab === 'eval' ? `
              <div style="display:flex;flex-direction:column;gap:14px;">
                ${cand.ai_summary ? `
                  <div style="padding:12px;border-radius:10px;background:#FFF8F6;border:1px solid #FED7CC;font-size:12.5px;color:#334155;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                      <span style="font-weight:700;color:#C8361A;display:inline-flex;align-items:center;gap:5px;">${icon('brain', 'xs')} Tóm tắt AI Scan CV</span>
                      ${cand.ai_fit_score !== null && cand.ai_fit_score !== undefined ? `<span style="padding:2px 8px;border-radius:999px;background:#EE4D2D;color:#FFFFFF;font-size:11px;font-weight:700;">Fit ${cand.ai_fit_score}/100</span>` : ''}
                    </div>
                    <div style="white-space:pre-line;line-height:1.55;">${esc(cand.ai_summary)}</div>
                  </div>
                ` : ''}

                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px;border-radius:10px;background:#F8FAFC;border:1px solid #E2E8F0;font-size:12.5px;">
                  <div><span style="color:#64748B;">Kinh nghiệm:</span><br/><strong>${esc(cand.experience_years || 'Chưa rõ')}</strong></div>
                  <div><span style="color:#64748B;">Lương mong muốn:</span><br/><strong>${esc(cand.expected_salary || 'Thỏa thuận')}</strong></div>
                  <div><span style="color:#64748B;">Ngày nộp hồ sơ:</span><br/><strong style="font-variant-numeric:tabular-nums;">${cand.apply_date ? fmtDate(cand.apply_date) : '—'}</strong></div>
                  <div><span style="color:#64748B;">Bài test:</span><br/><strong>${esc(cand.test_status || 'Chưa giao')}</strong> ${cand.test_url ? `<a href="${esc(cand.test_url)}" target="_blank" rel="noopener" style="color:#EE4D2D;margin-left:4px;">Xem</a>` : ''}</div>
                </div>

                <form id="nv-eval-form" style="display:flex;flex-direction:column;gap:12px;padding-top:6px;border-top:1px solid #E2E8F0;">
                  <div style="font-size:12.5px;font-weight:700;color:#0F172A;text-transform:uppercase;letter-spacing:0.03em;">Đánh giá của Leader / HCNS (Nội bộ)</div>
                  <div>
                    <label class="field-label">Kết quả đánh giá</label>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:4px;">
                      ${[
                        { v: 'pass', label: 'Đạt', color: '#047857', bg: '#ECFDF5' },
                        { v: 'consider', label: 'Cân nhắc', color: '#B45309', bg: '#FFFBEB' },
                        { v: 'reject', label: 'Loại', color: '#B91C1C', bg: '#FEF2F2' },
                      ].map(opt => `
                        <label style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;border:1px solid #E2E8F0;background:${cand.leader_verdict === opt.v ? opt.bg : '#FFFFFF'};color:${cand.leader_verdict === opt.v ? opt.color : '#334155'};font-size:12.5px;font-weight:600;cursor:pointer;">
                          <input type="radio" name="nv-verdict" value="${opt.v}" ${cand.leader_verdict === opt.v ? 'checked' : ''}/> ${opt.label}
                        </label>
                      `).join('')}
                    </div>
                  </div>
                  <div>
                    <label class="field-label">Lương đề xuất của Leader</label>
                    <input id="nv-eval-salary" class="input" value="${esc(cand.leader_proposed_salary || '')}" placeholder="VD: 18.000.000 VNĐ (Gross)" style="width:100%;"/>
                  </div>
                  <div>
                    <label class="field-label">Nhận xét phỏng vấn / Ghi chú nội bộ <span style="font-weight:400;color:#64748B;">(KHÔNG gửi ứng viên)</span></label>
                    <textarea id="nv-eval-comment" class="input" rows="4" placeholder="VD: Tư duy ads tốt, chủ động, cần bổ sung kỹ năng đọc báo cáo..." style="width:100%;">${esc(cand.leader_comment || cand.notes || '')}</textarea>
                  </div>
                  <div style="display:flex;justify-content:flex-end;">
                    <button type="submit" class="btn-primary btn-sm">Lưu đánh giá</button>
                  </div>
                </form>
              </div>
            ` : rightTab === 'schedule' ? `
              <form id="nv-schedule-form" style="display:flex;flex-direction:column;gap:14px;">
                <div style="padding:12px;border-radius:10px;background:#FFF7F5;border:1px solid #FED7AA;display:flex;flex-direction:column;gap:10px;">
                  <div style="font-size:12.5px;font-weight:700;color:#C2410C;">Lịch phỏng vấn (tự điền biến vào mẫu Email Mời PV)</div>
                  <div>
                    <label class="field-label">Ngày giờ phỏng vấn <span style="color:#DC2626;">*</span></label>
                    <input id="nv-sch-at" type="datetime-local" class="input" value="${esc(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cand.interview_at || '') ? cand.interview_at.slice(0, 16) : '')}" style="width:100%;"/>
                    ${cand.interview_at && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cand.interview_at) ? `<div style="font-size:11px;color:#64748B;margin-top:3px;">Lịch cũ: ${esc(cand.interview_at)}</div>` : ''}
                  </div>
                  <div class="nv-drawer-grid-2">
                    <div>
                      <label class="field-label">Hình thức</label>
                      <select id="nv-sch-mode" class="input" style="width:100%;">
                        <option value="google_meet" ${(cand.interview_mode || 'google_meet') === 'google_meet' || cand.interview_mode === 'online' ? 'selected' : ''}>Online — Google Meet</option>
                        <option value="zoom" ${cand.interview_mode === 'zoom' ? 'selected' : ''}>Online — Zoom</option>
                        <option value="offline" ${cand.interview_mode === 'offline' ? 'selected' : ''}>Offline — Tại văn phòng</option>
                      </select>
                    </div>
                    <div>
                      <label class="field-label">Người phỏng vấn</label>
                      <select id="nv-sch-interviewer" class="input" style="width:100%;">
                        <option value="">— Chọn Leader / HCNS —</option>
                        ${interviewers.map(u => `<option value="${esc(u.email || u.id)}" ${String(cand.interviewer_ids || '') === String(u.email || u.id) ? 'selected' : ''}>${esc(u.full_name)} (${esc(u.department || u.role)})</option>`).join('')}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label class="field-label">Địa điểm / Link Google Meet hoặc Zoom</label>
                    <input id="nv-sch-loc" class="input" value="${esc(cand.interview_location || '')}" placeholder="VD: Văn phòng HCM hoặc https://meet.google.com/..." style="width:100%;"/>
                  </div>
                </div>

                <div style="padding:12px;border-radius:10px;background:#F0FDF4;border:1px solid #BBF7D0;display:flex;flex-direction:column;gap:10px;">
                  <div style="font-size:12.5px;font-weight:700;color:#166534;">Thông tin Offer (tự sinh file PDF Thư mời nhận việc đính kèm)</div>
                  <div class="nv-drawer-grid-2">
                    <div>
                      <label class="field-label">Lương thử việc</label>
                      <input id="nv-off-prob-sal" class="input" value="${esc(cand.offer_probation_salary || '')}" placeholder="VD: 15.300.000 VNĐ (85%)" style="width:100%;"/>
                    </div>
                    <div>
                      <label class="field-label">Lương chính thức</label>
                      <input id="nv-off-sal" class="input" value="${esc(cand.offer_salary || cand.leader_proposed_salary || '')}" placeholder="VD: 18.000.000 VNĐ (Gross)" style="width:100%;"/>
                    </div>
                    <div>
                      <label class="field-label">Ngày nhận việc dự kiến</label>
                      <input id="nv-off-start" type="date" class="input" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(cand.offer_start_date || '') ? cand.offer_start_date : '')}" style="width:100%;"/>
                    </div>
                    <div>
                      <label class="field-label">Hạn xác nhận Offer</label>
                      <input id="nv-off-deadline" type="datetime-local" class="input" value="${esc(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cand.offer_deadline || '') ? cand.offer_deadline.slice(0, 16) : '')}" style="width:100%;"/>
                    </div>
                  </div>
                </div>

                <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding-bottom:56px;">
                  <button type="submit" id="nv-btn-save-only" class="btn-secondary btn-sm" style="display:inline-flex;align-items:center;gap:5px;">${icon('save', 'xs')} <span>Cập nhật</span></button>
                  <button type="button" id="nv-btn-save-and-email" class="btn-primary btn-sm" style="display:inline-flex;align-items:center;gap:5px;" ${!cand.email ? 'disabled title="Ứng viên chưa có địa chỉ email"' : ''}>${icon('send', 'xs')} <span>Cập nhật &amp; Gửi Gmail</span></button>
                </div>
              </form>
            ` : `
              <div style="display:flex;flex-direction:column;gap:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span style="font-size:12.5px;font-weight:700;color:#0F172A;">Lịch sử gửi Email của ứng viên</span>
                  <button type="button" id="nv-btn-resend-in-drawer" class="btn-secondary btn-sm" style="display:inline-flex;align-items:center;gap:4px;" ${!cand.email ? 'disabled' : ''}>${icon('send', 'xs')} <span>Gửi lại Gmail</span></button>
                </div>
                ${emailLogs.length ? emailLogs.map(l => {
                  const ok = l.status === 'sent';
                  return `
                    <div style="padding:10px 12px;border-radius:10px;border:1px solid ${ok ? '#BBF7D0' : '#FECACA'};background:${ok ? '#F0FDF4' : '#FEF2F2'};font-size:12.5px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
                        <strong style="color:${ok ? '#166534' : '#991B1B'};">${ok ? 'Đã gửi Gmail' : 'Gửi lỗi / Chưa gửi'}</strong>
                        <span style="font-size:11px;color:#64748B;font-variant-numeric:tabular-nums;">${esc(l.created_at || '')}</span>
                      </div>
                      <div style="color:#334155;font-weight:600;margin-bottom:2px;">${esc(l.subject || l.event_type)}</div>
                      ${l.error_message ? `<div style="color:#B91C1C;font-size:11.5px;">${esc(l.error_message)}</div>` : ''}
                    </div>
                  `;
                }).join('') : `<div style="padding:24px;text-align:center;color:#64748B;font-size:13px;">Chưa có lịch sử gửi email nào cho ứng viên này.</div>`}
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    // Bind events
    panel.querySelector('#nv-drawer-close')?.addEventListener('click', closeCandidateDrawer);
    panel.querySelector('#nv-btn-dup')?.addEventListener('click', () => {
      showDupBox = !showDupBox;
      renderDrawer();
    });
    panel.querySelectorAll('[data-left-tab]').forEach(btn => {
      btn.addEventListener('click', () => { leftTab = btn.dataset.leftTab; renderDrawer(); });
    });
    panel.querySelectorAll('[data-right-tab]').forEach(btn => {
      btn.addEventListener('click', () => { rightTab = btn.dataset.rightTab; renderDrawer(); });
    });

    // Stage change with Anti-Misclick Email Confirmation Popup
    const stageSel = panel.querySelector('#nv-drawer-stage');
    stageSel?.addEventListener('change', async () => {
      const nextStage = stageSel.value;
      if (nextStage === cand.stage) return;

      // Require interview_at before moving to PV1 / PV2
      if ((nextStage === 'interview1' || nextStage === 'interview2') && !String(cand.interview_at || '').trim()) {
        stageSel.value = cand.stage;
        rightTab = 'schedule';
        renderDrawer();
        toast('Vui lòng nhập Ngày giờ phỏng vấn ở tab "Lịch PV & Offer" rồi lưu trước khi chuyển sang PV!', 'warning');
        panel.querySelector('#nv-sch-at')?.focus();
        return;
      }

      const needsEmailConfirm = ['interview1', 'interview2', 'offer', 'rejected'].includes(nextStage) && Boolean(cand.email);
      if (!needsEmailConfirm) {
        try {
          const r = await api.updateCandidate(cand.id, { stage: nextStage, send_stage_email: false });
          cand = r.candidate || { ...cand, stage: nextStage };
          toast('Đã cập nhật trạng thái ứng viên!', 'success');
          renderDrawer();
          onUpdated?.();
        } catch (err) {
          stageSel.value = cand.stage;
          toast(err.message || 'Lỗi đổi trạng thái', 'error');
        }
        return;
      }

      // Open Anti-Misclick Email Preview Confirmation Popup
      await openEmailConfirmPopup(cand, nextStage, async (sendEmail) => {
        try {
          const r = await api.updateCandidate(cand.id, { stage: nextStage, send_stage_email: sendEmail });
          cand = r.candidate || { ...cand, stage: nextStage };
          if (sendEmail) {
            toast(r.email_result?.ok ? 'Đã đổi trạng thái & gửi Gmail thành công!' : (r.email_result?.error || 'Đã đổi trạng thái (chưa gửi được mail)'), r.email_result?.ok ? 'success' : 'warning');
            const fresh = await api.getCandidateDetail(cand.id).catch(() => null);
            if (fresh) emailLogs = fresh.email_logs || emailLogs;
          } else {
            toast('Đã đổi trạng thái (không gửi Gmail).', 'success');
          }
          renderDrawer();
          onUpdated?.();
        } catch (err) {
          stageSel.value = cand.stage;
          toast(err.message || 'Lỗi cập nhật trạng thái', 'error');
        }
      }, () => {
        stageSel.value = cand.stage;
      });
    });

    // Save Portfolio & Test
    panel.querySelector('#nv-portfolio-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await api.updateCandidate(cand.id, {
          cv_url: panel.querySelector('#nv-pf-cv').value.trim(),
          portfolio_links: panel.querySelector('#nv-pf-links').value.trim(),
          test_status: panel.querySelector('#nv-pf-test-status').value,
          test_url: panel.querySelector('#nv-pf-test-url').value.trim(),
          send_stage_email: false,
        });
        cand = r.candidate || cand;
        toast('Đã lưu Portfolio & Bài test!', 'success');
        renderDrawer();
        onUpdated?.();
      } catch (err) {
        toast(err.message || 'Lỗi lưu Portfolio', 'error');
      }
    });

    // Save Leader Evaluation
    panel.querySelector('#nv-eval-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const verdict = panel.querySelector('input[name="nv-verdict"]:checked')?.value || '';
      const comment = panel.querySelector('#nv-eval-comment').value.trim();
      try {
        const r = await api.updateCandidate(cand.id, {
          leader_verdict: verdict,
          leader_proposed_salary: panel.querySelector('#nv-eval-salary').value.trim(),
          leader_comment: comment,
          notes: comment,
          send_stage_email: false,
        });
        cand = r.candidate || cand;
        toast('Đã lưu đánh giá nội bộ!', 'success');
        renderDrawer();
        onUpdated?.();
      } catch (err) {
        toast(err.message || 'Lỗi lưu đánh giá', 'error');
      }
    });

    // Save Interview & Offer (supports "Cập nhật" and "Cập nhật & Gửi Gmail")
    const submitScheduleOffer = async (andSendEmail) => {
      const saveBtn = panel.querySelector('#nv-btn-save-only');
      const sendBtn = panel.querySelector('#nv-btn-save-and-email');
      if (saveBtn) saveBtn.disabled = true;
      if (sendBtn) sendBtn.disabled = true;
      try {
        const interviewVal = panel.querySelector('#nv-sch-at').value.trim() || cand.interview_at || '';
        const offStartVal = panel.querySelector('#nv-off-start').value.trim() || cand.offer_start_date || '';
        const offDeadlineVal = panel.querySelector('#nv-off-deadline').value.trim() || cand.offer_deadline || '';
        const r = await api.updateCandidate(cand.id, {
          interview_at: interviewVal,
          interview_mode: panel.querySelector('#nv-sch-mode').value,
          interviewer_ids: panel.querySelector('#nv-sch-interviewer').value,
          interview_location: panel.querySelector('#nv-sch-loc').value.trim(),
          offer_probation_salary: panel.querySelector('#nv-off-prob-sal').value.trim(),
          offer_salary: panel.querySelector('#nv-off-sal').value.trim(),
          offer_start_date: offStartVal,
          offer_deadline: offDeadlineVal,
          send_stage_email: false,
        });
        cand = r.candidate || cand;
        if (andSendEmail) {
          const mailRes = await api.resendCandidateEmail(cand.id);
          toast(
            mailRes.ok ? 'Đã cập nhật & gửi Gmail cho ứng viên thành công!' : (mailRes.error || 'Đã cập nhật nhưng chưa gửi được Gmail'),
            mailRes.ok ? 'success' : 'warning'
          );
          const fresh = await api.getCandidateDetail(cand.id).catch(() => null);
          if (fresh?.email_logs) emailLogs = fresh.email_logs;
        } else {
          toast('Đã cập nhật Lịch phỏng vấn & Thông tin Offer!', 'success');
        }
        renderDrawer();
        onUpdated?.();
      } catch (err) {
        toast(err.message || 'Lỗi lưu thông tin lịch', 'error');
        if (saveBtn) saveBtn.disabled = false;
        if (sendBtn && cand.email) sendBtn.disabled = false;
      }
    };

    panel.querySelector('#nv-schedule-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      submitScheduleOffer(false);
    });
    panel.querySelector('#nv-btn-save-and-email')?.addEventListener('click', () => {
      submitScheduleOffer(true);
    });

    // Resend email inside drawer
    panel.querySelector('#nv-btn-resend-in-drawer')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Đang gửi...';
      try {
        const res = await api.resendCandidateEmail(cand.id);
        toast(res.ok ? 'Đã gửi Gmail thành công!' : (res.error || 'Chưa gửi được Gmail'), res.ok ? 'success' : 'warning');
        const fresh = await api.getCandidateDetail(cand.id).catch(() => null);
        if (fresh) { cand = fresh.candidate || cand; emailLogs = fresh.email_logs || emailLogs; }
        renderDrawer();
        onUpdated?.();
      } catch (err) {
        toast(err.message || 'Lỗi gửi Gmail', 'error');
        renderDrawer();
      }
    });

    // One-click Onboarding button
    panel.querySelector('#nv-btn-onboard')?.addEventListener('click', async () => {
      if (!confirm(`Chuyển ứng viên "${cand.name}" sang Nhân viên mới (tự sinh mật khẩu tạm ngẫu nhiên & bắt buộc đổi lần đầu)?`)) return;
      try {
        const res = await api.onboardCandidate(cand.id, {
          full_name: cand.name,
          email: cand.email,
          phone: cand.phone,
          department: cand.department,
          position: cand.position,
          hire_date: cand.offer_start_date || '',
        });
        toast(res.message || 'Đã tạo tài khoản nhân viên mới!', 'success');
        onUpdated?.();
      } catch (err) {
        toast(err.message || 'Lỗi tạo hồ sơ nhân viên', 'error');
      }
    });
  }

  renderDrawer();
}

async function openEmailConfirmPopup(cand, nextStage, onConfirm, onCancel) {
  document.getElementById(CONFIRM_ID)?.remove();
  let preview = null;
  try {
    const r = await api.previewCandidateEmail(cand.id, { stage: nextStage });
    preview = r.preview;
  } catch (err) {
    toast(err.message || 'Không thể tạo bản xem trước email', 'error');
    onCancel?.();
    return;
  }

  const sm = stageMeta(nextStage);
  const overlay = document.createElement('div');
  overlay.id = CONFIRM_ID;
  overlay.style.cssText = 'position:fixed;inset:0;z-index:1300;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;padding:16px;';
  overlay.innerHTML = `
    <div style="width:min(680px, 100%);max-height:90vh;background:#FFFFFF;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(15,23,42,0.28);">
      <div style="padding:14px 18px;border-bottom:1px solid #E2E8F0;display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-size:15px;font-weight:700;color:#0F172A;">Xác nhận chuyển sang "${esc(sm.label)}" &amp; Gửi Gmail</div>
          <div style="font-size:12px;color:#64748B;">Kiểm tra nhanh nội dung email trước khi gửi để tránh click nhầm</div>
        </div>
        <button type="button" id="nv-cfm-x" class="btn-secondary btn-sm" style="padding:4px 8px;">${icon('x', 'xs')}</button>
      </div>
      <div style="padding:14px 18px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:10px;background:#F8FAFC;">
        <div style="font-size:12.5px;color:#334155;">
          <strong>Người nhận:</strong> ${esc(preview?.to || cand.email)}<br/>
          <strong>Tiêu đề:</strong> ${esc(preview?.subject || '')}
          ${preview?.has_offer_attachment ? `<div style="margin-top:4px;color:#166534;font-weight:600;">+ Tự động đính kèm file Thư mời nhận việc (Offer Letter)</div>` : ''}
        </div>
        <iframe id="nv-cfm-iframe" style="width:100%;height:340px;border:1px solid #CBD5E1;border-radius:10px;background:#FFFFFF;" title="Email Preview"></iframe>
      </div>
      <div style="padding:12px 18px;border-top:1px solid #E2E8F0;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;background:#FFFFFF;">
        <button type="button" id="nv-cfm-cancel" class="btn-secondary btn-sm">Hủy</button>
        <button type="button" id="nv-cfm-nosend" class="btn-secondary btn-sm">Chỉ đổi trạng thái (Không gửi mail)</button>
        <button type="button" id="nv-cfm-send" class="btn-primary btn-sm" style="display:inline-flex;align-items:center;gap:5px;">${icon('send', 'xs')} <span>Lưu &amp; Gửi Gmail ngay</span></button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const iframe = overlay.querySelector('#nv-cfm-iframe');
  if (iframe && preview?.html) {
    iframe.srcdoc = preview.html;
  }

  const dismiss = () => { overlay.remove(); onCancel?.(); };
  overlay.querySelector('#nv-cfm-x')?.addEventListener('click', dismiss);
  overlay.querySelector('#nv-cfm-cancel')?.addEventListener('click', dismiss);
  overlay.querySelector('#nv-cfm-nosend')?.addEventListener('click', async () => {
    overlay.remove();
    await onConfirm(false);
  });
  overlay.querySelector('#nv-cfm-send')?.addEventListener('click', async () => {
    overlay.remove();
    await onConfirm(true);
  });
}
