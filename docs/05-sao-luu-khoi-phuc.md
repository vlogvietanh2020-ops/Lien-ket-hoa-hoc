# 5. Sao lưu – khôi phục

## Vì sao phải sao lưu
PostgreSQL **miễn phí** của Render **hết hạn sau 30 ngày và không có sao lưu tự động**. Bản sao lưu từ trang giáo viên là cách chắc chắn nhất để giữ ngân hàng câu hỏi đã chỉnh sửa và kết quả các phòng.

## Tạo bản sao lưu
Trang giáo viên → tab **Sao lưu – khôi phục** → **Tải bản sao lưu**. Bạn nhận tệp `pta-sao-luu-NGÀY.json` gồm:
- toàn bộ ngân hàng câu hỏi;
- toàn bộ phòng chơi (người chơi, điểm, câu đang mở…);
- mã kiểm tra SHA‑256 để phát hiện tệp bị sửa hay hỏng.

**Thói quen nên có:** tải sau mỗi buổi chơi và trước khi sửa ngân hàng. Đặt tên có ngày, cất ở nơi riêng tư (ví dụ Drive của trường, tài khoản cá nhân). **Không đưa lên GitHub**: tệp chứa họ tên và lớp của học sinh (`.gitignore` đã chặn các tên `pta-sao-luu-*.json`).

## Khôi phục
1. Đăng nhập trang giáo viên → tab **Sao lưu – khôi phục**.
2. Chọn tệp `.json` → **Khôi phục** → xác nhận.
3. Máy chủ **kiểm tra toàn bộ tệp trước**: đúng định dạng, đúng mã kiểm tra, từng câu hỏi hợp lệ, từng phòng đọc được. Có lỗi thì **không thay đổi gì** và liệt kê lỗi.
4. Hợp lệ thì thay thế toàn bộ dữ liệu hiện có **trong một giao dịch** (hỏng giữa chừng thì hoàn tác), rồi dựng lại các phòng.

> Khôi phục **ghi đè** ngân hàng và phòng hiện tại. Nếu chưa chắc, tải một bản sao lưu mới trước khi khôi phục.

## Khi CSDL miễn phí sắp hết hạn
1. Tải bản sao lưu.
2. Trên Render tạo CSDL mới (hoặc nâng gói), rồi nối `DATABASE_URL` của dịch vụ web vào CSDL mới (Blueprint: xoá/đổi tên `pta-db` rồi Sync, hoặc sửa biến `DATABASE_URL` trong **Environment**).
3. Máy chủ khởi động lại, tự tạo bảng và nạp 120 câu mẫu; sau đó **khôi phục** từ tệp sao lưu để lấy lại dữ liệu của bạn.

## Chỉ cần khôi phục ngân hàng câu hỏi?
Dùng **Xuất ngân hàng hiện có** ra Excel (và nhập lại bằng chế độ "Thay thế toàn bộ"). Ngân hàng gốc 120 câu luôn có ở `data/questions.json` và `samples/ngan-hang-120-cau-chuong-3.xlsx`.

## Sao lưu thủ công bằng công cụ PostgreSQL (tuỳ chọn)
```bash
pg_dump "$DATABASE_URL" > pta.sql        # dùng địa chỉ External của Render, kèm ?sslmode=require
psql "$NEW_DATABASE_URL" < pta.sql
```

## Bảo vệ dữ liệu
- Bản sao lưu và kết quả Excel có họ tên, lớp học sinh: chỉ lưu nơi an toàn, chia sẻ tối thiểu, xoá khi hết nhu cầu.
- Phòng tự xoá sau 30 ngày; có thể xoá tay.
- Đăng nhập giáo viên dùng cookie HttpOnly, khoá thử mật khẩu sau 8 lần sai.
