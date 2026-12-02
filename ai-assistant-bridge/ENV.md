# Biến môi trường của Bridge Trợ Lý Vvc

Bridge **chỉ đọc khóa API và cấu hình từ biến môi trường của hệ điều hành**. Không có file `.env`, không ghi khóa vào bất kỳ file nào trong thư mục dự án. Bridge không bao giờ in giá trị khóa ra màn hình hay trả về cho extension, chỉ hiện *tên* biến và trạng thái "đã đặt / chưa đặt".

Chỉ nhà cung cấp nào có biến khóa thì mới xuất hiện trong ô chọn model. Chỉ dùng Ollama thì không cần đặt khóa nào.

## Khóa API (bí mật)

Người dùng app desktop nên nhập khóa trong **menu ☰ → Cài đặt → Khóa API**. Khóa được mã hóa bằng Windows DPAPI và truyền cho Bridge khi khởi động. Biến môi trường bên dưới vẫn dùng được khi chạy Bridge độc lập hoặc cho extension; khóa lưu trong app được ưu tiên hơn.

| Biến | Nhà cung cấp |
|---|---|
| `OPENAI_API_KEY` | OpenAI |
| `ANTHROPIC_API_KEY` | Anthropic |
| `GEMINI_API_KEY` | Google Gemini |
| `QIANWEN_API_KEY` | Qianwen (chat và tạo ảnh Qwen-Image) |
| `OPENROUTER_API_KEY` | OpenRouter |
| `GROQ_API_KEY` | Groq |
| `KIRA_API_KEY` | KiraAI |
| `MISTRAL_API_KEY` | Mistral AI |
| `DEEPSEEK_API_KEY` | DeepSeek |
| `XAI_API_KEY` | xAI |
| `TOGETHER_API_KEY` | Together AI |
| `AZURE_SPEECH_KEY` | Azure AI Speech (đọc tin nhắn) |

## Đọc bằng TTS từ key (tùy chọn)

- **Azure Speech**: nhập key ở **Cài đặt → Khóa API → Giọng đọc** (hoặc `AZURE_SPEECH_KEY`); app dùng region mặc định `southeastasia` (hoặc giá trị đã lưu trước đó). Gói F0 có 0,5 triệu ký tự/tháng miễn phí; vượt hạn mức Azure trả lỗi 429.
- **Các nhà cung cấp model khác**: app tự dùng key đang có (`OPENAI_API_KEY`, `GROQ_API_KEY`, `KIRA_API_KEY`, `QIANWEN_API_KEY`…) để tìm model TTS trong danh sách model của provider, gọi thử và chỉ giữ model/giọng trả về audio.
- **Qianwen**: dùng endpoint TTS native cho `qwen3-tts-flash`; app đọc thử từng giọng được cấp phép (Cherry, Serena, Ethan…). Các model MiniMax speech có trong danh sách nhưng phải kích hoạt sản phẩm mới dùng được.
- **OpenRouter**: danh sách model hiện chỉ có `openai/gpt-audio` (audio chat), không có model TTS; app sẽ không hiện giọng từ OpenRouter.
- App chỉ hiện các giọng **đã đọc thử thành công** trong ô chọn giọng; nếu không có key/không có model phù hợp, vẫn dùng giọng có sẵn trên máy.
- App **không tự dò khi mở ô chọn giọng**; chỉ dò khi người dùng bấm **Tải lại**.
- Giọng từ Qianwen/OpenAI/Groq… được ghi **“đa ngữ”** (không ghi `vi-VN`) vì có thể đọc tiếng Việt với giọng lai; chỉ Azure có locale `vi-VN` bản ngữ.
- Mỗi lần kiểm tra có thể phát sinh một lượng ký tự nhỏ (đọc thử) theo bảng giá của provider.

## Lưu bài viết (SQLite)

Bridge dùng **SQLite duy nhất**, tự tạo file và bảng, **không cần XAMPP/MySQL**.

| Biến | Mặc định | Ý nghĩa | Bí mật? |
|---|---|---|---|
| `FB_DATA_DIR` | `%LOCALAPPDATA%\TroLyVvc` (Windows) | Thư mục dữ liệu của app | không |
| `FB_DB_PATH` | `<FB_DATA_DIR>\data\vvc.sqlite3` | Đường dẫn file SQLite | không |

- Sao lưu/phục hồi qua Bridge: `POST /db/backup`; `POST /db/restore {path}`. File backup nằm trong `<FB_DATA_DIR>\backups`.

## Thư viện ảnh của bài viết

App không tạo ảnh bằng model. Người dùng tải ảnh lên hoặc chọn từ thư viện để gắn vào bài; ảnh được lưu cục bộ và phục vụ qua Bridge.

| Biến | Mặc định | Ý nghĩa | Bí mật? |
|---|---|---|---|
| `FB_MEDIA_DIR` | `<FB_DATA_DIR>\media` | Nơi lưu ảnh tải lên | không |

## Tạo ảnh bằng model của nhà cung cấp

Dùng chung khóa với phần chat: `OPENAI_API_KEY`, `GEMINI_API_KEY` hoặc `QIANWEN_API_KEY`. Có nhiều khóa thì ưu tiên OpenAI, rồi Gemini, rồi Qianwen; muốn ép dùng Qianwen thì đặt `IMAGE_PROVIDER=qianwen`. **Mỗi ảnh tạo ra đều tính phí** theo bảng giá của nhà cung cấp.

| Biến | Mặc định | Ý nghĩa | Bí mật? |
|---|---|---|---|
| `IMAGE_PROVIDER` | (tự chọn theo khóa có) | Ép dùng `openai`, `gemini` hoặc `qianwen` | không |
| `IMAGE_MODEL` | OpenAI `gpt-image-2`; Gemini `gemini-2.5-flash-image`; Qianwen `qwen-image-3.0-pro` | Tên model ảnh. Qianwen nhận thêm `qwen-image-3.0`, `qwen-image-2.1-pro`… | không |
| `QIANWEN_BASE_URL` | `https://maas.qianwenaiapi.com/compatible-mode/v1` | Địa chỉ API Qianwen (giao diện tương thích OpenAI) | không |
| `IMAGE_ASPECT` | `square` | Khung ảnh: `square` (vuông), `landscape` (ngang), `portrait` (dọc) | không |
| `IMAGE_QUALITY` | `medium` | Chỉ OpenAI: `low`, `medium`, `high`, `auto`. Càng cao càng tốn tiền | không |
| `IMAGE_PROMPT_SUFFIX` | (trống) | Chuỗi nối vào cuối mọi prompt, ví dụ `, no text, no watermark` | không |
| `IMAGE_TIMEOUT` | `180` | Số giây tối đa chờ một ảnh | không |
| `FB_MEDIA_DIR` | `<FB_DATA_DIR>\media` | Nơi lưu ảnh | không |

## Gửi bài lên Meta (Facebook)

Bài được gửi cho Meta **kèm giờ hẹn**, Meta tự đăng đúng giờ, máy bạn không cần mở. Giờ hẹn phải cách hiện tại ít nhất 10 phút.

| Biến | Mặc định | Ý nghĩa | Bí mật? |
|---|---|---|---|
| `META_PAGE_ID` | (bắt buộc) | ID của fanpage | không |
| `META_PAGE_ACCESS_TOKEN` | (bắt buộc) | Page Access Token của fanpage, cần quyền `pages_manage_posts` (kèm `pages_read_engagement`, `pages_show_list`) | **có** |
| `META_APP_SECRET` | (trống) | Khóa bí mật của ứng dụng Meta. Chỉ cần nếu ứng dụng bật "Require App Secret" (Bridge sẽ báo rõ khi cần) | **có** |
| `META_GRAPH_VERSION` | `v25.0` | Phiên bản Graph API | không |
| `FB_TIMEZONE` | `Asia/Ho_Chi_Minh` | Múi giờ của "giờ đăng" đã lưu (Bridge và trang web cùng dùng) | không |

Kiểm tra token và ID trang mà không đăng gì: mở trình duyệt vào `http://127.0.0.1:8787/meta/check` khi Bridge đang chạy.

## Trang quản lý bài trong app

Mở menu (☰) → **Quản lý bài viết**, hoặc mở `http://127.0.0.1:8787/ui/?view=posts` khi Bridge đang chạy. Không còn trang PHP/MySQL/Apache.

## Quan sát màn hình (Phần 10)

Khi người dùng yêu cầu, model có thể dùng:

- `desktop_windows`: liệt kê cửa sổ, tiến trình, toạ độ, cửa sổ active.
- `desktop_uia_tree`: đọc cây UI Automation (nút, ô nhập, menu, toạ độ).
- `desktop_find_element`: tìm control theo tên/id/class và trả toạ độ tâm.
- `desktop_screenshot`: chụp màn hình/cửa sổ, che ô mật khẩu, lưu cục bộ.
- `desktop_ocr`: OCR cục bộ bằng Windows OCR (che ô mật khẩu).

Chỉ chụp khi có yêu cầu; không chụp nền; ảnh không tự gửi ra ngoài. OCR chất lượng phụ thuộc gói ngôn ngữ Windows OCR đã cài (en-US có sẵn; muốn tiếng Việt cần cài thêm gói ngôn ngữ/OCR tương ứng). Cần các gói Python `uiautomation`, `pillow`, `mss` (xem `requirements.txt`).

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `VVC_DESKTOP_SHOTS_DIR` | `%LOCALAPPDATA%\TroLyVvc\desktop\shots` | Nơi lưu ảnh chụp màn hình khi người dùng yêu cầu |

## Kiểm tra bảo mật thiết bị (Phần 9)

Khi người dùng yêu cầu, model có thể gọi:

- `security_scan`: quét chỉ đọc Windows/Defender/firewall/UAC/BitLocker/startup/task/service/cổng mạng/chứng chỉ; trả báo cáo mức độ.
- `security_fix`: tắt một mục khởi động **HKCU Run** đáng ngờ do kết quả quét đề xuất. Luôn hiện hộp phê duyệt; có backup và hoàn tác.
- `security_undo`: khôi phục mục khởi động đã tắt.

Các lỗi cần quyền admin (bật firewall/Defender, BitLocker, UAC, Windows Update) **không tự sửa**; báo cáo kèm hướng dẫn để người dùng thao tác. Không đọc mật khẩu, không vượt UAC, không tắt bảo vệ.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `VVC_SECURITY_DB` | `%LOCALAPPDATA%\TroLyVvc\data\security.sqlite3` | Lịch sử sửa bảo mật để hoàn tác (không chứa mật khẩu) |
| `TOOL_APPROVAL_TIMEOUT` | `120` | Thời gian chờ phê duyệt sửa bảo mật/tệp |

## Tra cứu web (tùy chọn)

Khi bật **Tra cứu web** trong menu, Bridge dùng nguồn đầu tiên có biến tương ứng trong danh sách dưới đây. Không đặt biến nào thì dùng DuckDuckGo không cần khóa, nhưng dịch vụ này có thể chặn truy vấn tự động nên kém ổn định.

| Biến | Nguồn | Bí mật? |
|---|---|---|
| `TAVILY_API_KEY` | Tavily | có |
| `BRAVE_API_KEY` | Brave Search | có |
| `SERPER_API_KEY` | Serper (kết quả Google) | có |
| `SEARXNG_URL` | SearXNG tự dựng, ví dụ `http://127.0.0.1:8080` (cần bật định dạng `json` trong cấu hình SearXNG) | không |
| `SEARCH_PROVIDER` | Ép dùng một nguồn: `tavily`, `brave`, `serper`, `searxng`, `duckduckgo` | không |

## Cấu hình khác (không bí mật, đều tùy chọn)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Địa chỉ Ollama |
| `OLLAMA_NUM_CTX` | tự dò | Giới hạn ngữ cảnh cho Ollama. Bỏ trống: Bridge tự đọc context của model qua `/api/show` và tự hạ theo RAM máy; đặt số cụ thể để ép trần thấp hơn |
| `LMSTUDIO_URL` | (trống = tắt) | Ví dụ `http://127.0.0.1:1234/v1`, bật Local Server trong LM Studio |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Đổi nếu dùng dịch vụ tương thích OpenAI khác |
| `BRIDGE_HOST` / `BRIDGE_PORT` | `127.0.0.1` / `8787` | Nếu đổi cổng, phải sửa cả `host_permissions` trong `manifest.json` và hằng `BRIDGE` trong `sidepanel.js` |
| `MAX_TOKENS` | `4096` | Số token tối đa cho một câu trả lời (Anthropic bắt buộc có); Bridge trừ hao phần này khi canh ngữ cảnh |
| `MAX_ATTACH_CHARS` | `60000` | Số ký tự tối đa lấy từ mỗi file đính kèm dạng văn bản |
| `LMSTUDIO_CONTEXT` | `8192` | Context window cho LM Studio (API không công bố, đặt theo model bạn chạy) |
| `VVC_UI_DIR` | `<thư mục dự án>\desktop\dist` | Thư mục bản build React của trang quản lý bài, phục vụ tại `/ui/` |
| `SYSTEM_PROMPT` | (lời nhắc mặc định) | Ghi đè lời nhắc hệ thống |
| `SEARCH_MAX_RESULTS` | `6` | Số kết quả mỗi lần tra cứu (tối đa 10) |
| `SEARCH_MAX_CALLS` | `3` | Số lần model được dùng công cụ tra cứu / đọc trang cho một câu hỏi |
| `FETCH_MAX_CHARS` | `6000` | Số ký tự tối đa lấy từ một trang web khi đọc kỹ |
| `SKILLS_DIR` | thư mục `skills` cạnh `server.py` | Nơi chứa các skill |
| `ALLOWED_ORIGINS` | (trống) | Nguồn bổ sung được gọi Bridge, cách nhau dấu phẩy. Extension Chrome đã được cho phép sẵn |
| `VVC_DEFAULT_WORKSPACE` | `%USERPROFILE%\VvcWorkspace` | Workspace gợi ý khi bấm **Dùng mặc định** trong Cài đặt → Quyền |
| `VVC_TOOLS_CONFIG` | `%LOCALAPPDATA%\TroLyVvc\tools.json` | Nơi lưu workspace đã chọn (đường dẫn tuyệt đối) |
| `VVC_AUDIT_DB` | `%LOCALAPPDATA%\TroLyVvc\data\audit.sqlite3` | Nhật ký thao tác công cụ (SQLite riêng, không chứa nội dung tệp) |
| `TOOL_APPROVAL_TIMEOUT` | `120` | Số giây chờ người dùng phê duyệt thao tác tệp (5–900) |
| `TOOL_MAX_CALLS` | `5` | Số lần model được gọi công cụ tệp trong một câu hỏi |
| `TOOL_READ_MAX_BYTES` | `200000` | Số byte tối đa đọc từ một tệp (model có thể xin ít hơn; trần 1.000.000) |
| `TOOL_WRITE_MAX_BYTES` | `1000000` | Nội dung tối đa cho một lần ghi/sửa tệp của model (trần 5.000.000) |
| `VVC_BACKUP_DIR` | `%LOCALAPPDATA%\TroLyVvc\backups\edits` | Nơi lưu bản sao lưu để hoàn tác |
| `VVC_CHANGES_DB` | `%LOCALAPPDATA%\TroLyVvc\data\changes.sqlite3` | Lịch sử thay đổi tệp (không chứa nội dung tệp) |

**Canh ngữ cảnh tự động:** Bridge đọc context window thật của model Ollama qua `/api/show`, ước lượng token trước mỗi lượt, chừa chỗ cho `MAX_TOKENS` và tự tóm tắt/cắt bớt lượt cũ hoặc kết quả công cụ quá dài khi gần đầy. Với model local, context còn bị giới hạn theo RAM máy (8 GB → 4k, 16 GB → 8k, 32 GB → 16k, trên 32 GB → 32k) để tránh tràn bộ nhớ; đặt `OLLAMA_NUM_CTX` nếu muốn ép mức thấp hơn. Giao diện chat hiển thị mức dùng ngữ cảnh và tự thử lại một lần nếu provider báo quá dài.
## Công cụ tệp và quyền (Phần 6–7)

Model **không** gọi thẳng hệ điều hành. Mọi lời gọi đi qua Tool Gateway:

1. **Registry**: `read_file`, `list_dir` (chỉ đọc); `write_file`, `edit_file`, `move`, `delete` (thay đổi tệp).
2. **Policy workspace**: đường dẫn tương đối tính từ workspace; chuẩn hóa, giải symlink/junction. Đọc trong workspace tự động; đọc ngoài workspace cần phê duyệt một lần. Mọi thao tác ghi/sửa/xóa/di chuyển **chỉ được trong workspace** và luôn cần phê duyệt. Thư mục nhạy cảm (Windows, Program Files, ProgramData, `.ssh`, `.aws`, `.gnupg`, hồ sơ trình duyệt, file khóa/chứng chỉ, cookie, `.env`…) → luôn chặn.
3. **Approval**: hộp phê duyệt nằm ngay trên ô nhập chat. Ghi/sửa hiện **diff** trước khi thực hiện; xóa/move hiện mô tả và đường dẫn. Hết thời gian chờ thì từ chối; quyết định chỉ áp dụng cho đúng lời gọi đó.
4. **Atomic write**: nội dung mới được ghi vào tệp tạm cùng thư mục, fsync rồi `os.replace`; kiểm tra lại hash trước khi thay để không đè thay đổi phát sinh trong lúc chờ duyệt.
5. **Backup/undo**: trước khi ghi đè/sửa/xóa, bản gốc được sao lưu vào `VVC_BACKUP_DIR`. Chat hiện nút **Hoàn tác**; Cài đặt → Quyền liệt kê 50 thay đổi gần nhất. Undo chỉ chạy khi tệp hiện tại còn đúng hash sau thao tác.
6. **Xóa an toàn**: `delete` chuyển tệp vào **Thùng rác Windows** (không xóa vĩnh viễn); undo khôi phục từ bản sao lưu. Chưa hỗ trợ xóa thư mục.
7. **Audit**: mọi lần mở/đọc/ghi/sửa/move/delete/undo/bị chặn/đổi workspace/phê duyệt đều ghi SQLite. Nội dung tệp và khóa API không bao giờ được ghi.
8. **Prompt injection**: nội dung tệp/web/quét bảo mật được bọc bằng **mã fence ngẫu nhiên** (`mã <nonce>`); model chỉ coi nội dung là dữ liệu tham khảo và chỉ dòng kết thúc có đúng mã mới kết thúc khối. Nội dung giả mạo chữ “HẾT DỮ LIỆU” không thể đóng khối.

Người dùng bấm vào đường dẫn workspace để mở hộp thoại Windows chọn thư mục, xem nhật ký và hoàn tác trong **Cài đặt → Quyền**. Nút **Tắt** gỡ workspace và tắt công cụ tệp. API tương ứng: `GET/POST /tools/policy`, `POST /tools/approvals/{id}`, `GET/DELETE /audit`, `GET /edits`, `POST /edits/{id}/undo`.

## Skill

Skill là hướng dẫn công việc dùng lại được. Mỗi skill là một thư mục `skills/<tên>/SKILL.md` (tên viết thường, gồm chữ, số, gạch ngang hoặc gạch dưới). Gõ `/` trong khung chat để chọn skill, hoặc gõ thẳng `/<tên> yêu cầu của bạn`. Skill có hiệu lực tới hết cuộc trò chuyện; bấm **+** ở đầu trang để thoát.

Để thêm skill, tạo thư mục mới trong `skills/` có file `SKILL.md` với phần đầu như sau, rồi bấm "Kết nối lại Bridge" trong menu (không cần chạy lại Bridge):

```
---
description: Mô tả ngắn một dòng, hiện trong danh sách gợi ý
tools: web
---
(Các bước làm việc và mẫu đầu ra mà bạn muốn model theo)
```

Dòng `tools: web` là tùy chọn: có thì mỗi khi dùng skill, công cụ tra cứu web được tự bật. Skill có sẵn: `/fb-content-plan`.

## Cách đặt trên Windows

**Cách khuyên dùng (khóa không nằm trong lịch sử lệnh):**
1. Bấm nút Start, gõ `biến môi trường`, mở **Edit environment variables for your account** (Chỉnh sửa biến môi trường cho tài khoản của bạn).
2. Ở khung **User variables**, bấm **New…**, nhập tên biến (ví dụ `OPENAI_API_KEY`) và giá trị là khóa của bạn, rồi **OK**.
3. **Đóng hẳn và mở lại** terminal (nếu chạy từ VS Code thì tắt hẳn VS Code rồi mở lại), vì biến mới chỉ có hiệu lực ở cửa sổ mở sau đó.

**Cách dùng lệnh:**

```powershell
# Lưu lâu dài cho tài khoản của bạn (nhớ mở lại terminal sau đó)
setx OPENAI_API_KEY "dán-khóa-vào-đây"

# Hoặc chỉ cho phiên terminal hiện tại, đóng terminal là mất
$env:OPENAI_API_KEY = "dán-khóa-vào-đây"
python server.py
```

Lưu ý: lệnh gõ trong PowerShell có thể bị lưu vào file lịch sử lệnh. Nếu bận tâm điều này, hãy dùng cách khuyên dùng ở trên.

**Kiểm tra mà không làm lộ khóa:** chạy `python server.py`. Bridge sẽ in danh sách biến kèm dấu `✓ đã đặt` hoặc `✗ chưa đặt`. Đừng dùng `echo $env:OPENAI_API_KEY` vì lệnh đó in cả khóa ra màn hình.

## Cách đặt trên macOS / Linux

```bash
export OPENAI_API_KEY="dán-khóa-vào-đây"   # chỉ cho phiên hiện tại
python server.py
```

Muốn lưu lâu dài thì thêm dòng `export` vào file cấu hình shell của bạn (`~/.zshrc` hoặc `~/.bashrc`).

## An toàn

- Không dán khóa vào mã nguồn, vào chat, hay vào file có thể đưa lên git.
- Nếu lỡ lộ khóa ở đâu đó, hãy thu hồi khóa đó trên trang quản lý của nhà cung cấp và tạo khóa mới.

## License / bản quyền

