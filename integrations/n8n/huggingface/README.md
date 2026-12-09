---
title: NetViet HR n8n Automation
emoji: ⚡
colorFrom: red
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
---

# Deploy n8n 24/7 Miễn phí trên Hugging Face Spaces (cho NetViet HR)

## Bước 1: Tạo Docker Space mới trên Hugging Face
1. Vào [https://huggingface.co/new-space](https://huggingface.co/new-space).
2. Đặt tên Space (VD: `netviet-hr-n8n`), chọn **Space SDK = Docker (Blank)**, chọn **Public** (hoặc Private nếu chỉ dùng nội bộ — nhưng để Cloudflare Workers gọi được Webhook không cần header auth thì nên chọn **Public**).
3. Vào tab **Files → Add file → Upload files**, upload 2 file trong thư mục này:
   - `Dockerfile`
   - `README.md`

## Bước 2: Cấu hình Secrets trong Space Settings (Rất quan trọng!)
Vào **Settings → Variables and secrets → New secret** và thêm:

| Tên Secret | Giá trị mẫu | Mục đích |
| :--- | :--- | :--- |
| `N8N_ENCRYPTION_KEY` | Chuỗi ngẫu nhiên 32 ký tự (VD: `netviet_hr_n8n_secret_key_2026_abc`) | Mã hóa credentials Gmail / Zalo (giữ nguyên để không mất kết nối khi restart) |
| `WEBHOOK_URL` | `https://<ten-user>-<ten-space>.hf.space/` | Bắt buộc để n8n sinh đúng link Webhook công khai |
| `N8N_HOST` | `<ten-user>-<ten-space>.hf.space` | Khớp domain của Hugging Face Space |

### *(Khuyên dùng)* Nối Supabase Postgres Free để không bao giờ mất Workflow khi Space restart
Tạo 1 project miễn phí trên [Supabase](https://supabase.com), lấy thông tin Connection Pooler (Session mode, port `5432`) và thêm 6 Secret sau vào Hugging Face Space:
- `DB_TYPE` = `postgresdb`
- `DB_POSTGRESDB_HOST` = `aws-0-ap-southeast-1.pooler.supabase.com` *(host của bạn)*
- `DB_POSTGRESDB_PORT` = `5432`
- `DB_POSTGRESDB_DATABASE` = `postgres`
- `DB_POSTGRESDB_USER` = `postgres.<project_ref>`
- `DB_POSTGRESDB_PASSWORD` = `<mật khẩu DB Supabase>`

## Bước 3: Cài Node Zalo cá nhân & Import Workflow
1. Đợi Space build xong (~2 phút), mở URL `https://<ten-user>-<ten-space>.hf.space` và tạo tài khoản admin n8n.
2. Vào **Settings → Community Nodes → Install** → cài `n8n-nodes-zalo` (hoặc `n8n-nodes-zca`).
3. Vào **Workflows → Import from File** → chọn file `integrations/n8n/recruitment-gmail-zalo-auto.json`.
4. Kết nối node **Gmail** + nối node **Zalo (Find User by Phone → Send Friend Request)** bằng nick Zalo phụ HR → bật **Active**.

## Bước 4: Gắn vào NetViet HR
Copy Production Webhook URL (`https://<ten-user>-<ten-space>.hf.space/webhook/netviet-recruitment-all`) dán vào:
`https://nexrall-hr-demo.netviet-hr-ios.workers.dev/#/recruitment` → tab **Tự động hóa Gmail & n8n** → **Lưu cấu hình** → **Gửi thử**!

## Bước 5: Giữ n8n thức 24/24 (Miễn phí)
Tạo 1 monitor miễn phí trên [UptimeRobot](https://uptimerobot.com) hoặc [cron-job.org](https://cron-job.org) ping `GET https://<ten-user>-<ten-space>.hf.space/healthz` mỗi **15 phút** để Space không bao giờ bị ngủ sau 48h.
