"""Đóng gói bản phát hành Trợ Lý Vvc.

Luồng mặc định:
  1. build frontend
  2. build sidecar PyInstaller (trừ khi --skip-sidecar)
  3. stage payload: bridge, ffmpeg, ui, extension, docs
  4. build Tauri exe + resources (--no-bundle)
  5. build installer NSIS bằng makensis
  6. tạo latest.json + zip extension; ký updater nếu có khóa

Ví dụ có ký:
  set TAURI_SIGNING_PRIVATE_KEY=C:\\keys\\vvc.key
  set TAURI_SIGNING_PRIVATE_KEY_PASSWORD=...
  python packaging/build_release.py --makensis C:\\nsis\\makensis.exe --update-url https://updates.example.com

Không có khóa vẫn build được installer, nhưng latest.json không có signature.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DESKTOP = HERE.parent
ROOT = DESKTOP.parent
BRIDGE = ROOT / "ai-assistant-bridge"
EXTENSION = ROOT / "ai-assistant-extension"
PAYLOAD = HERE / "payload"
RELEASE = HERE / "release"
TARGET = DESKTOP / "src-tauri" / "target" / "release"
NPM = "npm.cmd" if os.name == "nt" else "npm"
NPX = "npx.cmd" if os.name == "nt" else "npx"


def run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None, timeout: int = 1800) -> None:
    print("+", " ".join(str(item) for item in cmd))
    proc = subprocess.run(cmd, cwd=str(cwd), env=env, timeout=timeout)
    if proc.returncode:
        raise SystemExit(f"Lệnh thất bại (mã {proc.returncode}): {' '.join(cmd)}")


def stage_dirs() -> None:
    for name in ("bridge", "ffmpeg", "ui", "extension", "docs"):
        (PAYLOAD / name).mkdir(parents=True, exist_ok=True)
    if not (PAYLOAD / "bridge" / "bridge-sidecar.exe").is_file():
        raise SystemExit("Thiếu payload/bridge/bridge-sidecar.exe. Chạy packaging/build_sidecar.py trước.")
    if not (DESKTOP / "dist" / "index.html").is_file():
        raise SystemExit("Thiếu desktop/dist/index.html. Hãy chạy npm run build trước.")
    shutil.rmtree(PAYLOAD / "ui", ignore_errors=True)
    shutil.copytree(DESKTOP / "dist", PAYLOAD / "ui")
    shutil.rmtree(PAYLOAD / "extension", ignore_errors=True)
    shutil.copytree(EXTENSION, PAYLOAD / "extension")
    shutil.rmtree(PAYLOAD / "docs", ignore_errors=True)
    (PAYLOAD / "docs").mkdir(parents=True)
    for source in (ROOT / "HUONG_DAN_CAI_DAT.md", BRIDGE / "ENV.md", ROOT / "EULA.md", ROOT / "EULA.txt", ROOT / "LICENSE", ROOT / "THIRD_PARTY_NOTICES.md"):
        if source.is_file():
            shutil.copy2(source, PAYLOAD / "docs" / source.name)


def build_tauri() -> None:
    # Chỉ build exe + resources; installer do build_nsis.py tạo.
    run([NPX, "tauri", "build", "--no-bundle"], DESKTOP, timeout=1800)


def stage_portable() -> Path | None:
    exe = TARGET / "tro-ly-vvc-desktop.exe"
    if not exe.is_file():
        return None
    dest = HERE / "portable" / "TroLyVvc"
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    shutil.copy2(exe, dest / "TroLyVvc.exe")
    # Tauri resource_dir trên Windows là thư mục cạnh exe; giữ đúng layout.
    for name in ("bridge", "ffmpeg", "ui", "extension", "docs"):
        source = PAYLOAD / name
        if source.is_dir():
            shutil.copytree(source, dest / name)
    return dest


def build_installer(version: str, makensis: str) -> Path:
    args = [sys.executable, str(HERE / "build_nsis.py"), "--version", version]
    if makensis:
        args += ["--makensis", makensis]
    run(args, DESKTOP, timeout=900)
    installer = RELEASE / f"TroLyVvc-Setup-{version}.exe"
    if not installer.is_file():
        raise SystemExit(f"Không thấy installer: {installer}")
    return installer


def make_latest_json(version: str, update_url: str, notes: str, installer: Path,
                     signing_key: str, signing_password: str) -> Path:
    RELEASE.mkdir(parents=True, exist_ok=True)
    updater_zip = RELEASE / f"TroLyVvc-Setup-{version}.nsis.zip"
    with zipfile.ZipFile(updater_zip, "w", zipfile.ZIP_STORED) as zf:
        zf.write(installer, installer.name)
    sig = Path(str(updater_zip) + ".sig")
    signature = ""
    if signing_key:
        env = dict(os.environ)
        if signing_password:
            env["TAURI_SIGNING_PRIVATE_KEY_PASSWORD"] = signing_password
        run([
            NPX, "tauri", "signer", "sign", "-f", signing_key,
            "--app-version", version, str(updater_zip),
        ], DESKTOP, env=env, timeout=120)
        if sig.is_file():
            signature = sig.read_text(encoding="utf-8").strip()
    else:
        print("CẢNH BÁO: không có khóa ký — latest.json không có signature.")
    if not signature:
        print("CẢNH BÁO: thiếu chữ ký updater; chỉ dùng installer thủ công.")
    url = update_url.rstrip("/") + "/" + updater_zip.name
    payload = {
        "version": version,
        "notes": notes,
        "pub_date": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "platforms": {
            "windows-x86_64-nsis": {
                "signature": signature,
                "url": url,
            },
            "windows-x86_64": {
                "signature": signature,
                "url": url,
            }
        },
    }
    path = RELEASE / "latest.json"
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


def build_inno(version: str) -> Path | None:
    iscc = shutil.which("iscc")
    if not iscc:
        print("Inno Setup chưa cài (iscc không có trong PATH) — bỏ qua installer Inno.")
        return None
    if stage_portable() is None:
        print("Không có target/release exe — bỏ qua installer Inno.")
        return None
    RELEASE.mkdir(parents=True, exist_ok=True)
    run([iscc, f"/DMyAppVersion={version}", str(HERE / "inno" / "TroLyVvc.iss")], HERE, timeout=600)
    candidate = RELEASE / f"TroLyVvc-Setup-{version}.exe"
    return candidate if candidate.is_file() else None


def zip_extension(version: str) -> Path:
    RELEASE.mkdir(parents=True, exist_ok=True)
    target = RELEASE / f"TroLyVvc-extension-{version}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in EXTENSION.rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts:
                zf.write(path, path.relative_to(EXTENSION).as_posix())
    return target


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", default="")
    ap.add_argument("--skip-sidecar", action="store_true")
    ap.add_argument("--skip-tauri", action="store_true")
    ap.add_argument("--update-url", default=os.getenv("VVC_UPDATE_URL", "https://updates.trolyvvc.vn"))
    ap.add_argument("--notes", default="Bản phát hành Trợ Lý Vvc.")
    ap.add_argument("--signing-key", default=os.getenv("TAURI_SIGNING_PRIVATE_KEY", ""))
    ap.add_argument("--signing-password", default=os.getenv("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", ""))
    ap.add_argument("--makensis", default=os.getenv("MAKENSIS", "makensis"))
    ap.add_argument("--inno", action="store_true", help="Build thêm installer Inno Setup nếu có iscc")
    args = ap.parse_args()

    version_file = ROOT / "VERSION"
    version = args.version or (version_file.read_text(encoding="utf-8").strip() if version_file.is_file() else "")
    if not version:
        package = json.loads((DESKTOP / "package.json").read_text(encoding="utf-8"))
        version = str(package.get("version") or "")
    if not version:
        raise SystemExit("Thiếu VERSION/package.json version.")
    print(f"VERSION={version}")
    run(["node", "scripts/sync-version.mjs"], DESKTOP, timeout=60)

    if not args.skip_sidecar:
        run([sys.executable, str(HERE / "build_sidecar.py")], DESKTOP, timeout=1800)
    run([NPM, "run", "build"], DESKTOP, timeout=600)
    stage_dirs()
    if not args.skip_tauri:
        build_tauri()
        installer = build_installer(version, args.makensis)
        latest = make_latest_json(
            version, args.update_url, args.notes, installer,
            args.signing_key, args.signing_password,
        )
        print("INSTALLER:", installer)
        print("LATEST:", latest)
    if args.inno:
        inno = build_inno(version)
        if inno:
            print("INNO:", inno)
    ext_zip = zip_extension(version)
    print("EXTENSION ZIP:", ext_zip)
    print("RELEASE DIR:", RELEASE)
    return 0


if __name__ == "__main__":
    sys.exit(main())
