# Periodic Table Adventure

Website trò chơi trắc nghiệm trực tuyến cho lớp học, dùng với **Hóa học 10 – Kết nối tri thức, Chương 3 "Liên kết hóa học" (Bài 10–14)**: 5 trò chơi × 24 câu = 120 câu. Giáo viên tạo phòng, chiếu mã PIN/QR; học sinh vào bằng điện thoại, trả lời trong thời gian giới hạn; điểm và bảng xếp hạng cập nhật theo thời gian thực.

- **Điểm:** Nhận biết 10 · Thông hiểu 20 · Vận dụng 30; không loại người chơi, không trừ điểm.
- **Xếp hạng:** điểm → số câu đúng → tổng thời gian trả lời đúng; bằng nhau thì đồng hạng.
- **Công bằng và bảo mật:** máy chủ quyết định đồng hồ và việc đóng câu; đáp án không gửi xuống thiết bị học sinh khi câu đang mở; mỗi câu chỉ gửi đáp án một lần.
- **Công nghệ:** Node.js ≥ 20, PostgreSQL, HTML/CSS/JS thuần (thư viện duy nhất: `pg`), Server‑Sent Events cho thời gian thực.
- **Excel:** nhập ngân hàng câu hỏi (kiểm tra cả tệp, sai một ô là không ghi gì, báo rõ hàng/cột), xuất ngân hàng và kết quả.
- **Sao lưu – khôi phục** toàn bộ dữ liệu bằng một tệp JSON có mã kiểm tra.

## Bắt đầu nhanh
```bash
npm install
npm start          # mở http://localhost:3000  (giáo viên: /admin.html)
npm test           # kiểm thử tự động
```

## Tài liệu (tiếng Việt)
1. [Chạy thử trên máy](docs/01-chay-thu-tren-may.md)
2. [Đưa lên GitHub (Private)](docs/02-dua-len-github.md)
3. [Triển khai trên Render](docs/03-trien-khai-render.md)
4. [Tổ chức một buổi chơi](docs/04-to-chuc-choi.md)
5. [Sao lưu – khôi phục](docs/05-sao-luu-khoi-phuc.md)
6. [Kiến trúc và bảo mật](docs/06-kien-truc-bao-mat.md)

## Cấu trúc thư mục
```
server.js            điểm vào: đọc cấu hình, khởi động, tắt an toàn
render.yaml          Render Blueprint (web + PostgreSQL, /healthz)
src/                 mã máy chủ (game/, http/, db/, io/, routes.js, xlsx.js, qr.js, backup.js…)
public/              giao diện học sinh, trình chiếu, giáo viên
db/schema.sql        tạo bảng PostgreSQL (chạy lại an toàn)
data/                questions.json (120 câu), games.json (5 trò chơi)
samples/             Excel mẫu: mẫu nhập, ngân hàng 120 câu, tệp cố ý có lỗi
scripts/             check-bank.js, make-samples.js
test/                kiểm thử tự động (node:test)
docs/                hướng dẫn tiếng Việt
```

## Biến môi trường
Xem [.env.example](.env.example). Bắt buộc ở production: `ADMIN_PASSWORD`, `SESSION_SECRET`; nên có `DATABASE_URL`.

## Lưu ý quan trọng
- Không có `DATABASE_URL` thì dữ liệu nằm trong bộ nhớ và **mất khi tắt máy chủ**.
- Render gói miễn phí: web ngủ sau ~15 phút, PostgreSQL hết hạn sau 30 ngày và không tự sao lưu → xem tài liệu 3 và 5.
- Dữ liệu học sinh (họ tên, lớp) là dữ liệu cá nhân: giữ repository **Private**, không đưa bản sao lưu lên GitHub.
