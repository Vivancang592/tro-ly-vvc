# THIRD-PARTY NOTICES — Trợ Lý Vvc Desktop

Cập nhật: 02/12/2026

Trợ Lý Vvc Desktop sử dụng các thành phần bên thứ ba. Mỗi thành phần giữ bản quyền và giấy phép riêng. Tệp này không thay thế giấy phép gốc của từng dự án.

## 1. FFmpeg — LGPLv3 (bản đang đóng gói)

Bản FFmpeg đi kèm trong gói cài/`payload` là bản build **LGPL**:

```text
ffmpeg version N-129410-g7deb6639f9-20261130 (BtbN win64-lgpl)
--enable-version3 --disable-libx264 --disable-libx265
```

- Giấy phép: **GNU Lesser General Public License v3 (LGPLv3)**.
- License đi kèm: `packaging/third_party/ffmpeg-lgpl/LICENSE.txt`.
- Nguồn build: https://github.com/BtbN/FFmpeg-Builds
- Mã nguồn FFmpeg: https://ffmpeg.org/download.html

Trợ Lý Vvc gọi FFmpeg như **tiến trình riêng** để đọc metadata/khung hình/phân tích video; không sửa đổi FFmpeg. Bản LGPL không kéo theo nghĩa vụ GPL cho toàn bộ app. Vẫn cần giữ thông báo giấy phép, cung cấp source tương ứng theo LGPL và không tuyên bố sai rằng app sở hữu FFmpeg.

Không đóng gói binary FFmpeg GPL từ imageio-ffmpeg trong bản phát hành; `bridge_sidecar.spec` loại `imageio_ffmpeg`/`imageio` và dùng `VVC_FFMPEG_PATH` trỏ tới bản LGPL.

## 2. Ứng dụng desktop

| Thành phần | Giấy phép |
|---|---|
| Tauri 2 | MIT hoặc Apache-2.0 |
| React 19 / React DOM | MIT |
| Vite | MIT |
| TypeScript | Apache-2.0 |
| Các crate Rust trong `Cargo.lock` | Theo giấy phép từng crate (thường MIT/Apache-2.0) |
| WebView2 Runtime / bootstrapper | Điều khoản của Microsoft |

## 3. Sidecar Python

| Thành phần | Giấy phép |
|---|---|
| Python 3.12 | PSF License |
| FastAPI | MIT |
| Uvicorn | BSD-3-Clause |
| Pydantic | MIT |
| HTTPX | BSD-3-Clause |
| Requests | Apache-2.0 |
| PyNaCl | Apache-2.0 |
| Pillow | HPND |
| uiautomation | MIT |
| mss | MIT |
| openpyxl | MIT |
| xlrd | BSD-3-Clause |
| imageio-ffmpeg | BSD-2-Clause (wrapper; binary FFmpeg theo giấy phép riêng) |
| PyInstaller | GPLv2+ với ngoại lệ bootloader |

Danh sách đầy đủ có thể xem trong `requirements.txt`, `package.json`, `Cargo.lock` và metadata của từng gói.

## 4. Dịch vụ ngoài (không phân phối kèm)

- Nhà cung cấp model (OpenAI, Google Gemini, Anthropic, Qianwen, OpenRouter, Groq, KiroAI, Mistral, DeepSeek, xAI, Together AI, Ollama...): theo điều khoản của từng nhà cung cấp.
- Meta/Facebook Graph API, CapCut desktop, ngân hàng/SePay: theo điều khoản của họ.
- Các API này không nằm trong gói cài; người dùng tự chịu trách nhiệm tuân thủ.

## 5. Ghi chú tuân thủ

- Không xóa hoặc che thông báo bản quyền của thành phần bên thứ ba.
- Khi phát hành installer, cần kèm tệp này và bản EULA.
- Nếu thay đổi bản FFmpeg hoặc thêm thư viện mới, cập nhật tệp này trước khi phát hành.
- Đây là thông báo kỹ thuật; trước khi phát hành thương mại quy mô lớn nên nhờ người có chuyên môn về giấy phép phần mềm rà soát.
