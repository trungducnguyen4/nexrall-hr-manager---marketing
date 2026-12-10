// ════════════════════════════════════════════════════════════════════════════
//  A4 PDF Generator for NetViet HR Offer Letter (BLLĐ 2019)
//  Primary: pdf-lib + @pdf-lib/fontkit + Be Vietnam Pro (100% Vietnamese diacritics)
//  Fallback: Pure-JS %PDF-1.4 ASCII generator when offline
// ════════════════════════════════════════════════════════════════════════════
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const VN_FONT_REGULAR_URL = 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/bevietnampro/BeVietnamPro-Regular.ttf';
const VN_FONT_BOLD_URL = 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/bevietnampro/BeVietnamPro-Bold.ttf';
let _cachedVnFonts = null;

async function loadVietnameseFonts(fetchImpl = fetch) {
  if (_cachedVnFonts) return _cachedVnFonts;
  const [regRes, boldRes] = await Promise.all([
    fetchImpl(VN_FONT_REGULAR_URL, { signal: AbortSignal.timeout(8000) }),
    fetchImpl(VN_FONT_BOLD_URL, { signal: AbortSignal.timeout(8000) }),
  ]);
  if (!regRes.ok || !boldRes.ok) {
    throw new Error(`Font fetch HTTP ${regRes.status}/${boldRes.status}`);
  }
  const [regBuf, boldBuf] = await Promise.all([regRes.arrayBuffer(), boldRes.arrayBuffer()]);
  _cachedVnFonts = {
    regular: new Uint8Array(regBuf),
    bold: new Uint8Array(boldBuf),
  };
  return _cachedVnFonts;
}

function wrapUnicodeByWidth(text, font, size, maxWidth) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let cur = '';
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function toPdfAscii(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/–|—/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .trim();
}

function wrapText(text, maxChars = 78) {
  const clean = toPdfAscii(text);
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if ((cur + ' ' + w).length <= maxChars) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function formatOfferSalaryText(val) {
  const raw = String(val || '').trim();
  if (!raw) return 'Theo thỏa thuận khi phỏng vấn (Lương Gross)';
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (n > 0 && n < 200) return `${n}.000.000 VNĐ/tháng (Gross)`;
    if (n >= 1000000) return `${n.toLocaleString('en-US').replace(/,/g, '.')} VNĐ/tháng (Gross)`;
  }
  return raw;
}

export function formatVnDateTime(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  // ISO datetime-local: YYYY-MM-DDTHH:mm
  const dtMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (dtMatch) {
    return `${dtMatch[4]}:${dtMatch[5]} ngày ${dtMatch[3]}/${dtMatch[2]}/${dtMatch[1]}`;
  }
  // ISO date: YYYY-MM-DD
  const dMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dMatch) {
    return `${dMatch[3]}/${dMatch[2]}/${dMatch[1]}`;
  }
  return s;
}

export function buildOfferLetterPdfBytes({ candidate, companyName, senderName, replyToEmail }) {
  const appCode = candidate?.application_code || `APP-${new Date().getFullYear()}-${String(candidate?.id || 0).padStart(4, '0')}`;
  const today = new Date();
  const dateStr = `Ngay ${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
  const startDate = formatVnDateTime(candidate?.offer_start_date) || 'Theo thoa thuan cung Phong HCNS';
  const salary = formatOfferSalaryText(candidate?.offer_salary || candidate?.expected_salary);
  const probation = candidate?.offer_probation || 'Toi da 60 ngay (Dieu 25 BLLD 2019 - chi thu viec 01 lan)';
  const probationSalary = candidate?.offer_probation_salary || 'It nhat 85% muc luong chinh thuc (Dieu 26 BLLD 2019)';
  const deadline = formatVnDateTime(candidate?.offer_deadline) || 'Trong vong 03 ngay lam viec ke tu ngay nhan thu';
  const workLocation = candidate?.interview_location || 'Van phong NetViet Media - TP. Ho Chi Minh';

  const ops = [];
  let y = 780;

  // Orange header banner (#EE4D2D)
  ops.push('0.933 0.302 0.176 rg');
  ops.push('40 762 515 54 re f');

  // Header text (white)
  ops.push('1 1 1 rg');
  ops.push(`BT /F2 16 Tf 56 794 Td (${toPdfAscii(companyName || 'NETVIET MARKETING PRO').toUpperCase()}) Tj ET`);
  ops.push(`BT /F1 9.5 Tf 56 776 Td (He thong Tuyen dung & Quan tri Nhan su  |  Ma ho so: ${toPdfAscii(appCode)}) Tj ET`);
  ops.push(`BT /F1 9.5 Tf 445 776 Td (TP. HCM, ${toPdfAscii(dateStr)}) Tj ET`);

  y = 735;
  // Document Title
  ops.push('0.06 0.09 0.16 rg');
  ops.push(`BT /F2 17 Tf 185 ${y} Td (THU MOI NHAN VIEC) Tj ET`);
  y -= 17;
  ops.push('0.40 0.45 0.54 rg');
  ops.push(`BT /F1 9.5 Tf 142 ${y} Td ((JOB OFFER LETTER - Can cu Bo luat Lao dong 45/2019/QH14)) Tj ET`);

  // Horizontal divider
  y -= 12;
  ops.push('0.88 0.90 0.94 RG 1 w 40 ' + y + ' m 555 ' + y + ' l S');

  const drawText = (text, { font = 'F1', size = 10, x = 44, gap = 14, color = '0.12 0.16 0.23', maxChars = 84 } = {}) => {
    ops.push(`${color} rg`);
    for (const line of wrapText(text, maxChars)) {
      y -= gap;
      ops.push(`BT /${font} ${size} Tf ${x} ${y} Td (${line}) Tj ET`);
    }
  };

  const drawSection = (title) => {
    y -= 18;
    ops.push('0.933 0.302 0.176 rg');
    ops.push(`44 ${y - 2} 3.5 13 re f`);
    ops.push('0.06 0.09 0.16 rg');
    ops.push(`BT /F2 11 Tf 54 ${y} Td (${toPdfAscii(title)}) Tj ET`);
    y -= 4;
  };

  const drawKV = (label, value) => {
    y -= 14;
    ops.push('0.28 0.33 0.41 rg');
    ops.push(`BT /F2 9.5 Tf 54 ${y} Td (${toPdfAscii(label)}:) Tj ET`);
    const lines = wrapText(value, 58);
    ops.push('0.06 0.09 0.16 rg');
    lines.forEach((ln, idx) => {
      if (idx > 0) y -= 13;
      ops.push(`BT /F1 9.5 Tf 205 ${y} Td (${ln}) Tj ET`);
    });
  };

  y -= 6;
  drawText(`Kinh gui Anh/Chi: ${candidate?.name || 'Ung vien'}`, { font: 'F2', size: 10.5 });
  drawText(`Email: ${candidate?.email || '-'}   |   Dien thoai: ${candidate?.phone || '-'}`, { size: 9.5, color: '0.35 0.40 0.48', gap: 13 });
  y -= 4;
  drawText(
    `Thay mat Ban Giam doc va Phong HCNS ${companyName || 'NetViet Marketing Pro'}, chung toi xin chuc mung Anh/Chi da xuat sac vuot qua cac vong phong van va tran trong moi Anh/Chi gia nhap doi ngu voi cac dieu kien du kien sau:`,
    { size: 9.5, gap: 13 }
  );

  drawSection('1. THONG TIN CONG VIEC');
  drawKV('Vi tri / Chuc danh', candidate?.position || '-');
  drawKV('Phong ban truc thuoc', candidate?.department || '-');
  drawKV('Dia diem lam viec', workLocation);

  drawSection('2. THOI GIAN LAM VIEC & NGAY NHAN VIEC');
  drawKV('Ngay du kien nhan viec', startDate);
  drawKV('Gio lam viec tieu chuan', 'Thu 2 - Thu 6 (08:30 - 12:00, 13:30 - 17:30; <= 48h/tuan - Dieu 105 BLLD 2019)');

  drawSection('3. CHE DO THU VIEC, LUONG THUONG & BAO HIEM (DIEU 24-27 BLLD 2019)');
  drawKV('Muc luong chinh thuc', salary);
  drawKV('Thoi gian thu viec (D.25)', probation);
  drawKV('Luong thu viec (D.26)', probationSalary);
  drawKV('Ket thuc thu viec (D.27)', 'Thong bao ket qua truoc khi het han; moi ben co quyen huy bo thoa thuan thu viec khong can bao truoc va khong phai boi thuong.');
  drawKV('BHXH & Phuc loi', 'Ky HDLD chinh thuc & tham gia day du BHXH, BHYT, BHTN sau thu viec; thuong KPI, luong thang 13, 12 ngay phep nam.');

  drawSection('4. HO SO CAN CHUAN BI VAO NGAY NHAN VIEC');
  drawText('- Can cuoc cong dan (ban sao cong chung) & So tai khoan ngan hang nhan luong.', { x: 54, size: 9.5, gap: 13 });
  drawText('- So yeu ly lich co xac nhan dia phuong (trong 06 thang) & Giay kham suc khoe.', { x: 54, size: 9.5, gap: 13 });
  drawText('- Bang cap / chung chi lien quan (ban sao) & 02 anh the 3x4.', { x: 54, size: 9.5, gap: 13 });

  drawSection('5. THOI HAN XAC NHAN & GIA TRI PHAP LY');
  drawText(`Vui long phan hoi xac nhan truoc: ${deadline}. Lien he: ${senderName || 'Phong HCNS'}${replyToEmail ? ' (' + replyToEmail + ')' : ''}.`, { x: 54, size: 9.5, gap: 13 });
  drawText('Luu y phap ly: Thu moi nhan viec nay la thoa thuan tien hop dong, chua thay the Hop dong thu viec / Hop dong lao dong (ky chinh thuc vao ngay nhan viec theo Dieu 14 & 24 BLLD 2019). Thong tin luong can duoc bao mat tuyet doi.', { x: 54, size: 8.8, gap: 12, color: '0.35 0.40 0.48', maxChars: 92 });

  // Signature block
  const sigY = Math.max(88, y - 34);
  ops.push('0.82 0.85 0.90 RG 0.8 w 44 ' + (sigY + 18) + ' m 551 ' + (sigY + 18) + ' l S');
  ops.push('0.06 0.09 0.16 rg');
  ops.push(`BT /F2 10 Tf 82 ${sigY} Td (DAI DIEN DOANH NGHIEP) Tj ET`);
  ops.push(`BT /F1 8.5 Tf 82 ${sigY - 12} Td ((Ky, ghi ro ho ten & dong dau)) Tj ET`);
  ops.push(`BT /F2 9.5 Tf 72 ${sigY - 52} Td (${toPdfAscii(senderName || 'Phong HCNS - NetViet')}) Tj ET`);

  ops.push(`BT /F2 10 Tf 368 ${sigY} Td (XAC NHAN CUA UNG VIEN) Tj ET`);
  ops.push(`BT /F1 8.5 Tf 380 ${sigY - 12} Td ((Ky va ghi ro ho ten)) Tj ET`);
  ops.push(`BT /F2 9.5 Tf 372 ${sigY - 52} Td (${toPdfAscii(candidate?.name || 'Ung vien')}) Tj ET`);

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}

export function bytesToBase64(bytes) {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Generates an A4 PDF Offer Letter with full Vietnamese diacritics (Be Vietnam Pro font).
 * Automatically falls back to the zero-network ASCII PDF generator if font CDN is unreachable.
 */
export async function buildOfferLetterPdfBytesAsync({ candidate, companyName, senderName, replyToEmail, fetchImpl = fetch }) {
  try {
    const { regular: regBytes, bold: boldBytes } = await loadVietnameseFonts(fetchImpl);
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const fontRegular = await pdfDoc.embedFont(regBytes, { subset: true });
    const fontBold = await pdfDoc.embedFont(boldBytes, { subset: true });

    const page = pdfDoc.addPage([595, 842]);
    const appCode = candidate?.application_code || `APP-${new Date().getFullYear()}-${String(candidate?.id || 0).padStart(4, '0')}`;
    const today = new Date();
    const dateStr = `Ngày ${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
    const startDate = formatVnDateTime(candidate?.offer_start_date) || 'Theo thỏa thuận cùng Phòng HCNS';
    const salary = formatOfferSalaryText(candidate?.offer_salary || candidate?.expected_salary);
    const probation = candidate?.offer_probation || 'Tối đa 60 ngày (Điều 25 BLLĐ 2019 — chỉ thử việc 01 lần)';
    const probationSalary = candidate?.offer_probation_salary || 'Ít nhất 85% mức lương chính thức (Điều 26 BLLĐ 2019)';
    const deadline = formatVnDateTime(candidate?.offer_deadline) || 'Trong vòng 03 ngày làm việc kể từ ngày nhận thư';
    const workLocation = candidate?.interview_location || 'Văn phòng NetViet Media — TP. Hồ Chí Minh';

    const brandOrange = rgb(0.933, 0.302, 0.176);
    const textDark = rgb(0.06, 0.09, 0.16);
    const textBody = rgb(0.15, 0.20, 0.28);
    const textMuted = rgb(0.39, 0.45, 0.54);
    const white = rgb(1, 1, 1);
    const borderLight = rgb(0.86, 0.89, 0.93);

    // Header banner
    page.drawRectangle({ x: 40, y: 762, width: 515, height: 54, color: brandOrange });
    page.drawText(String(companyName || 'NETVIET MARKETING PRO').toUpperCase(), {
      x: 56, y: 793, size: 15, font: fontBold, color: white,
    });
    page.drawText(`Hệ thống Tuyển dụng & Quản trị Nhân sự  |  Mã hồ sơ: ${appCode}`, {
      x: 56, y: 774, size: 8.8, font: fontRegular, color: white,
    });
    const dateLabel = `TP. HCM, ${dateStr}`;
    const dateWidth = fontRegular.widthOfTextAtSize(dateLabel, 8.8);
    page.drawText(dateLabel, {
      x: Math.max(380, 540 - dateWidth), y: 774, size: 8.8, font: fontRegular, color: white,
    });

    // Title centered
    let y = 735;
    const titleText = 'THƯ MỜI NHẬN VIỆC';
    const titleW = fontBold.widthOfTextAtSize(titleText, 16.5);
    page.drawText(titleText, { x: (595 - titleW) / 2, y, size: 16.5, font: fontBold, color: textDark });
    y -= 16;
    const subText = '(JOB OFFER LETTER — Căn cứ Bộ luật Lao động 45/2019/QH14)';
    const subW = fontRegular.widthOfTextAtSize(subText, 9);
    page.drawText(subText, { x: (595 - subW) / 2, y, size: 9, font: fontRegular, color: textMuted });

    y -= 12;
    page.drawLine({ start: { x: 40, y }, end: { x: 555, y }, thickness: 1, color: borderLight });

    const drawText = (text, { bold = false, size = 9.5, x = 44, gap = 13.5, color = textBody, maxWidth = 505 } = {}) => {
      const f = bold ? fontBold : fontRegular;
      for (const line of wrapUnicodeByWidth(text, f, size, maxWidth)) {
        y -= gap;
        page.drawText(line, { x, y, size, font: f, color });
      }
    };

    const drawSection = (title) => {
      y -= 18;
      page.drawRectangle({ x: 44, y: y - 2, width: 3.5, height: 12.5, color: brandOrange });
      page.drawText(title, { x: 54, y, size: 10.5, font: fontBold, color: textDark });
      y -= 3;
    };

    const drawKV = (label, value) => {
      y -= 14;
      page.drawText(`${label}:`, { x: 54, y, size: 9, font: fontBold, color: textMuted });
      const lines = wrapUnicodeByWidth(value, fontRegular, 9, 342);
      lines.forEach((ln, idx) => {
        if (idx > 0) y -= 12.5;
        page.drawText(ln, { x: 205, y, size: 9, font: fontRegular, color: textDark });
      });
    };

    y -= 6;
    drawText(`Kính gửi Anh/Chị: ${candidate?.name || 'Ứng viên'}`, { bold: true, size: 10.5, color: textDark });
    drawText(`Email: ${candidate?.email || '—'}   |   Điện thoại: ${candidate?.phone || '—'}`, { size: 9, color: textMuted, gap: 13 });
    y -= 3;
    drawText(
      `Thay mặt Ban Giám đốc và Phòng HCNS ${companyName || 'NetViet Marketing Pro'}, chúng tôi xin chúc mừng Anh/Chị đã xuất sắc vượt qua các vòng phỏng vấn và trân trọng mời Anh/Chị gia nhập đội ngũ với các điều kiện dự kiến sau:`,
      { size: 9.2, gap: 13 }
    );

    drawSection('1. THÔNG TIN CÔNG VIỆC');
    drawKV('Vị trí / Chức danh', candidate?.position || '—');
    drawKV('Phòng ban trực thuộc', candidate?.department || '—');
    drawKV('Địa điểm làm việc', workLocation);

    drawSection('2. THỜI GIAN LÀM VIỆC & NGÀY NHẬN VIỆC');
    drawKV('Ngày dự kiến nhận việc', startDate);
    drawKV('Giờ làm việc tiêu chuẩn', 'Thứ 2 – Thứ 6 (08:30 – 12:00, 13:30 – 17:30; <= 48 giờ/tuần — Điều 105 BLLĐ 2019)');

    drawSection('3. CHẾ ĐỘ THỬ VIỆC, LƯƠNG THƯỞNG & BẢO HIỂM (ĐIỀU 24–27 BLLĐ 2019)');
    drawKV('Mức lương chính thức', salary);
    drawKV('Thời gian thử việc (Đ.25)', probation);
    drawKV('Lương thử việc (Đ.26)', probationSalary);
    drawKV('Kết thúc thử việc (Đ.27)', 'Thông báo kết quả trước khi hết hạn; mỗi bên có quyền hủy bỏ thỏa thuận thử việc không cần báo trước và không phải bồi thường.');
    drawKV('BHXH & Phúc lợi', 'Ký HĐLĐ chính thức & tham gia đầy đủ BHXH, BHYT, BHTN sau thử việc; thưởng KPI, lương tháng 13, 12 ngày phép năm.');

    drawSection('4. HỒ SƠ CẦN CHUẨN BỊ VÀO NGÀY NHẬN VIỆC');
    drawText('• Căn cước công dân (bản sao công chứng) & Số tài khoản ngân hàng nhận lương.', { x: 54, size: 9, gap: 12.5, maxWidth: 492 });
    drawText('• Sơ yếu lý lịch có xác nhận địa phương (trong 06 tháng) & Giấy khám sức khỏe.', { x: 54, size: 9, gap: 12.5, maxWidth: 492 });
    drawText('• Bằng cấp / chứng chỉ liên quan (bản sao) & 02 ảnh thẻ 3x4.', { x: 54, size: 9, gap: 12.5, maxWidth: 492 });

    drawSection('5. THỜI HẠN XÁC NHẬN & GIÁ TRỊ PHÁP LÝ');
    drawText(`Vui lòng phản hồi xác nhận trước: ${deadline}. Liên hệ: ${senderName || 'Phòng HCNS'}${replyToEmail ? ` (${replyToEmail})` : ''}.`, { x: 54, size: 9, gap: 12.5, maxWidth: 492 });
    drawText('Lưu ý pháp lý: Thư mời nhận việc này là thỏa thuận tiền hợp đồng, chưa thay thế Hợp đồng thử việc / Hợp đồng lao động (ký chính thức vào ngày nhận việc theo Điều 14 & 24 BLLĐ 2019). Thông tin lương cần được bảo mật tuyệt đối.', { x: 54, size: 8.4, gap: 11.5, color: textMuted, maxWidth: 492 });

    // Signature block
    const sigY = Math.max(88, y - 34);
    page.drawLine({ start: { x: 44, y: sigY + 18 }, end: { x: 551, y: sigY + 18 }, thickness: 0.8, color: borderLight });

    page.drawText('ĐẠI DIỆN DOANH NGHIỆP', { x: 82, y: sigY, size: 9.5, font: fontBold, color: textDark });
    page.drawText('(Ký, ghi rõ họ tên & đóng dấu)', { x: 84, y: sigY - 12, size: 8.2, font: fontRegular, color: textMuted });
    page.drawText(String(senderName || 'Phòng HCNS — NetViet'), { x: 74, y: sigY - 50, size: 9, font: fontBold, color: textDark });

    page.drawText('XÁC NHẬN CỦA ỨNG VIÊN', { x: 368, y: sigY, size: 9.5, font: fontBold, color: textDark });
    page.drawText('(Ký và ghi rõ họ tên)', { x: 386, y: sigY - 12, size: 8.2, font: fontRegular, color: textMuted });
    page.drawText(String(candidate?.name || 'Ứng viên'), { x: 374, y: sigY - 50, size: 9, font: fontBold, color: textDark });

    return await pdfDoc.save();
  } catch (err) {
    console.warn('Vietnamese PDF font fallback to ASCII PDF:', err?.message || err);
    return buildOfferLetterPdfBytes({ candidate, companyName, senderName, replyToEmail });
  }
}
