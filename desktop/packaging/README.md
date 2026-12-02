# Đóng gói và phát hành Trợ Lý Vvc

Thư mục này chứa quy trình tạo bản cài Windows **không cần Python/XAMPP/PHP**.

## Thành phần

| Đường dẫn | Vai trò |
|---|---|
| `build_sidecar.py` | PyInstaller onedir → `payload/bridge/bridge-sidecar.exe`, kèm skills + FFmpeg, smoke test `/health`, `/skills`, `/ui/` |
| `build_nsis.py` | Tạo installer NSIS từ `payload` + exe Tauri đã build |
| `nsis/TroLyVvc.nsi` | Script NSIS: cài per-user, shortcut, uninstaller, giữ dữ liệu khi gỡ |
| `inno/TroLyVvc.iss` | Script Inno Setup tùy chọn (nếu có `iscc`) |
| `third_party/MicrosoftEdgeWebview2Setup.exe` | Bootstrapper WebView2 chính thức cho Windows 10 sạch (chỉ chạy khi thiếu runtime) |
| `build_release.py` | Orchestrator: frontend → sidecar → Tauri exe → NSIS → latest.json + extension zip |
| `payload/` | Bản staging: `bridge/`, `ffmpeg/`, `ui/`, `extension/`, `docs/` |
| `portable/` | Bản portable tạm để NSIS/Inno đóng gói |
| `release/` | Installer, updater zip + `.sig`, `latest.json`, extension zip |

## FFmpeg

Bản phát hành dùng FFmpeg **LGPL** (BtbN win64-lgpl), không dùng binary GPL của imageio-ffmpeg.

```powershell
python packagingetch_ffmpeg_lgpl.py
```

Script tải `packaging/third_party/ffmpeg-lgpl/ffmpeg.exe` + license; binary không commit.

## Build nhanh

```powershell
cd D:\MA NGUON\tro-ly-vvc\desktop
# Build sidecar (tự cài PyInstaller nếu thiếu)
python packaging\build_sidecar.py

# Build installer + ký updater (khóa riêng tư KHÔNG nằm trong repo)
$env:TAURI_SIGNING_PRIVATE_KEY = "C:\keys\vvc-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "..."
python packaging\build_release.py `
  --makensis C:\nsis\makensis.exe `
  --update-url https://updates.trolyvvc.vn
```

Nếu chưa có NSIS: tải `nsis-3.13.zip` từ SourceForge, giải nén, truyền `--makensis ...\makensis.exe`.
Nếu GitHub tải được, có thể dùng `npx tauri build --bundles nsis` thay cho NSIS dự phòng.

## Khóa ký updater

- Khóa riêng tư chỉ đặt trên máy build/CI, **không commit**, không gửi cho người dùng.
- Public key nằm trong `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.
- Lần đầu tạo khóa:

```powershell
npx tauri signer generate -w C:\keys\vvc-updater.key
```

- `build_release.py` tạo `release/latest.json` với URL + signature của file `.nsis.zip`.
- Đổi khóa phải phát hành lại app có public key mới; nếu mất khóa, không thể cập nhật các máy đã cài.

## Trước khi phát hành

- [ ] `npm run build` và `cargo check` sạch.
- [ ] `python packaging\build_sidecar.py` smoke OK (11 skills, UI 200).
- [ ] Cài thử installer vào thư mục tạm, mở app, thử chat/security/desktop/browser/vision/skill/CapCut.
- [ ] Kiểm tra `latest.json` và `.sig`; cập nhật thử từ bản cũ.
- [ ] Kiểm tra uninstall: app dir, shortcut, registry sạch; dữ liệu người dùng được giữ trừ khi chọn xóa.
- [ ] Test trên Windows 11 sạch/VM không có Python/Node/Rust.
- [ ] Không đóng gói `.env`, khóa API, database hay media người dùng.

## Ghi chú

- Bản cài hiện chưa ký Authenticode; SmartScreen có thể cảnh báo. Có thể thêm `bundle.windows.certificateThumbprint`/`signCommand` khi có chứng chỉ.
- Updater dùng minisign của Tauri; chữ ký không thay thế chứng chỉ Authenticode.
- Sidecar chạy bằng Windows Job Object: đóng app sẽ dừng sidecar.
- Dữ liệu người dùng: `%LOCALAPPDATA%\TroLyVvc`; cấu hình/khóa: `%APPDATA%\com.trolyvvc.desktop`.
