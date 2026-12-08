# 2. Đưa lên GitHub (repository Private)

Repository phải để **Private**: dù mã nguồn không chứa mật khẩu, thư mục `data/` chứa toàn bộ đáp án, và nếu sau này bạn lỡ thêm bản sao lưu thì đó là tên học sinh.

## Bước 0 – Tạo `package-lock.json` (nên làm)
Trên máy có mạng, trong thư mục dự án chạy `npm install`. Tệp `package-lock.json` được tạo ra; **hãy đưa nó lên GitHub** để Render cài đúng phiên bản thư viện như bạn đã thử.

## Bước 1 – Tạo repository trống
1. Đăng nhập github.com → dấu **+** → **New repository**.
2. Repository name: `periodic-table-adventure` (hoặc tên tuỳ ý).
3. Chọn **Private**.
4. **Không** tích "Add a README", ".gitignore", "license" (dự án đã có sẵn).
5. **Create repository**.

## Bước 2 – Đẩy mã lên (Git dòng lệnh)
Trong thư mục dự án (đã giải nén ZIP):
```bash
git init
git add .
git status          # KIỂM TRA: không được thấy .env, node_modules/ hay tệp sao lưu .json
git commit -m "Periodic Table Adventure - phiên bản đầu"
git branch -M main
git remote add origin https://github.com/TEN-CUA-BAN/periodic-table-adventure.git
git push -u origin main
```
GitHub không còn nhận mật khẩu tài khoản khi push qua HTTPS: dùng **Personal Access Token** (Settings → Developer settings → Tokens, quyền `repo`) làm mật khẩu, hoặc cài GitHub Desktop / GitHub CLI (`gh auth login`).

## Bước 2' – Không dùng dòng lệnh
Trên trang repository vừa tạo bấm **uploading an existing file**, kéo cả thư mục dự án vào (không kéo `node_modules`), rồi **Commit changes**. Lưu ý giao diện web giới hạn số tệp mỗi lần tải; nếu thiếu, tải thêm lượt nữa.

## Kiểm tra sau khi đẩy
- Có `render.yaml`, `package.json`, `server.js`, `src/`, `public/`, `db/`, `data/` ở gốc repository.
- **Không** có `.env`. Nếu lỡ đẩy mật khẩu lên: đổi mật khẩu ngay, rồi xoá tệp khỏi lịch sử (hoặc tạo repository mới).

## Cập nhật về sau
```bash
git add .
git commit -m "Mô tả thay đổi"
git push
```
Nếu Render đang bật tự triển khai (`autoDeployTrigger: commit`), mỗi lần push sẽ triển khai lại.
