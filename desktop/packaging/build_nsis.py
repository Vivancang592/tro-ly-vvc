"""Build installer NSIS từ portable stage.

Cần makensis (NSIS 3.13). Nếu chưa có trong PATH:
  python packaging/build_nsis.py --makensis C:\\nsis\\makensis.exe
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
RELEASE = HERE / "release"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--makensis", default=os.getenv("MAKENSIS", "makensis"))
    ap.add_argument("--version", default="")
    args = ap.parse_args()
    import build_release as br

    version_file = HERE.parent.parent / "VERSION"
    version = args.version or (version_file.read_text(encoding="utf-8").strip() if version_file.is_file() else "")
    if not version:
        version = str(__import__("json").loads(
            (HERE.parent / "package.json").read_text(encoding="utf-8")
        ).get("version") or "")
    portable = br.stage_portable()
    if portable is None:
        raise SystemExit("Thiếu bản portable. Hãy build Tauri release trước.")
    makensis = args.makensis
    if not Path(makensis).is_file():
        found = shutil.which(makensis)
        if not found:
            raise SystemExit(
                "Không tìm thấy makensis. Tải NSIS 3.13 (SourceForge) rồi truyền --makensis đường-dẫn\\makensis.exe."
            )
        makensis = found
    RELEASE.mkdir(parents=True, exist_ok=True)
    cmd = [str(makensis), f"/DAPP_VERSION={version}", str(HERE / "nsis" / "TroLyVvc.nsi")]
    print("+", " ".join(cmd))
    proc = subprocess.run(cmd, cwd=str(HERE / "nsis"), timeout=600)
    if proc.returncode:
        return proc.returncode
    installer = RELEASE / f"TroLyVvc-Setup-{version}.exe"
    if not installer.is_file():
        raise SystemExit(f"Không thấy installer: {installer}")
    print("INSTALLER:", installer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
