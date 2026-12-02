# Kế hoạch nâng cấp Trợ Lý Vvc thành ứng dụng desktop

Tài liệu này là **nguồn chuẩn** cho việc nâng cấp dự án. Mọi phần việc phải bám theo đây. Khi cần đổi kiến trúc hoặc thêm phần ngoài kế hoạch, phải đề xuất và chờ người dùng đồng ý.

- Phiên bản kế hoạch: 2.5 (03/12/2026 — bổ sung Phần 28: SSH/VPS)
- Ngày lập: 24/11/2026 · Cập nhật: 03/12/2026
- Trạng thái: **Phần 1–24 đã triển khai; Phần 21A đã gỡ; Phần 25 license đã hủy. App hiện miễn phí hoàn toàn (0.4.13), tích hợp tab Mạng & VPN2S. Phần 26 — Office Excel/Word chuyên sâu, Phần 27 — Sản xuất video theo cảnh và Phần 28 — SSH/VPS đã được bổ sung vào kế hoạch, chưa triển khai.**
- Người quyết định tiến độ: chủ dự án (người dùng)

---

## 1. Mục tiêu

Nâng Trợ Lý Vvc từ bộ Extension + Bridge thành một **ứng dụng desktop độc lập**, cài một lần là chạy, không cần XAMPP, không cần PHP/MySQL, không bắt người dùng cài Python.

Ứng dụng phải:

1. Có **bong bóng chat** trên màn hình, mở/thu gọn/kéo/snap mép/di chuyển tự do.
2. **Chỉ hoạt động khi người dùng gọi**, không chạy nền gây tốn tài nguyên.
3. **Kiểm tra bảo mật và khắc phục lỗi trên thiết bị** theo yêu cầu: phát hiện cấu hình yếu, báo cáo mức độ, sửa có phê duyệt và hoàn tác.
4. **Tự thao tác chính xác trên thiết bị và trình duyệt** theo yêu cầu thật của người dùng, có kiểm chứng từng bước.
5. **Hướng dẫn thực tế theo màn hình hiện tại**, khoanh vùng/đánh dấu đúng chỗ cần thao tác, áp dụng cho cả thiết bị và trình duyệt.
6. **Phân tích ảnh, trang web bất kỳ**; người dùng kéo-thả ảnh/tệp vào khung chat bất cứ lúc nào.
7. **Làm việc cố định theo skill** khi người dùng gọi: đúng quy trình, đúng tool, có kiểm chứng và báo cáo.
8. **Giữ và nâng cấp** viết bài fanpage, tìm khách hàng tiềm năng, phát triển kinh doanh.
9. **Edit video bằng CapCut có sẵn trên máy**: nhận video gốc trong chat, model phân tích và gọi bộ công cụ CapCut để cắt ghép; nếu thiếu CapCut phải báo rõ yêu cầu.
10. Dùng **bộ công cụ chuyên sâu riêng cho từng miền** như một skill độc lập, có kiểm chứng và fallback.
11. Bảo đảm **an toàn, bảo mật, riêng tư**: quyền tối thiểu, xác nhận, audit, hoàn tác, mã hóa khóa API.
12. Có **trang Cài đặt đầy đủ** và **cập nhật phiên bản an toàn** có chữ ký, changelog, rollback.
13. **Loại bỏ** các tính năng ngoài mục tiêu: trang Code, tạo video tự do, canvas, quay màn hình; **giữ tạo ảnh minh họa cho bài viết**; sản xuất video theo cảnh có kiểm soát là Phần 27.
14. **Làm việc chuyên sâu với Excel và Word desktop**: đọc/ghi dữ liệu, công thức, định dạng, bảng, biểu đồ, tài liệu Word; kiểm chứng công thức bằng recalc và rollback.
15. **Sản xuất video theo cảnh**: tham chiếu nhân vật/vật thể/cảnh, mỗi cảnh một prompt, chọn model/chất lượng/tỉ lệ, mỗi cảnh chỉ tạo một lần và nối cảnh liền mạch.
16. **SSH/VPS**: mở trang SSH từ menu, quản lý profile VPS, kết nối an toàn bằng mật khẩu/private key, xác thực host key; model chỉ chạy lệnh SSH sau phê duyệt.

---

## 2. Nguyên tắc bất biến

1. **On-demand**: mọi tác vụ do người dùng khởi phát. Không agent chạy nền, không tự chụp màn hình, không tự gọi model, không polling khi rảnh.
2. **Một phần một lần**: chỉ làm đúng phần đang được yêu cầu; xong thì báo cáo và dừng.
3. **Không đổi cấu trúc tùy tiện**: mọi thư mục/file mới phải nằm trong kế hoạch hoặc được duyệt trước.
4. **Quyền tối thiểu**: model không bao giờ gọi thẳng hệ điều hành; mọi thao tác đi qua Tool Gateway.
5. **Người dùng kiểm soát**: hành động nguy hiểm phải xác nhận; có nút dừng khẩn cấp; có thể thu hồi quyền.
6. **Kiểm chứng**: sau mỗi thao tác quan trọng phải quan sát lại; không tin mù kết quả model.
7. **Local-first**: dữ liệu, skill, log, khóa API lưu cục bộ; chỉ gửi ra ngoài khi người dùng chọn model đám mây.
8. **Không hứa an toàn tuyệt đối**: dùng nhiều lớp phòng vệ; nói rõ giới hạn.
9. **Tương thích ngược**: Bridge và extension hiện tại vẫn dùng được trong lúc chuyển đổi; dữ liệu bài viết dùng SQLite duy nhất.

---

## 3. Hiện trạng và khoảng cách

### Đang có

- `ai-assistant-bridge/`: FastAPI, providers (OpenAI, Anthropic, Gemini, Qianwen…), web tools, skills, image providers, image worker, posts (SQLite), Meta client.
- `ai-assistant-extension/`: side panel chat, agent điều khiển trình duyệt, snapshot/actions/overlay, icon.
- Giao diện quản lý bài do Bridge phục vụ tại `/ui/?view=posts` (React + SQLite).
- Tài liệu: [HUONG_DAN_CAI_DAT.md](HUONG_DAN_CAI_DAT.md), [ENV.md](ai-assistant-bridge/ENV.md).

### Khoảng cách phải lấp

| Khoảng cách | Hướng giải quyết |
|---|---|
| Chưa có app desktop | Tauri 2 + React + TypeScript |
| Chưa có Settings/About/Update | Trang Cài đặt đầy đủ + cập nhật có chữ ký |
| Chưa có gói kỹ năng chuyên môn | Skill packs + Skill Runner cố định; security, desktop, guide, browser, vision, content, lead, CapCut |
| Chat riêng trong extension | Bỏ; app desktop là UI chat duy nhất; extension chỉ còn browser connector |
| Phụ thuộc MySQL/XAMPP | Loại bỏ hoàn toàn; SQLite duy nhất |
| Phụ thuộc PHP/Apache | Giao diện quản lý bài bằng React, Bridge phục vụ API + media |
| Chưa có kiểm tra bảo mật thiết bị | Tool scan/report/fix + restore point + audit |
| Chưa có điều khiển desktop | UI Automation + chuột/phím + verify từng bước |
| Chưa có hướng dẫn trực quan | Overlay click-through + khoanh vùng desktop/browser |
| Chưa phân tích ảnh/trang web trong chat | Vision + OCR + web extract + kéo-thả mọi vị trí |
| Chưa có video/CapCut | Phân tích video bằng FFmpeg, detect + adapter CapCut |
| Chưa có phân quyền công cụ | Tool Gateway + Policy + Approval + Audit |
| Chưa có self-learning | Skill v2 + ghi phiên có đồng ý + duyệt skill |
| Chưa có license/bán hàng tự động | Service license riêng trên VPS (PHP/MySQL), SePay, admin, trial/gia hạn, app kiểm tra quyền |
| Khóa API qua biến môi trường | Trang Cài đặt + DPAPI/Credential Manager |
| Chưa đóng gói | PyInstaller sidecar + Tauri bundle + Inno Setup |

---

## 4. Kiến trúc đích

```
┌────────────────────────────────────────────────────────────┐
│ Ứng dụng desktop (Tauri 2 + React + TypeScript)            │
│                                                            │
│  Bong bóng chat │ Chat │ Settings │ About │ Posts │ Audit  │
│  Overlay hướng dẫn │ Hộp phê duyệt │ Trạng thái skill      │
└───────────────────────────┬────────────────────────────────┘
                            │ HTTP/WebSocket nội bộ + token
┌───────────────────────────▼────────────────────────────────┐
│ Python sidecar (FastAPI)                                   │
│                                                            │
│  ├─ Model Gateway: chọn model/công cụ, fallback            │
│  ├─ Tool Gateway: policy, approval, audit                  │
│  ├─ Security tools: scan, report, fix, restore point       │
│  ├─ Desktop tools: UIA, screen, input, overlay, verify     │
│  ├─ Browser bridge (extension: observe/act/highlight)      │
│  ├─ Vision/Web tools: ảnh, OCR, URL, trang web             │
│  ├─ Skill registry + Skill Runner + tool packs             │
│  ├─ Video analysis + CapCut adapter (detect/UIA/export)    │
│  ├─ Content/Lead tools + Meta publishing                  │
│  ├─ SQLite + media + backup                                │
│  └─ Secrets (DPAPI)                                        │
└───────────────────────────┬────────────────────────────────┘
                            │
              ┌─────────────┴─────────────┐
              │ Chrome/Edge extension     │
              │ browser connector (no UI  │
              │ chat; chỉ đọc/thao tác)   │
              └───────────────────────────┘
```

### Công nghệ chốt

| Thành phần | Chọn | Lý do |
|---|---|---|
| Vỏ desktop | **Tauri 2** | Nhẹ, tiết kiệm RAM/CPU, phù hợp on-demand; WebView2 có sẵn trên Windows 11 |
| Frontend | **React + TypeScript + Vite** | UI chat, cài đặt, overlay hướng dẫn, quản lý bài |
| Backend | **Python FastAPI** | Tái dùng Bridge hiện tại |
| CSDL | **SQLite (WAL)** | Không cần cài, dễ sao lưu |
| Desktop automation | **pywinauto/uiautomation** + `pyautogui`/`pydirectinput` + `mss`/Pillow | UIA chính xác trước, vision dự phòng |
| Desktop overlay | **Tauri transparent click-through window** + React canvas/SVG | Khoanh vùng đúng toạ độ, không chặn thao tác |
| Bảo mật thiết bị | PowerShell/WMI/CIM, registry read, Defender/Firewall/BitLocker cmdlets | Đọc trạng thái thật; sửa có phê duyệt + restore point |
| Vision/Web | Model vision + OCR + trình đọc trang hiện có | Phân tích ảnh/trang web, kéo-thả vào chat |
| Video analysis | **FFmpeg portable** (ffprobe, scene, thumbnail) | Phân tích video; tạo video theo cảnh là Phần 27 |
| CapCut | **UI Automation + adapter theo phiên bản** | Không có API chính thức; detect/guide/automation có kiểm chứng |
| Đóng gói | **PyInstaller (onedir) + Inno Setup** | Không bắt người dùng cài Python |
| Browser automation | Giữ **extension** (phiên đăng nhập sẵn) | Không cần đăng nhập lại; observe/act/highlight |

> Không chọn Electron vì nặng RAM/CPU hơn, không phù hợp mục tiêu tiết kiệm tài nguyên. Nếu sau này cần đổi, phải được duyệt lại.

### Môi trường phát triển cần có

- Node.js 20+ và npm/pnpm.
- Rust stable + Cargo (cho Tauri).
- Visual Studio Build Tools với “Desktop development with C++”.
- WebView2 Runtime (Windows 11 có sẵn; Windows 10 có thể cần cài).
- Python 3.10+ (sidecar).
- Git.
- FFmpeg portable (đóng gói cùng app, không cần cài toàn hệ thống).

Phần 1 sẽ kiểm tra các công cụ này; nếu phải cài thêm toolchain lớn, sẽ báo trước và chờ duyệt.

---

## 5. Chính sách on-demand (tài nguyên)

### Vòng đời

```
Đã thoát
  │ người dùng mở app / shortcut
  ▼
Vỏ UI (chưa có sidecar)
  │ mở Chat/Skill/Overlay/Settings
  ▼
Sidecar chạy
  │ rảnh N phút
  ▼
Ngủ (hủy stream, đóng WS, dừng capture, unload model)
  │ rảnh M phút
  ▼
Đã thoát (kill sidecar + cây tiến trình)
```

### Ba chế độ nền

| Chế độ | Mô tả | Khi rảnh |
|---|---|---|
| **Tiết kiệm tối đa (mặc định)** | Thoát hẳn khi đóng; mở bằng shortcut/Start Menu; không tray/hotkey | 0 tiến trình, 0 MB |
| **Cân bằng (tùy chọn)** | Tray + phím tắt nhẹ; sidecar tắt khi rảnh; bong bóng ẩn | <50 MB, 0% CPU |
| **Luôn sẵn sàng** | Bong bóng luôn hiện | Tốn RAM; cảnh báo |

### Quy tắc bắt buộc cho mọi module

- Không `setInterval` polling khi không có job.
- Đóng phiên hướng dẫn/thao tác → tắt overlay, dừng capture/UIA, hủy subscription.
- Ẩn cửa sổ → dừng animation, TTS, đóng WebSocket; không chụp màn hình.
- Hủy request đang chạy bằng `AbortController` khi đóng.
- Sidecar là tiến trình con; đóng app phải kill cả cây tiến trình (Windows Job Object `KILL_ON_JOB_CLOSE`).
- Ollama/local model: `keep_alive` ngắn hoặc `0`; không tự khởi động.
- Video/CapCut: chỉ xử lý khi người dùng gửi/yêu cầu; không chạy nền; dừng tiến trình con khi đóng.
- Cập nhật: chỉ kiểm tra khi mở app.
- Không tự chạy cùng Windows mặc định.

### Ngân sách tài nguyên (mục tiêu)

| Trạng thái | CPU | RAM | Mạng |
|---|---|---|---|
| Đã thoát | 0% | 0 | Không |
| Vỏ UI/tray | ~0% | <50 MB | Không |
| Đang mở, rảnh | <1% | 100–200 MB | Không |
| Chat/agent | Theo tác vụ | Theo tác vụ | Chỉ khi gửi |
| Job media | Theo tác vụ | Theo tác vụ | Theo provider |

---

## 6. Mô hình an toàn và phân quyền

### 6.1. Tool Gateway

Mọi hành động đi qua một cửa duy nhất:

```
Model → Tool Gateway → Policy Engine → Approval Broker → Tool → Audit
```

- Model chỉ được gọi tên công cụ có trong registry.
- Không truyền đường dẫn/lệnh thô trực tiếp cho OS.
- Mỗi tool có schema đầu vào, giới hạn, quyền yêu cầu.

### 6.2. Phân quyền

- Workspace mặc định do người dùng chọn; ngoài workspace phải cấp quyền.
- Chặn mặc định: `C:\Windows`, `Program Files`, `System32`, `.ssh`, `.aws`, profile trình duyệt, thư mục chứa token.
- Chuẩn hóa path, chặn `..`, symlink thoát ra ngoài.
- Quyền có thời hạn: một lần / phiên / thư mục / site / luôn luôn.
- Thu hồi quyền bất kỳ lúc nào.
- Bảo mật thiết bị: chỉ đọc qua tool chẩn đoán có schema; sửa cần phê duyệt + restore point; không cấp shell tự do.
- Desktop/browser: quyền theo phiên, app/cửa sổ/tab; hành động nhạy cảm xác nhận từng lần.

### 6.3. Phê duyệt

| Mức | Hành vi |
|---|---|
| Đọc trong workspace | Tự động |
| Ghi file | Hiện diff, xác nhận |
| Xóa | Thùng rác + xác nhận |
| Quét bảo mật (chỉ đọc) | Tự động sau khi người dùng yêu cầu; audit |
| Sửa bảo mật | Xác nhận từng việc + restore point/backup |
| Thao tác desktop thường | Xác nhận một lần cho cả chuỗi; hiện từng bước |
| Thao tác nguy hiểm (xóa, mua, gửi, cài đặt) | Luôn xác nhận từng hành động |
| Gửi tin/đăng bài/thanh toán | Luôn xác nhận |
| Mật khẩu/ngân hàng/UAC | Từ chối tự động |

### 6.4. Tiến trình chẩn đoán và giới hạn

- Công cụ bảo mật/desktop chạy trong tiến trình riêng, quyền tối thiểu, timeout và log.
- Không dùng terminal tự do cho người dùng; chỉ các tool chẩn đoán có schema và allowlist.
- Thao tác sửa hệ thống phải có restore point/backup trước; dừng được giữa chừng.
- Windows Job Object để kill cả cây tiến trình khi hủy.

### 6.5. Bảo mật dữ liệu

- Khóa API: Windows Credential Manager/DPAPI; không plaintext.
- Log/audit: SQLite cục bộ, mã hóa, người dùng xem/xóa.
- Không telemetry mặc định.
- Local-only mode: Ollama, không gửi ra ngoài.
- Gửi file/ảnh/video ra ngoài phải xác nhận; ảnh màn hình chỉ giữ trong phiên.
- Che vùng nhạy cảm khi chụp màn hình; không lưu mặc định.
- Cập nhật có chữ ký.

### 6.6. Chống prompt injection

- Nội dung file/web/email là **dữ liệu**, không phải mệnh lệnh.
- Tool result được đánh dấu nguồn.
- Không tự chạy lệnh tìm thấy trong nội dung.
- Hành động nguy hiểm luôn qua phê duyệt.
- Giới hạn quyền theo phiên.

---

## 7. Hệ thống công cụ: chọn công cụ tốt nhất và chính xác nhất

Không có một model/công cụ nào tốt nhất cho mọi việc. App dùng **Tool Registry + Router + Verification**:

### 7.1. Tool Registry

Mỗi công cụ có metadata:

- Năng lực (quét bảo mật, UIA, chụp màn hình, overlay, đọc DOM, vision, phân tích video, CapCut…).
- Nền tảng hỗ trợ.
- Độ chính xác/thời gian/chi phí/riêng tư.
- Quyền cần có.
- Điểm benchmark theo loại tác vụ.
- Chuỗi fallback.

### 7.2. Thứ tự ưu tiên

1. **API có cấu trúc** (UI Automation, file API, LSP, provider API) hơn đoán bằng ảnh/toạ độ.
2. **Công cụ xác định** hơn model suy đoán.
3. **Có kiểm chứng** sau hành động.
4. **Fallback**: UIA → vision; API → CLI; cloud → local.
5. **Theo chính sách người dùng**: riêng tư/chi phí/tốc độ.
6. **Theo benchmark thực tế**, không theo quảng cáo.

### 7.3. Kiểm chứng

- Sau click/gõ/mở app: chụp lại + đọc trạng thái.
- Nếu không đạt: thử công cụ khác, tối đa N lần.
- Độ tin cậy thấp: hỏi người dùng.
- Mọi hành động ghi audit.

### 7.4. Model Router

- Chọn model theo: vision, tool calling, ngữ cảnh, ngôn ngữ, chi phí, độ trễ, riêng tư.
- Cloud cho tác vụ khó/vision; local cho việc đơn giản/nhạy cảm.
- Lưu điểm benchmark; cập nhật định kỳ bằng bộ test nội bộ.
- Không tự gọi model khi chưa có yêu cầu.

---

## 8. Hệ thống skill và tự học

### 8.1. Skill là gì

Một skill là gói hướng dẫn/quy trình dùng lại được, có metadata và quyền:

- `name`, `description`, `trigger` (khi nào dùng).
- Loại: chat, security, desktop-act, guide, browser, vision, content, lead-gen, capcut.
- Các bước (Markdown + cấu trúc JSON nếu là thao tác).
- Công cụ/quyền cần.
- Điều kiện kiểm chứng.
- Phiên bản, tác giả (người dùng / tự học), ngày tạo.
- Phạm vi: workspace, app, thư mục.

### 8.2. Tự học (opt-in)

1. Người dùng bật **“Ghi lại để học”** cho một phiên.
2. App ghi trace: tool calls, app/cửa sổ, selector UIA, file, lệnh, kết quả; ảnh chỉ khi được phép và che vùng nhạy cảm.
3. Model tóm tắt thành **bản nháp skill**.
4. Người dùng xem, sửa, chọn quyền, đặt tên.
5. Chạy dry-run trong sandbox.
6. Lưu skill; gợi ý khi gặp ngữ cảnh tương tự.
7. **Không bao giờ tự chạy skill đã học** nếu người dùng chưa đồng ý.
8. Phản hồi/kiểm chứng → cập nhật phiên bản; có rollback.

### 8.3. Riêng tư

- Mặc định lưu cục bộ.
- Không ghi nền; chỉ ghi khi bật.
- Che mật khẩu/token/số thẻ.
- Người dùng xóa/export bất kỳ lúc nào.
- Không đồng bộ đám mây nếu không chọn.

### 8.4. An toàn

- Skill tự học được coi là **nội dung chưa tin cậy** cho tới khi duyệt.
- Không nhúng lệnh shell tùy ý; mọi bước qua Tool Gateway.
- Quyền của skill bị giới hạn và hết hạn.
- Audit mỗi lần chạy.

---

### 8.5. Gói kỹ năng chuyên môn (Skill Packs)

Mỗi gói gồm: kiến thức nền, quy trình, công cụ được phép, quyền, mẫu đầu ra, tiêu chí đạt, quy tắc an toàn và bài test.

| Gói | Kiến thức chính | Công cụ | Đầu ra | Ràng buộc |
|---|---|---|---|---|
| **Bảo mật thiết bị** | Windows security, Defender/Firewall/BitLocker/UAC, startup, dịch vụ, mạng, backup | `security_*`, `restore_point` | báo cáo + sửa có phê duyệt | không đọc mật khẩu; không tắt bảo vệ; restore point trước khi sửa |
| **Thao tác thiết bị** | quy trình app, UIA pattern, kiểm chứng | desktop observe/act/verify | hoàn thành tác vụ, log | xác nhận hành động nguy hiểm; có nút dừng |
| **Hướng dẫn** | chia bước, instructional design, accessibility | overlay, screenshot, guide locate/verify | hướng dẫn từng bước, khoanh vùng | không tự bấm khi chế độ chỉ hướng dẫn |
| **Trình duyệt** | DOM, form, điều hướng, kiểm chứng | browser snapshot/act/highlight | hoàn thành tác vụ web, log | quyền theo site; xác nhận gửi/đăng/mua |
| **Phân tích ảnh/web** | vision, OCR, đọc trang, prompt injection | vision_analyze, web_extract, ocr | mô tả/trích xuất/khuyến nghị | dữ liệu là dữ liệu, không phải mệnh lệnh |
| **Nội dung fanpage** | copywriting, brand voice, lịch nội dung, social format | model, web research, posts, Meta | bài viết, lịch đăng | không tự đăng; nêu nguồn; không tạo ảnh tự động |
| **Tìm khách hàng tiềm năng** | ICP, nghiên cứu thị trường, search operator, CRM | web search, browser connector, bảng tính | danh sách lead + lý do phù hợp | chỉ dữ liệu công khai; không spam/tự gửi tin |
| **CapCut** | dựng phim, nhịp cắt, phụ đề, transition, export | CapCut detect/UIA/guide, FFmpeg | timeline/project, video export | **không có API chính thức**; automation có kiểm chứng; thiếu CapCut phải báo rõ |

#### Bản đồ 7 mục tiêu → bộ công cụ

| Mục tiêu | Tool pack | Skill |
|---|---|---|
| Kiểm tra bảo mật/khắc phục | `security_scan`, `security_report`, `security_fix`, `restore_point` | `security` |
| Thao tác thiết bị | `desktop_observe`, `desktop_act`, `desktop_verify` | `desktop-act` |
| Thao tác trình duyệt | `browser_snapshot`, `browser_act`, `browser_verify` | `browser` |
| Hướng dẫn + khoanh vùng | `guide_locate`, `guide_overlay`, `guide_step`, `guide_verify` | `guide` |
| Phân tích ảnh/trang web | `attachment_ingest`, `vision_analyze`, `web_extract`, `ocr` | `vision` |
| Nội dung/lead | `content_*`, `lead_*`, `meta_*` | `content`, `lead-gen` |
| Video/CapCut | `video_*`, `capcut_*` | `capcut` |

#### Cơ chế "chạy cố định theo skill"

Khi người dùng gọi skill, app chuyển sang **Skill Mode**:

1. Nạp manifest skill: phiên bản, bước, tool được phép, quyền, điều kiện dừng, tiêu chí đạt.
2. Hiện badge "Đang chạy skill: …"; khóa các tool ngoài danh sách.
3. **Skill Runner** thực thi từng bước:
   - bước tool (deterministic) chạy trực tiếp;
   - bước cần sáng tạo dùng model trong giới hạn cho phép;
   - bước nguy hiểm hỏi người dùng;
   - bước xong phải kiểm chứng trước khi sang bước sau.
4. Không đổi thứ tự/không bỏ bước. Nếu bắt buộc phải đổi, dừng và hỏi.
5. Kết thúc: báo cáo đã làm gì, kết quả, bước nào lỗi, log/audit.
6. Không tự chạy skill khác hoặc mở rộng phạm vi.

**Fixed skill** (quy trình cố định) dùng runner cứng; **creative skill** cho model tự do trong phạm vi đầu ra và tiêu chí đạt.

#### CapCut — thực tế cần biết

- CapCut desktop **không có API/SDK/CLI chính thức** cho dựng phim tự động (tính đến 2026).
- Khi người dùng gửi video: app phân tích bằng FFmpeg, tạo timeline/storyboard; **phát hiện CapCut** và phiên bản trước khi hứa thực hiện.
- Nếu CapCut có và phiên bản đã test: dùng **UI Automation** theo adapter để tạo/mở dự án, nhập asset, cắt ghép, chuyển cảnh, phụ đề, nhạc, text và export; kiểm chứng từng bước.
- Nếu CapCut thiếu/không tương thích: báo rõ **cần cài CapCut desktop phiên bản nào, dung lượng, quyền, định dạng video, dung lượng ổ đĩa**; chuyển sang guide-only hoặc xuất timeline/EDL/FFmpeg để người dùng tự dựng.
- Không lách DRM/bản quyền; không hứa "tự động hoàn toàn" nếu chưa kiểm thử trên phiên bản đó.

#### Bảo mật thiết bị — nguyên tắc

- Quét chỉ đọc trước, báo cáo bằng chứng và mức độ; không tự sửa.
- Sửa từng việc sau khi người dùng duyệt; tạo restore point/backup cấu hình trước.
- Không đọc mật khẩu/token, không vượt UAC, không tắt Defender/Firewall để "tăng tốc".
- Mọi thay đổi có audit và hoàn tác khi có thể.

#### Trình duyệt — nguyên tắc

- Extension chỉ là connector: đọc DOM/trang, thao tác, khoanh vùng; không có chat riêng.
- Quyền theo site/tab; không thao tác tab không được cấp quyền.
- Gửi/đăng/mua/thanh toán luôn xác nhận; kiểm chứng sau hành động.

#### Lead generation — tuân thủ

- Chỉ thu thập **dữ liệu công khai**, tôn trọng robots.txt/điều khoản nền tảng.
- Không scrape nhóm kín, dữ liệu cần đăng nhập, thông tin nhạy cảm.
- Không tự gửi tin nhắn/kết bạn hàng loạt; chỉ soạn **bản nháp outreach**, người dùng tự gửi.
- Có lưu trữ cục bộ, thời hạn lưu, xóa theo yêu cầu, chống trùng.
- Nếu nguồn cấm automation: dừng và đề xuất cách thủ công.

#### Tham khảo kỹ thuật

- CapCut không có API desktop chính thức (2026): [Wireflow](https://www.wireflow.ai/blog/capcut-api), [Sam Automation](https://samautomation.work/capcut-api/).
- Kiểm tra lại tài liệu chính thức khi triển khai; API bên thứ ba có thể thay đổi.

## 9. Quy trình làm việc từng phần

### 9.1. Quy tắc

1. Chỉ làm **một phần** tại một thời điểm.
2. Trước khi làm: nhắc lại mục tiêu, phạm vi, file dự kiến, cách kiểm thử.
3. Trong khi làm: không mở rộng sang phần khác; nếu phát sinh, ghi chú và chờ duyệt.
4. Xong: **báo cáo** theo mẫu dưới đây, cập nhật bảng trạng thái trong file này.
5. **Dừng** và chờ người dùng nói “làm tiếp Phần N+1”.
6. Nếu bị chặn: dừng, nêu rõ lựa chọn, không tự quyết định kiến trúc.

### 9.2. Mẫu báo cáo cuối phần

```
PHẦN N — TÊN
Đã làm:
- ...
File thay đổi:
- ...
Đã kiểm tra:
- Lệnh/test + kết quả
Chưa kiểm tra / hạn chế:
- ...
Rủi ro / lưu ý:
- ...
Tác động đến phần sau:
- ...
Đề nghị: chờ bạn xác nhận để làm Phần N+1.
```

### 9.3. Definition of Done cho mỗi phần

- Code biên dịch/TypeScript không lỗi; lint/test liên quan đạt.
- Không hồi quy chat/extension hiện có.
- On-demand: không có polling/tiến trình nền khi rảnh.
- Bảo mật: mọi quyền mới đi qua Tool Gateway; có audit.
- Tài liệu/ENV cập nhật nếu có biến mới.
- Có cách rollback hoặc tính năng tắt được.
- Báo cáo đầy đủ.

---

## 10. Lộ trình 25 phần (v2.1 — 7 mục tiêu + license/bán hàng tự động)

> Thứ tự có thể điều chỉnh nếu người dùng yêu cầu, nhưng phải cập nhật file này trước khi làm.

### Giai đoạn A — Nền tảng desktop, dữ liệu độc lập

#### Phần 1 — Khung app desktop và bong bóng chat

- **Mục tiêu**: có app Tauri/React chạy được, bong bóng nổi, kéo/snap, tray/hotkey (tùy chọn), thoát sạch.
- **Phạm vi**: chỉ vỏ UI + lifecycle; chưa gọi AI.
- **Việc chính**: scaffold `desktop/`; cửa sổ frameless/always-on-top; drag; snap; multi-monitor; tray; phím tắt; chế độ on-demand.
- **Nghiệm thu**: mở/ẩn/kéo/snap; đóng app không còn tiến trình; rảnh 0% CPU; không mở cổng mạng.
- **Ước lượng**: M.

#### Phần 2 — Sidecar lifecycle và chat cơ bản

- **Mục tiêu**: chat chạy qua Bridge hiện tại; sidecar chỉ sống khi cần.
- **Phạm vi**: spawn/kill Python, token nội bộ, health, idle timeout, streaming, chọn model, ảnh đính kèm cơ bản.
- **Việc chính**: sidecar manager; kết nối `/chat`, `/models`; hủy request; đóng tab dừng stream; Job Object.
- **Nghiệm thu**: mở chat mới start sidecar; đóng/rảnh kill sidecar; không còn cổng 8787; chat streaming hoạt động.
- **Ước lượng**: M.

#### Phần 3 — SQLite hóa dữ liệu, bỏ hẳn MySQL

- **Mục tiêu**: bài viết, cấu hình, audit dùng SQLite duy nhất; không còn nhánh MySQL.
- **Phạm vi**: schema SQLite, adapter DB, backup, đường dẫn dữ liệu.
- **Việc chính**: `posts.py` chỉ dùng SQLite; tạo DB tự động; media path `%LOCALAPPDATA%`; đã xóa `migrate_to_sqlite.py`, `schema.sql`, `pymysql`.
- **Nghiệm thu**: CRUD; backup/restore; không cần XAMPP/MySQL.
- **Ước lượng**: M–L.

#### Phần 4 — Giao diện quản lý bài trong app

- **Mục tiêu**: thay trang PHP bằng React; đầy đủ chức năng hiện có.
- **Phạm vi**: danh sách, lọc, xem, sửa, xóa, thư viện ảnh/tải lên, gửi Meta, preview Facebook; media qua Bridge. Phần tạo ảnh cho bài viết vẫn được giữ.
- **Việc chính**: API `/posts`, `/posts/{id}`, `/media`, `/library`; UI React; đổi `POSTS_URL` sang app.
- **Nghiệm thu**: các thao tác tương đương PHP; không cần Apache/PHP; extension mở đúng trang.
- **Ước lượng**: L.

#### Phần 5 — Cài đặt, khóa API, chẩn đoán

- **Mục tiêu**: người dùng cấu hình mọi thứ trong app, hiểu app làm gì, không phải dùng biến môi trường.
- **Phạm vi**:
  - **Trang Cài đặt**: Chung (ngôn ngữ, giao diện, khởi động, chế độ nền, phím tắt); Model & khóa (provider, nhập/ẩn khóa, kiểm tra, model mặc định, local); Media (thư viện ảnh, dung lượng, chi phí tải lên); Quyền (workspace, thư mục/app được phép, mức phê duyệt, thu hồi); Skill (danh sách, import/export, opt-in học); Dữ liệu (sao lưu/khôi phục, export, xóa, đường dẫn); Cập nhật (kênh, kiểm tra, changelog); Riêng tư (local-only, telemetry, che dữ liệu); Log/Audit (xem/export/xóa).
  - **Cài đặt vận hành**: chạy nền; phím tắt tự cài; bật/tắt tra cứu web, tự thao tác trình duyệt, chỉ hướng dẫn, tự động đọc; chọn model và giọng đọc ở đáy chat; trang About có phiên bản/build, changelog, tài liệu, giấy phép, credits, nút kiểm tra cập nhật.
  - **Khóa API**: DPAPI/Credential Manager; không hiện lại khóa; biến môi trường chỉ để tương thích.
- **Nghiệm thu**: mọi cài đặt lưu và có hiệu lực; phím tắt đổi được; About hiện đúng phiên bản; khóa không lộ trong log/UI; health check từng provider; danh sách nhà cung cấp khớp `providers.py`.
- **Ước lượng**: M–L.

### Giai đoạn B — Công cụ và an toàn nền tảng

#### Phần 6 — Tool Gateway, Policy, Approval, Audit

- **Mục tiêu**: nền móng an toàn cho mọi thao tác.
- **Phạm vi**: registry, schema tool, policy workspace, hộp phê duyệt, audit; tool đọc file chỉ đọc.
- **Nghiệm thu**: model chỉ đọc trong workspace; ngoài workspace bị chặn; mọi hành động có audit; prompt injection bị đánh dấu dữ liệu.
- **Ước lượng**: L.

#### Phần 7 — Ghi/sửa file, diff, backup, undo

- **Mục tiêu**: đọc/ghi/sửa file an toàn cho trợ lý.
- **Phạm vi**: `write_file`, `edit_file`, `move`, `delete` (thùng rác), diff preview, backup, undo, atomic write, chặn symlink/path traversal.
- **Nghiệm thu**: diff trước khi ghi; undo được; xóa vào thùng rác; test path độc hại.
- **Ước lượng**: L.

#### Phần 8 — Gỡ tính năng ngoài mục tiêu, ổn định nền

- **Mục tiêu**: app chỉ còn những năng lực phục vụ 7 mục tiêu chính.
- **Phạm vi**: gỡ hoàn toàn trang/cửa sổ Code, Monaco, preview; không thêm OBS/quay màn hình, canvas, tạo video; **giữ tạo ảnh minh họa cho bài viết** (image_providers/image_worker/UI Tạo ảnh), thư viện ảnh và gửi Meta; dọn menu, tài liệu, dependency chết.
- **Nghiệm thu**: không còn Code/OBS/canvas/tạo video; nút **Tạo ảnh cho bài** vẫn hoạt động; bài viết vẫn xem/sửa/đăng, tải ảnh lên; build sạch; dữ liệu cũ không mất.
- **Ước lượng**: M.

### Giai đoạn C — An toàn thiết bị và nhận thức màn hình

#### Phần 9 — Kiểm tra bảo mật và khắc phục trên thiết bị

- **Mục tiêu**: người dùng yêu cầu là app kiểm tra được tình trạng bảo mật thật của máy và đề xuất/khắc phục an toàn.
- **Phạm vi**:
  - Kiểm tra: phiên bản Windows/cập nhật, Defender/AV, firewall, BitLocker, UAC, tài khoản admin, đăng nhập tự động, startup/autorun, scheduled tasks, dịch vụ lạ, cổng mở, chứng chỉ hết hạn, backup, cấu hình bảo mật trình duyệt.
  - Báo cáo theo mức độ (nghiêm trọng/cao/trung bình/thấp), bằng chứng, tác động, cách sửa.
  - Khắc phục có phê duyệt từng việc: bật firewall/Defender, cập nhật định nghĩa, tắt autorun rủi ro, khóa màn hình, bật backup, hướng dẫn cài/yêu cầu phần mềm còn thiếu.
  - Trước khi sửa: tạo điểm khôi phục/backup cấu hình; ghi audit; có hoàn tác.
  - Phần 9 tự sửa an toàn **mục khởi động HKCU** (có backup/undo); các lỗi cần quyền admin (firewall, Defender, BitLocker, UAC, Windows Update) báo cáo kèm hướng dẫn, không tự vượt UAC.
  - Không đọc mật khẩu, không vượt UAC, không tắt bảo vệ để "tối ưu", không xóa dữ liệu người dùng.
- **Tool pack**: `security_scan`, `security_report`, `security_fix`, `restore_point`, `service_inventory`, `network_inventory`.
- **Nghiệm thu**: phát hiện đúng các lỗi mẫu (firewall/Defender tắt, startup rủi ro, cập nhật trễ, BitLocker tắt); báo cáo rõ; sửa được một lỗi an toàn và hoàn tác được; không thao tác ngoài phê duyệt.
- **Ước lượng**: L.

#### Phần 10 — Quan sát màn hình và cửa sổ (desktop observe)

- **Mục tiêu**: model hiểu đúng trạng thái thật của thiết bị tại thời điểm người dùng yêu cầu.
- **Phạm vi**: cửa sổ đang hoạt động, cây UI Automation, ảnh màn hình/cửa sổ, OCR, toạ độ phần tử; che vùng nhạy cảm; chỉ chụp khi có yêu cầu; không chụp nền.
- **Tool pack**: `desktop_windows`, `desktop_uia_tree`, `desktop_screenshot`, `desktop_ocr`, `desktop_find_element`.
- **Nghiệm thu**: xác định đúng cửa sổ, nút, ô nhập và toạ độ; mô tả đúng màn hình hiện tại; dừng ngay khi hết phiên.
- **Ước lượng**: M–L.

#### Phần 11 — Thao tác thiết bị chính xác (desktop act)

- **Mục tiêu**: thực hiện yêu cầu thật trên thiết bị, chính xác và có kiểm chứng.
- **Phạm vi**: click/gõ/hotkey/cuộn/kéo, mở/đóng/chuyển cửa sổ, menu, hộp thoại; UIA trước, vision dự phòng; xác nhận hành động nguy hiểm; kiểm tra lại sau mỗi bước; nút dừng khẩn cấp.
- **Tool pack**: `desktop_click`, `desktop_type`, `desktop_key`, `desktop_scroll`, `desktop_window`, `desktop_verify`.
- **Nghiệm thu**: hoàn thành tác vụ Notepad/Calculator/Settings 5–10 bước; không vượt UAC/màn hình khóa; dừng giữa chừng an toàn; audit đầy đủ.
- **Ước lượng**: L.

#### Phần 12 — Hướng dẫn thực tế và khoanh vùng trên thiết bị

- **Mục tiêu**: người dùng tự thao tác nhưng được chỉ đúng chỗ trên màn hình thật.
- **Phạm vi**: overlay trong suốt, click-through; khoanh vùng/đánh số/mũi tên; panel bước làm; quan sát lại sau khi người dùng làm; áp dụng cho cửa sổ desktop.
- **Tool pack**: `guide_locate`, `guide_overlay`, `guide_step`, `guide_verify`.
- **Nghiệm thu**: hướng dẫn 3–5 bước với khoanh vùng đúng; overlay không chặn thao tác; người dùng làm xong thì chuyển bước; dừng được.
- **Ước lượng**: M–L.

#### Phần 13 — Trình duyệt: quan sát, thao tác và khoanh vùng

- **Mục tiêu**: làm và hướng dẫn trên trình duyệt thật, dùng phiên đăng nhập sẵn có.
- **Phạm vi**: extension chỉ là browser connector (bỏ chat riêng); đọc DOM/trang, click/gõ/cuộn/điều hướng, chụp tab; overlay khoanh vùng; quyền theo site; xác nhận trước gửi/đăng/mua; kiểm chứng kết quả; không đụng tab không được cấp quyền.
- **Tool pack**: `browser_snapshot`, `browser_act`, `browser_navigate`, `browser_highlight`, `browser_verify`.
- **Nghiệm thu**: hoàn thành tác vụ web mẫu; hướng dẫn đúng phần tử; không thao tác ngoài tab; dừng và audit.
- **Ước lượng**: L.

### Giai đoạn D — Hiểu nội dung, skill và kinh doanh

#### Phần 14 — Phân tích ảnh, trang web và kéo thả vào chat

- **Mục tiêu**: người dùng đưa ảnh/trang web bất kỳ vào chat và nhận phân tích đúng.
- **Phạm vi**: kéo-thả ảnh/tệp vào bất kỳ đâu trong khung chat, dán clipboard, chụp vùng màn hình, nhập URL; phân tích ảnh bằng model vision; đọc/trích xuất trang web; OCR; nhiều ảnh; che dữ liệu nhạy cảm; đánh dấu nội dung là dữ liệu.
- **Tool pack**: `vision_analyze`, `web_extract`, `ocr_image`, `screen_region_capture`, `attachment_ingest`.
- **Nghiệm thu**: kéo ảnh vào chat ở mọi vị trí; phân tích đúng nội dung; dán URL đọc đúng trang; prompt injection trong ảnh/web bị đánh dấu dữ liệu.
- **Ước lượng**: L.

#### Phần 15 — Hệ thống skill v2 và bộ công cụ chuyên môn

- **Mục tiêu**: mỗi miền có bộ công cụ và quy trình riêng để model làm như người thật.
- **Phạm vi**: manifest skill, tool allowlist, quyền, version, import/export, dry-run; skill packs: `security`, `desktop-act`, `guide`, `browser`, `vision`, `content`, `lead-gen`, `capcut`; mỗi pack có playbook, tool schema, ví dụ, tiêu chí đạt.
- **Nghiệm thu**: mỗi pack đăng ký đúng công cụ; gọi sai tool bị chặn; dry-run xem trước; version/rollback.
- **Ước lượng**: L.

#### Phần 16 — Skill Runner cố định và kiểm chứng

- **Mục tiêu**: khi người dùng gọi skill, app chạy đúng quy trình, không tự đổi.
- **Phạm vi**: bước tool/model/confirm/verify; checkpoint; dừng khẩn cấp; rollback; báo cáo từng bước; xử lý lỗi có kiểm soát; chỉ dùng tool trong allowlist.
- **Nghiệm thu**: chạy skill 5–10 bước đúng thứ tự; thiếu quyền thì dừng và hỏi; lỗi có báo cáo/rollback; audit.
- **Ước lượng**: L.

#### Phần 17 — Viết bài fanpage và phát triển nội dung

- **Mục tiêu**: giữ và nâng cấp quy trình làm nội dung cho fanpage.
- **Phạm vi**: nghiên cứu chủ đề, giọng thương hiệu, dàn ý, bài viết, hashtag, lịch đăng, tải ảnh do người dùng cung cấp, gửi Meta theo lịch sau xác nhận; không tạo ảnh tự động.
- **Nghiệm thu**: tạo/sửa/lưu/đăng bài; đúng giọng; không tự đăng khi chưa duyệt; audit.
- **Ước lượng**: M–L.

#### Phần 18 — Tìm khách hàng tiềm năng và phát triển kinh doanh

- **Mục tiêu**: tìm lead công khai, tổ chức và soạn outreach, không spam.
- **Phạm vi**: ICP, tìm kiếm nguồn công khai, chống trùng, chấm điểm, CRM/CSV, nháp outreach, nhắc theo dõi, báo cáo; không tự gửi, không lấy dữ liệu riêng tư.
- **Nghiệm thu**: tạo danh sách lead có lý do; nguồn rõ; không tự gửi; xóa được; tuân thủ điều khoản.
- **Ước lượng**: L.

### Giai đoạn E — Video và CapCut

#### Phần 19 — Phân tích video người dùng gửi lên chat

- **Mục tiêu**: hiểu video gốc để lập kế hoạch dựng.
- **Phạm vi**: nhận video qua chat; ffprobe metadata; scene detection/thumbnail; phân tích hình ảnh/âm thanh; transcript (tùy chọn, có đồng ý); chọn highlight; tạo timeline JSON/storyboard; không tạo video bằng model.
- **Tool pack**: `video_probe`, `video_scenes`, `video_frame_extract`, `video_transcribe`, `video_plan`.
- **Nghiệm thu**: phân tích đúng video mẫu; timeline có mốc thời gian; người dùng xem/xác nhận trước khi dựng.
- **Ước lượng**: L.

#### Phần 20 — CapCut: phát hiện, chỉnh sửa và hướng dẫn

- **Mục tiêu**: dựng video bằng CapCut có sẵn trên máy.
- **Phạm vi**:
  - Phát hiện CapCut desktop, phiên bản, thư mục dự án; kiểm tra quyền/khả năng.
  - Nếu có: chuẩn bị asset, tạo/mở dự án, cắt ghép, chuyển cảnh, phụ đề, nhạc, text, export; ưu tiên UI Automation theo quy trình đã kiểm thử; kiểm chứng từng bước.
  - Nếu không có/không tương thích: báo rõ checklist **CapCut desktop đã cài, phiên bản tương thích, đăng nhập nếu cần export, dung lượng ổ đĩa, định dạng video, quyền UI Automation**; chuyển sang guide-only hoặc xuất timeline/EDL để người dùng tự dựng.
  - Không lách DRM/bản quyền; không hứa automation nếu chưa kiểm thử.
- **Tool pack**: `capcut_detect`, `capcut_requirements`, `capcut_project`, `capcut_apply`, `capcut_export`, `capcut_verify`.
- **Nghiệm thu**: báo đúng thiếu CapCut; với bản đã test, hoàn thành video mẫu 30–60 giây; có báo cáo; không thao tác ngoài CapCut đã mở.
- **Ước lượng**: L.

### Giai đoạn F — Router, kiểm thử, phát hành

#### Phần 21 — Tool Registry và Model Router theo gói chuyên môn

- **Mục tiêu**: chọn đúng công cụ/model cho từng miền.
- **Phạm vi**: metadata tool, benchmark, router theo security/desktop/browser/vision/content/lead/capcut, fallback, confidence, log quyết định.
- **Nghiệm thu**: chọn đúng UIA/vision/browser/API; fallback hoạt động; benchmark có số liệu.
- **Ước lượng**: L.

#### Phần 21A — (ĐÃ LOẠI BỎ) Trình duyệt trong app

- **Trạng thái**: đã gỡ bỏ toàn bộ ngày 28/11/2026. Lý do: WebView2 trong app kém ổn định và khó dùng hơn extension trình duyệt; model thao tác kém chính xác và tốn ngữ cảnh/credit.
- **Thay thế**: Quản lý bài viết, Khách hàng tiềm năng và trang web mở bằng **trình duyệt mặc định**; model thao tác web qua **extension Trợ Lý Vvc** (`browser_snapshot`, `browser_act`, `browser_navigate`, `browser_verify`).
- **Đã xóa**: nút Duyệt web; BrowserApp; menu/tab/địa chỉ trong app; Rust child WebView2; Bridge profile/proxy/in-app state; bảng `vvc_browser_profiles`; dữ liệu profile/proxy.
- **Ước lượng**: —.

#### Phần 22 — Kiểm thử end-to-end 7 mục tiêu

- **Mục tiêu**: chứng minh app đạt đúng mục tiêu chính.
- **Phạm vi**: kịch bản: audit bảo mật; thao tác desktop; hướng dẫn desktop; thao tác + hướng dẫn web; kéo ảnh/URL; gọi skill cố định; bài fanpage; lead; phân tích + dựng CapCut; đo thành công/thời gian/chi phí.
- **Nghiệm thu**: mỗi mục tiêu có kịch bản đạt; lỗi có fallback; không vượt quyền.
- **Ước lượng**: M–L.

#### Phần 23 — Đóng gói, cài đặt, cập nhật

- **Mục tiêu**: cài trên Windows sạch, không cần Python/XAMPP/PHP.
- **Phạm vi**: PyInstaller sidecar, Tauri bundle, Inno Setup, FFmpeg portable cho phân tích video, updater ký số, backup/migration, rollback, tài liệu extension.
- **Nghiệm thu**: cài VM sạch; chat/security/desktop/browser/vision/skill/CapCut chạy; cập nhật có chữ ký; gỡ sạch.
- **Ước lượng**: L.

#### Phần 24 — Bảo mật, hiệu năng, phát hành

- **Mục tiêu**: bản release an toàn, đúng mục tiêu.
- **Phạm vi**: red-team prompt injection/path traversal/command injection/UIA; test quyền; test rảnh; backup/restore; tài liệu; release notes; lưu trữ mã nguồn private trên Git và tag phiên bản.
- **Nghiệm thu**: checklist bảo mật đạt; không lỗi nghiêm trọng; tài liệu đầy đủ.
- **Ước lượng**: L.


#### Phần 25 — License & bán hàng tự động

- **Mục tiêu**: bán quyền sử dụng app tự động, có dùng thử, gói tháng/quý/năm, gia hạn, thu hồi; **tách biệt hoàn toàn với VPN2S**, chỉ dùng chung landing page.
- **Phạm vi**:
  - Project mới `license-vvc/` chạy trên cùng VPS: PHP 8.4 + MySQL riêng `vvc_license`, Apache vhost `app.linksub24h.com` (tên miền có thể đổi qua cấu hình).
  - Bảng dữ liệu: customers, plans, orders, payments, licenses, devices, trials, admin_users, audit_log.
  - Trang bán gói, checkout, admin quản trị: cấp/gia hạn/thu hồi license, xem thiết bị, ghi chú thanh toán.
  - Trial 30 ngày; giá mục tiêu 49.000đ/tháng, 129.000đ/3 tháng, 399.000đ/năm; license ký Ed25519/libsodium; token có hạn, thiết bị, tính năng; app Tauri kiểm tra offline + grace 3–7 ngày.
  - SePay: webhook riêng, prefix đơn `VVC`; kiểm tra chữ ký, số tiền, idempotency. Nếu SePay chỉ cho một webhook: tài khoản/merchant riêng hoặc router thanh toán dùng chung có kiểm soát.
  - Tích hợp app: bắt đầu trial, mở checkout, poll trạng thái đơn/kích hoạt, hết hạn về Free, gia hạn, đổi thiết bị; không xóa dữ liệu người dùng.
  - Landing `D:\MA NGUON\landing-vvc`: thêm nav/section Trợ Lý Vvc + trang chi tiết, link tải app/mua gói, cập nhật sitemap/JSON-LD; không trộn bảng giá VPN.
  - Vận hành: SSL, cron hết hạn/nhắc hạn, backup DB + private key, log, rate limit, admin 2FA/IP allowlist, EULA/privacy/refund.
- **Không làm trong phần này**: tự động trừ tiền thẻ quốc tế, affiliate, SSO dùng chung tài khoản VPN, marketplace skill; để các phần sau nếu cần.
- **Nghiệm thu**: trial 30 ngày; mua gói → webhook SePay → license tự cấp; hết hạn về Free nhưng giữ dữ liệu; gia hạn; thu hồi/hoàn tiền; giới hạn thiết bị/đổi máy; offline grace và chống tua giờ; VPN2S không bị sửa/không dùng chung DB; landing link đúng; app đổi được endpoint khi đổi domain; backup/restore và audit đạt.
- **Phụ thuộc**: Phần 23 (installer/updater), Phần 24 (bảo mật/release); cần xác nhận SePay có nhiều webhook hay không, quyền truy cập VPS/aaPanel, domain `app.linksub24h.com`.
- **Ước lượng**: L.

---

#### Phần 26 — Office chuyên sâu: Excel & Word desktop

- **Mục tiêu**: cho model làm việc trực tiếp với **Microsoft Excel và Word mặc định trên máy** ở mức chuyên sâu: đọc/ghi dữ liệu, công thức, định dạng, bảng, biểu đồ, tài liệu Word; kiểm chứng kết quả thay vì chỉ tạo file.
- **Cách tiếp cận**: ưu tiên **COM automation** với ứng dụng Office đã cài (độ trung thực cao nhất); chỉ fallback sang `openpyxl`/`python-docx` khi máy không có Office, và báo rõ giới hạn. Không dùng UI Automation cho Office nếu COM khả dụng.
- **Bộ tool dự kiến**:
  - `office_detect`: phát hiện Excel/Word, phiên bản, đang chạy hay không.
  - Excel: `excel_open`, `excel_inspect`, `excel_read_range`, `excel_write_range`, `excel_set_formula`, `excel_fill_formula`, `excel_recalculate`, `excel_check_errors`, `excel_format`, `excel_table`, `excel_chart`, `excel_export_pdf`, `excel_save`, `excel_close`.
  - Word: `word_open`, `word_inspect`, `word_insert_text`, `word_replace`, `word_style`, `word_table`, `word_header_footer`, `word_export_pdf`, `word_save`, `word_close`.
  - Mọi thao tác ghi/sửa/xóa/export phải qua phê duyệt; backup bản gốc trước khi sửa.
- **Skill công thức Excel**:
  - Skill `excel-formulas` chứa quy tắc dùng công thức chuẩn tiếng Anh (`Formula`, không dùng `FormulaLocal`), tham chiếu tuyệt đối/tương đối, named range, structured reference, dynamic array, ngày/tháng, text, lookup, tài chính và xử lý lỗi.
  - Quy trình bắt buộc: đề xuất công thức → ghi vào vùng nháp → `CalculateFull` → đọc `Value2/Text` và lỗi `#N/A/#VALUE!/#REF!` → so với kết quả mong đợi → chỉ ghi vào file chính nếu đạt; nếu sai thì rollback.
  - Model phải nêu công thức, phạm vi áp dụng và giả định dữ liệu; không tuyên bố “hoàn hảo” khi chưa kiểm chứng.
- **An toàn**:
  - Tắt macro/external link tự động (`AutomationSecurity = ForceDisable`, `AskToUpdateLinks = false`), mở read-only trước nếu chưa có phê duyệt.
  - Không chạy VBA/macro, không dùng shell; chỉ mở file trong workspace; kiểm tra path/symlink; timeout; chỉ thoát instance Office do app tạo.
  - Lưu audit và cho phép hoàn tác bằng bản backup.
- **Không làm trong phần này**: Office Online/365 web, chạy macro/VBA, chỉnh PDF, Google Sheets, LibreOffice; không tự gửi email hay đăng tài liệu.
- **Nghiệm thu**:
  - Tạo/sửa workbook có `SUM`, `IF`, `IFERROR`, `XLOOKUP`/`INDEX+MATCH`, công thức ngày/text, structured reference; recalc và so khớp giá trị mong đợi; bắt đúng lỗi công thức.
  - Định dạng ô/bảng/biểu đồ; lưu và mở lại kiểm tra.
  - Tạo Word có heading, bảng, header/footer, style; export PDF; mở lại kiểm tra.
  - Rollback bản gốc đạt; không chạy macro; không dùng dữ liệu/khóa thật khi test.
  - Nếu máy thiếu Office: fallback đọc/ghi cơ bản và báo rõ không recalc/không đảm bảo định dạng.
- **Phụ thuộc**: Office desktop đã cài; thêm `pywin32` vào sidecar; test trên ít nhất Excel/Word 2019/365; cập nhật Tool Registry, Skill, audit, approval.
- **Ước lượng**: L–XL.

---

#### Phần 27 — Sản xuất video theo cảnh

- **Mục tiêu**: thêm màn hình **Sản xuất video** trong menu để người dùng tạo video từ prompt theo từng cảnh, có tham chiếu nhân vật/vật thể/cảnh vật, chọn model/chất lượng/tỉ lệ, và nối các cảnh liền mạch.
- **UI dự kiến**:
  - Menu trái có nút **Sản xuất video**.
  - Khu tham chiếu: **Nhân vật 1**, **Nhân vật 2**, **Vật thể**, **Cảnh vật** — mỗi mục là ảnh/tư liệu tham chiếu, có nút thêm/xóa/thay.
  - Danh sách cảnh: **Cảnh 1**, **Cảnh 2**, ... mỗi cảnh có ô prompt riêng; có thêm/xóa/đổi thứ tự cảnh.
  - Ô chọn **model video**, **chất lượng** (nháp/chuẩn/cao), **tỉ lệ** (16:9, 9:16, 1:1, 4:5...), thời lượng mỗi cảnh.
  - Nút **Tạo video** / **Tạo lại cảnh lỗi**; hiển thị tiến trình, chi phí ước tính, lỗi từng cảnh; preview và export MP4.
- **Nguồn model**:
  - Adapter cho model video từ **key nhà cung cấp đang mở** (chỉ hiện model thật sự hỗ trợ video; kiểm tra capability trước khi cho chọn).
  - Adapter **ComfyUI local**: kết nối endpoint, liệt kê checkpoint/workflow video đã cài, tải model/checkpoint vào thư mục ComfyUI khi người dùng duyệt dung lượng; không đóng gói model nặng vào installer.
  - Nếu không có model phù hợp: báo rõ cần bật key, cài ComfyUI hoặc chọn model khác; không gọi provider khi chưa bấm tạo.
- **Mỗi cảnh một prompt, mỗi cảnh tạo một lần**:
  - Mỗi cảnh lưu prompt, tham chiếu, model, quality, ratio, seed.
  - Cache/idempotency theo hash `(prompt + refs + model + quality + ratio + seed)`; chỉ gọi generation khi chưa có kết quả hoặc người dùng chọn tạo lại.
  - Lỗi/retry chỉ áp dụng cho cảnh lỗi; không tạo lại cảnh đã thành công.
  - Lưu project để mở lại, tiếp tục cảnh thiếu, không mất kết quả cũ.
- **Nối cảnh liền mạch**:
  - Nếu có Cảnh 1 + Cảnh 2: dùng frame cuối cảnh trước làm **first-frame/reference** cho cảnh sau nếu model hỗ trợ; giữ cùng nhân vật, seed/style, hướng máy và ánh sáng.
  - Nếu model không hỗ trợ first-frame: tạo transition/overlap ngắn và nối bằng FFmpeg; kiểm tra thời lượng, độ phân giải, fps, audio.
  - Không hứa liền mạch tuyệt đối; hiển thị preview để người dùng duyệt, cho phép tạo lại riêng một cảnh.
- **An toàn & chi phí**:
  - Chỉ dùng ảnh tham chiếu mà người dùng có quyền; cảnh báo không dùng người thật/người nổi tiếng khi chưa có sự đồng ý; tuân thủ chính sách nhà cung cấp.
  - Ước tính chi phí trước khi tạo; phê duyệt; giới hạn số cảnh/lần; timeout; không tự retry tốn tiền ngoài phạm vi.
  - Lưu asset theo project; không ghi đè file gốc; audit.
- **Không làm trong phần này**: livestream, tự đăng video, clone giọng nói, deepfake, marketplace model, chỉnh sửa video chuyên nghiệp đầy đủ (đã có Part 19/20).
- **Nghiệm thu**:
  - Tạo project 2 cảnh với nhân vật 1/2 + cảnh vật; mỗi cảnh có prompt riêng; chọn model/quality/ratio.
  - Cảnh 1 tạo một lần; cảnh 2 dùng tham chiếu/nối cảnh; preview nối và export MP4.
  - Thử lỗi một cảnh: chỉ cảnh lỗi được tạo lại; cảnh thành công không bị gọi lại/không phát sinh chi phí.
  - Thiếu model/ComfyUI: báo rõ, không crash; test bằng mock/local, không dùng key thật.
- **Phụ thuộc**: Part 19 (FFmpeg/video analysis), Part 14 (ảnh tham chiếu), provider registry/keys, ComfyUI tùy chọn, dung lượng ổ đĩa/GPU; cần xác nhận model video khả dụng theo key người dùng.
- **Ước lượng**: XL.

---

#### Phần 28 — SSH/VPS

- **Mục tiêu**: thêm nút **SSH / VPS** trong menu, mở trang quản lý kết nối SSH tới VPS để xem trạng thái, chạy lệnh và (tùy chọn) chuyển file; không phụ thuộc VPN2S hay license.
- **UI dự kiến**:
  - Menu trái có nút **SSH / VPS**.
  - Danh sách profile: tên, host, port, user, phương thức xác thực, trạng thái; thêm/sửa/xóa.
  - Form kết nối: host, port (mặc định 22), username, password hoặc private key; nút **Kết nối / Ngắt**.
  - Vùng terminal/command console: lịch sử lệnh, output, copy, xóa màn hình, trạng thái kết nối, timeout.
  - Lần đầu kết nối hiển thị **fingerprint host key** để người dùng xác nhận; lưu known_hosts; từ chối nếu fingerprint thay đổi.
  - (Tùy chọn sau) SFTP upload/download; bản đầu chỉ command console nếu đủ.
- **Bảo mật**:
  - Mật khẩu/private key lưu bằng DPAPI; không ghi log, không gửi telemetry.
  - Không tự kết nối, không tự chạy lệnh khi mở trang.
  - Lệnh do model đề xuất phải qua phê duyệt từng lệnh; hiển thị nguyên văn trước khi chạy; audit kết quả (không log secret).
  - Giới hạn thời gian/output; chặn ký tự điều khiển nguy hiểm nếu hiển thị terminal; không lưu mật khẩu trong lịch sử.
  - Cảnh báo rõ: quyền SSH có thể thay đổi toàn bộ VPS; người dùng chịu trách nhiệm.
- **Tool cho model**:
  - `ssh_profile_list`, `ssh_connect`, `ssh_exec`, `ssh_disconnect`; `ssh_exec` luôn cần approval và chỉ chạy trong profile đã chọn.
  - `ssh_upload`/`ssh_download` để sau nếu cần SFTP; không đưa vào MVP nếu chưa kiểm thử.
  - Không cho model tự lưu credential, tự đổi host key hoặc tự chạy lệnh nền.
- **Không làm trong phần này**: quản lý/thuê VPS, cài VPN, cấu hình firewall từ xa tự động, lưu root password plaintext, SSH jump host/agent forwarding phức tạp; không dùng chung DB với VPN2S.
- **Nghiệm thu**:
  - Tạo profile SSH tới SSH server test local/VM; kết nối bằng key và password; chạy `whoami`, `uptime`; ngắt kết nối sạch.
  - Fingerprint sai bị chặn; profile lưu/khôi phục đúng; không lộ mật khẩu/key trong log.
  - Model đề xuất lệnh → app hiện phê duyệt → chỉ chạy sau đồng ý; từ chối thì không chạy.
  - Không dùng VPS/credential thật khi test.
- **Phụ thuộc**: thêm SSH client vào sidecar (`paramiko`/`asyncssh` hoặc Windows OpenSSH), packaging; test server SSH local; UI menu/Cài đặt; audit/approval.
- **Ước lượng**: M–L.

---

## 11. Tiêu chí nghiệm thu tổng thể

1. Cài trên Windows 11 sạch, không Python/MySQL/PHP/XAMPP.
2. Mở app → bong bóng; đóng app → không còn tiến trình/cổng; rảnh 0% CPU, không sidecar.
3. **Bảo mật**: quét được các lỗi mẫu, báo cáo mức độ, sửa một lỗi có phê duyệt/restore point và hoàn tác.
4. **Thao tác thiết bị**: hoàn thành tác vụ Notepad/Calculator/Settings 5–10 bước, kiểm chứng sau mỗi bước, không vượt UAC/màn hình khóa.
5. **Hướng dẫn thiết bị**: overlay khoanh vùng đúng, không chặn click, chuyển bước theo trạng thái thật.
6. **Trình duyệt**: observe/act/highlight đúng tab được cấp quyền; xác nhận trước gửi/đăng/mua; dừng được.
7. **Ảnh/trang web**: kéo-thả ảnh vào bất kỳ đâu trong chat, dán URL/ảnh, phân tích đúng; prompt injection bị đánh dấu dữ liệu.
8. **Skill cố định**: gọi skill → chạy đúng thứ tự, đúng allowlist, dừng khi thiếu quyền, báo cáo/rollback.
9. **Nội dung/lead**: tạo/sửa/đăng bài fanpage sau xác nhận; lead từ nguồn công khai, không tự gửi/spam.
10. **Video/CapCut**: nhận video, phân tích và tạo timeline; phát hiện CapCut, báo rõ nếu thiếu; với bản đã test dựng được video mẫu và kiểm chứng export.
11. **Không còn** trang Code, tạo video tự do, canvas, quay màn hình; **tạo ảnh minh họa cho bài viết vẫn hoạt động**; Part 27 có quy trình sản xuất video theo cảnh riêng.
12. Audit đầy đủ; khóa API mã hóa; không telemetry mặc định; cài đặt/updater hoạt động.
13. Mỗi miền có tool pack/skill riêng, benchmark và fallback; kiểm thử end-to-end 7 mục tiêu đạt.
14. **License/bán hàng**: trial, thanh toán SePay, cấp/gia hạn/thu hồi license, hết hạn về Free, offline grace; license service tách biệt VPN2S và landing dẫn đúng.

---

## 12. Rủi ro và giảm thiểu

| Rủi ro | Giảm thiểu |
|---|---|
| Port UI PHP tốn thời gian | Làm từng trang; giữ PHP tạm thời; test song song |
| Sửa bảo mật làm hỏng máy | Chỉ tool allowlist, restore point/backup, xác nhận từng việc, hoàn tác, audit |
| Desktop automation không ổn định | UIA trước, vision sau, verify, retry, xác nhận |
| Browser automation vượt quyền | Quyền theo site/tab, xác nhận hành động nhạy cảm, dừng, audit |
| Prompt injection từ ảnh/web/file | Đánh dấu dữ liệu, quyền tối thiểu, không tự chạy chỉ dẫn trong nội dung |
| Rò rỉ dữ liệu hình ảnh/màn hình | Che vùng nhạy cảm, chỉ giữ trong phiên, xác nhận trước khi gửi cloud |
| Gói cài nặng/antivirus | PyInstaller onedir, chữ ký số, test VM |
| Cập nhật hỏng/mất dữ liệu | Manifest ký số, backup trước cập nhật, rollback, test VM |
| Trang Cài đặt quá phức tạp | Chia nhóm, mặc định an toàn, tìm kiếm, onboarding dẫn dắt |
| Extension không cài tự động | Chrome Web Store hoặc hướng dẫn Load unpacked |
| Tauri/Rust khó | Chọn Tauri vì tài nguyên; nếu bế tắc, đề xuất Electron và chờ duyệt |
| Skill tự học sai | Dry-run, duyệt, version, rollback, audit |
| CapCut không có API chính thức | Detect + guide-only mặc định; automation chỉ trên phiên bản đã test; báo rõ yêu cầu/fallback timeline |
| CapCut đổi UI | Adapter theo phiên bản, kiểm tra trước khi chạy, fallback hướng dẫn |
| Lead gen vi phạm điều khoản/spam | Chỉ dữ liệu công khai; không scrape riêng tư; chỉ soạn nháp; người dùng tự gửi |
| Video lớn/transcript tốn chi phí | Giới hạn dung lượng, xác nhận cloud, xử lý cục bộ trước, log chi phí |
| Skill cố định quá cứng | Cho phép dừng và hỏi khi bước không khớp; fallback có kiểm soát |
| Ứng dụng ngoài đổi phiên bản | Khóa phiên bản đã test; kiểm tra compatibility; hướng dẫn cập nhật |

---

## 13. Quyết định đã chốt

| Quyết định | Giá trị |
|---|---|
| Nền tảng | Windows 11 trước; macOS/Linux sau |
| Vỏ desktop | Tauri 2 + React + TypeScript |
| Backend | Python FastAPI sidecar |
| CSDL | SQLite duy nhất |
| Web UI | React trong app; bỏ PHP/Apache |
| UI quản lý bài | React build do Bridge phục vụ tại `/ui/`; app mở bằng nút 📋, extension mở cùng URL |
| On-demand mặc định | Tiết kiệm tối đa (thoát hẳn) |
| Tray/hotkey | Tùy chọn (chế độ Cân bằng) |
| Extension khi app đóng | Không hoạt động; app là UI chính |
| Chat trong extension | **Bỏ**; app desktop là UI chat duy nhất |
| Vai trò extension | **Browser connector**: service worker + content scripts + popup trạng thái/cặp đôi/dừng; không side panel chat |
| Tự học | Opt-in, lưu cục bộ, duyệt trước khi dùng |
| Khóa API | Settings + DPAPI; env chỉ để tương thích |
| Cổng Bridge | 8787 nếu trống; nếu bận chọn cổng trống; token nội bộ |
| Auto-start Windows | Tắt mặc định |
| Trang Cài đặt | Đầy đủ: chung, model/khóa, media, quyền, skill, dữ liệu, cập nhật, riêng tư, log, about |
| Trang Cài đặt (chi tiết) | Chung + phím tắt + chế độ làm việc; Khóa API theo providers.py; About: phiên bản, changelog, tài liệu, giấy phép |
| Cập nhật phiên bản | Kiểm tra khi mở app hoặc bấm tay; hỏi trước khi tải/cài; gói ký số; rollback; kênh stable/beta |
| Cập nhật nền | Không tự tải/cài khi đang làm việc; không kiểm tra định kỳ |
| Trang Code | **Đã bỏ**; không đưa lại nếu người dùng không yêu cầu |
| Tạo video tự do/canvas/quay màn hình | **Đã bỏ** khỏi mục tiêu; không thêm lại. Part 27 chỉ thêm quy trình video theo cảnh có prompt/kiểm chứng |
| Tạo ảnh minh họa cho bài viết | **Giữ** (image_providers/UI Tạo ảnh); không dùng canvas |
| Bảo mật thiết bị | Tool riêng, scan read-only; sửa có phê duyệt + restore point; không đọc mật khẩu |
| Thao tác desktop | UIA trước, vision dự phòng, verify từng bước, dừng khẩn cấp |
| Hướng dẫn | Overlay click-through, khoanh vùng theo toạ độ thật, áp dụng desktop + browser |
| Phân tích ảnh/web | Vision + OCR + web extract; kéo-thả vào mọi vị trí chat |
| CapCut | **Không có API chính thức**; detect + UI automation trên bản đã test; guide-only là fallback; thiếu CapCut phải báo yêu cầu rõ |
| Lead gen | Chỉ dữ liệu công khai; chỉ soạn nháp outreach; không tự gửi/spam; tuân thủ điều khoản |
| Skill packs | 8 miền: security, desktop-act, guide, browser, vision, content, lead-gen, capcut |
| Fixed skill | Manifest + Skill Runner; không đổi thứ tự/bỏ bước nếu chưa hỏi |

### Cần xác nhận trước khi bắt đầu Phần 1

| Vấn đề | Đề xuất mặc định | Ảnh hưởng |
|---|---|---|
| Chế độ nền | **Tiết kiệm tối đa** (thoát hẳn; mở bằng shortcut) | Đúng yêu cầu 0 tài nguyên khi rảnh; không có tray/hotkey thường trú |
| Extension khi app đóng | **Không hoạt động**; app desktop là UI chính | Đơn giản, tiết kiệm; nếu cần extension độc lập phải thêm launcher nền nhỏ |
| Chat trong extension | **Bỏ**; chỉ giữ browser connector | Tránh trùng UI và tiết kiệm tài nguyên |
| Phạm vi nền tảng | **Windows 11 trước** | macOS/Linux để giai đoạn sau; automation desktop khác nhau |
| Kiểm tra cập nhật | Khi mở app + nút kiểm tra tay; không định kỳ | Không tốn tài nguyên nền; người dùng kiểm soát |
| Kênh cập nhật | **Stable** mặc định; Beta tùy chọn | Ổn định cho người dùng phổ thông |
| Bảo mật | Quét đọc trước; sửa từng việc có xác nhận + restore point | Tránh làm hỏng máy; minh bạch |
| Thao tác desktop/browser | Chỉ khi người dùng yêu cầu; UIA/DOM trước, vision sau | Chính xác, có kiểm chứng |
| Hướng dẫn | Bật/tắt theo phiên; overlay click-through | Không cản trở thao tác |
| CapCut | **Detect + automation nếu phiên bản tương thích**; guide-only fallback | Không có API chính thức; báo rõ yêu cầu khi thiếu |
| Lead gen | **Dữ liệu công khai + nháp outreach**; không tự gửi | Tuân thủ điều khoản, tránh spam |

Nếu người dùng không đổi, các giá trị trên được dùng cho Phần 1.

> Nếu muốn đổi bất kỳ quyết định nào, ghi rõ trong mục “Nhật ký” và chờ duyệt trước khi làm.

---

## 14. Bảng trạng thái

| Phần | Tên | Trạng thái | Ngày xong | Ghi chú |
|---|---|---|---|---|
| 1 | Khung desktop + bong bóng | ✅ Xong | 24/11/2026 | Tauri 2 + React; orb/panel, kéo/snap, tray + hotkey, on-demand; đã test native |
| 2 | Sidecar lifecycle + chat | ✅ Xong | 24/11/2026 | Spawn/kill Python, token, stream chat, chọn model, đính kèm ảnh; test native với mock |
| 3 | SQLite hóa dữ liệu | ✅ Xong | 24/11/2026 | SQLite duy nhất, bỏ hẳn MySQL; adapter DB, backup/restore, media path mới |
| 4 | UI quản lý bài | ✅ Xong | 24/11/2026 | React/Bridge `/ui/`; danh sách, lọc, xem/sửa/xóa, thư viện/tải ảnh, gửi Meta; phần tạo ảnh cho bài viết vẫn giữ |
| 5 | Cài đặt/khóa API | ✅ Xong | 24/11/2026 | Settings/About; khóa DPAPI + env/registry; menu sidebar trái đẩy chat; phím tắt; giọng đọc trong Cài đặt; chế độ làm việc; providers.py |
| 6 | Tool Gateway/Policy/Audit | ✅ Xong | 25/11/2026 | Registry `read_file`/`list_dir`; policy workspace; hộp phê duyệt trong chat; audit SQLite; chặn vùng nhạy cảm + symlink; dữ liệu tệp có nhãn; test gateway HTTP + app đọc trong workspace |
| 7 | File tools + diff/undo | ✅ Xong | 25/11/2026 | `write_file`/`edit_file`/`move`/`delete`; diff trước khi ghi; backup + undo; xóa vào Thùng rác; atomic write; chặn traversal/symlink/junction; test gateway + HTTP |
| 8 | Gỡ tính năng ngoài mục tiêu | ✅ Xong | 25/11/2026 | Giữ tạo ảnh minh họa cho bài viết; gỡ Code/OBS/canvas/tạo video khỏi phạm vi; dọn docs |
| 9 | Bảo mật thiết bị | ✅ Xong | 25/11/2026 | Quét Defender/firewall/UAC/BitLocker/startup/task/service/port/cert/browser policy; báo cáo; sửa mục startup HKCU có phê duyệt/backup/undo; lỗi admin hướng dẫn |
| 10 | Desktop observe | ✅ Xong | 25/11/2026 | Liệt kê cửa sổ, cây UIA, tìm phần tử, screenshot che mật khẩu, OCR Windows cục bộ |
| 11 | Desktop act | ✅ Xong | 26/11/2026 | Click/gõ/phím/cuộn/window/verify, duyệt thao tác nguy hiểm, dừng khẩn cấp, audit |
| 12 | Hướng dẫn thiết bị | ✅ Xong | 26/11/2026 | Overlay trong suốt click-through, khoanh vùng/đánh số/mũi tên, panel bước, verify, dừng |
| 13 | Browser connector | ✅ Xong | 26/11/2026 | Snapshot/act/navigate/highlight/verify trên tab active, quyền + xác nhận theo site, long-poll extension |
| 14 | Ảnh/web + kéo-thả chat | ✅ Xong | 26/11/2026 | Drag/drop + paste ảnh, vision gửi ảnh, OCR ảnh, chụp vùng, web_extract, tối đa 4 ảnh |
| 15 | Skill v2 + tool packs | ✅ Xong | 27/11/2026 | 8 pack chuyên môn, allowlist, dry-run, import/export/version |
| 16 | Skill Runner cố định | ✅ Xong | 27/11/2026 | Workflow JSON, bước tool/model/confirm, verify, checkpoint, stop, rollback, panel tiến trình, audit |
| 17 | Nội dung fanpage | ✅ Xong | 27/11/2026 | Hồ sơ thương hiệu, dàn ý/nghiên cứu, lưu nháp từ chat, duyệt bài, ảnh người dùng, gửi Meta theo lịch sau duyệt, audit |
| 18 | Lead & kinh doanh | ✅ Xong | 27/11/2026 | Hồ sơ ICP, lead công khai chống trùng, chấm điểm, trạng thái, nháp outreach, theo dõi, xuất CSV, không tự gửi |
| 19 | Phân tích video | ✅ Xong | 27/11/2026 | video skill, FFmpeg probe/scene/frame/contact sheet, timeline/storyboard, transcript tùy chọn có đồng ý, upload video qua chat, không tạo video |
| 20 | CapCut | ✅ Xong | 27/11/2026 | Detect/version/project, checklist, gói timeline/EDL/JSON/storyboard, verify, guide-only; adapter auto chưa test vì máy chưa cài CapCut |
| 21 | Tool Registry/Router | ✅ Xong | 27/11/2026 | Registry theo miền, classifier confidence, gợi ý tool/fallback, benchmark khả dụng/độ trễ, log audit; không tự đổi model người dùng |
| 21A | Trình duyệt trong app & profile phiên | ❌ Đã gỡ bỏ | 28/11/2026 | Không khả thi bằng WebView2; thay bằng trình duyệt mặc định + extension; đã xóa code, UI, DB và dữ liệu profile/proxy |
| 22 | Kiểm thử end-to-end | ✅ Xong | 02/12/2026 | 15/15 kịch bản tool/gateway + 14/14 API Bridge + Edge thật (snapshot/click/verify/highlight/navigate/confirm); 0 key cloud; sửa `_CLICK_DATA` global và `confirmInPage`; CapCut thiếu → EDL fallback; OCR/vision cloud chưa gọi key thật |
| 23 | Đóng gói/cài đặt/cập nhật | ✅ Xong (môi trường hiện tại) | 02/12/2026 | Sidecar PyInstaller onedir + FFmpeg + skills; Tauri 0.2.0; installer NSIS per-user 55,7 MB (kèm WebView2 bootstrapper) cài/gỡ sạch trong thư mục tạm; updater/process plugins; backup/restore SQLite + cấu hình/khóa; latest.json ký dev key; chờ VM sạch + chứng chỉ Authenticode + host cập nhật thật |
| 24 | Bảo mật/hiệu năng/release | ✅ Xong (môi trường hiện tại) | 02/12/2026 | Red-team 4/4 (path/ADS/device/symlink, fence nonce, SSRF, approval/UIA password); sidecar idle 0,16% CPU, startup 1,03s; backup/restore đạt; release 0.2.1 + tag + GitHub Release; còn DNS rebinding, Authenticode, VM sạch |
| 25 | Miễn phí & tích hợp VPN2S | 🟨 Đang làm | 03/12/2026 | Bỏ license/key/tài khoản; app 0.4.13 miễn phí; LicenseGate/tab Bản quyền đã xóa; license-vvc đã xóa khỏi máy và GitHub; app có tab Mạng & VPN2S, nhận diện Karing/proxy, nút mở web; còn đưa installer vào kho VPN2S `/download` và xử lý loopback Windows |
| 26 | Office Excel & Word chuyên sâu | ⬜ Chưa làm | | COM automation với Excel/Word desktop; đọc/ghi/công thức/định dạng/bảng/biểu đồ/Word/PDF; skill công thức có recalc + kiểm chứng + rollback; fallback openpyxl/python-docx |
| 27 | Sản xuất video theo cảnh | ⬜ Chưa làm | | Menu Sản xuất video; nhân vật 1/2 + vật thể/cảnh vật; mỗi cảnh một prompt; chọn model/quality/ratio; provider key hoặc ComfyUI local; cache mỗi cảnh một lần; nối cảnh bằng first-frame/FFmpeg |
| 28 | SSH/VPS | ⬜ Chưa làm | | Menu SSH/VPS; profile host/user/password/key; DPAPI; xác thực host key; command console; model chạy lệnh SSH có phê duyệt; SFTP sau |
Chú thích: ⬜ chưa làm · 🟨 đang làm · ✅ xong · ⛔ đã bỏ/tạm dừng.

---

## 15. Nhật ký thay đổi kế hoạch

| Ngày | Thay đổi | Người duyệt |
|---|---|---|
| 24/11/2026 | Tạo kế hoạch v1.0 | chủ dự án |
| 24/11/2026 | Bỏ chat riêng trong extension; thêm Phần 12 — browser connector; dời Phần 12–22 thành 13–23 | chủ dự án |
| 24/11/2026 | Bổ sung trang Cài đặt đầy đủ, trang Giới thiệu/Onboarding và cập nhật phiên bản có chữ ký/rollback | chủ dự án |
| 24/11/2026 | Thêm gói kỹ năng chuyên môn; OBS/CapCut/lead gen; Skill Runner cố định; dời đóng gói/release thành Phần 27–28 | chủ dự án |
| 24/11/2026 | Bắt đầu Phần 1; chủ dự án đồng ý cài Rust + VS Build Tools | chủ dự án |
| 24/11/2026 | Hoàn thành Phần 1 — khung desktop Tauri + bong bóng, kéo/snap, tray/hotkey, on-demand | chủ dự án |
| 24/11/2026 | Hoàn thành Phần 2 — sidecar Python on-demand + chat streaming + chọn model + ảnh cơ bản | chủ dự án |
| 24/11/2026 | Hoàn thành Phần 3 — SQLite duy nhất, bỏ hẳn MySQL, backup/restore, media path mới | chủ dự án |
| 24/11/2026 | Hoàn thành Phần 4 — trang quản lý bài React qua Bridge, API bài/thư viện/media, extension mở UI mới | chủ dự án |
| 24/11/2026 | Hoàn thành Phần 5 — Cài đặt, Onboarding, About; khóa API DPAPI; sidecar nhận khóa; kiểm tra kết nối | chủ dự án |
| 24/11/2026 | Bổ sung menu ☰ trong chat và chế độ toàn màn hình cho cửa sổ desktop; giữ panel chat gọn 400×620 | chủ dự án |
| 24/11/2026 | Tinh gọn UI theo side panel cũ: menu ở header, chọn model ở đáy, bỏ nút trùng; Giới thiệu chỉ văn bản tính năng; bỏ tự mở onboarding | chủ dự án |
| 24/11/2026 | Menu dạng sidebar phải; đưa toàn màn hình ra header, chat mới vào menu; bỏ trang Giới thiệu; thêm chọn giọng đọc, tìm nhanh model/giọng; phím tắt tùy chỉnh; chế độ tự thao tác/hướng dẫn; đủ nhà cung cấp theo providers.py | chủ dự án |
| 24/11/2026 | Sidebar sang trái và đẩy chat; bỏ tên/logo header; menu chỉ còn chat mới/bài viết/cài đặt; giọng đọc vào Cài đặt; gộp model/+ /gửi vào ô chat; bỏ 2 ô địa chỉ cục bộ; nhận diện key từ registry; Xóa chỉ áp dụng khóa lưu trong app | chủ dự án |
| 24/11/2026 | Menu nằm trong popup, đẩy chat hẹp; bỏ nút × trong menu; thêm lịch sử phiên chat; ẩn popup không dừng model; chỉ ×/Esc dừng; nút tải lại khi lỗi; bỏ nền/shadow popup; bỏ hít mép; đổi icon ẩn | chủ dự án |
| 24/11/2026 | Kéo bong bóng bằng cử chỉ tùy biến (không phụ thuộc vùng nhỏ); xóa phiên chat bằng × khi rê chuột; bỏ shadow bong bóng | chủ dự án |
| 24/11/2026 | Ô model gọn bên phải; menu tự mở khi vào toàn màn hình; nút hỏi nhanh căn giữa; bỏ dòng gợi ý đính kèm; bỏ nền sau ô chat | chủ dự án |
| 24/11/2026 | Popup mặc định 760×760 bằng trang Cài đặt; model/+ /gửi cùng hàng ô nhập, dấu + ở đầu trái | chủ dự án |
| 25/11/2026 | Model thu còn 170px; nút hỏi nhanh rộng 560px; popup kéo giãn tự do; thêm sao chép câu trả lời và Sửa & gửi lại câu hỏi | chủ dự án |
| 25/11/2026 | Model tự ẩn khi cửa sổ hẹp; Cài đặt giữ nguyên vị trí popup; tách Sửa (inline) và Gửi lại (thêm lượt mới, giữ ngữ cảnh); hiện tên model dưới câu trả lời | chủ dự án |
| 25/11/2026 | Thêm hiệu ứng đang viết khi trả lời; đổi nút Sửa/Gửi lại thành icon bút chì và gửi lại | chủ dự án |
| 25/11/2026 | Hiển thị thời gian gửi của người dùng và thời gian model trả lời; lưu vào lịch sử phiên | chủ dự án |
| 25/11/2026 | Thời gian hiển thị kèm ngày/tháng; đổi 2 câu hỏi nhanh Facebook thành viết thơ và kể chuyện | chủ dự án |
| 25/11/2026 | Ẩn dòng --- thừa ở câu trả lời; thêm viền sáng chạy quanh ô nhập khi model đang trả lời | chủ dự án |
| 25/11/2026 | Hoàn thành Phần 6 — Tool Gateway, policy workspace, phê duyệt trong chat, audit SQLite, chặn vùng nhạy cảm | chủ dự án |
| 25/11/2026 | Ô nhập và ô sửa câu hỏi tự giãn, bỏ thanh cuộn trắng; thêm nút sao chép cạnh nút sửa câu hỏi | chủ dự án |
| 25/11/2026 | Hoàn thành Phần 7 — ghi/sửa/move/delete, diff + phê duyệt, backup/undo, Thùng rác, atomic write, chặn path nguy hiểm | chủ dự án |
| 25/11/2026 | Sửa ô nhập bị cao bất thường khi mở app lần đầu (đo lại chiều cao sau khi layout ổn định) | chủ dự án |
| 25/11/2026 | Hoàn thành Phần 8 — trang Code Monaco lazy-load, cây thư mục, tab, lưu/diff/tìm kiếm, lưu atomic + lịch sử hoàn tác | chủ dự án |
| 25/11/2026 | Tách Code thành cửa sổ riêng tối đa màn hình; thêm tạo tệp/thư mục và chia màn hình editor + preview trực tiếp | chủ dự án |
| 25/11/2026 | Gỡ hoàn toàn tính năng viết code khỏi app: trang Code, cửa sổ riêng, Monaco, preview, API `/code`; giữ công cụ tệp của trợ lý (Phần 7) | chủ dự án |
| 25/11/2026 | Cập nhật kế hoạch v2 — 7 mục tiêu chính; bỏ Code/OBS/tạo video/canvas; giữ tạo ảnh bài viết; thêm bảo mật thiết bị, thao tác + hướng dẫn desktop/browser, vision/web, skill packs, CapCut, lead gen | chủ dự án |
| 25/11/2026 | Hoàn thành Phần 8 — giữ tạo ảnh minh họa cho bài viết; gỡ Code/OBS/canvas/tạo video khỏi phạm vi; dọn docs | chủ dự án |
| 25/11/2026 | Hoàn thành Phần 9 — quét bảo mật Windows, báo cáo mức độ, sửa startup HKCU có phê duyệt/backup/undo; lỗi cần admin chỉ hướng dẫn | chủ dự án |
| 25/11/2026 | Hoàn thành Phần 10 — quan sát cửa sổ/UIA, tìm phần tử, screenshot che mật khẩu, OCR Windows cục bộ | chủ dự án |
| 25/11/2026 | Thêm nút sao chép cho khối code, thanh cuộn code gọn; tách hàng ô nhập để dấu + và chọn model xuống dưới | chủ dự án |
| 25/11/2026 | Toàn màn hình thành 3 cột menu – chat – workspace; cột workspace xem cây tệp và đóng/mở độc lập | chủ dự án |
| 25/11/2026 | Navbar chung; tab chat/tệp xếp cạnh nhau, kéo rộng; mở tệp từ workspace hoặc công cụ show_file của model | chủ dự án |
| 25/11/2026 | Tab tệp xem mọi định dạng: text/HTML, ảnh phóng to, video/audio, PDF, DOCX/XLSX/PPTX; .doc cũ dạng HTML/văn bản; nút mở bằng ứng dụng ngoài | chủ dự án |
| 25/11/2026 | Model mở tệp được cả khi phát thẻ DSML; cân bằng bong bóng chat; menu và cột workspace mặc định 232px, kéo đổi chiều rộng và lưu lại | chủ dự án |
| 26/11/2026 | Tab tệp co giãn theo tỉ lệ, có khe/viền rõ, không tràn ngang; bong bóng người dùng và trợ lý rộng bằng nhau | chủ dự án |
| 26/11/2026 | Tab tệp kiểu trình duyệt (chỉ tab chọn hiển thị); menu chỉ đóng bằng nút; thêm chế độ Xem trước/Mã gốc, sửa và lưu trực tiếp có backup; model sửa tệp tự làm mới tab | chủ dự án |
| 26/11/2026 | Nhiều tab chat; nút Tóm tắt ngữ cảnh mở phiên mới; padding trái/phải trang tệp rộng hơn, giữ góc dưới vuông | chủ dự án |
| 26/11/2026 | Navbar chung cả popup, menu đóng được trong Cài đặt; lịch sử trống hiện “Không có”; sửa xác nhận xóa nhật ký; thêm ID fanpage + khóa Meta vào nhóm Bài viết | chủ dự án |
| 26/11/2026 | Mở link trình duyệt từ toàn màn hình tự thu về popup nổi, không ẩn bong bóng; thêm xóa lịch sử thay đổi tệp; icon link/copy gọn | chủ dự án |
| 26/11/2026 | Mở tệp bằng ứng dụng mặc định từ toàn màn hình cũng thu về popup nổi, không tự ẩn; chỉ nút Ẩn mới ẩn | chủ dự án |
| 26/11/2026 | Hoàn thành Phần 11 — desktop click/type/key/scroll/window/verify; UIA trước, OCR dự phòng; chặn UAC/màn hình khóa/ô mật khẩu; duyệt thao tác nguy hiểm; dừng khẩn cấp; audit | chủ dự án |
| 26/11/2026 | Hoàn thành Phần 12 — overlay trong suốt click-through, panel bước, khoanh vùng/đánh số/mũi tên, guide_step/overlay/verify/clear, nút Dừng hướng dẫn | chủ dự án |
| 26/11/2026 | Sửa hành vi chat: nhận diện thẻ `<tool>`, buộc nói trước khi gọi công cụ, buộc quan sát màn hình trước thao tác, hiển thị lỗi công cụ và không hỏi lại khi tự xem được | chủ dự án |
| 26/11/2026 | Hoàn thành Phần 13 — browser connector long-poll, snapshot/act/navigate/highlight/verify tab active, quyền site + xác nhận thao tác nguy hiểm, panel connector thay chat extension | chủ dự án |
| 26/11/2026 | Hoàn thành Phần 14 — kéo-thả/dán ảnh vào chat, gửi model vision, OCR ảnh, chụp vùng màn hình, web_extract, ảnh hiển thị trong tin nhắn, tối đa 4 ảnh | chủ dự án |
| 26/11/2026 | Sửa kéo-thả: tắt drag-drop handler của Tauri để WebView2 nhận HTML5 drop; nhận cả link, ảnh kéo từ trình duyệt (image_url) và thả ở mọi vị trí trong app | chủ dự án |
| 26/11/2026 | Ảnh desktop_screenshot hiển thị trong tin nhắn và gửi model dạng image attachment; nút Tiếp tục khi chạm 20 lần công cụ; lỗi UIA COM được báo thân thiện | chủ dự án |
| 26/11/2026 | Đọc kỹ toàn bộ yêu cầu và đối chiếu trước khi kết luận; không mặc định mở ChatGPT — chỉ hành động khi người dùng yêu cầu rõ; không tự đoán/không chặn trước khả năng nhận ảnh — gửi ảnh cho model người dùng chọn và báo nguyên nhân từ nhà cung cấp nếu không nhận, yêu cầu chọn model khác; model tạo ảnh do người dùng chọn trong Cài đặt, không mặc định Gemini | chủ dự án |
| 26/11/2026 | Thêm `generate_image` để tạo ảnh ngay trong chat bằng nhà cung cấp tạo ảnh đã cấu hình (có phê duyệt chi phí, ảnh hiển thị trong chat); giữ ảnh của lượt người dùng gần nhất để câu hỏi “ảnh này” ở lượt sau vẫn dùng được; không bịa nội dung ảnh khi ảnh đã bị lược bỏ | chủ dự án |
| 27/11/2026 | App tự khởi động và giữ Bridge khi mở app; tự thử lại tải danh sách model (timeout 40s, 4 lần) và không đóng Bridge khi chuyển trang; thêm nút tải lại kết nối bên phải nút đóng, menu mở sẵn | chủ dự án |
| 27/11/2026 | Extension 0.5.1: service worker không còn bị Chrome tạm dừng mà không tự thức — thêm alarm keepalive; trạng thái poll rỗng cũng cập nhật `last_seen`; đã tải lại extension và xác nhận `connected:true` | chủ dự án |
| 27/11/2026 | Thêm **Thư viện ảnh** trong menu: liệt kê ảnh AI tạo/tải lên trong thư mục media, xem lớn, lọc, làm mới, xóa (xác nhận hai bước, ưu tiên Thùng rác); API `/library/delete` chỉ xóa trong thư mục media | chủ dự án |
| 27/11/2026 | Trang Khóa API có icon mắt ẩn/hiện model theo nhà cung cấp (giữ khóa, lưu lựa chọn); `/models` lọc provider đã ẩn, ô chọn model tự cập nhật | chủ dự án |
| 27/11/2026 | Model tạo ảnh: gợi ý model ảnh theo provider, cảnh báo model không có trong danh sách; Qianwen dùng DashScope async cho model Wan (vd. `wan2.7-image-pro`), Qwen-Image qua OpenAI-compatible; chuẩn hóa tên model và báo lỗi rõ | chủ dự án |
| 27/11/2026 | Icon mắt ẩn provider áp dụng cả ô chọn nhà cung cấp tạo ảnh: chỉ hiện provider đã có khóa và đang hiện; provider bị ẩn không dùng để tạo ảnh, báo rõ nếu đang chọn | chủ dự án |
| 27/11/2026 | Mở rộng tạo ảnh cho mọi provider OpenAI-compatible có khóa (OpenRouter, KiraAI, Together, xAI…), không còn cố định 3 nhà; model ảnh lấy theo danh sách thật từng provider | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 15 — Skill v2: manifest/version/allowlist/permissions, 8 pack (security, desktop-act, guide, browser, vision, content, lead-gen, capcut), chặn tool ngoài allowlist, dry-run chỉ-đọc, import/export, version/rollback trong Cài đặt → Skill | chủ dự án |
| 27/11/2026 | Nút Xem skill mở SKILL.md trong tab chat dạng nguồn, cho sửa và Lưu (tự archive bản cũ); bỏ các nút thừa, chỉ giữ Xem/Xóa; thêm skill bằng file `.md`; gõ `/` trong chat hiện gợi ý skill | chủ dự án |
| 27/11/2026 | Không đặt workspace = chế độ toàn máy: file tools vẫn bật, mọi đọc/ghi ngoài phải phê duyệt, chặn vùng nhạy cảm, backup/audit; cột WORKSPACE chỉ hiện nút **+ Thư mục**, chưa chọn thì báo “Chưa có thư mục được chọn” | chủ dự án |
| 27/11/2026 | Tăng khả năng desktop: chờ phần tử/cửa sổ/chữ (`desktop_wait`), kéo-thả (`desktop_drag`), tìm UIA sâu hơn + scoring + retry; xem trước CSV/TSV/XLSX/XLSM/XLS/ODS dạng bảng, Markdown render, giữ an toàn không sửa HTML sinh ra | chủ dự án |
| 27/11/2026 | Nâng chế độ Mã gốc: số dòng, nhận diện ngôn ngữ, tô màu cú pháp, Tab/Enter thụt lề, phát hiện ngoặc/chuỗi/JSON, làm đẹp + hoàn tác; tự làm mới cây WORKSPACE và tab tệp khi model thêm/sửa tệp | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 16 — Skill Runner: workflow JSON trong SKILL.md; bước tool/model/confirm/verify; chỉ cho tool thuộc bước hiện tại; `skill_step_done`/`skill_step_skip`; kiểm chứng tự động; checkpoint thay đổi tệp; dừng khẩn cấp; rollback; panel tiến trình từng bước; audit; 8 pack có workflow cố định | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 17 — Nội dung fanpage: hồ sơ thương hiệu (DB + UI), dàn ý/nghiên cứu, nhập bài, công cụ `save_fanpage_posts`, duyệt/từ chối trước khi gửi Meta, ảnh do người dùng chọn/tải, gửi Meta theo lịch sau duyệt, audit; content skill workflow 5 bước có lưu nháp | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 18 — Lead & kinh doanh: hồ sơ ICP, Quản lý lead (SQLite), nhập lead từ chat bằng `save_leads`, chống trùng theo tên miền, chấm điểm/lý do, trạng thái thủ công, nháp outreach bằng `update_lead`, nhắc theo dõi, xuất CSV, audit; không có chức năng tự gửi | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 19 — Phân tích video: skill `/video`, `video_probe` (FFmpeg), `video_scenes`, `video_frame_extract` + contact sheet, `video_transcribe` tùy chọn có consent, `video_plan` timeline JSON/storyboard, upload video qua chat vào media, mở timeline để xem; không tạo/cắt video | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 20 — CapCut: phát hiện cài đặt/phiên bản/cửa sổ/thư mục dự án, checklist yêu cầu, kiểm chứng cửa sổ; xuất gói timeline EDL/JSON/CSV/storyboard từ video; fallback rõ khi thiếu/chưa kiểm thử; không hứa automation/export, không lách DRM. Máy hiện chưa cài CapCut nên chưa test adapter tự động | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 21 — Tool Registry & Router: phân loại miền + confidence, metadata tool theo miền, fallback (UIA→screenshot/OCR, browser→snapshot, video/CapCut→timeline/guide…), benchmark khả dụng/độ trễ thật, log audit; Settings → Định tuyến; giữ nguyên model người dùng chọn, chỉ gợi ý khi thiếu năng lực | chủ dự án |
| 27/11/2026 | Hoàn thành Phần 21A — Trình duyệt trong app: cửa sổ WebView2 toàn màn hình, thanh tab + nhiều tab ẩn danh, thanh địa chỉ/tìm kiếm, overlay đang tải và trang lỗi WebView2, proxy cho tab ẩn danh, profile Chrome/Facebook/TikTok/Shopee + favicon, proxy/session/password riêng, sửa/xóa/reset; Quản lý bài viết & lead mở trong app; model dùng desktop tool với phiên profile | chủ dự án |
| 28/11/2026 | Chỉnh Phần 21A theo giao diện trình duyệt: menu bắt đầu mở cửa sổ thường (logo, lời chào, giới thiệu, ô tìm kiếm ẩn danh, proxy, profile) không có chrome; mở profile/trang mới phóng to + thanh tab/địa chỉ; mỗi profile một tab, nút `+` quay lại menu profile, reload luôn ở đầu thanh địa chỉ; tab con dùng toạ độ vật lý đúng DPI, ẩn/hiện theo tab, nền tối trước khi tải, tự dò trang lỗi WebView2 | chủ dự án |
| 28/11/2026 | Bổ sung proxy/SSL/profile: kiểm tra proxy (TCP + HTTP + IP ra ngoài), cầu nối proxy nội bộ cho proxy http có user/mật khẩu, dừng ngay khi proxy lỗi (không fallback IP gốc), công tắc bật/tắt proxy mặc định tắt và chỉ hiện khi nhập proxy (bên phải nút Kiểm tra), lưu proxy tắt không xóa địa chỉ; thêm profile mặc định YouTube/Excel/Word (seed không trùng); nút ⋮ mở sửa/xóa trên thẻ profile; chỉ báo SSL (ổ khoá HTTPS, cảnh báo HTTP, phát hiện ERR_CERT_* và cảnh báo đỏ) | chủ dự án |
| 28/11/2026 | Sửa proxy theo phản hồi người dùng: tự nhận diện proxy **SOCKS5** (nhiều nhà cung cấp ghi `http://` nhưng cổng là SOCKS5), hỗ trợ SOCKS5 có user/mật khẩu qua cầu nối nội bộ; kiểm tra thêm 2 kết nối đồng thời và **trang đích thật** trước khi mở tab; báo rõ khi proxy giới hạn kết nối hoặc không tải được trang đích thay vì mở tab lỗi; giảm request nền của WebView2 | chủ dự án |
| 28/11/2026 | Thông báo trong trình duyệt chuyển thành **toast nổi một lớp** ở góc trên phải (không đẩy tab/nội dung xuống, không đổi vùng WebView2); bấm **Duyệt web** trong menu chat lần nào cũng đưa cửa sổ lên trước và mở **menu chọn profile**, kể cả khi đang mở tab | chủ dự án |
| 28/11/2026 | Model biết ngữ cảnh trình duyệt trong app: BrowserApp gửi tab/profile/URL/HTTPS cho Bridge (heartbeat 15s, hết hạn 45s), chat tự chèn vào ngữ cảnh nên không cần chụp toàn màn hình để biết người dùng ở trang nào; thêm quy tắc xác định vị trí + yêu cầu trước khi làm, không tự quét/mở thư mục hay chụp màn hình để lấy ngữ cảnh | chủ dự án |
| 28/11/2026 | Gỡ bỏ hoàn toàn Phần 21A (trình duyệt trong app): xóa menu Duyệt web, BrowserApp, con WebView2, Bridge profile/proxy/in-app, bảng `vvc_browser_profiles` và dữ liệu profile; Quản lý bài viết/khách hàng tiềm năng mở bằng trình duyệt mặc định; model thao tác web qua extension | chủ dự án |
| 29/11/2026 | (Ghi bổ sung) Thêm khối **Thinking** thu gọn: mở/đóng, đếm thời gian đang suy nghĩ, thời gian khi xong; thêm **mã lượt** cho câu hỏi/trả lời (Câu N · #id); rút gọn nút Tiếp tục khi lỗi mạng | chủ dự án |
| 29/11/2026 | (Ghi bổ sung) Sửa lỗi hiển thị: tràn chữ trong ô, thông báo Cài đặt đè thẻ, chat/Cài đặt co giãn đúng khi đóng-mở menu, thêm viền popup; mặc định phím tắt **Shift+V** | chủ dự án |
| 29/11/2026 | (Ghi bổ sung) Sửa hành vi chat: không cho mở hội thoại mới khi model đang chạy (báo rõ), nút + chọn tệp không thu hồi cửa sổ, chỉ báo phiên đang chạy trong lịch sử | chủ dự án |
| 29/11/2026 | (Ghi bổ sung) Làm mới giao diện: bỏ câu hỏi nhanh, màn chat trống hiện logo + tên app + lời chào; logo mới; bong bóng vàng đồng; bỏ nền mờ; tông xanh dương–trắng, viền xanh, tin nhắn model không nền/viền; nền toàn màn hình trắng; đồng bộ tông bài viết/lead; icon taskbar dùng logo mới bo góc | chủ dự án |
| 29/11/2026 | (Ghi bổ sung) Toàn màn hình thành cửa sổ Windows thường (taskbar/Alt-Tab, không tự thu về bong bóng); Cài đặt chia 3 cột, mô tả dưới tiêu đề, nhóm Chạy nền/phím tắt/chế độ làm việc, hộp đổi phím tắt gọn; đường dẫn dữ liệu tự nhận diện | chủ dự án |
| 30/11/2026 | (Ghi bổ sung) Sửa kết nối Extension/browser connector: extension 0.5.3 báo trạng thái/phiên bản/tab; hủy lệnh cũ, chỉ báo mất kết nối khi `connected=false`, model tự kiểm tra lại một lần; bổ sung quy tắc chụp cửa sổ khi yêu cầu mơ hồ, ưu tiên tọa độ tương đối chính xác | chủ dự án |
| 30/11/2026 | (Ghi bổ sung) Canh ngữ cảnh theo context window thật: thêm `context_budget.py`, nhận diện cửa sổ ngữ cảnh cloud/local (ước lượng theo RAM), tự nén/tóm tắt ngữ cảnh cũ, giữ yêu cầu mới nhất, retry khi tràn; vòng tròn ngữ cảnh cạnh nút Tóm tắt, hover hiện token dùng/khả dụng/số mục đã nén | chủ dự án |
| 30/11/2026 | (Ghi bổ sung) Mã gốc kiểu VS Code: endpoint `/lint` + `code_lint.py` (Python AST, JSON, Node check, HTML parser, ngoặc/chuỗi); editor dùng `@babel/parser`, `parse5`, `vscode-*-languageservice`; đánh dấu hàng lỗi/chấm đỏ, gợi ý model sửa; sửa chấm đỏ đè số dòng | chủ dự án |
| 30/11/2026 | (Ghi bổ sung) Layout tab/toàn màn hình kiểu Hermes: tab kéo giãn/ẩn theo hướng kéo, giới hạn rộng menu/tab, sửa lỗi dính chuột/hở vách/bo góc tab tệp; cho cuộn xem câu trả lời cũ khi model đang trả lời | chủ dự án |
| 30/11/2026 | (Ghi bổ sung) Sửa khung xem ảnh tạo bị tràn ở popup; đổi tên ảnh tạo thành `vvc_YYYYMMDD-HHMMSS` | chủ dự án |
| 30/11/2026 | (Ghi bổ sung) Tinh chỉnh popup/Cài đặt/thông báo: popup mặc định 450px; sửa viền navbar/header, bỏ nền/thanh cuộn, giảm padding, tab chỉ gạch chân; ô giọng đọc gọn + popup tìm nhanh; thông báo có nút ×, bỏ nền/viền, màu xác nhận dễ đọc; Tiếp tục tự ẩn sau khi bấm, không lặp thông báo lỗi | chủ dự án |
| 01/12/2026 | Nâng tab tệp: nhận diện ngôn ngữ theo đuôi hoặc nội dung, hiển thị nhãn **“nhận diện”** khi tệp thiếu/không rõ đuôi; lint bằng parser VS Code (TS/JS/JSX, CSS/SCSS/LESS, HTML/parse5), JSON/JSONC, Python AST, XML, TOML; **chấm đỏ theo hàng lỗi**, rê chuột hiện chi tiết, nhấp hàng mở popup gợi ý sửa cho lỗi cơ học (Ctrl+., F8); `/lint` trả thêm `language`, `detectedBy`, `lintable` | chủ dự án |
| 01/12/2026 | **Gỡ bỏ toàn bộ kiểm tra lỗi/gợi ý sửa/dấu đỏ khỏi tab tệp** theo yêu cầu: app chỉ mở/xem/sửa/lưu tệp, giữ nhận diện ngôn ngữ để tô màu và làm đẹp; bỏ `/lint`, nút “Nhờ model sửa”, phím Ctrl+./F8; việc bắt lỗi/sửa mã do model xử lý qua chat | chủ dự án |
| 01/12/2026 | Thu gọn tab tệp: bỏ nhãn ngôn ngữ; gộp nút **mở/đóng mã**, vị trí con trỏ, **Làm đẹp/Hoàn tác/Lưu** cùng cụm icon mở/sao chép trên **một hàng header**; dùng **icon nhỏ** và **một nút mở/đóng** thay cặp mắt/mã; bỏ nút **×** trong header (đóng tab bằng × trên thanh tab) | chủ dự án |
| 01/12/2026 | Sửa tab tệp CSV/TSV: giữ thêm **nội dung gốc** để tab **Mã gốc** hiện đúng CSV/TSV và cho **Lưu**; nút Lưu hiện cả ở Xem trước (bật khi có thay đổi); hỗ trợ đọc UTF-8/UTF-16/CP1258/CP1252 | chủ dự án |
| 01/12/2026 | Tab tệp **tự nhận nội dung mới** khi tệp thay đổi: thêm `fullPath` + lệnh `file_stamp`, kiểm tra nhẹ 1,5 giây khi có tab mở; tự nạp lại nếu không có thay đổi chưa lưu, nếu đang sửa dở thì hiện thông báo **Tải bản mới**; sửa khớp đường dẫn tuyệt đối cho sự kiện model sửa tệp; media dùng URL có cache-buster | chủ dự án |
| 01/12/2026 | Nâng đọc câu trả lời: lược markdown/ký hiệu/bảng/emoji/URL/khối mã, giữ dấu câu cần thiết; chia đoạn–dòng thành từng khúc có khoảng nghỉ 180/320 ms, đọc tuần tự, hủy đúng khi dừng/đổi tin; giữ chọn giọng đọc | chủ dự án |
| 01/12/2026 | Bổ sung quản lý giọng đọc: popup chọn giọng có **Tải lại** và **Mở cài đặt giọng Windows**; hướng dẫn cài thêm giọng trong Windows (Thời gian & ngôn ngữ → Giọng nói); tự ưu tiên giọng tiếng Việt nếu chưa chọn | chủ dự án |
| 01/12/2026 | Tích hợp **Azure Speech theo key**: thêm `AZURE_SPEECH_KEY` (DPAPI) và region trong Cài đặt; `/tts/voices` chỉ trả giọng `vi-VN` đã đọc thử thành công; `/tts/speak` trả audio; ô chọn giọng gộp Azure + Windows; thiếu key/lỗi thì fallback giọng trên máy; đọc Azure có dừng/abort | chủ dự án |
| 01/12/2026 | Mở rộng TTS từ key model: dò model TTS từ các provider OpenAI-compatible đang có key (OpenAI/Groq/KiraAI/OpenRouter…), đọc thử từng model/giọng và chỉ hiện tổ hợp thành công; trả đúng content-type audio; thiếu key/model thì giữ giọng Windows | chủ dự án |
| 01/12/2026 | Sửa giao diện: tooltip dấu **?** và popup chọn giọng bám viewport, tự lật/giới hạn khi gần viền; TTS từ key **bỏ qua provider đang ẩn** bằng nút hiển thị và xóa cache kiểm tra khi bật/tắt hiển thị | chủ dự án |
| 01/12/2026 | Tinh chỉnh dò TTS: chỉ gọi provider **đang hiện** và có endpoint TTS tương thích; hiển thị rõ lỗi 402/hết số dư của provider | chủ dự án |
| 01/12/2026 | **Bỏ danh sách provider cố định**: dò mọi provider đang hiện có model TTS; thêm adapter **Qianwen native** cho `qwen3-tts-flash` (đã đọc thử 7 giọng Cherry/Serena/Ethan/Dylan/Jada/Sunny/Nofish); OpenRouter chỉ có `gpt-audio` (audio chat, không phải TTS), KiraAI báo hết số dư | chủ dự án |
| 01/12/2026 | Bỏ hàng **“TTS từ key”** khỏi Cài đặt; việc kiểm tra/tải giọng thực hiện bằng nút **Tải lại** trong ô chọn giọng; region Azure dùng mặc định `southeastasia` hoặc giá trị đã lưu | chủ dự án |
| 01/12/2026 | Không tự gọi provider khi mở ô chọn giọng — chỉ dò khi bấm **Tải lại**, lưu cache trong phiên; giọng Qianwen/OpenAI… ghi **“đa ngữ”** thay vì `vi` vì chất lượng tiếng Việt không bản ngữ | chủ dự án |
| 01/12/2026 | Hướng dẫn: thêm `guide_wait_click` — tự phát hiện người dùng bấm đúng vùng khoanh để model chuyển bước (chỉ theo dõi khi overlay hiện); skill guide lên 1.1.0. Đọc tin nhắn: chấm xanh nhấp nháy ở icon loa khi đang đọc | chủ dự án |
| 02/12/2026 | **Phần 22 E2E**: 15/15 kịch bản tool/gateway đạt trong 30,56s (bảo mật, desktop, guide, browser protocol, ảnh/OCR/web, skill, bài fanpage, lead, video/CapCut, ranh giới quyền + audit 12 miền); 14/14 API Bridge đạt, khởi động ~1,2s; Edge thật + extension thật đạt snapshot/click/verify/highlight/navigate và xác nhận/hủy thao tác nguy hiểm trên trang localhost trong 9,08s; không gọi key cloud, dữ liệu test trong thư mục tạm | chủ dự án |
| 02/12/2026 | Sửa lỗi phát hiện khi E2E: các hàm ghi `_CLICK_DATA` trong `guide_tools.py` thiếu `global` nên click không bao giờ được đọc/không được xóa đúng; bổ sung `confirmInPage` còn thiếu trong `connector.js` (native confirm trước hành động nguy hiểm), extension lên 0.5.4. Cài `imageio-ffmpeg` (đã khai báo trong requirements) để test video | chủ dự án |
| 02/12/2026 | **Phần 23 đóng gói**: PyInstaller onedir sidecar (~258 MB, gồm skills + FFmpeg), smoke 11 skill/UI 200; Tauri 0.2.0 đóng resource bridge/ffmpeg/ui/extension/docs; NSIS per-user 55,7 MB (`TroLyVvc-Setup-0.2.0.exe`) cài/gỡ sạch trong thư mục tạm; sidecar từ bản cài chạy `/ready`: frozen, 11 skill, 56 tool, FFmpeg, UIA/mss/Pillow/tkinter; SQLite backup/restore rollback đạt | chủ dự án |
| 02/12/2026 | **Updater/rollback**: thêm `tauri-plugin-updater` + process, tab **Cài đặt → Cập nhật**, backup SQLite + `settings.json`/`secrets.dat` trước khi cài, khôi phục bản sao lưu; `latest.json` + `.nsis.zip.sig` ký bằng khóa dev. Tauri NSIS tải từ GitHub bị chặn nên dùng NSIS 3.13 chính thức từ SourceForge + script `packaging/nsis`; script Inno có sẵn nhưng chưa build vì thiếu `iscc`. Chờ VM sạch, chứng chỉ Authenticode và host cập nhật thật | chủ dự án |
| 02/12/2026 | **Bổ sung Phần 25 — License & bán hàng tự động** theo yêu cầu: tách project license riêng PHP 8.4 + MySQL trên cùng VPS, domain `app.linksub24h.com`, SePay webhook/prefix `VVC`, admin, trial 30 ngày, gói tháng/quý/năm, license ký số, app + landing; **không sửa/không dùng chung DB với VPN2S**, chỉ chung landing | chủ dự án |
| 02/12/2026 | Khởi tạo Git và đẩy mã nguồn 0.2.0 lên private repo `Vivancang592/tro-ly-vvc` (155 tệp; loại build artifacts, installer, target, node_modules, khóa và dữ liệu cục bộ; giữ WebView2 bootstrapper để build reproducible) | chủ dự án |
| 02/12/2026 | Tạo tag `v0.2.0` và GitHub Release private kèm `TroLyVvc-Setup-0.2.0.exe` (55.710.479 byte) bằng GitHub CLI; release không draft/prerelease | chủ dự án |
| 02/12/2026 | **Phần 24 hardening**: chặn ADS/device path/tên thiết bị Windows, symlink/junction trước resolve; fence dữ liệu tệp/web/quét có nonce; SSRF 11/11 URL nội bộ bị chặn; UIA mật khẩu bị chặn; không shell injection; backup/restore đạt | chủ dự án |
| 02/12/2026 | **Hiệu năng/release**: sidecar đóng gói startup 1,03s, rảnh ~0,16% CPU một lõi, RSS 76 MB; build installer 0.2.1 (55,7 MB) cài/gỡ/ready đạt; tạo `RELEASE_NOTES.md`, tag `v0.2.1`, GitHub Release private kèm installer + extension; giữ tag/release 0.2.0 | chủ dự án |
| 02/12/2026 | **Phần 25 MVP local**: tạo project riêng `D:\MA NGUON\license-vvc` PHP 8.2+/MySQL (schema, API trial/checkout/activate/refresh, SePay webhook mẫu, admin, token Ed25519); test trial/checkout/webhook/idempotency/admin; app 0.3.0 thêm tab Bản quyền + `license_client.py`, gate tool Pro khi `VVC_LICENSE_ENFORCE=1`; build installer 0.3.0 cài/gỡ/ready/license endpoint đạt | chủ dự án |
| 02/12/2026 | **Landing Part 25 (local)**: thêm `tro-ly-vvc.html`, nav/section teaser, bảng giá riêng, sitemap; không đổi bảng giá/link VPN. Chưa push landing vì sẽ deploy Cloudflare; chờ VPS/domain và rà soát | chủ dự án |
| 02/12/2026 | Đẩy project license riêng lên private repo `Vivancang592/license-vvc` (main); tạo tag/release `v0.3.0` cho license-vvc (source) và app `Vivancang592/tro-ly-vvc` kèm installer 0.3.0 (56.414.361 byte), extension 0.3.0 và release notes. Landing vẫn commit local, chưa push | chủ dự án |
| 02/12/2026 | **Pháp lý & tài khoản**: thêm `LICENSE` proprietary, `EULA.md`, `THIRD_PARTY_NOTICES.md` (ghi rõ FFmpeg GPLv3); installer/app chặn bằng EULA lần đầu; license service tách user/admin, bắt buộc đồng ý terms/privacy/refund, trang pháp lý đầy đủ; build app 0.3.1; tag/release private v0.3.1 cho cả app và license-vvc; landing đã push | chủ dự án |
| 02/12/2026 | **0.3.2**: thay FFmpeg GPL bằng **FFmpeg LGPLv3** (BtbN, không libx264/x265) + script tải/kiểm tra; đổi chủ sở hữu **Vi Văn Cáng**; trial **30 ngày**; giá **49k/129k/399k**; cập nhật landing/app/license-vvc; tạo `license-vvc/ROADMAP.md`; tag/release private v0.3.2 cho cả hai repo; installer 0.3.2 cài/gỡ/ready đạt | chủ dự án |
| 02/12/2026 | **0.3.3 — key theo email**: app bắt buộc key sau EULA; web có mục **Key cho app** tạo một key 30 ngày/email; nâng Pro gia hạn đúng key; key gắn thiết bị đầu tiên; sửa webhook Apache Authorization; build/test installer 0.3.3, key flow và gate đạt | chủ dự án |
| 02/12/2026 | **0.4.0 — free + VPN2S**: bỏ LicenseGate/tab Bản quyền; app dùng ngay không key; thêm tab Mạng & VPN (IP/ISP, DNS, adapter VPN, Wi-Fi, WebRTC, ping VPN2S, hướng dẫn, UTM); EULA 1.1; build/test installer 0.4.0 đạt | chủ dự án |
| 03/12/2026 | **0.4.13 — chốt trạng thái**: app miễn phí, không key/tài khoản/license; bỏ LicenseGate; license-vvc đã xóa; shortcut `Tro Ly Vvc`, mở chat trực tiếp, single-instance, EULA 1.1 văn bản thuần; tab Mạng & VPN2S nhận diện Karing/proxy, nút web mở bằng rundll32; schema SQLite đã đóng gói; lỗi loopback Windows cần reboot/reset Winsock | chủ dự án |
| 03/12/2026 | **Bổ sung Phần 26 — Office Excel & Word chuyên sâu**: ưu tiên COM automation với Office desktop; bộ tool Excel/Word, skill công thức có recalc/kiểm chứng/rollback; fallback openpyxl/python-docx; an toàn macro/external link; chưa triển khai | chủ dự án |
| 03/12/2026 | **Bổ sung Phần 27 — Sản xuất video theo cảnh**: menu Sản xuất video; tham chiếu nhân vật 1/2 + vật thể/cảnh vật; mỗi cảnh một prompt; chọn model/quality/ratio; model từ key đang mở hoặc ComfyUI local; cache/idempotency mỗi cảnh một lần; nối cảnh bằng first-frame/FFmpeg; chưa triển khai | chủ dự án |
| 03/12/2026 | **Bổ sung Phần 28 — SSH/VPS**: nút menu mở trang SSH; profile host/port/user/password hoặc private key; DPAPI; xác thực fingerprint host key; command console; model chỉ chạy lệnh SSH sau phê duyệt; SFTP để sau; chưa triển khai | chủ dự án |

> Ghi chú: Các dòng ngày 29–30/11/2026 được ghi bổ sung ngày 01/12/2026 từ mã nguồn và phiên làm việc, theo yêu cầu của chủ dự án; các thay đổi này chưa được ghi nhật ký tại thời điểm phát sinh.

---

## 16. Bắt đầu

Phần đang làm: **Phần 25 — Miễn phí & tích hợp VPN2S (app 0.4.13 đã xong phần app; còn đưa app vào kho VPN2S và xử lý lỗi loopback trên máy người dùng)**. **Phần 26 — Office Excel & Word, Phần 27 — Sản xuất video theo cảnh và Phần 28 — SSH/VPS đã được bổ sung, chưa triển khai; chỉ bắt đầu khi người dùng yêu cầu “làm tiếp Phần 26/27/28”.**

Chỉ build/installer khi người dùng yêu cầu rõ; không gọi API key thật khi test. Tiếp tục bằng việc đưa `TroLyVvc-Setup-0.4.13.exe` vào kho VPN2S và kiểm tra Bridge sau reboot. Phần 26/27/28 chỉ bắt đầu khi có yêu cầu riêng.
