# Hướng dẫn Kích hoạt Tự động gửi Gmail Tuyển dụng (NetViet HR)

Khi ứng viên nộp đơn tại trang công khai `#/apply` (hoặc khi HCNS đổi trạng thái sang **Mời phỏng vấn / Offer / Từ chối** trong `#/recruitment`), NetViet HR sẽ tự động bắn sự kiện kèm nội dung email đã điền sẵn tên & mã hồ sơ ứng viên.

Bạn có thể chọn **1 trong 2 cách** dưới đây:

---

## Cách 1: Dùng n8n + Gmail Node (Khuyên dùng — dễ mở rộng sang Zalo / Telegram / Google Calendar)
1. Mở n8n → **Workflows** → **Import from File** → chọn file `integrations/n8n/recruitment-gmail-auto-reply.json`.
2. Nhấn vào node **Gmail — Gửi thư xác nhận Ứng viên** → chọn hoặc kết nối tài khoản **Gmail OAuth2** của bạn.
3. Nhấn vào node **Webhook NetViet HR** → copy **Production URL** (và bật **Active** cho workflow).
4. Vào NetViet HR → **Tuyển dụng (`#/recruitment`)** → tab **Tự động hóa Gmail & n8n**:
   - Chọn kênh: **n8n Webhook → Gmail**.
   - Dán URL Webhook n8n vào → bấm **Lưu cấu hình** → bấm **🚀 Gửi thử** để kiểm tra email đổ về Gmail ngay lập tức.

> **Mở rộng:** Từ node `Webhook NetViet HR` trong n8n, bạn có thể nối thêm nhánh song song sang **Telegram Bot** (báo group HR có hồ sơ mới) hoặc **Zalo Personal (`zca-js`)** mà không cần sửa code NetViet HR.

---

## Cách 2: Dùng Google Apps Script (Miễn phí 100%, không cần chạy server n8n)
1. Vào [https://script.google.com](https://script.google.com) → tạo dự án mới → dán nội dung file `integrations/google-apps-script/gmail-relay.gs`.
2. Chọn **Deploy → New deployment → Web app** (*Execute as: Me*, *Who has access: Anyone*).
3. Copy **Web app URL** (`https://script.google.com/macros/s/.../exec`).
4. Dán vào NetViet HR → **Tuyển dụng** → tab **Tự động hóa Gmail & n8n** (chọn **Google Apps Script → Gmail**) → bấm **Lưu cấu hình** → bấm **🚀 Gửi thử**.
