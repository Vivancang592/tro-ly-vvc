"""Build sidecar Trợ Lý Vvc bằng PyInstaller và kiểm tra smoke test.

Chạy từ thư mục desktop:
    python packaging/build_sidecar.py

Không gọi API/model, không dùng khóa thật.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
DESKTOP = HERE.parent
ROOT = DESKTOP.parent
BRIDGE = ROOT / "ai-assistant-bridge"
PAYLOAD = HERE / "payload" / "bridge"


def run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None, timeout: int = 600) -> None:
    print("+", " ".join(str(x) for x in cmd))
    proc = subprocess.run(cmd, cwd=str(cwd), env=env, timeout=timeout)
    if proc.returncode:
        raise SystemExit(f"Lệnh thất bại (mã {proc.returncode}): {' '.join(cmd)}")


def ensure_pyinstaller(install: bool) -> None:
    try:
        import PyInstaller  # noqa: F401
        return
    except ImportError:
        pass
    if not install:
        raise SystemExit("Thiếu PyInstaller. Chạy lại không kèm --no-install hoặc: python -m pip install -r ai-assistant-bridge/requirements-build.txt")
    run([sys.executable, "-m", "pip", "install", "-r", str(BRIDGE / "requirements-build.txt")], DESKTOP)


def smoke_test(exe: Path) -> dict:
    data = Path(tempfile.gettempdir()) / "vvc-sidecar-smoke"
    shutil.rmtree(data, ignore_errors=True)
    (data / "workspace").mkdir(parents=True)
    (data / "tools.json").write_text(json.dumps({"workspace": str(data / "workspace")}), encoding="utf-8")
    port = 8797
    env = dict(os.environ)
    env.update({
        "BRIDGE_PORT": str(port),
        "BRIDGE_HOST": "127.0.0.1",
        "FB_DATA_DIR": str(data),
        "FB_DB_PATH": str(data / "data" / "vvc.sqlite3"),
        "FB_MEDIA_DIR": str(data / "media"),
        "VVC_AUDIT_DB": str(data / "data" / "audit.sqlite3"),
        "VVC_SECURITY_DB": str(data / "data" / "security.sqlite3"),
        "VVC_TOOLS_CONFIG": str(data / "tools.json"),
        "VVC_UI_DIR": str(DESKTOP / "dist"),
    })
    for key in list(env):
        if key.upper().endswith("_API_KEY"):
            env.pop(key, None)
    proc = subprocess.Popen([str(exe)], cwd=str(exe.parent), env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.time() + 45
        health = None
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as r:
                    health = json.load(r)
                break
            except (urllib.error.URLError, TimeoutError, OSError):
                time.sleep(0.5)
        if health is None:
            raise RuntimeError("sidecar không trả /health sau 45 giây")
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/skills", timeout=5) as r:
            skills = json.load(r).get("skills") or []
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/db/info", timeout=5) as r:
            db = json.load(r)
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/ui/", timeout=5) as r:
            ui_status = r.status
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/ready", timeout=10) as r:
            ready = json.load(r)
        if not ready.get("frozen") or not ready.get("ffmpeg") or ready.get("skills", 0) < 11:
            raise RuntimeError(f"gói sidecar thiếu năng lực: {ready}")
        return {"health": health, "skills": len(skills), "db": db.get("database", ""), "ui_status": ui_status, "ready": ready}
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(data, ignore_errors=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-install", action="store_true", help="Không tự cài PyInstaller")
    ap.add_argument("--no-smoke", action="store_true", help="Bỏ smoke test")
    args = ap.parse_args()

    ensure_pyinstaller(not args.no_install)
    build_dir = HERE / "build" / "sidecar"
    dist_dir = HERE / "dist" / "sidecar"
    shutil.rmtree(build_dir, ignore_errors=True)
    shutil.rmtree(dist_dir, ignore_errors=True)
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    ffmpeg_src = HERE / "third_party" / "ffmpeg-lgpl" / "ffmpeg.exe"
    if not ffmpeg_src.is_file():
        print("Chưa có FFmpeg LGPL, đang tải...")
        run([sys.executable, str(HERE / "fetch_ffmpeg_lgpl.py")], DESKTOP, timeout=600)
    if not ffmpeg_src.is_file():
        raise SystemExit("Không tải được FFmpeg LGPL; chạy packaging/fetch_ffmpeg_lgpl.py thủ công.")
    env["VVC_FFMPEG_PATH"] = str(ffmpeg_src)
    run([
        sys.executable, "-m", "PyInstaller", str(BRIDGE / "bridge_sidecar.spec"),
        "--noconfirm", "--distpath", str(dist_dir), "--workpath", str(build_dir),
    ], BRIDGE, env=env, timeout=1200)

    exe = dist_dir / "bridge-sidecar" / "bridge-sidecar.exe"
    if not exe.is_file():
        raise SystemExit(f"Không thấy sidecar sau build: {exe}")
    ffmpeg_candidates = sorted((dist_dir / "bridge-sidecar").glob("**/ffmpeg*.exe"))
    ffmpeg = ffmpeg_candidates[0] if ffmpeg_candidates else dist_dir / "bridge-sidecar" / "ffmpeg.exe"
    if ffmpeg.is_file():
        out = subprocess.run([str(ffmpeg), "-version"], capture_output=True, text=True, timeout=20)
        if out.returncode:
            raise SystemExit("FFmpeg đóng gói không chạy được.")

    if not args.no_smoke:
        result = smoke_test(exe)
        print("SMOKE OK:", result)

    shutil.rmtree(PAYLOAD, ignore_errors=True)
    PAYLOAD.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(dist_dir / "bridge-sidecar", PAYLOAD)
    ffmpeg_payload = HERE / "payload" / "ffmpeg"
    shutil.rmtree(ffmpeg_payload, ignore_errors=True)
    ffmpeg_payload.mkdir(parents=True)
    if ffmpeg.is_file():
        shutil.copy2(ffmpeg, ffmpeg_payload / "ffmpeg.exe")
    print(f"PAYLOAD: {PAYLOAD}")
    print(f"FFMPEG: {ffmpeg_payload / 'ffmpeg.exe' if ffmpeg.is_file() else 'không tìm thấy'}")
    print(f"SIDECAR: {exe}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
