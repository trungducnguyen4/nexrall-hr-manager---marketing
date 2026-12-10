/**
 * Lightweight, zero-dependency, XSS-safe rich-text (Markdown-assisted) toolbar & renderer
 * for NetViet HR Marketing Pro job postings and public application pages.
 */

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(escapedLine) {
  return escapedLine
    .replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:700;color:#0F172A;">$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/`([^`\n]+?)`/g, '<code style="background:#F1F5F9;padding:1px 5px;border-radius:4px;font-size:0.92em;color:#0F172A;">$1</code>');
}

/**
 * Safely renders formatted job description / requirements text to HTML.
 * Escapes all raw HTML first to prevent XSS.
 */
export function renderRichText(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';

  const lines = text.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      closeLists();
      out.push('<hr style="border:none;border-top:1px solid #E2E8F0;margin:10px 0;"/>');
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      closeLists();
      const level = headingMatch[1].length;
      const size = level === 1 ? '15px' : level === 2 ? '14px' : '13.5px';
      out.push(`<div style="font-size:${size};font-weight:700;color:#0F172A;margin:10px 0 4px;">${formatInline(escapeHtml(headingMatch[2]))}</div>`);
      continue;
    }

    const ulMatch = trimmed.match(/^(?:[-•*])\s+(.+)$/);
    if (ulMatch) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) {
        out.push('<ul style="margin:4px 0 8px 18px;padding:0;display:flex;flex-direction:column;gap:4px;">');
        inUl = true;
      }
      out.push(`<li style="line-height:1.55;">${formatInline(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) {
        out.push('<ol style="margin:4px 0 8px 20px;padding:0;display:flex;flex-direction:column;gap:4px;">');
        inOl = true;
      }
      out.push(`<li style="line-height:1.55;">${formatInline(escapeHtml(olMatch[1]))}</li>`);
      continue;
    }

    closeLists();
    out.push(`<p style="margin:0 0 6px;line-height:1.6;">${formatInline(escapeHtml(trimmed))}</p>`);
  }

  closeLists();
  return out.join('');
}

const PRESET_TEMPLATES = {
  desc: [
    '### Trách nhiệm chính',
    '- Xây dựng và triển khai kế hoạch công việc theo KPI phòng ban.',
    '- Phối hợp cùng đội ngũ **Marketing / Product** tối ưu hiệu suất chiến dịch.',
    '- Báo cáo tiến độ và đề xuất cải tiến định kỳ hàng tuần.',
  ].join('\n'),
  req: [
    '### Yêu cầu chuyên môn',
    '- Có từ **1 năm kinh nghiệm** ở vị trí tương đương.',
    '- Tư duy chủ động, giao tiếp tốt và chịu được áp lực tiến độ.',
    '### Quyền lợi nổi bật',
    '- Thu nhập cạnh tranh + thưởng hiệu suất & lương tháng 13.',
    '- Đóng đầy đủ BHXH, BHYT theo quy định.',
  ].join('\n'),
};

/**
 * Generates HTML for a rich-text textarea with formatting toolbar & live preview toggle.
 */
export function richTextFieldHTML({ id, label, placeholder = '', value = '', rows = 4, preset = 'desc' }) {
  const safeVal = escapeHtml(value);
  return `
    <div class="rt-editor" data-rt-id="${escapeHtml(id)}" data-rt-preset="${escapeHtml(preset)}" style="border:1px solid #CBD5E1;border-radius:10px;background:#FFFFFF;overflow:hidden;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;background:#F8FAFC;border-bottom:1px solid #E2E8F0;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
          <button type="button" class="rt-btn" data-action="bold" title="In đậm (**text**)" style="padding:3px 8px;border:1px solid #E2E8F0;border-radius:6px;background:#fff;font-size:12px;font-weight:800;color:#0F172A;cursor:pointer;">B</button>
          <button type="button" class="rt-btn" data-action="italic" title="In nghiêng (*text*)" style="padding:3px 8px;border:1px solid #E2E8F0;border-radius:6px;background:#fff;font-size:12px;font-style:italic;font-weight:600;color:#0F172A;cursor:pointer;">I</button>
          <button type="button" class="rt-btn" data-action="heading" title="Tiêu đề mục (### Tiêu đề)" style="padding:3px 8px;border:1px solid #E2E8F0;border-radius:6px;background:#fff;font-size:11.5px;font-weight:700;color:#334155;cursor:pointer;">H3</button>
          <button type="button" class="rt-btn" data-action="ul" title="Danh sách gạch đầu dòng" style="padding:3px 8px;border:1px solid #E2E8F0;border-radius:6px;background:#fff;font-size:11.5px;font-weight:600;color:#334155;cursor:pointer;">• Danh sách</button>
          <button type="button" class="rt-btn" data-action="ol" title="Danh sách đánh số" style="padding:3px 8px;border:1px solid #E2E8F0;border-radius:6px;background:#fff;font-size:11.5px;font-weight:600;color:#334155;cursor:pointer;">1. Đánh số</button>
          <button type="button" class="rt-btn" data-action="template" title="Chèn khung mẫu chuẩn HR" style="padding:3px 8px;border:1px solid #FED7AA;border-radius:6px;background:#FFF7ED;font-size:11.5px;font-weight:600;color:#C2410C;cursor:pointer;">+ Mẫu nhanh</button>
        </div>
        <button type="button" class="rt-btn-preview" style="padding:3px 9px;border:1px solid #CBD5E1;border-radius:6px;background:#fff;font-size:11.5px;font-weight:600;color:#475569;cursor:pointer;">Xem trước</button>
      </div>
      <textarea id="${escapeHtml(id)}" rows="${rows}" placeholder="${escapeHtml(placeholder)}" style="width:100%;border:none;outline:none;padding:10px 12px;font-size:13px;line-height:1.55;resize:vertical;font-family:inherit;color:#0F172A;box-sizing:border-box;">${safeVal}</textarea>
      <div class="rt-preview" style="display:none;padding:12px;font-size:13px;color:#334155;background:#FAFAFA;min-height:88px;max-height:220px;overflow:auto;"></div>
    </div>
  `;
}

/**
 * Attaches formatting & live-preview event listeners to all `.rt-editor` elements inside `root`.
 */
export function bindRichTextEditors(root = document) {
  root.querySelectorAll('.rt-editor').forEach((editor) => {
    const textarea = editor.querySelector('textarea');
    const preview = editor.querySelector('.rt-preview');
    const previewBtn = editor.querySelector('.rt-btn-preview');
    const presetKey = editor.dataset.rtPreset || 'desc';
    if (!textarea || !preview || !previewBtn) return;

    const applyWrap = (prefix, suffix, fallback) => {
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      const selected = textarea.value.slice(start, end) || fallback;
      const next = textarea.value.slice(0, start) + prefix + selected + suffix + textarea.value.slice(end);
      textarea.value = next;
      textarea.focus();
      const cursorStart = start + prefix.length;
      textarea.setSelectionRange(cursorStart, cursorStart + selected.length);
    };

    const applyLinePrefix = (linePrefix, fallback) => {
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      const selected = textarea.value.slice(start, end);
      const needsLeadingNewline = start > 0 && textarea.value[start - 1] !== '\n';
      const lead = needsLeadingNewline ? '\n' : '';
      let inserted = '';
      if (selected.trim()) {
        inserted = lead + selected.split('\n').map((line, i) => {
          const p = linePrefix === '1. ' ? `${i + 1}. ` : linePrefix;
          return `${p}${line.replace(/^(?:[-•*]|\d+\.)\s+/, '')}`;
        }).join('\n');
      } else {
        inserted = `${lead}${linePrefix}${fallback}`;
      }
      textarea.value = textarea.value.slice(0, start) + inserted + textarea.value.slice(end);
      textarea.focus();
      const pos = start + inserted.length;
      textarea.setSelectionRange(pos, pos);
    };

    editor.querySelectorAll('.rt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (preview.style.display !== 'none') {
          preview.style.display = 'none';
          textarea.style.display = 'block';
          previewBtn.textContent = 'Xem trước';
        }
        const action = btn.dataset.action;
        if (action === 'bold') applyWrap('**', '**', 'Nội dung nổi bật');
        else if (action === 'italic') applyWrap('*', '*', 'Ghi chú nhấn mạnh');
        else if (action === 'heading') applyLinePrefix('### ', 'Tiêu đề mục');
        else if (action === 'ul') applyLinePrefix('- ', 'Đầu việc cần thực hiện');
        else if (action === 'ol') applyLinePrefix('1. ', 'Bước thực hiện');
        else if (action === 'template') {
          const tpl = PRESET_TEMPLATES[presetKey] || PRESET_TEMPLATES.desc;
          textarea.value = textarea.value.trim() ? `${textarea.value.trim()}\n\n${tpl}` : tpl;
          textarea.focus();
        }
      });
    });

    previewBtn.addEventListener('click', () => {
      const showingPreview = preview.style.display !== 'none';
      if (showingPreview) {
        preview.style.display = 'none';
        textarea.style.display = 'block';
        previewBtn.textContent = 'Xem trước';
        previewBtn.style.background = '#fff';
        previewBtn.style.color = '#475569';
      } else {
        const html = renderRichText(textarea.value);
        preview.innerHTML = html || '<span style="color:#94A3B8;font-style:italic;">Chưa có nội dung để xem trước.</span>';
        textarea.style.display = 'none';
        preview.style.display = 'block';
        previewBtn.textContent = 'Quay lại soạn thảo';
        previewBtn.style.background = '#FFF3F0';
        previewBtn.style.color = '#EE4D2D';
      }
    });
  });
}
