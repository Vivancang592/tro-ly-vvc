# Trợ Lý Vvc — Release notes hiện tại

## 0.4.14 — bản build mới nhất

- Trang Mạng & VPN gọn; nút căn giữa ở popup, căn phải khi cửa sổ rộng.
- Chi tiết kỹ thuật có icon đóng/mở, hover nhẹ.
- Ẩn cửa sổ PowerShell/netsh khi kiểm tra mạng.
- Giữ nguyên: miễn phí, không key/tài khoản, schema SQLite, EULA 1.1, Karing/proxy detection.

## 0.4.13 — căn giữa nút mạng

- Hai nút Kiểm tra mạng / Mở VPN2S căn giữa.
- Bỏ câu “miễn phí, không cần key” khỏi popup.

## 0.4.12 — thu gọn trang mạng

- Trang Mạng & VPN gọn hơn; DNS/WebRTC/ping/hướng dẫn nằm trong mục Chi tiết.

## 0.4.11 — nhận diện Karing/proxy

- Nhận diện VPN qua process Karing, sing-box, clash... và proxy hệ thống.
- Không còn báo “chưa thấy VPN” khi Karing dùng system proxy.
- DNS hiển thị có dấu phân cách.

## 0.4.10 — sửa nút mở VPN2S và hướng dẫn

- Mở link VPN2S bằng trình duyệt đúng cách, không bị cắt tham số UTM.
- Hướng dẫn VPN2S đúng thực tế: dùng Karing + link/QR trong tài khoản.

## 0.4.9 — bổ sung schema SQLite vào bộ cài

- Đóng gói `schema_sqlite.sql` trong sidecar; sửa lỗi Nội dung fanpage thiếu schema.

## 0.4.8 — hiện chat ngay khi mở

- Không còn màn hình trắng lần đầu; chat và lời chào hiển thị ngay.

## 0.4.7 — tên không dấu, mở thẳng cửa sổ chat

- Shortcut/installer dùng tên `Tro Ly Vvc` không dấu.
- Mở app vào thẳng cửa sổ chat, không thu về bong bóng.

## 0.4.6 — chặn mở nhiều bản app

- Chỉ cho một bản Trợ Lý Vvc chạy; bấm icon lần nữa sẽ focus cửa sổ đang mở.
- Không tạo thêm popup/process chat mới.

## 0.4.5 — bỏ hẳn nền ngoài EULA

- Bỏ nền hộp phía sau EULA; nền ngoài trong suốt.
- Giữ văn bản thuần, không ký tự Markdown, liên hệ một lần.

## 0.4.4 — EULA văn bản thuần

- EULA trong app/installer không còn ký tự Markdown như # và **.
- Bỏ liên hệ bị lặp ở cuối EULA.

## 0.4.3 — nền EULA sáng, bỏ ô tối mờ

- Bỏ nền tối/mờ bao quanh hộp EULA; giữ nội dung và nút đồng ý rõ ràng.

## 0.4.2 — sửa cửa sổ EULA bị kẹt 88×88

- Sửa lỗi giao diện lần đầu: EULA mở rộng cửa sổ app trước khi hiển thị.

## 0.4.1 — miễn phí hoàn toàn + Mạng & VPN2S

Ngày: 02/12/2026

- Bỏ hoàn toàn mã license/license server khỏi app; app chỉ còn EULA và công cụ miễn phí.

- App **miễn phí hoàn toàn**, không cần key, không cần license, không cần đăng nhập.
- Bỏ LicenseGate và tab Bản quyền khỏi app.
- Thêm tab **Mạng & VPN2S**:
  - kiểm tra IP công khai, nhà mạng, quốc gia;
  - DNS hệ thống;
  - phát hiện adapter VPN;
  - cảnh báo Wi-Fi công cộng/không mật khẩu;
  - kiểm tra WebRTC;
  - ping TCP tới server VPN2S;
  - so sánh IP trước/sau;
  - hướng dẫn cài VPN;
  - nút mở VPN2S kèm UTM.
- EULA 1.1 cho app miễn phí; giữ các lớp an toàn hiện có.
- FFmpeg LGPL, chủ sở hữu Vi Văn Cáng.
