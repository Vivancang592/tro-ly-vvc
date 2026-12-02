# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec cho sidecar Trợ Lý Vvc.

Build từ thư mục ai-assistant-bridge:
    python -m PyInstaller bridge_sidecar.spec --noconfirm

Kết quả: dist/bridge-sidecar/bridge-sidecar.exe (onedir).
Không nhúng khóa API, .env hay dữ liệu người dùng.
"""
import os
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules

ROOT = Path(SPECPATH)

datas = [
    (str(ROOT / "skills"), "skills"),
    (str(ROOT / "schema_sqlite.sql"), "."),
]

# FFmpeg portable: bản LGPL do build_release/build_sidecar cung cấp qua env.
ffmpeg = Path(os.environ.get("VVC_FFMPEG_PATH", ""))
if ffmpeg.is_file():
    datas.append((str(ffmpeg), "tools/ffmpeg/bin"))

hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "anyio._backends._asyncio",
    "nacl", "nacl.signing", "_cffi_backend",
    "email.mime.text",
    "email.mime.multipart",
]

# Các thư viện được import động trong runtime.
for package in ("uiautomation", "mss", "openpyxl", "xlrd", "PIL", "httpx", "httpcore", "nacl", "requests", "urllib3"):
    try:
        hiddenimports += collect_submodules(package)
    except Exception:
        pass

try:
    datas += collect_data_files("uiautomation")
except Exception:
    pass
try:
    datas += collect_data_files("openpyxl")
except Exception:
    pass

analysis = Analysis(
    ["server.py"],
    pathex=[str(ROOT)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "faster_whisper", "torch", "torchaudio", "matplotlib", "imageio_ffmpeg", "imageio"],
    noarchive=False,
)

pyz = PYZ(analysis.pure)

exe = EXE(
    pyz,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="bridge-sidecar",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    analysis.binaries,
    analysis.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="bridge-sidecar",
)
