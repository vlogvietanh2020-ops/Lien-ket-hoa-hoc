# 3. Triển khai trên Render

> Thông tin gói miễn phí dưới đây lấy từ tài liệu Render tại thời điểm soạn; Render có thể thay đổi, hãy xem lại trang giá trước khi dùng thật.

## Hiểu trước giới hạn của gói miễn phí
| Thành phần | Giới hạn | Việc cần làm |
|---|---|---|
| Web service (free) | **Ngủ sau ~15 phút không có truy cập**; lần mở lại mất khoảng 1 phút. | Mở trang giáo viên trước giờ học 3–5 phút. Trong lúc đang chơi, các thiết bị liên tục gửi yêu cầu nên máy chủ thường không ngủ, nhưng đừng dựa vào điều đó. |
| PostgreSQL (free) | **Hết hạn sau 30 ngày** (có thêm ~14 ngày chờ), 1 GB, **không có sao lưu tự động**. | **Tải bản sao lưu** (xem tài liệu 5) sau mỗi buổi; trước ngày hết hạn, tạo CSDL mới và khôi phục. |
| Giờ chạy | 750 giờ/tháng cho dịch vụ web miễn phí. | Đủ cho một dịch vụ chạy cả tháng. |
| Ổ đĩa | Tạm thời, mất mỗi lần triển khai lại. | Dự án đã lưu mọi thứ trong PostgreSQL, không ghi tệp. |

Muốn ổn định cho cả học kỳ: nâng gói CSDL (và web) lên gói trả phí.

## Triển khai bằng Blueprint (cách khuyên dùng)
1. Đăng nhập render.com (có thể dùng tài khoản GitHub) và cho Render quyền đọc repository Private của bạn.
2. **New +** → **Blueprint** → chọn repository `periodic-table-adventure` → **Connect**.
3. Render đọc `render.yaml` và hiện danh sách sẽ tạo: CSDL `pta-db` và dịch vụ web `periodic-table-adventure`.
4. Ô **ADMIN_PASSWORD** để trống chờ bạn: nhập mật khẩu giáo viên (tối thiểu 8 ký tự, nên dài và không trùng mật khẩu nơi khác).
   `SESSION_SECRET` Render tự sinh; `DATABASE_URL` tự nối từ `pta-db`.
5. Bấm **Apply / Deploy Blueprint** và chờ vài phút đến khi trạng thái **Live**.
6. Mở địa chỉ dạng `https://periodic-table-adventure-xxxx.onrender.com`:
   - `/healthz` phải trả `{"ok":true,"db":"postgres"}`.
   - `/admin.html` đăng nhập bằng `ADMIN_PASSWORD`.

Lần chạy đầu, máy chủ tự tạo bảng và nạp 120 câu từ `data/questions.json` vì ngân hàng đang trống.

## Đổi mật khẩu hoặc biến môi trường
Dashboard → dịch vụ → **Environment** → sửa `ADMIN_PASSWORD` → Save (Render tự khởi động lại). Đăng nhập cũ bị vô hiệu khi `SESSION_SECRET` đổi.

## Tên miền và mã QR
Render cung cấp `RENDER_EXTERNAL_URL`; máy chủ dùng nó để dựng đường dẫn vào phòng và mã QR. Nếu dùng tên miền riêng, đặt thêm `PUBLIC_URL=https://ten-mien-cua-ban`.

## Khi có sự cố
| Hiện tượng | Nguyên nhân thường gặp |
|---|---|
| Deploy thất bại, log ghi `Thiếu ADMIN_PASSWORD` | Chưa nhập mật khẩu ở bước 4: thêm trong **Environment**. |
| `/healthz` trả `db: memory` | `DATABASE_URL` chưa được nối; kiểm tra mục Environment, dữ liệu sẽ mất khi khởi động lại. |
| Lỗi kết nối CSDL/SSL | Dùng địa chỉ **Internal** của CSDL (Blueprint đã làm vậy). Nếu buộc dùng địa chỉ External, thêm `DATABASE_SSL=true`. |
| Trang mở rất chậm lần đầu | Dịch vụ miễn phí vừa "ngủ dậy". |
| Học sinh không vào được ngay giữa giờ | Mở `/healthz` trước để đánh thức; cân nhắc gói trả phí khi dùng nhiều lớp. |

## Chưa được kiểm chứng
Gói này **chưa được triển khai thử trên Render thật** và PgStore chưa chạy qua thư viện `pg` thật (môi trường soạn không có mạng). Lược đồ và các câu SQL đã chạy thử trên PostgreSQL 16; phần còn lại được kiểm bằng bộ nhớ. Hãy thử một phòng nhỏ trước buổi dạy chính thức.
