// ════════════════════════════════════════════════════════════════════════════
//  Public Recruitment Application Portal (#/apply & #/apply/:slug)
// ════════════════════════════════════════════════════════════════════════════
import { api } from '../api.js?v=20261209-recruitment-v1';
import { esc } from '../utils.js?v=20261209-recruitment-v1';
import { icon } from '../icons.js';
import { renderRichText } from '../utils/rich-text.js';

const LOGO_URL = 'https://pub-84c3902526ad4c82b488275b43b39e3a.r2.dev/agent-assets/c2523c17-d234-4f27-8357-3fa41ad984f6/b3e0a752-24e6-4465-a2e3-f6f6286c520e.jpg';

export async function renderPublicApply(el, { slug = '', isAuthenticated = false } = {}) {
  el.innerHTML = `
    <div style="min-height:100vh;background:#F8FAFC;color:#0F172A;font-family:inherit;">
      <div role="status" style="background:linear-gradient(90deg,#FFFBEB 0%,#FEF3C7 100%);border-bottom:1px solid #FDE68A;color:#92400E;padding:7px 16px;font-size:12.5px;line-height:1.45;display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;text-align:center;">
        <span style="padding:1px 8px;border-radius:999px;background:#F59E0B;color:#FFFFFF;font-size:10.5px;font-weight:800;letter-spacing:0.04em;">DEMO</span>
        <span><strong>Trang tuyển dụng Demo</strong> — Toàn bộ thông tin công ty, vị trí tuyển dụng &amp; dữ liệu đều là <strong>dữ liệu giả lập</strong> phục vụ trình diễn sản phẩm (không phải công ty thật).</span>
      </div>
      <header style="background:#FFFFFF;border-bottom:1px solid #E2E8F0;position:sticky;top:0;z-index:20;">
        <div style="max-width:1180px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:14px;">
            <img src="${LOGO_URL}" alt="NetViet HR" style="height:40px;width:auto;object-fit:contain;border-radius:8px;"/>
            <div>
              <div id="pub-company-name" style="font-size:16px;font-weight:800;color:#0F172A;letter-spacing:-0.01em;">NetViet Marketing Pro</div>
              <div style="font-size:12px;color:#64748B;">Cổng Thông Tin Tuyển Dụng Trực Tuyến</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <a href="${isAuthenticated ? '#/recruitment' : '#/dashboard'}" style="display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:10px;border:1px solid #E2E8F0;background:#FFFFFF;color:#334155;font-size:13px;font-weight:600;text-decoration:none;">
              ${isAuthenticated ? `${icon('arrowLeft', 'xs')} <span>Quay lại Module Tuyển dụng</span>` : `${icon('user', 'xs')} <span>Đăng nhập nội bộ</span>`}
            </a>
          </div>
        </div>
      </header>

      <section style="background:linear-gradient(135deg,#EE4D2D 0%,#C8361A 100%);color:#FFFFFF;padding:36px 24px 44px;">
        <div style="max-width:1180px;margin:0 auto;">
          <div style="display:inline-block;padding:4px 12px;border-radius:999px;background:rgba(255,255,255,0.18);font-size:12px;font-weight:700;letter-spacing:0.02em;margin-bottom:12px;">
            CƠ HỘI NGHỀ NGHIỆP TẠI NETVIET
          </div>
          <h1 style="margin:0 0 10px;font-size:clamp(24px,3.2vw,34px);font-weight:800;line-height:1.2;letter-spacing:-0.02em;">
            Gia nhập đội ngũ Marketing &amp; Vận hành trẻ trung, thực chiến
          </h1>
          <p style="margin:0;max-width:680px;font-size:15px;line-height:1.6;opacity:0.94;">
            Chọn vị trí phù hợp và gửi hồ sơ trực tiếp cho phòng HCNS. Ngay sau khi nộp đơn, hệ thống sẽ cấp mã hồ sơ và tự động gửi email xác nhận vào hộp thư của bạn.
          </p>
        </div>
      </section>

      <main style="max-width:1180px;margin:-24px auto 48px;padding:0 24px;">
        <div id="pub-apply-grid" style="display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:24px;align-items:start;">
          <!-- Left: Job openings -->
          <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:22px;box-shadow:0 4px 20px rgba(15,23,42,0.04);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
              <div>
                <h2 style="margin:0;font-size:18px;font-weight:700;color:#0F172A;">Vị trí đang tuyển</h2>
                <div style="font-size:13px;color:#64748B;margin-top:2px;">Nhấn vào một vị trí để xem chi tiết &amp; điền form ứng tuyển</div>
              </div>
              <span id="pub-jobs-count" style="padding:4px 10px;border-radius:999px;background:#FFF3F0;color:#EE4D2D;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;">Đang tải...</span>
            </div>
            <div id="pub-jobs-list" style="display:flex;flex-direction:column;gap:12px;"></div>
            <div id="pub-job-detail" style="margin-top:18px;padding-top:18px;border-top:1px solid #E2E8F0;display:none;"></div>
          </div>

          <!-- Right: Application form -->
          <div id="pub-form-card" style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:24px;box-shadow:0 4px 20px rgba(15,23,42,0.04);position:sticky;top:84px;">
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
              <div>
                <h2 style="margin:0 0 4px;font-size:18px;font-weight:700;color:#0F172A;">Nộp hồ sơ ứng tuyển</h2>
                <p style="margin:0;font-size:13px;color:#64748B;">Hồ sơ sẽ được chuyển thẳng vào hệ thống Tuyển dụng của Phòng HCNS.</p>
              </div>
              <button type="button" id="pub-btn-demo-fill" style="display:inline-flex;align-items:center;gap:5px;padding:7px 12px;border-radius:9px;border:1px solid #FED7AA;background:#FFF7ED;color:#C2410C;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;">
                <span>✨ Điền nhanh mẫu Demo</span>
              </button>
            </div>
            <div id="pub-demo-fill-hint" style="display:none;margin-bottom:12px;padding:8px 11px;border-radius:9px;background:#ECFDF5;border:1px solid #A7F3D0;color:#047857;font-size:12px;line-height:1.45;"></div>

            <form id="pub-apply-form" autocomplete="on" style="display:flex;flex-direction:column;gap:14px;">
              <!-- Honeypot anti-spam -->
              <input type="text" name="website_hp" id="pub-hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;opacity:0;height:0;width:0;"/>

              <div>
                <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Vị trí ứng tuyển <span style="color:#EE4D2D;">*</span></label>
                <select id="pub-job-select" style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;background:#FFFFFF;color:#0F172A;">
                  <option value="">-- Đang tải danh sách vị trí --</option>
                </select>
              </div>

              <div id="pub-custom-pos-wrap" style="display:none;">
                <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Nhập tên vị trí bạn muốn ứng tuyển <span style="color:#EE4D2D;">*</span></label>
                <input id="pub-custom-pos" type="text" placeholder="VD: Designer, Account Executive..." style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;"/>
              </div>

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;" class="pub-two-col">
                <div>
                  <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Họ và tên <span style="color:#EE4D2D;">*</span></label>
                  <input id="pub-name" type="text" required placeholder="Nguyễn Văn A" style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;"/>
                </div>
                <div>
                  <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Số điện thoại / Zalo <span style="color:#EE4D2D;">*</span></label>
                  <input id="pub-phone" type="tel" required placeholder="0901 234 567" style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;"/>
                </div>
              </div>

              <div>
                <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Email nhận thông báo <span style="color:#EE4D2D;">*</span></label>
                <input id="pub-email" type="email" required placeholder="ungvien@gmail.com" style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;"/>
                <div style="font-size:12px;color:#64748B;margin-top:4px;">Hệ thống sẽ tự động gửi Gmail xác nhận tiếp nhận hồ sơ về địa chỉ này.</div>
              </div>

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;" class="pub-two-col">
                <div>
                  <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Kinh nghiệm</label>
                  <select id="pub-exp" style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;background:#FFFFFF;">
                    <option value="Chưa có kinh nghiệm / TTS">Chưa có kinh nghiệm / TTS</option>
                    <option value="Dưới 1 năm">Dưới 1 năm</option>
                    <option value="1 – 2 năm" selected>1 – 2 năm</option>
                    <option value="2 – 4 năm">2 – 4 năm</option>
                    <option value="Trên 4 năm">Trên 4 năm</option>
                  </select>
                </div>
                <div>
                  <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Mức lương mong muốn</label>
                  <input id="pub-salary" type="text" placeholder="VD: 15 – 18 triệu" style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;"/>
                </div>
              </div>

              <div>
                <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Tải lên tệp CV (PDF, DOC, DOCX — tối đa 10 MB) <span style="color:#DC2626;">*</span></label>
                <input id="pub-cv-file" type="file" required accept=".pdf,.doc,.docx,application/pdf" style="width:100%;padding:10px;border:1.5px dashed #EE4D2D;border-radius:10px;font-size:13px;background:#FFF7F5;"/>
              </div>

              <div>
                <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Link Portfolio / LinkedIn / Behance <span style="font-weight:400;color:#64748B;">(tùy chọn)</span></label>
                <input id="pub-cv-url" type="url" placeholder="https://drive.google.com/file/d/..." style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;"/>
              </div>

              <div>
                <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-bottom:5px;">Giới thiệu ngắn / Lời nhắn cho HCNS</label>
                <textarea id="pub-notes" rows="3" placeholder="Chia sẻ ngắn gọn thế mạnh, dự án nổi bật hoặc thời gian bạn có thể nhận việc..." style="width:100%;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:14px;resize:vertical;"></textarea>
              </div>

              <div id="pub-error" style="display:none;padding:10px 12px;border-radius:10px;background:#FEF2F2;border:1px solid #FECACA;color:#B91C1C;font-size:13px;font-weight:500;"></div>

              <button id="pub-submit-btn" type="submit" style="width:100%;padding:12px 18px;border:none;border-radius:10px;background:#EE4D2D;color:#FFFFFF;font-size:15px;font-weight:700;cursor:pointer;transition:opacity 0.15s;">
                Gửi hồ sơ ứng tuyển ngay
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>

    <style>
      #copilot-fab, .copilot-fab, #copilot-root, .copilot-launcher { display: none !important; }
      @media (max-width: 860px) {
        #pub-apply-grid { grid-template-columns: 1fr !important; }
        #pub-form-card { position: static !important; }
        .pub-two-col { grid-template-columns: 1fr !important; }
      }
      .pub-job-item {
        padding: 14px 16px;
        border: 1.5px solid #E2E8F0;
        border-radius: 12px;
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;
        background: #FFFFFF;
      }
      .pub-job-item:hover {
        border-color: #FDA48E;
        background: #FFFBF9;
      }
      .pub-job-item.active {
        border-color: #EE4D2D;
        background: #FFF5F2;
        box-shadow: 0 2px 12px rgba(238, 77, 45, 0.1);
      }
    </style>
  `;

  let jobs = [];
  let selectedJob = null;

  const jobsListEl = document.getElementById('pub-jobs-list');
  const jobsCountEl = document.getElementById('pub-jobs-count');
  const jobDetailEl = document.getElementById('pub-job-detail');
  const jobSelectEl = document.getElementById('pub-job-select');
  const customPosWrap = document.getElementById('pub-custom-pos-wrap');

  function selectJob(job) {
    selectedJob = job || null;
    document.querySelectorAll('.pub-job-item').forEach(node => {
      node.classList.toggle('active', job && Number(node.dataset.id) === Number(job.id));
    });
    if (job) {
      jobSelectEl.value = String(job.id);
      customPosWrap.style.display = 'none';
      jobDetailEl.style.display = 'block';
      jobDetailEl.innerHTML = `
        <div style="font-size:15px;font-weight:700;color:#0F172A;margin-bottom:8px;">${esc(job.title)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;font-size:12px;">
          <span style="padding:3px 9px;border-radius:6px;background:#F1F5F9;color:#334155;font-weight:600;">${esc(job.department)}</span>
          <span style="padding:3px 9px;border-radius:6px;background:#F1F5F9;color:#334155;">${esc(job.location)}</span>
          <span style="padding:3px 9px;border-radius:6px;background:#ECFDF5;color:#047857;font-weight:600;">${esc(job.salary_range)}</span>
        </div>
        ${job.description ? `<div style="margin-bottom:10px;"><div style="font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:4px;">Mô tả công việc</div><div style="font-size:13.5px;line-height:1.6;color:#334155;">${renderRichText(job.description)}</div></div>` : ''}
        ${job.requirements ? `<div><div style="font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:4px;">Yêu cầu ứng viên</div><div style="font-size:13.5px;line-height:1.6;color:#334155;">${renderRichText(job.requirements)}</div></div>` : ''}
      `;
    } else {
      jobDetailEl.style.display = 'none';
    }
  }

  try {
    const data = await api.getPublicJobs();
    if (data.company_name) {
      document.getElementById('pub-company-name').textContent = data.company_name;
    }
    jobs = data.jobs || [];
    jobsCountEl.textContent = `${jobs.length} vị trí`;

    jobSelectEl.innerHTML =
      jobs.map(j => `<option value="${j.id}">${esc(j.title)} — ${esc(j.department)}</option>`).join('') +
      '<option value="__other__">Vị trí khác (tự nhập)</option>';

    if (!jobs.length) {
      jobsListEl.innerHTML = '<div style="padding:16px;text-align:center;color:#64748B;font-size:14px;">Hiện chưa có vị trí niêm yết cố định. Bạn vẫn có thể gửi hồ sơ ứng tuyển tự do ở biểu mẫu bên cạnh.</div>';
      jobSelectEl.value = '__other__';
      customPosWrap.style.display = 'block';
    } else {
      jobsListEl.innerHTML = jobs.map(j => `
        <div class="pub-job-item" data-id="${j.id}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div style="font-size:15px;font-weight:700;color:#0F172A;">${esc(j.title)}</div>
            <span style="flex-shrink:0;padding:3px 8px;border-radius:999px;background:#ECFDF5;color:#047857;font-size:11.5px;font-weight:700;">${esc(j.salary_range)}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:6px;font-size:12.5px;color:#64748B;">
            <span style="display:inline-flex;align-items:center;gap:4px;">${icon('building2', 'xs')} ${esc(j.department)}</span>
            <span style="display:inline-flex;align-items:center;gap:4px;">${icon('mapPin', 'xs')} ${esc(j.location)}</span>
            <span style="display:inline-flex;align-items:center;gap:4px;">${icon('clock3', 'xs')} ${esc(j.employment_type)}</span>
          </div>
        </div>
      `).join('');

      jobsListEl.querySelectorAll('.pub-job-item').forEach(node => {
        node.addEventListener('click', () => {
          const found = jobs.find(j => Number(j.id) === Number(node.dataset.id));
          if (found) selectJob(found);
        });
      });

      const matchedBySlug = slug ? jobs.find(j => j.slug === slug) : null;
      selectJob(matchedBySlug || jobs[0]);
    }
  } catch (err) {
    jobsCountEl.textContent = 'Lỗi tải';
    jobsListEl.innerHTML = `<div style="padding:14px;border-radius:10px;background:#FEF2F2;color:#B91C1C;font-size:13px;">${esc(err.message)}</div>`;
    jobSelectEl.innerHTML = '<option value="__other__">Nhập vị trí ứng tuyển</option>';
    customPosWrap.style.display = 'block';
  }

  jobSelectEl.addEventListener('change', () => {
    if (jobSelectEl.value === '__other__') {
      customPosWrap.style.display = 'block';
      selectJob(null);
    } else {
      customPosWrap.style.display = 'none';
      const found = jobs.find(j => String(j.id) === String(jobSelectEl.value));
      if (found) selectJob(found);
    }
  });

  const form = document.getElementById('pub-apply-form');
  const errBox = document.getElementById('pub-error');
  const submitBtn = document.getElementById('pub-submit-btn');

  // 1-Click Demo Auto-Fill (fills all fields + generates & attaches a valid sample PDF CV)
  const DEMO_PROFILES = [
    {
      name: 'Nguyễn Minh Khôi (Demo)',
      phone: '0909888777',
      email: 'trungductwice@gmail.com',
      exp: '2 – 4 năm',
      salary: '18 triệu',
      cvUrl: 'https://portfolio-nguyentrungduc.vercel.app',
      notes: '[Hồ sơ Demo] 2+ năm kinh nghiệm chạy chiến dịch Facebook/TikTok Ads và tối ưu ROAS; sẵn sàng nhận việc ngay sau khi phỏng vấn.',
      fileName: 'CV-Demo-Nguyen-Minh-Khoi.pdf',
      pdfTitle: 'CURRICULUM VITAE (DEMO) - NGUYEN MINH KHOI',
      pdfLines: [
        'Vi tri mong muon: Performance Marketing / AI Automation',
        'Kinh nghiem: 2 - 4 nam | Luong ky vong: 18.000.000 VND',
        'Ky nang: Facebook Ads, TikTok Ads, Google Analytics, n8n, SQL',
        'Du an noi bat: Toi uu chi phi CPA giam 28% va tu dong hoa bao cao KPI.',
      ],
    },
    {
      name: 'Trần Bảo Ngọc (Demo)',
      phone: '0912345678',
      email: 'trungductwice@gmail.com',
      exp: '1 – 2 năm',
      salary: '15 triệu',
      cvUrl: 'https://behance.net/demo-baongoc',
      notes: '[Hồ sơ Demo] Thế mạnh quay dựng Short-form Video (TikTok/Reels), kịch bản chuyển đổi cao và làm việc nhóm linh hoạt.',
      fileName: 'CV-Demo-Tran-Bao-Ngoc.pdf',
      pdfTitle: 'CURRICULUM VITAE (DEMO) - TRAN BAO NGOC',
      pdfLines: [
        'Vi tri mong muon: Content Creator & Short-form Video Editor',
        'Kinh nghiem: 1 - 2 nam | Luong ky vong: 15.000.000 VND',
        'Ky nang: CapCut Pro, Premiere Pro, Storytelling, TikTok Shop',
        'Thanh tich: Xay dung kenh TikTok dat 1.2M views trong 3 thang.',
      ],
    },
  ];
  let demoProfileIdx = 0;

  function buildSampleDemoPdfFile(profile) {
    const escPdf = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const ops = [
      '0.933 0.302 0.176 rg 40 760 515 44 re f',
      '1 1 1 rg',
      `BT /F2 13 Tf 54 778 Td (${escPdf(profile.pdfTitle)}) Tj ET`,
      '0.10 0.15 0.22 rg',
      `BT /F1 10 Tf 54 730 Td (Email: ${escPdf(profile.email)}  |  SDT: ${escPdf(profile.phone)}) Tj ET`,
    ];
    let y = 702;
    for (const ln of profile.pdfLines) {
      ops.push(`BT /F1 10.5 Tf 54 ${y} Td (- ${escPdf(ln)}) Tj ET`);
      y -= 20;
    }
    ops.push(`BT /F1 9 Tf 54 600 Td (Luu y: Day la tep CV gia lap duoc tao tu dong cho muc dich Demo he thong NetViet HR.) Tj ET`);
    const stream = ops.join('\n');
    const objs = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
      `6 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    ];
    let pdf = '%PDF-1.4\n';
    const offs = [0];
    for (const o of objs) { offs.push(pdf.length); pdf += o; }
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) pdf += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return new File([new TextEncoder().encode(pdf)], profile.fileName, { type: 'application/pdf' });
  }

  document.getElementById('pub-btn-demo-fill')?.addEventListener('click', () => {
    const profile = DEMO_PROFILES[demoProfileIdx % DEMO_PROFILES.length];
    demoProfileIdx += 1;

    if (jobs.length && (!jobSelectEl.value || jobSelectEl.value === '__other__')) {
      selectJob(jobs[0]);
      customPosWrap.style.display = 'none';
    }
    document.getElementById('pub-name').value = profile.name;
    document.getElementById('pub-phone').value = profile.phone;
    document.getElementById('pub-email').value = profile.email;
    document.getElementById('pub-exp').value = profile.exp;
    document.getElementById('pub-salary').value = profile.salary;
    document.getElementById('pub-cv-url').value = profile.cvUrl;
    document.getElementById('pub-notes').value = profile.notes;

    const fileInput = document.getElementById('pub-cv-file');
    if (fileInput && typeof DataTransfer !== 'undefined') {
      const dt = new DataTransfer();
      dt.items.add(buildSampleDemoPdfFile(profile));
      fileInput.files = dt.files;
    }

    const hintEl = document.getElementById('pub-demo-fill-hint');
    if (hintEl) {
      hintEl.innerHTML = `Đã điền sẵn hồ sơ mẫu <strong>${esc(profile.name)}</strong> kèm tệp <code>${esc(profile.fileName)}</code>. Bạn có thể đổi Email nếu muốn nhận thử Gmail trực tiếp, rồi bấm <strong>Gửi hồ sơ ứng tuyển ngay</strong>.`;
      hintEl.style.display = 'block';
    }
    errBox.style.display = 'none';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.style.display = 'none';

    const name = document.getElementById('pub-name').value.trim();
    const phone = document.getElementById('pub-phone').value.trim();
    const email = document.getElementById('pub-email').value.trim();
    const exp = document.getElementById('pub-exp').value;
    const salary = document.getElementById('pub-salary').value.trim();
    const cvUrl = document.getElementById('pub-cv-url').value.trim();
    const notes = document.getElementById('pub-notes').value.trim();
    const hp = document.getElementById('pub-hp').value;
    const fileInput = document.getElementById('pub-cv-file');
    const cvFile = fileInput?.files?.[0] || null;
    if (!cvFile) {
      errBox.textContent = 'Vui lòng tải lên tệp CV (PDF, DOC hoặc DOCX) để hoàn tất ứng tuyển.';
      errBox.style.display = 'block';
      fileInput?.focus();
      return;
    }

    const isOther = jobSelectEl.value === '__other__' || !jobSelectEl.value;
    const customPos = document.getElementById('pub-custom-pos').value.trim();
    if (isOther && !customPos) {
      errBox.textContent = 'Vui lòng nhập tên vị trí bạn muốn ứng tuyển.';
      errBox.style.display = 'block';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.style.opacity = '0.7';
    submitBtn.textContent = 'Đang gửi hồ sơ...';

    try {
      let payload;
      if (cvFile) {
        const fd = new FormData();
        fd.append('name', name);
        fd.append('phone', phone);
        fd.append('email', email);
        fd.append('experience_years', exp);
        fd.append('expected_salary', salary);
        fd.append('cv_url', cvUrl);
        fd.append('notes', notes);
        fd.append('website_hp', hp);
        fd.append('cv_file', cvFile);
        if (!isOther && selectedJob) {
          fd.append('job_opening_id', String(selectedJob.id));
          fd.append('position', selectedJob.title);
          fd.append('department', selectedJob.department);
        } else {
          fd.append('position', customPos);
        }
        payload = fd;
      } else {
        payload = {
          name,
          phone,
          email,
          experience_years: exp,
          expected_salary: salary,
          cv_url: cvUrl,
          notes,
          website_hp: hp,
          job_opening_id: !isOther && selectedJob ? selectedJob.id : null,
          position: !isOther && selectedJob ? selectedJob.title : customPos,
          department: !isOther && selectedJob ? selectedJob.department : 'Marketing',
        };
      }

      const res = await api.submitPublicApplication(payload);
      const formCard = document.getElementById('pub-form-card');
      const emailSent = res.email_status === 'sent';
      formCard.innerHTML = `
        <div style="text-align:center;padding:16px 8px;">
          <div style="width:56px;height:56px;border-radius:999px;background:#ECFDF5;color:#10B981;display:inline-flex;align-items:center;justify-content:center;font-size:28px;font-weight:800;margin-bottom:14px;">✓</div>
          <h2 style="margin:0 0 8px;font-size:20px;font-weight:800;color:#0F172A;">Nộp hồ sơ thành công!</h2>
          <div style="display:inline-block;padding:6px 14px;border-radius:999px;background:#FFF3F0;color:#EE4D2D;font-size:13px;font-weight:800;letter-spacing:0.02em;margin-bottom:14px;font-variant-numeric:tabular-nums;">
            Mã hồ sơ: ${esc(res.application_code || '')}
          </div>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
            Cảm ơn <strong>${esc(name)}</strong> đã ứng tuyển vào vị trí <strong>${esc(!isOther && selectedJob ? selectedJob.title : customPos)}</strong>.<br/>
            Hồ sơ của bạn đã được chuyển trực tiếp vào hệ thống Tuyển dụng của Phòng HCNS.
          </p>
          <div style="padding:12px 14px;border-radius:12px;background:${emailSent ? '#ECFDF5' : '#F8FAFC'};border:1px solid ${emailSent ? '#A7F3D0' : '#E2E8F0'};font-size:13px;color:${emailSent ? '#065F46' : '#475569'};margin-bottom:18px;text-align:left;display:flex;align-items:flex-start;gap:8px;">
            <span style="flex-shrink:0;margin-top:1px;">${icon(emailSent ? 'mail' : 'clipboardCheck', 'sm')}</span>
            <span>${emailSent
              ? `<strong>Gmail tự động đã gửi:</strong> Vui lòng kiểm tra hộp thư <strong>${esc(email)}</strong> (kể cả mục Quảng cáo/Spam) để xem thư xác nhận.`
              : `<strong>Trạng thái tiếp nhận:</strong> ${esc(res.email_message || 'Phòng HCNS đã nhận được hồ sơ và sẽ liên hệ lại sớm nhất.')}`
            }</span>
          </div>
          <button id="pub-apply-another" type="button" style="padding:10px 18px;border:1px solid #CBD5E1;border-radius:10px;background:#FFFFFF;color:#0F172A;font-size:13.5px;font-weight:600;cursor:pointer;">
            Nộp thêm hồ sơ khác
          </button>
        </div>
      `;
      document.getElementById('pub-apply-another')?.addEventListener('click', () => {
        renderPublicApply(el, { slug, isAuthenticated });
      });
    } catch (err) {
      errBox.textContent = err.message || 'Có lỗi xảy ra, vui lòng thử lại.';
      errBox.style.display = 'block';
      submitBtn.disabled = false;
      submitBtn.style.opacity = '1';
      submitBtn.textContent = 'Gửi hồ sơ ứng tuyển ngay';
    }
  });
}
