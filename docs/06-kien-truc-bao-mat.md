# 6. Kiến trúc và bảo mật (tham khảo)

## Luồng hoạt động
- Học sinh gửi đáp án bằng **HTTP POST**; trạng thái phòng đến thiết bị qua **Server‑Sent Events** (`state`, `progress`, `end`, nhịp tim 15 giây). Thiết bị tự nối lại khi mất kết nối.
- Phòng là máy trạng thái: `lobby → open (tạm dừng được) → closed → open … → finished`. Máy chủ hẹn giờ đóng câu (hạn chót + 25 ms) và tự đóng sớm khi cả phòng đã trả lời (nếu bật).
- Trạng thái phòng lưu vào PostgreSQL (JSONB), có trì hoãn 1 giây khi chỉ thêm người/đáp án và lưu ngay khi đổi trạng thái. Máy chủ khởi động lại thì nạp lại phòng; câu hết giờ lúc máy tắt được đóng ngay.
- Thứ tự phương án được xáo bằng hạt giống lưu trong phòng, nên khôi phục sau khởi động lại vẫn đúng đáp án.

## Bảo mật
- Đáp án, giải thích, thống kê chỉ gửi **sau khi đóng câu**.
- Đăng nhập giáo viên: cookie `HttpOnly; SameSite=Strict` ký HMAC, hiệu lực 8 giờ, khoá thử sai 8 lần/10 phút/IP; yêu cầu ghi kiểm tra tiêu đề `Origin`.
- CSP `script-src 'self'; style-src 'self'`: không script/style nội tuyến; giao diện chỉ dùng `textContent` nên tên học sinh có mã HTML vẫn hiển thị như chữ thường.
- Tệp tĩnh chặn truy cập ngoài `public/` và tệp ẩn; thân yêu cầu có giới hạn kích thước; tra mã phòng có giới hạn tần suất; Excel giới hạn số tệp/dung lượng giải nén (chống zip bomb).
- Mọi thao tác ghi nhiều dòng (nhập Excel, khôi phục) nằm trong **một giao dịch**.

## Kiểm thử
`npm test` chạy bộ kiểm thử không cần mạng/PostgreSQL: xếp hạng và đồng hạng, xáo trộn giữ đúng đáp án, chặn gửi hai lần, nhập Excel lỗi không ghi gì, phòng 200 học sinh giả lập, máy chủ thật qua HTTP/SSE (5 học sinh, không lộ đáp án khi mở), xác thực, sao lưu/khôi phục, khôi phục sau khởi động lại, QR, chọn câu.
`PgStore` (src/db/store-pg.js) cần PostgreSQL thật; lược đồ và câu SQL đã được chạy thử bằng `psql` trên PostgreSQL 16, **chưa chạy qua thư viện `pg` thật**.
