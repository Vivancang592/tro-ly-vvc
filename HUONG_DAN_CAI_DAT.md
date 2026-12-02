# Hướng dẫn cài đặt Trợ Lý Vvc

> **Bản đóng gói 0.4.14 (khuyên dùng):** chạy `TroLyVvc-Setup-0.4.14.exe`, không cần Python/XAMPP/PHP.
> App tự chạy Bridge cục bộ, dữ liệu nằm trong `%LOCALAPPDATA%\TroLyVvc`.
> Extension lấy từ `TroLyVvc-extension-0.4.14.zip` (hoặc thư mục `payload/extension` trong bộ cài) và cài bằng
> **Load unpacked**; phiên bản extension hiện tại là **0.5.4**.
> Các mục 1–2 dưới đây chỉ dành cho người chạy từ mã nguồn.

Trợ Lý Vvc gồm hai phần:

| Thành phần | Vai trò |
|---|---|
| App desktop (Tauri + sidecar Python) | Cửa sổ chat/bong bóng, tự chạy Bridge đóng gói; giữ khóa API bằng DPAPI, gọi model, tra cứu web, lưu bài, tạo ảnh. Bridge chỉ nghe ở `127.0.0.1`. |
| `ai-assistant-extension/` | Tiện ích Chrome/Edge kết nối tab đang mở với app desktop. |

Phiên bản extension: **0.5.4**. Cần Chrome hoặc Microsoft Edge bản **116 trở lên** (hoặc trình duyệt nhân Chromium có hỗ trợ Side Panel).

---

## 0. Cài bản đóng gói (Windows)

1. Chạy `TroLyVvc-Setup-0.4.14.exe`. Bộ cài dùng quyền người dùng hiện tại, không cần quyền admin.
2. Mở **Trợ Lý Vvc** từ Start Menu hoặc desktop.
3. App tự khởi động sidecar đóng gói (không cần Python). Lần đầu mở **☰ → Cài đặt → Khóa API** để nhập khóa.
4. Cài extension:
   - giải nén `TroLyVvc-extension-0.4.14.zip`;
   - mở `edge://extensions` hoặc `chrome://extensions`, bật **Developer mode**;
   - **Load unpacked** → chọn thư mục vừa giải nén (thư mục có `manifest.json`);
   - ghim extension và bấm **Reload** sau mỗi lần cập nhật.
5. Cập nhật: **Cài đặt → Cập nhật → Kiểm tra cập nhật**. Trước khi cài, app dừng Bridge và sao lưu SQLite + cấu hình + khóa đã mã hóa vào `%LOCALAPPDATA%\TroLyVvc\backups`.
6. Gỡ: **Windows Settings → Apps → Trợ Lý Vvc → Uninstall** (hoặc `uninstall.exe` trong thư mục cài). Bộ gỡ giữ dữ liệu người dùng; chọn xóa dữ liệu khi được hỏi nếu muốn gỡ sạch hoàn toàn.

> Bản cài hiện chưa có chứng chỉ ký mã nhị phân Windows (Authenticode), nên SmartScreen có thể hỏi lần đầu.
> Gói cập nhật `latest.json` dùng chữ ký minisign của Tauri; khóa riêng tư không nằm trong repo.
> Nếu CapCut chưa cài, app vẫn phân tích video bằng FFmpeg đóng gói và xuất timeline/EDL để tự dựng.

---

## 1. Chuẩn bị (chỉ khi chạy từ mã nguồn)

- Windows 10/11 (macOS/Linux cũng chạy được, chỉ khác cách đặt biến môi trường).
- **Python 3.10 trở lên**, nhớ chọn *Add Python to PATH* khi cài.
- Một khóa API của nhà cung cấp model đám mây (OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, KiraAI, Qianwen, Mistral, DeepSeek, xAI hoặc Together AI). Chỉ cần **một** khóa là dùng được.
- *Tùy chọn:* Ollama hoặc LM Studio nếu muốn dùng model chạy trên máy làm dự phòng.

> Khi chạy Bridge độc lập, khóa đọc từ **biến môi trường của hệ điều hành**. Khi dùng app desktop, có thể nhập khóa trong **Cài đặt → Khóa API**; app mã hóa bằng Windows DPAPI. Khóa không bao giờ được gửi về extension.

---

## 2. Cài Bridge (chỉ khi chạy từ mã nguồn)

### 2.1. Cài thư viện

Mở Terminal (PowerShell hoặc Command Prompt), đi tới thư mục Bridge rồi cài thư viện:

```powershell
cd "D:\MA NGUON\tro-ly-vvc\ai-assistant-bridge"
python -m pip install -r requirements.txt
```

Nếu máy có nhiều bản Python, dùng `py -3.12 -m pip install -r requirements.txt` (thay `3.12` bằng bản bạn dùng).

### 2.2. Đặt khóa API

> Nếu dùng **app desktop**: mở menu **☰ → Cài đặt → Khóa API** để nhập khóa. Khóa được mã hóa bằng Windows DPAPI, không cần đặt biến môi trường. Các bước dưới đây dành cho Bridge chạy độc lập / extension.

Chọn **một** trong các cách sau.

**Cách khuyên dùng (khóa không nằm trong lịch sử lệnh):**

1. Bấm Start, gõ `biến môi trường`, mở **Edit environment variables for your account**.
2. Ở khung **User variables**, bấm **New…**.
3. Nhập tên biến và khóa, ví dụ tên `OPENAI_API_KEY`, giá trị là khóa của bạn.
4. Bấm **OK**, sau đó **đóng hẳn** cửa sổ Terminal/VS Code và mở lại.

**Cách dùng lệnh (chỉ cho phiên Terminal hiện tại):**

```powershell
$env:OPENAI_API_KEY = "dán-khóa-vào-đây"
python server.py
```

Tên biến của từng nhà cung cấp:

| Nhà cung cấp | Biến |
|---|---|
| OpenAI | `OPENAI_API_KEY` |
| Anthropic | `ANTHROPIC_API_KEY` |
| Google Gemini | `GEMINI_API_KEY` |
| Qianwen (chat và tạo ảnh Qwen-Image) | `QIANWEN_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` |
| Groq | `GROQ_API_KEY` |
| KiraAI | `KIRA_API_KEY` |
| Mistral AI | `MISTRAL_API_KEY` |
| DeepSeek | `DEEPSEEK_API_KEY` |
| xAI | `XAI_API_KEY` |
| Together AI | `TOGETHER_API_KEY` |
| Ollama (chạy máy) | không cần khóa, mặc định `http://127.0.0.1:11434` |
| LM Studio (chạy máy) | `LMSTUDIO_URL`, ví dụ `http://127.0.0.1:1234/v1` |

Các biến khác (cổng Bridge, tra cứu web, SQLite, tạo ảnh, Meta) xem trong [`ai-assistant-bridge/ENV.md`](ai-assistant-bridge/ENV.md).

### 2.3. Chạy Bridge

```powershell
cd "D:\MA NGUON\tro-ly-vvc\ai-assistant-bridge"
python server.py
```

Cửa sổ Terminal phải **để mở** trong lúc dùng trợ lý. Khi chạy, Bridge in ra:

- địa chỉ `http://127.0.0.1:8787`;
- danh sách biến môi trường kèm dấu `✓ đã đặt` / `✗ chưa đặt` (chỉ hiện tên, không hiện khóa);
- nhà cung cấp đang bật, nguồn tra cứu web, cấu hình tạo ảnh và Meta.

Kiểm tra nhanh bằng trình duyệt:

- `http://127.0.0.1:8787/health` → phải thấy `"ok": true`.
- `http://127.0.0.1:8787/models` → danh sách model.

Nếu Terminal báo `Address already in use`, đổi cổng bằng biến `BRIDGE_PORT` (xem mục 8).

---

## 3. Cài extension (bản đóng gói hoặc mã nguồn)

1. Mở Chrome/Edge, vào `chrome://extensions` (Edge: `edge://extensions`).
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén).
4. Chọn thư mục **`ai-assistant-extension`** (thư mục có file `manifest.json`), không chọn thư mục cha.
5. Ghim tiện ích lên thanh công cụ (biểu tượng mảnh ghép → ghim **Trợ Lý Vvc**).
6. Bấm icon **V** màu xanh hoặc nhấn **Alt+J** để mở thanh bên.

Nếu Chrome báo lỗi khi tải:

- kiểm tra đã chọn đúng thư mục có `manifest.json`;
- bấm **Errors** trên thẻ tiện ích để xem chi tiết;
- với bản cập nhật, bấm nút **⟳ (Reload)** trên thẻ tiện ích.

### Quyền extension xin

| Quyền | Dùng để |
|---|---|
| `storage` | nhớ model, giọng đọc và tùy chọn giữa các lần mở. |
| `sidePanel` | hiển thị giao diện chat trong thanh bên. |
| `scripting` | đọc trang và thực hiện thao tác khi bạn bật chế độ điều khiển trình duyệt. |
| `<all_urls>` | đọc/điều khiển trang bạn đang mở và **chụp ảnh màn hình** gửi model đám mây khi thao tác. |

Extension không đọc mật khẩu, không tự đăng nhập và chỉ thao tác khi bạn yêu cầu.

---

## 4. Kết nối lần đầu

1. Mở app desktop (Bridge tự chạy), hoặc chạy `python server.py` nếu dùng bản mã nguồn (mục 2.3).
2. Mở thanh bên Trợ Lý Vvc.
3. Chấm tròn cạnh ô chọn model chuyển **xanh** là đã kết nối.
4. Mở ô chọn model: danh sách nhóm theo nhà cung cấp, **model đám mây xếp trước**, model chạy trên máy ghi **“dự phòng”** ở cuối.
5. Lần đầu chưa chọn model, Trợ Lý Vvc tự chọn một model đám mây. Nếu chỉ có model chạy trên máy, nó dùng model đó.

Nếu chấm tròn **đỏ** hoặc báo “Chưa kết nối được Bridge”, xem mục 9.

---

## 5. Sử dụng nhanh

### Trò chuyện

- Gõ tin nhắn, nhấn **Enter** để gửi, **Shift+Enter** để xuống dòng.
- Nút gửi đổi thành nút **Dừng** khi model đang trả lời.
- Gõ `/` để chọn skill (ví dụ `/fb-content-plan`). Skill có hiệu lực tới hết cuộc trò chuyện; bấm **+** ở đầu trang để thoát.

### Đính kèm ảnh và file

- Bấm nút **+**, chọn file văn bản (`.txt`, `.md`, `.csv`, `.json`, `.xlsx`, `.xls`, `.docx`, `.pdf`) hoặc ảnh (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`).
- **Kéo thả** file/ảnh vào khung nhập.
- **Dán ảnh** chụp màn hình hoặc ảnh đã sao chép bằng `Ctrl+V`.
- **Dán hoặc kéo một liên kết ảnh** (kết thúc bằng `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`) → ảnh được đính kèm và Bridge tải về khi gửi.
- Kéo một liên kết thường vào khung nhập → liên kết được chèn vào câu chat.
- Ảnh chỉ được gửi cho **model đám mây**. Model chạy trên máy sẽ nhận ghi chú thay vì ảnh. Ảnh từ liên kết cũng phải nhỏ hơn **5 MB**.
- Giới hạn: mỗi ảnh tối đa **5 MB**, tối đa **4 ảnh** trong một lượt.

### Dưới mỗi câu trả lời

| Nút | Việc |
|---|---|
| `⧉` | Sao chép nội dung câu trả lời. |
| `🔊` | Đọc to bằng giọng của hệ điều hành. Bấm lần nữa để **dừng đọc** (nút đổi thành `⏹` khi đang đọc). |
| Tên model | Cho biết model nào đã trả lời, ví dụ `OpenAI · gpt-4o`. |

Dưới **tin nhắn của bạn** có nút `↻ Gửi lại`: bỏ câu trả lời và các tin phía sau tin nhắn đó, rồi gửi lại chính tin nhắn ấy cho model.

### Thao tác và hướng dẫn trên trang

Mở menu **☰**:

- **Tra cứu web**: cho model tìm và đọc trang khi cần thông tin mới.
- **Thao tác trình duyệt**: model nhìn trang, bấm/nhập giúp bạn.
- **Chỉ hướng dẫn**: model khoanh vùng và chỉ bạn tự bấm, không tự thao tác.

Khi bật thao tác/hướng dẫn với model đám mây, mỗi bước Trợ Lý Vvc gửi kèm **ảnh chụp màn hình** của tab đang thao tác. Ảnh cũ được lược bỏ để tiết kiệm chi phí.

Hành động nhạy cảm (đăng bài, gửi, xóa, thanh toán) luôn hỏi bạn xác nhận trước.

### Lưu bài, tạo ảnh, gửi Meta (tùy chọn)

Các nút này cần cấu hình thêm trong `ENV.md`:

- **Lưu bài**: dùng **SQLite**, tự tạo file và bảng, không cần XAMPP/MySQL.
- **Tạo ảnh**: cần `OPENAI_API_KEY`, `GEMINI_API_KEY` hoặc `QIANWEN_API_KEY`; **mỗi ảnh đều tính phí**. Muốn dùng Qianwen (Qwen-Image) khi có nhiều khóa thì đặt `IMAGE_PROVIDER=qianwen`; model mặc định là `qwen-image-3.0-pro`.
- **Gửi Meta**: cần `META_PAGE_ID` và `META_PAGE_ACCESS_TOKEN`.

Mở menu **☰ → Quản lý bài viết** để xem trạng thái và cấu hình đăng bài.

> **Trang quản lý bài**: mở `http://127.0.0.1:8787/ui/?view=posts` khi Bridge đang chạy, hoặc menu **☰ → Quản lý bài viết** trong app desktop.

---

## 6. Có gì mới ở bản desktop 0.4.14 / extension 0.5.4

- **Bộ cài Windows**: sidecar Python được đóng gói sẵn, không cần Python/XAMPP/PHP; FFmpeg portable đi kèm để phân tích video.
- **Cập nhật có ký số**: `Cài đặt → Cập nhật` kiểm tra `latest.json`, tải gói `.nsis.zip` đã ký minisign; sao lưu SQLite + cấu hình + khóa DPAPI trước khi cài và có thể khôi phục.
- **Gỡ sạch**: uninstaller xóa app/shortcut/registry; mặc định giữ dữ liệu người dùng, có tùy chọn xóa khi gỡ.
- **Extension 0.5.4**: sửa lỗi click watcher của hướng dẫn (`guide_wait_click`) và bổ sung hộp xác nhận trước thao tác nguy hiểm trên trình duyệt.
- Các tính năng chat, bảo mật, desktop, browser, ảnh/web, skill, nội dung/lead, video/CapCut đã được kiểm thử end-to-end ở Phần 22.

---

## 7. Giới hạn cần biết

- **Hộp thoại của trình duyệt** như `alert`/`confirm`, hộp chọn tệp, hộp xin quyền, cửa sổ in không đọc và không bấm được. Đây là giới hạn của tiện ích.
- **Khung nhúng bị khóa** hoặc trang vẽ bằng **canvas** (game, bản đồ) có thể không đọc được chữ; ảnh chụp màn hình giúp model đám mây nhìn thấy nhưng không bấm được bên trong canvas.
- Trang `chrome://`, `edge://`, Chrome Web Store và một số trang nội bộ không cho extension thao tác.
- Với trang `file://`, phải bật **Allow access to file URLs** cho extension trong `chrome://extensions`.
- Model chạy trên máy không nhận ảnh trong bản này.
- Ảnh chụp màn hình và tệp đính kèm được gửi tới nhà cung cấp model bạn chọn. Đừng bật thao tác trên trang chứa thông tin bạn không muốn gửi đi.
- Mỗi lượt gọi model đám mây có thể tính phí theo bảng giá của nhà cung cấp.

---

## 8. Đổi cổng hoặc cấu hình nâng cao

Nếu cổng `8787` bị chiếm:

1. Đặt biến `BRIDGE_PORT`, ví dụ `8788`.
2. Sửa hằng `BRIDGE` trong `ai-assistant-extension/connector.js` thành `http://127.0.0.1:8788`.
3. Chạy lại Bridge và bấm **⟳** trên thẻ extension.

Không cần sửa `host_permissions` vì extension đã xin quyền `<all_urls>` (bao gồm mọi cổng trên máy).

Các biến hay dùng:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `SYSTEM_PROMPT` | lời nhắc mặc định | đổi cách trả lời chung. |
| `MAX_ATTACH_CHARS` | `60000` | số ký tự tối đa lấy từ mỗi file văn bản. |
| `MAX_TOKENS` | `4096` | độ dài tối đa câu trả lời (Anthropic bắt buộc). |
| `TAVILY_API_KEY` / `BRAVE_API_KEY` / `SERPER_API_KEY` / `SEARXNG_URL` | trống | nguồn tra cứu web ổn định hơn DuckDuckGo. |
| `ALLOWED_ORIGINS` | trống | thêm nguồn được gọi Bridge (mặc định chỉ extension Chrome). |

Danh sách đầy đủ: [`ai-assistant-bridge/ENV.md`](ai-assistant-bridge/ENV.md).

---

## 9. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| “Chưa kết nối được Bridge (127.0.0.1:8787)” | Mở app desktop (Bridge tự chạy) hoặc chạy `python server.py` nếu dùng bản mã nguồn; mở `http://127.0.0.1:8787/health` để kiểm tra. |
| Bridge báo `Address already in use` | Cổng 8787 đang bị chương trình khác dùng; đổi `BRIDGE_PORT` theo mục 8. |
| Ô chọn model trống | Chưa đặt khóa API hoặc khóa chưa có hiệu lực. Đặt biến, **mở lại Terminal**, chạy lại Bridge; hoặc bật Ollama. |
| Lỗi 401/403 | Khóa sai, hết hạn hoặc hết hạn mức. Kiểm tra lại biến môi trường và tài khoản nhà cung cấp. |
| Không thấy model vừa thêm | Mở **menu ☰ → Cài đặt → Chung → Kiểm tra kết nối**. |
| Ảnh gửi đi nhưng model không nhận | Đang dùng model chạy trên máy. Chuyển sang model đám mây. |
| Ảnh từ liên kết không tải được | Liên kết phải là `http://` hoặc `https://`, trả về ảnh PNG/JPEG/WebP/GIF, nhỏ hơn 5 MB. |
| Không thao tác được trên trang | Trang `chrome://`, Chrome Web Store hoặc trang bị khóa; với `file://` bật quyền truy cập file cho extension. |
| Không đọc được popup/hộp thoại của trình duyệt | Giới hạn của extension; dùng chế độ **Chỉ hướng dẫn** để tự bấm. |
| Giọng đọc không có tiếng Việt | Cài thêm giọng Việt trong **Settings → Time & Language → Speech** của Windows, rồi chọn ở **Cài đặt → Chung → Giọng đọc**. |
| Nút sao chép không hoạt động | Bấm lại sau khi trang thanh bên được focus; hoặc bôi đen và `Ctrl+C`. |
| Extension báo lỗi sau khi cập nhật | Bấm **⟳** trên thẻ extension; nếu vẫn lỗi, xóa tiện ích và **Load unpacked** lại. |

---

## 10. Cập nhật, sao lưu và quay lại bản cũ

### Bản đóng gói

1. Mở **Cài đặt → Cập nhật → Kiểm tra cập nhật**.
2. Nếu có bản mới, bấm **Sao lưu và cập nhật**. App dừng Bridge, sao lưu SQLite + cấu hình + khóa đã mã hóa, tải gói đã ký rồi cài và khởi động lại.
3. Bản sao lưu nằm trong `%LOCALAPPDATA%\TroLyVvcackups`. Có thể **Khôi phục** trong cùng mục Cập nhật; sau khi khôi phục hãy khởi động lại app.
4. Nếu bản mới lỗi, cài lại installer cũ (giữ dữ liệu) hoặc khôi phục bản sao lưu tương ứng.
5. Nếu chỉ cập nhật extension: giải nén zip mới, thay thư mục extension và bấm **Reload** trên `edge://extensions`.

### Bản mã nguồn

1. Thay toàn bộ file trong hai thư mục bằng bản mới (giữ nguyên tên thư mục).
2. Nếu có thay đổi phía Bridge: **dừng Terminal** (Ctrl+C) rồi chạy lại `python server.py`.
3. Mở `chrome://extensions`, bấm **⟳** trên thẻ **Trợ Lý Vvc**.
4. Trong app desktop, mở **Cài đặt → Chung → Kiểm tra kết nối** nếu danh sách model chưa cập nhật.

---

## 11. An toàn và quyền riêng tư

- Đường dẫn bị chặn traversal, ADS (`file:stream`), device path, tên thiết bị Windows và symlink/junction.
- Kết quả tệp/web/quét bảo mật có mã fence ngẫu nhiên; nội dung độc không thể giả mạo dấu kết thúc.
- Web extract chặn localhost, loopback, link-local, private network và IPv4 dạng số.
- UIA không gõ vào ô mật khẩu; thao tác nguy hiểm vẫn qua xác nhận.

- Khóa API nằm trong biến môi trường Windows (Bridge độc lập) hoặc file `secrets.dat` đã mã hóa DPAPI trong thư mục cấu hình app; không nằm trong mã nguồn hay file `.env`.
- Bridge chỉ nghe ở `127.0.0.1` và chỉ chấp nhận yêu cầu từ extension Chrome (hoặc nguồn bạn khai báo trong `ALLOWED_ORIGINS`).
- Không dán khóa API vào chat, vào file `.env` trong thư mục dự án, hay lên git.
- Nếu lỡ lộ khóa, thu hồi trên trang quản lý của nhà cung cấp và tạo khóa mới.
- Khi bật **Thao tác trình duyệt** với model đám mây, nội dung trang và ảnh chụp màn hình được gửi tới nhà cung cấp đó. Tắt chế độ này khi làm việc với trang nhạy cảm.
- Liên kết ảnh do bạn tự dán được phép trỏ tới máy chủ nội bộ (ví dụ ảnh trên máy chủ nội bộ). Chỉ dán liên kết bạn tin tưởng.

---

## 12. Danh sách kiểm tra nhanh

- [ ] (Bản đóng gói) Đã chạy installer và mở app từ Start Menu.
- [ ] (Bản mã nguồn) Đã cài Python 3.10+ và `pip install -r requirements.txt`; `python server.py` đang chạy, `/health` trả về `ok: true`.
- [ ] Đã đặt ít nhất một khóa API trong **Cài đặt → Khóa API** hoặc biến môi trường (hoặc bật Ollama).
- [ ] Đã **Load unpacked** thư mục `ai-assistant-extension`.
- [ ] Chấm tròn trong thanh bên màu xanh, danh sách model có tên.
- [ ] Đã chọn model đám mây (nhóm xếp trên, model máy ghi “dự phòng”).
- [ ] Thử gửi một tin nhắn và một ảnh.
- [ ] Nếu dùng thao tác trang: bật **Thao tác trình duyệt**, mở một trang web bình thường rồi thử.