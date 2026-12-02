"""Tải FFmpeg bản LGPL (BtbN win64-lgpl) cho build.

Chạy: python packaging/fetch_ffmpeg_lgpl.py
Không commit binary vào Git; script này tạo:
  packaging/third_party/ffmpeg-lgpl/ffmpeg.exe
  packaging/third_party/ffmpeg-lgpl/LICENSE.txt
"""
from __future__ import annotations

import argparse
import hashlib
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

URL = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-lgpl.zip"
HERE = Path(__file__).resolve().parent
TARGET = HERE / "third_party" / "ffmpeg-lgpl"
ZIP = HERE / "third_party" / "ffmpeg-lgpl.zip"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    if (TARGET / "ffmpeg.exe").is_file() and not args.force:
        print("Đã có FFmpeg LGPL:", TARGET / "ffmpeg.exe")
        return 0
    TARGET.mkdir(parents=True, exist_ok=True)
    print("Downloading", URL)
    request = urllib.request.Request(URL, headers={"User-Agent": "TroLyVvc-build/1.0"})
    with urllib.request.urlopen(request, timeout=300) as response, open(ZIP, "wb") as out:
        shutil.copyfileobj(response, out)
    digest = hashlib.sha256(ZIP.read_bytes()).hexdigest()
    print("SHA256:", digest)
    with zipfile.ZipFile(ZIP) as archive:
        names = archive.namelist()
        exe_name = next((n for n in names if n.endswith("/bin/ffmpeg.exe")), None)
        license_name = next((n for n in names if n.endswith("/LICENSE.txt")), None)
        if not exe_name:
            raise SystemExit("Không thấy bin/ffmpeg.exe trong zip.")
        with archive.open(exe_name) as src, open(TARGET / "ffmpeg.exe", "wb") as dst:
            shutil.copyfileobj(src, dst)
        if license_name:
            with archive.open(license_name) as src, open(TARGET / "LICENSE.txt", "wb") as dst:
                shutil.copyfileobj(src, dst)
    print("FFMPEG_LGPL:", TARGET / "ffmpeg.exe")
    return 0


if __name__ == "__main__":
    sys.exit(main())
