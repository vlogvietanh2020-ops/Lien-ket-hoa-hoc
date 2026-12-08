# 4. Tổ chức một buổi chơi

## Năm trò chơi (Chương 3 – Liên kết hoá học)
| Mã | Tên | Bài |
|---|---|---|
| G1 | Octet Hunter | 10 |
| G2 | Xây mạng tinh thể ion | 11 |
| G3 | Lewis Lab | 12 |
| G4 | Cuộc đua nhiệt độ sôi | 13 |
| G5 | Đấu trường liên kết | 14 |

Mỗi trò có 24 câu: 9 Nhận biết, 10 Thông hiểu, 5 Vận dụng. Tên và mô tả sửa được trong `data/games.json`.

## Luật chơi
- **Điểm:** Nhận biết 10, Thông hiểu 20, Vận dụng 30. Trả lời sai hoặc bỏ trống: 0 điểm. **Không loại người chơi, không trừ điểm.**
- **Xếp hạng:** điểm cao hơn → nhiều câu đúng hơn → tổng thời gian trả lời các câu đúng ít hơn. Vẫn bằng nhau thì **đồng hạng** (1, 2, 2, 4…).
- Thời gian mỗi câu mặc định 20 / 30 / 45 giây (Nhận biết / Thông hiểu / Vận dụng); chỉnh khi tạo phòng (5–300 giây).
- Máy chủ tính giờ và đóng câu; đáp án đúng **không được gửi** tới thiết bị học sinh khi câu đang mở. Thứ tự A–D của mỗi học sinh giống nhau trong cùng một phòng (xáo ngẫu nhiên mỗi phòng).
- Mỗi học sinh chỉ gửi **một** đáp án cho mỗi câu, không đổi được.

## Trước giờ học
1. Mở `/admin.html` 5 phút trước (đánh thức dịch vụ nếu dùng Render miễn phí), đăng nhập.
2. Tab **Phòng chơi** → **Tạo phòng mới**: đặt tên, tích một hoặc nhiều trò (nối liên tiếp), chọn "Số câu mỗi trò" (để trống = cả 24 câu; số nhỏ vẫn giữ tỉ lệ ba mức độ), chỉnh thời gian, giữ "Tự đóng câu khi cả lớp đã trả lời" nếu muốn chuyển nhanh. **Tạo phòng.**
3. Bấm **Mở trình chiếu** trên máy chiếu: hiện **mã phòng 6 số** và **mã QR**.
4. Một phòng tối đa 300 học sinh và 300 câu; tối đa 30 phòng cùng lúc (đổi bằng biến `MAX_PLAYERS`, `MAX_ROOMS`).

## Học sinh vào phòng
Quét QR hoặc vào địa chỉ trang web, nhập **mã 6 số, họ và tên, lớp**. Tên trùng trong phòng bị từ chối; tên tối đa 30 ký tự, lớp 20 ký tự. Em bị mất kết nối có thể vào lại bằng **đúng họ tên và lớp** để giữ điểm (chỉ khi thiết bị cũ không còn kết nối).

## Điều khiển trên màn hình trình chiếu (thanh dưới)
| Nút | Tác dụng |
|---|---|
| Bắt đầu | Mở câu 1 (cần ít nhất 1 học sinh). |
| Tạm dừng / Tiếp tục | Dừng đồng hồ và chặn gửi đáp án; tiếp tục sẽ bù thời gian đã dừng. |
| Đóng câu ngay | Chốt câu: hiện đáp án đúng, giải thích, thống kê lựa chọn và bảng xếp hạng top 10. |
| Câu tiếp theo → | Mở câu kế tiếp. Sau câu cuối là **Xem kết quả cuối**. |
| Kết thúc sớm | Kết thúc phòng, hiện bảng xếp hạng. |

Câu cũng tự đóng khi hết giờ (hoặc khi cả lớp đã trả lời, nếu bật). Giáo viên có thể loại một học sinh khỏi phòng **khi còn ở sảnh chờ**.

## Sau buổi chơi
- Ở danh sách phòng bấm **Kết quả Excel**: bảng Hạng, Họ và tên, Lớp, Điểm, Số câu đúng, Tổng thời gian trả lời đúng.
- **Tải bản sao lưu** (tài liệu 5).
- Phòng cũ tự xoá sau 30 ngày (`ROOM_RETENTION_DAYS`); có thể xoá tay ngay trong danh sách phòng.

## Quản lý ngân hàng câu hỏi
Tab **Ngân hàng câu hỏi**:
- **Tải tệp mẫu** → điền → chọn tệp, chọn chế độ, bấm **Nhập tệp**. Các cột: `game_code, lesson, level, content, option_a, option_b, option_c, option_d, correct, explanation`.
- Máy chủ kiểm tra **cả tệp** trước khi ghi: chỉ cần một ô sai là **không ghi gì**, và báo rõ *hàng, cột, ô* (ví dụ `I3: "E" không hợp lệ`). Thử với `samples/mau-co-loi-de-thu-bao-loi.xlsx`.
- Chế độ "Thêm" từ chối câu trùng nội dung trong cùng trò; chế độ "Thay thế toàn bộ" và việc xoá đều hỏi xác nhận.
- **Xuất ngân hàng hiện có** ra Excel để chỉnh sửa hàng loạt.
- Mức độ chỉ nhận đúng: `Nhận biết`, `Thông hiểu`, `Vận dụng`; `correct` là A, B, C hoặc D.

## Mẹo
- Dùng chế độ tối màu của màn hình trình chiếu cho phòng sáng; học sinh dùng điện thoại dọc.
- Lớp đông, mạng trường yếu: để học sinh dùng 4G nếu Wi‑Fi chặn kết nối giữ lâu (SSE).
- Trước buổi chính thức hãy chạy thử 1 phòng với 3–5 điện thoại.
