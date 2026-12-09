/**
 * NetViet HR Marketing Pro — Free Gmail Auto-Reply Relay (Google Apps Script)
 *
 * Hướng dẫn cài đặt (2 phút, miễn phí 100%, không cần server n8n):
 * 1. Truy cập https://script.google.com -> Dự án mới (New Project)
 * 2. Dán toàn bộ đoạn code này vào Code.gs -> Lưu
 * 3. Bấm Triển khai (Deploy) -> Tùy chọn triển khai mới (New deployment) -> Ứng dụng web (Web app)
 *    - Thực thi dưới dạng (Execute as): Tôi (Me — tài khoản Gmail sẽ gửi thư)
 *    - Ai có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 * 4. Copy URL Web App (https://script.google.com/macros/s/.../exec)
 * 5. Dán vào NetViet HR -> Tuyển dụng -> Tự động hóa Gmail & n8n (chọn "Google Apps Script -> Gmail") -> Bấm "Gửi thử"!
 */
function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents || '{}');
    var email = payload.email || {};
    if (!email.to || !email.subject) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: 'Missing email.to or email.subject' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    GmailApp.sendEmail(email.to, email.subject, email.text || '', {
      htmlBody: email.html || '',
      name: email.sender_name || 'Phòng HCNS — NetViet Marketing Pro',
      replyTo: email.reply_to || undefined,
    });

    return ContentService
      .createTextOutput(JSON.stringify({
        ok: true,
        event: payload.event || 'candidate.applied',
        application_code: (payload.candidate && payload.candidate.application_code) || '',
        sent_to: email.to,
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
