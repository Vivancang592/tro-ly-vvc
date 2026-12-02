# Trợ Lý Vvc Desktop

Ứng dụng desktop (Tauri 2 + React + TypeScript). Hiện có khung cửa sổ, bong bóng, chat streaming, chọn model và đính kèm ảnh cơ bản. Sidecar Python chỉ chạy khi mở chat.

## Yêu cầu

- Node.js 20+ và npm.
- Rust stable (rustup).
- Visual Studio Build Tools 2022 với workload **Desktop development with C++**.
- WebView2 Runtime (Windows 11 có sẵn).
- Python 3.10+ và đã cài `ai-assistant-bridge/requirements.txt`.
- Khóa API của nhà cung cấp model đặt trong biến môi trường (Phần 5 sẽ có trang Cài đặt).
- Git (để lấy mã nguồn).

## Cài

```powershell
cd desktop
npm install
```

## Chạy bản dev

Cách khuyên dùng trên Windows: nhấp đúp **`tauri-dev.cmd`**.

Script này gọi `vcvars64.bat` trước khi chạy Tauri. Lý do: Git for Windows có `link.exe` riêng trong `D:\git\usr\bin`, nếu chạy `npm run tauri dev` từ Git Bash, Rust sẽ gọi nhầm linker đó và báo lỗi `link: extra operand`.

Nếu đang ở **Developer Command Prompt for VS 2022**:

```powershell
npm run tauri dev
```

## Build và đóng gói

Build dev:

```powershell
tauri-build.cmd
```

Hoặc trong Developer Command Prompt:

```powershell
npm run tauri build
```

Bản cài Windows không cần Python: xem [packaging/README.md](packaging/README.md).
`python packaging/build_release.py` tạo installer NSIS, sidecar đóng gói, FFmpeg portable, extension zip và `latest.json` có chữ ký updater (nếu có khóa).

## Kiểm tra nhanh

```powershell
tauri-check.cmd
```

## Hành vi hiện tại

- Cửa sổ không viền, trong suốt, luôn nổi, ẩn khỏi taskbar.
- Thu gọn thành orb; bấm nút giữa để mở panel.
- Kéo orb hoặc phần đầu panel để di chuyển tự do; đã bỏ tính năng hít mép màn hình.
- Hỗ trợ nhiều màn hình và vùng làm việc (trừ taskbar).
- Mặc định **không chạy nền**: đóng cửa sổ là thoát hoàn toàn.
- Bật **Chạy nền** trong Cài đặt: có tray + phím tắt (mặc định `Shift+V`, đổi được trong tab **Chung**); đóng cửa sổ chỉ ẩn.
- **Chat**: ô nhập nội dung chiếm cả hàng trên; hàng dưới gồm nút **+** ở trái, ô chọn model gọn bên phải (170px) và nút gửi. Ô chọn model tự ẩn khi cửa sổ hẹp dưới 560px; gửi/nhận streaming; đính kèm ảnh tối đa 5 MB.
- **Sao chép / sửa câu hỏi**: câu trả lời và câu hỏi của bạn đều có nút sao chép (đổi thành dấu ✓ sau khi chép). Mỗi khối code có **icon sao chép** ở góc trên (đổi thành dấu ✓ sau khi chép) và thanh cuộn gọn. Tin nhắn của bạn có **icon bút chì** để chỉnh trực tiếp câu hỏi đó (không mất ngữ cảnh) và **icon gửi lại** để gửi lại câu hỏi như một lượt mới, giữ nguyên toàn bộ phiên. Ô nhập và ô sửa tự giãn theo nội dung, không còn thanh cuộn trắng mặc định.
- Trong khi model đang trả lời, bong bóng có hiệu ứng ba chấm nhấp nhô như đang viết và viền ô nhập có vòng sáng chạy quanh.
- Các dòng `---` thừa ở đầu/cuối câu trả lời được ẩn khỏi giao diện.
- Dưới mỗi câu trả lời có tên model đã trả lời và thời gian trả lời; tin nhắn của bạn có thời gian gửi.
- Thời gian luôn kèm ngày/tháng (thêm năm nếu khác năm hiện tại) và được lưu cùng lịch sử phiên chat.
- **Kéo giãn popup**: kéo từ cạnh/góc cửa sổ để thay đổi kích thước tùy ý; có grip ở góc dưới phải. Kích thước mặc định 450×720.
- Đọc câu trả lời: bật **Tự động đọc** trong Cài đặt → Chung, hoặc bấm nút loa dưới từng câu trả lời. Khi đang đọc, icon loa có **chấm xanh nhấp nháy**. Nội dung đọc được lược bỏ markdown/ký hiệu/bảng/emoji/khối mã và ngắt theo đoạn–dòng để nhịp tự nhiên hơn. Chọn giọng đọc trong Cài đặt → Chung: giọng Windows luôn có sẵn; app **không tự gọi provider khi mở ô chọn** — bấm **Tải lại** để dò TTS từ **các key model đang hiện** (Azure Speech, OpenAI, Groq, KiraAI, Qianwen…), **đọc thử từng model/giọng** và chỉ hiện tổ hợp thành công (ví dụ `vi-VN-HoaiMyNeural`, `vi-VN-NamMinhNeural`, `qwen3-tts-flash`). Giọng Qianwen/OpenAI… được ghi **“đa ngữ”** vì có thể đọc tiếng Việt với giọng lai; nghe thử trước khi chọn. Không có key/không có model phù hợp thì vẫn dùng giọng trên máy. Trong popup có nút **Tải lại**, **Khóa API** và **Giọng Windows**.
- **Ẩn popup** (nút chevron xuống) chỉ thu về bong bóng; chat/model vẫn chạy. Chỉ **nút ×** hoặc **Esc** mới dừng hẳn.
- **Toàn màn hình là cửa sổ Windows bình thường**: hiện trong taskbar/Alt-Tab, không luôn nổi trên ứng dụng khác và **không tự thu về bong bóng** khi chuyển sang cửa sổ khác. Mở trang ngoài hoặc tệp bằng ứng dụng mặc định không làm thu hồi cửa sổ; chỉ nút **Ẩn** mới thu về bong bóng.
- **Popup luôn nổi**: ở chế độ popup, cửa sổ luôn on-top như cũ và tự thu về bong bóng khi mở trang ngoài/tệp.
- **Navbar chung cho cả popup và toàn màn hình**: header nằm trên cùng, phủ cả cột menu; nút mở/đóng menu luôn hiện, kể cả trong Cài đặt (kèm nút quay lại chat), nên không bị mất nút đóng menu.
- **Menu dạng sidebar bên trong popup, đẩy chat sang phải**: cuộc trò chuyện mới, lịch sử phiên chat, quản lý bài viết, cài đặt. Cửa sổ giữ nguyên kích thước.
- **Lịch sử chat**: chỉ hiện các phiên đã có tin nhắn; nếu chưa có thì hiện “Không có cuộc trò chuyện nào.” thay vì dòng phiên trống. Bấm một phiên để mở lại, rê chuột để hiện nút **×** xóa phiên.
- **Toàn màn hình**: navbar chung trên cùng chứa các nút điều khiển; bên dưới là menu, vùng **tab/pane** và cột **Workspace**. Chat là tab đầu tiên; mở tệp từ cột Workspace hoặc khi model gọi `show_file` sẽ tạo tab xem mới. Menu và cột Workspace dùng **chung một chiều rộng 232px** (kéo vách bên nào cũng đổi cả hai, lưu lại cho lần sau); đóng/mở bằng nút trên navbar. Kéo vách bên trái của tab tệp để đổi chiều rộng; đóng tab bằng nút ×. Chế độ thường mở rộng **450×720**, bằng trang Cài đặt.
- **Xem mọi định dạng trong tab tệp**: văn bản/mã, HTML, ảnh (bấm để phóng to), video/audio có điều khiển, PDF, DOCX/XLSX/PPTX xem trước dạng tài liệu/bảng/slide. Tệp `.doc/.xls/.ppt` cũ nếu thực chất là HTML/văn bản vẫn xem được; định dạng nhị phân khác hiện thông tin và nút **mở bằng ứng dụng mặc định** (chặn tệp thực thi/script). Model cũng mở được mọi định dạng qua `show_file`, kể cả khi model phát thẻ DSML thay vì khối `tool`.
- **Bố cục chat cân bằng**: bong bóng người dùng và trợ lý rộng bằng nhau, chiếm trọn khung chat, không còn khoảng trống lệch một bên.
- **Tab tệp kiểu trình duyệt**: mở nhiều tệp nhưng chỉ tab đang chọn hiển thị; bấm tiêu đề tab để chuyển, bấm × để đóng. Kéo vách trái để đổi chiều rộng vùng tệp; chat và vùng tệp tự co giãn, không tràn ngang.
- **Xem trước và mã gốc**: tab văn bản/HTML có nút chuyển **Xem trước** ↔ **Mã gốc**. Ở chế độ mã gốc có thể sửa trực tiếp và bấm **Lưu** (ghi atomic, có bản sao lưu/hoàn tác); tệp Office gốc như DOCX/XLSX/PPTX chỉ xem mã sinh ra, không ghi đè định dạng. Khi model sửa tệp đang mở, tab tự tải lại nội dung.
- **Menu không tự đóng**: chỉ đóng khi bấm nút menu/X; đổi phiên chat, mở bài viết hay vào Cài đặt không làm menu biến mất.
- **Nhiều tab chat**: các phiên chat đang mở hiện thành tab ở đầu khung chat; bấm tiêu đề để chuyển, bấm × để đóng tab (phiên vẫn còn trong Lịch sử), bấm + để mở phiên mới. Nút **Tóm tắt** (mũi tên hai chiều) nhờ model cô đọng ngữ cảnh hiện tại rồi mở phiên mới chỉ chứa bản tóm tắt, giúp giảm token.
- **Trang tệp thoáng hơn**: nội dung văn bản/mã có padding trái–phải rộng; khung tệp bo góc trên và **giữ góc dưới vuông**, không cắt mất góc.
- Các nút hỏi nhanh rộng tối đa 560px, luôn nằm giữa khung chat và đủ chỗ để chữ không xuống hàng; đã bỏ dòng gợi ý “Bấm + để đính kèm ảnh”.
- Ô nhập chat không còn lớp nền phía sau; chỉ còn viền mảnh trên nền popup.
- **Lỗi kết nối/timeout** có nút **Tải lại** ngay trong thông báo để khởi động lại Bridge và tải lại model.
- **Sidecar Python**: tự khởi động khi mở chat; chỉ dừng khi thoát hẳn hoặc rảnh 5 phút. Khi model đang chạy, app giữ Bridge hoạt động kể cả lúc ẩn popup.
- Cổng Bridge: dùng `8787` nếu trống, nếu bận tự chọn cổng trống. Mỗi lần chạy có token nội bộ.
- Log sidecar: `%APPDATA%\com.trolyvvc.desktop\sidecar.log`.
- Cài đặt chạy nền: `%APPDATA%\com.trolyvvc.desktop\settings.json`.
- **Dữ liệu bài viết dùng SQLite duy nhất**: `%LOCALAPPDATA%\TroLyVvc\data\vvc.sqlite3`.
- **Ảnh**: `%LOCALAPPDATA%\TroLyVvc\media`; **backup**: `%LOCALAPPDATA%\TroLyVvc\backups`.
- **Quản lý bài viết**: menu → Quản lý bài viết (mở trình duyệt) hoặc mở `http://127.0.0.1:8787/ui/?view=posts` khi Bridge đang chạy.
  - Danh sách, lọc theo trạng thái, tìm kiếm.
  - Xem/sửa/xóa bài; chọn ảnh từ thư viện hoặc tải ảnh lên.
  - Tạo ảnh cho bài; gắn ảnh từ thư viện hoặc tải ảnh lên; gửi Meta theo giờ hẹn.
  - Trang do Bridge phục vụ từ `desktop/dist`; chạy `npm run build` sau khi sửa UI.
- **Cài đặt**: menu → Cài đặt. Không còn trang Giới thiệu/Onboarding; cửa sổ giữ nguyên vị trí và kích thước hiện tại, không nhảy vào giữa.
  - Tab **Chung**: chạy nền, tự cài phím tắt, bật/tắt tra cứu web, tự thao tác trình duyệt, chỉ hướng dẫn, tự động đọc, chọn giọng đọc; kiểm tra/dừng Bridge; đường dẫn dữ liệu.
  - Tab **Khóa API**: danh sách nhà cung cấp theo `providers.py` (OpenAI, Anthropic, Gemini, OpenRouter, Groq, KiraAI, Qianwen, Mistral, DeepSeek, xAI, Together AI), khóa tra cứu web và nhóm **Bài viết** gồm Tên fanpage, **ID fanpage**, **Khóa Meta (Page Access Token)**, Meta App Secret. Mỗi nhà cung cấp có **icon mắt** để ẩn/hiện nhà cung cấp đó khỏi ô chọn model và ô chọn nhà cung cấp tạo ảnh mà **không xóa khóa** (ví dụ khi hết credit); lựa chọn được lưu lại. Ô chọn nhà cung cấp tạo ảnh chỉ hiện các nhà cung cấp đã có khóa và đang hiện. Có mục **Model tạo ảnh** cho mọi nhà cung cấp OpenAI-compatible đã có khóa và đang hiện (OpenAI, Gemini, Qianwen, OpenRouter, KiraAI, Together, xAI…), không cố định 3 nhà; ô model gợi ý các model ảnh provider công bố và cảnh báo nếu tên không có trong danh sách. Qianwen hỗ trợ model Wan qua DashScope async, Qwen-Image qua OpenAI-compatible. Không còn ô nhập địa chỉ Ollama/LM Studio; Ollama tự nhận diện, LM Studio dùng `LMSTUDIO_URL`.
  - Khóa từ biến môi trường Windows (kể cả đặt bằng `setx` sau khi app đã mở) được nhận diện; khóa đã lưu trong app mã hóa bằng DPAPI. Nút **Xóa** chỉ xóa khóa lưu trong app, không xóa biến môi trường.
  - Tab **Quyền**: bấm vào đường dẫn để mở hộp thoại Windows chọn workspace (mặc định `%USERPROFILE%\VvcWorkspace`), bật/tắt công cụ, xem/xóa nhật ký thao tác (xóa dùng xác nhận hai bước ngay trên trang, không dùng hộp thoại hệ thống), xem 50 thay đổi tệp gần nhất và bấm **Hoàn tác**.
  - Tab **About** có phiên bản, đường dẫn dữ liệu, changelog; nút kiểm tra cập nhật là chỗ chờ cho bản đóng gói (Phần 23).
- **Tool Gateway (Phần 6–7)**: model chỉ gọi công cụ qua Bridge, gồm `read_file`, `list_dir`, `write_file`, `edit_file`, `move`, `delete`.
  - Có workspace: đọc trong workspace tự động, đọc ngoài hiện **hộp phê duyệt**; ghi/sửa/xóa/di chuyển chỉ trong workspace và luôn cần phê duyệt. Không đặt workspace: **chế độ toàn máy** — đọc/ghi mọi thư mục không nhạy cảm đều cần phê duyệt, ghi/sửa có diff + backup; hết 120 giây thì từ chối.
  - Cột **WORKSPACE** bên phải ở chế độ toàn màn hình khi không có workspace chỉ hiện nút **+ Thư mục**; trước khi chọn hiển thị “Chưa có thư mục được chọn”, sau khi chọn mới hiện nội dung thư mục đó.
  - Ghi/sửa hiện **diff** trước khi thực hiện; xóa chuyển vào **Thùng rác Windows**. Mọi thao tác ghi được **sao lưu** và có nút **Hoàn tác** trong chat; danh sách 50 thay đổi gần nhất nằm ở Cài đặt → Quyền.
  - Thư mục/tệp nhạy cảm (`Windows`, `Program Files`, `.ssh`, `.aws`, hồ sơ trình duyệt, `.env`, file khóa/chứng chỉ…) luôn bị chặn; symlink/junction được kiểm tra theo đích thật; ghi atomic, chống đè thay đổi phát sinh trong lúc chờ duyệt.
  - Mọi thao tác được ghi audit SQLite tại `%LOCALAPPDATA%\TroLyVvc\data\audit.sqlite3` (không chứa nội dung tệp); bản sao lưu ở `%LOCALAPPDATA%\TroLyVvc\backups\edits`; nội dung tệp gửi cho model được đánh dấu rõ là dữ liệu, không phải mệnh lệnh.
- **Kiểm tra bảo mật thiết bị (Phần 9)**: hỏi trong chat để quét Defender/firewall/UAC/BitLocker/startup/task/service/cổng mạng/chứng chỉ/policy trình duyệt; báo cáo mức độ và hướng dẫn.
  - Sửa tự động chỉ áp dụng cho **mục khởi động HKCU đáng ngờ**, luôn có hộp phê duyệt, backup và hoàn tác.
  - Các lỗi cần quyền admin (bật firewall/Defender, BitLocker, UAC, Windows Update) chỉ báo cáo/hướng dẫn, không vượt UAC.
- **Quan sát màn hình (Phần 10)**: hỏi trong chat để xem cửa sổ, cây UI Automation, tìm nút/ô nhập, chụp màn hình/cửa sổ và OCR cục bộ.
- **Skill v2 (Phần 15)**: mỗi skill có manifest (`description`, `version`, `tools`, `permissions`, `web`, `dry_run`), allowlist công cụ, playbook, ví dụ và tiêu chí đạt; gọi `/tên-skill`, thêm `--dry-run` để xem trước. Có 8 pack: security, desktop-act, guide, browser, vision, content, lead-gen, capcut; nút **Xem** mở SKILL.md trong tab chat (chế độ nguồn, sửa và Lưu được), nút **Xóa** chuyển skill vào `skills/.trash`; thêm skill bằng cách chọn file `.md` hoặc dán nội dung. Gõ `/` trong chat để hiện gợi ý skill (Enter để chọn, `--dry-run` để xem trước). Gọi công cụ ngoài allowlist bị chặn; dry-run chỉ cho công cụ chỉ-đọc.
- **Skill Runner (Phần 16)**: mỗi pack có workflow JSON cố định trong `SKILL.md` (bước tool/model/confirm/verify). Runner chỉ cho gọi công cụ thuộc bước hiện tại, yêu cầu model gọi `skill_step_done` khi xong bước (hoặc `skill_step_skip` với bước optional), tự kiểm chứng trước khi sang bước, dừng khẩn cấp, checkpoint và hoàn tác thay đổi tệp. Panel trong chat hiện tiến trình từng bước, trạng thái, nút **Dừng** và **Hoàn tác**; mọi chuyển bước được ghi audit. Thiếu quyền thì dừng và báo người dùng.
- **Nội dung fanpage (Phần 17)**: **Quản lý bài viết** có hồ sơ **Giọng thương hiệu** (khách hàng, giọng văn, CTA, nên/không nên, hashtag), nhập bài từ văn bản, sửa nội dung/dàn ý/nghiên cứu/nguồn/lịch đăng, chọn hoặc tải ảnh do người dùng cung cấp. Bài do trợ lý viết được lưu **nháp** bằng công cụ `save_fanpage_posts`; phải bấm **Duyệt** trước khi **Gửi lên Meta** theo lịch. Không tự đăng, không tự tạo ảnh; mọi thay đổi/gửi Meta đều ghi audit.
- **Khách hàng tiềm năng (Phần 18)**: **Quản lý lead** trong menu có hồ sơ ICP, danh sách lead từ nguồn công khai (chống trùng theo tên miền), điểm ICP + lý do, trạng thái thủ công, nháp outreach, ngày theo dõi và xuất CSV. Chat dùng skill `/lead-gen` cùng công cụ `save_leads`/`update_lead`; app không tự gửi email/tin nhắn và không lấy dữ liệu riêng tư.
- **Phân tích video (Phần 19)**: gửi video qua chat (tải lên hoặc kéo đường dẫn trong workspace). Skill `/video` dùng FFmpeg để đọc metadata, tìm mốc cắt cảnh, trích khung hình/contact sheet, tùy chọn chuyển giọng nói khi người dùng đồng ý và máy có `faster-whisper`; tạo timeline JSON + storyboard Markdown trong workspace `video/` hoặc thư mục media. Không tạo/cắt video gốc. Cần FFmpeg: app tự tìm `FFMPEG_PATH`/`FFMPEG_DIR`, `tools/ffmpeg/bin`, PATH hoặc gói `imageio-ffmpeg` (đã có trong requirements).
- **CapCut (Phần 20)**: skill `/capcut` phát hiện CapCut desktop, phiên bản, cửa sổ đang chạy và thư mục dự án; trả checklist cài đặt/quyền/dung lượng. Khi CapCut thiếu hoặc phiên bản chưa kiểm thử, app **không hứa automation**: xuất gói timeline **EDL/JSON/CSV/storyboard** để người dùng import hoặc chuyển sang `guide_*`. `capcut_export` chỉ chạy khi có adapter đã kiểm thử; không lách DRM, không thao tác ngoài CapCut.
- **Tool Registry & Router (Phần 21)**: mỗi công cụ có miền (security, desktop, guide, browser, vision, video, CapCut, content, lead, files), risk/read-only, fallback và trạng thái khả dụng. Router phân loại yêu cầu kèm confidence, gợi ý tool pack/fallback và ghi audit. **Cài đặt → Định tuyến** có benchmark đo khả dụng/độ trễ thực tế và danh sách tool. Router không tự đổi model; model vẫn do người dùng chọn, chỉ gợi ý khi model hiện tại có thể thiếu năng lực.
- **Mã gốc**: editor có số dòng, tự nhận diện ngôn ngữ theo đuôi tệp hoặc theo nội dung để tô màu cú pháp, thụt lề Tab/Enter, nút **Làm đẹp** (Ctrl+Shift+F) và hoàn tác định dạng. Tab tệp gộp mọi điều khiển vào một hàng header với icon nhỏ: mở/đóng mã, làm đẹp, hoàn tác, lưu, mở ngoài, sao chép; không hiện nhãn ngôn ngữ và **không kiểm tra lỗi, không chấm đỏ hay gợi ý sửa**; việc bắt lỗi/sửa mã do model xử lý qua chat. Tab đang mở **tự nạp lại khi tệp trên đĩa thay đổi** (model hoặc ứng dụng khác sửa); nếu bạn đang sửa dở, app hiện thông báo để chọn **Tải bản mới** thay vì ghi đè. Cột WORKSPACE cũng tự cập nhật, không cần bấm Làm mới.
- **Xem trước tệp**: văn bản/mã, Markdown, HTML, JSON/XML, CSV/TSV dạng bảng (CSV/TSV còn cho sửa nội dung gốc ở **Mã gốc** và lưu đúng định dạng), XLSX/XLSM/XLS/ODS dạng bảng (openpyxl/xlrd), DOCX/PPTX, PDF, ảnh/SVG, video, âm thanh; tệp không hỗ trợ báo rõ thay vì màn hình trống.
- **Thư viện ảnh**: mục **Thư viện ảnh** trong menu liệt kê ảnh AI tạo và ảnh tải lên trong `%LOCALAPPDATA%\TroLyVvc\media` (kèm thư mục thực tế); xem ảnh lớn, lọc AI tạo/tải lên, làm mới và xóa ảnh (xác nhận hai bước, đưa vào Thùng rác nếu có thể).
- **Thao tác thiết bị (Phần 11)**: model có thể bấm, gõ, gửi phím, cuộn, **chờ cửa sổ/phần tử/chữ (`desktop_wait`)**, **kéo-thả (`desktop_drag`)**, focus/thu nhỏ/phóng to/đóng cửa sổ và kiểm chứng bằng UIA/OCR; tìm phần tử có chờ/retry, ưu tiên khớp tên chính xác. Ưu tiên phần tử UIA trước toạ độ; chặn UAC/màn hình khóa/ô mật khẩu/Ctrl+Alt+Delete; thao tác nguy hiểm hiện phê duyệt. Khi đang thao tác có nút **Dừng khẩn cấp**; audit ghi mọi bước.
- **Hướng dẫn trên màn hình (Phần 12)**: overlay trong suốt, click-through, khoanh vùng/đánh số/mũi tên và panel bước; ưu tiên UIA để tự tìm vùng. Người dùng tự thao tác; model gọi `guide_wait_click` để **tự chờ người dùng bấm đúng vùng khoanh**, khi đã bấm mới kiểm chứng bằng UIA/OCR rồi sang bước tiếp theo. Có thanh bước và nút **Dừng hướng dẫn** trong chat; overlay không chặn chuột.
- **Browser connector (Phần 13)**: extension chỉ còn panel connector, nhận lệnh từ app desktop qua long-poll. Model có `browser_snapshot`, `browser_act`, `browser_navigate`, `browser_highlight`, `browser_verify` trên **tab đang active**; quyền theo site, xác nhận trước gửi/đăng/mua/xóa, không đụng tab khác.
- **Ảnh và trang web (Phần 14)**: kéo-thả ảnh **hoặc liên kết http/https** vào bất kỳ đâu trong app hoặc dán ảnh từ clipboard; tối đa 4 mục/lượt, ảnh hiện thumbnail trong tin nhắn, liên kết hiện chip 🔗 và được gửi cho model kèm yêu cầu đọc trang. Model vision nhận ảnh trực tiếp; có thêm `vision_analyze`, `ocr_image`, `screen_region_capture`, `attachment_ingest`, `web_extract` (dán URL để đọc trang) và `generate_image` (tạo ảnh mới bằng nhà cung cấp tạo ảnh đã cấu hình, cần phê duyệt vì có thể tốn phí; ảnh hiện trong chat). Nội dung ảnh/web được đánh dấu là dữ liệu, không phải mệnh lệnh; ảnh chụp màn hình che ô mật khẩu.
  - Chỉ chụp khi có yêu cầu; ô mật khẩu được che; ảnh lưu tại `%LOCALAPPDATA%\TroLyVvc\desktop\shots`, không tự gửi ra ngoài.
  - OCR dùng Windows OCR; chất lượng phụ thuộc gói ngôn ngữ đã cài (en-US có sẵn, tiếng Việt cần gói OCR tương ứng).
- **Miễn phí**: app không yêu cầu key/tài khoản/license. Tab **Cài đặt → Mạng & VPN** kiểm tra IP/DNS/WebRTC/Wi-Fi, ping server VPN2S và mở VPN2S kèm UTM. License/key cũ đã bỏ khỏi app.
- **Đọc kỹ yêu cầu, không mặc định đích đến**: trước khi trả lời, model đọc toàn bộ tin nhắn/tệp đính kèm, tách từng việc và đối chiếu lại trước khi kết luận. Nếu người dùng yêu cầu rõ gửi/đưa/dán/mở ở một ứng dụng hay trang cụ thể, model thực hiện đúng đích đó; nếu chỉ yêu cầu viết/nháp thì chỉ viết, không tự mở ChatGPT hay ứng dụng khác. App không tự đoán khả năng nhận ảnh và không chặn trước: ảnh được gửi cho đúng model người dùng chọn; nếu nhà cung cấp báo model không nhận ảnh, app hiển thị nguyên nhân từ nhà cung cấp và yêu cầu chọn model khác, không tự đổi model. Model tạo ảnh là lựa chọn riêng trong Cài đặt → Khóa API và cấu hình, không có mặc định.
- App khởi động thành bong bóng, không tự mở trang cài đặt/khóa.

Bridge dùng chung mã nguồn với extension. Khi app desktop chạy, sidecar nhận khóa đã lưu (DPAPI) và biến môi trường Windows; biến môi trường đặt muộn được đọc từ registry khi khởi động sidecar.

## Phần tiếp theo

Phần tiếp theo: **Phần 25 — License & bán hàng tự động**. Chưa bắt đầu cho tới khi người dùng nói **“làm tiếp Phần 25”**.