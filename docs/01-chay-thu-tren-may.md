# 1. Chạy thử trên máy

## Cần chuẩn bị
- **Node.js phiên bản 20 trở lên** (tải ở nodejs.org, chọn bản LTS). Kiểm tra: mở Terminal/PowerShell gõ `node -v`.
- (Tuỳ chọn) PostgreSQL, nếu muốn dữ liệu còn lại sau khi tắt máy. Không có thì chạy bằng bộ nhớ: **tắt máy chủ là mất ngân hàng câu hỏi đã sửa và các phòng chơi** (ngân hàng gốc 120 câu được nạp lại từ `data/questions.json`).

## Cách 1 – Chạy nhanh bằng bộ nhớ
```bash
cd Periodic-Table-Adventure
npm install          # cài thư viện pg (cần mạng); lần đầu sẽ tạo package-lock.json
npm start
```
Terminal in ra địa chỉ, ví dụ `http://localhost:3000`, và **mật khẩu giáo viên tạm** (ngẫu nhiên mỗi lần chạy nếu bạn chưa đặt `ADMIN_PASSWORD`).

- Học sinh: `http://localhost:3000/`
- Giáo viên: `http://localhost:3000/admin.html`

> Chạy thử một mình: mở thêm vài cửa sổ ẩn danh làm "học sinh".
> Muốn điện thoại trong cùng Wi‑Fi vào được, dùng địa chỉ IP của máy tính thay cho `localhost` (ví dụ `http://192.168.1.10:3000`) và cho phép Node.js qua tường lửa.

## Cách 2 – Đặt mật khẩu cố định bằng tệp .env
```bash
cp .env.example .env        # Windows: copy .env.example .env
# mở .env, sửa ADMIN_PASSWORD và SESSION_SECRET
npm run start:env           # tương đương: node --env-file=.env server.js
```
Tạo `SESSION_SECRET` ngẫu nhiên: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## Cách 3 – Có PostgreSQL trên máy
```bash
createdb pta
# trong .env:  DATABASE_URL=postgres://nguoidung:matkhau@localhost:5432/pta
npm run start:env
```
Máy chủ tự tạo bảng từ `db/schema.sql` (chạy lại nhiều lần vẫn an toàn). Trang giáo viên sẽ không còn cảnh báo "kho dữ liệu tạm".

## Kiểm tra
```bash
npm test               # toàn bộ kiểm thử tự động (không cần PostgreSQL, không cần mạng)
npm run check:bank     # kiểm tra data/questions.json: 120 câu, mức độ, phân bố đáp án
npm run make:samples   # tạo lại các tệp Excel trong samples/
```

## Lỗi thường gặp
| Thông báo | Cách xử lý |
|---|---|
| `Thiếu ADMIN_PASSWORD` / `Thiếu SESSION_SECRET` | Đang ở chế độ `NODE_ENV=production`: đặt hai biến này (xem `.env.example`). |
| `Chưa cài thư viện "pg"` | Chạy `npm install`, hoặc bỏ `DATABASE_URL` để chạy bằng bộ nhớ. |
| `EADDRINUSE` | Cổng 3000 đang bận: đặt `PORT=3001`. |
| Đăng nhập báo "thử quá nhiều lần" | Sai mật khẩu 8 lần/10 phút bị khoá tạm; chờ hoặc khởi động lại máy chủ. |
