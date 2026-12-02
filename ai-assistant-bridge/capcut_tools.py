"""Adapter CapCut (Phần 20).

Không giả lập thao tác khi chưa có bản CapCut đã kiểm thử. Phần này:
- phát hiện CapCut desktop, phiên bản, thư mục dự án và cửa sổ đang chạy;
- kiểm tra yêu cầu/quyền/dung lượng;
- xuất gói timeline/EDL/storyboard để người dùng import hoặc dựng theo hướng dẫn;
- chỉ cho export tự động khi có adapter đã được kiểm thử (hiện chưa bật mặc định).

CapCut không có API desktop chính thức; không lách DRM/bản quyền.
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
import shutil
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any

import video_tools

CAPCUT_EXTS = (".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v")
MAX_SEGMENTS = 80


class CapCutError(Exception):
    pass


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _version_tuple(value: str) -> tuple:
    return tuple(int(part) for part in re.findall(r"\d+", value or "")[:4])


def _registry_entries() -> list[dict[str, str]]:
    if os.name != "nt":
        return []
    try:
        import winreg
    except Exception:
        return []
    rows: list[dict[str, str]] = []
    roots = [
        (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ]
    for hive, path in roots:
        try:
            with winreg.OpenKey(hive, path) as root:
                for index in range(300):
                    try:
                        name = winreg.EnumKey(root, index)
                        with winreg.OpenKey(root, name) as key:
                            def get(key_name: str) -> str:
                                try:
                                    value, _ = winreg.QueryValueEx(key, key_name)
                                    return str(value or "")
                                except OSError:
                                    return ""
                            display = get("DisplayName")
                            if "capcut" not in display.lower():
                                continue
                            rows.append({
                                "display": display,
                                "version": get("DisplayVersion"),
                                "location": get("InstallLocation"),
                                "exe": get("DisplayIcon"),
                            })
                    except OSError:
                        continue
        except OSError:
            continue
    return rows


def _candidate_paths() -> list[Path]:
    candidates: list[Path] = []
    for env_name in ("LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "ProgramW6432"):
        base = os.getenv(env_name)
        if base:
            candidates += [Path(base) / "CapCut", Path(base) / "Programs" / "CapCut"]
    if os.name == "nt":
        candidates += [Path.home() / "AppData" / "Local" / "Programs" / "CapCut"]
    return candidates


def _find_exe() -> Path | None:
    for entry in _registry_entries():
        for raw in (entry.get("exe") or "", entry.get("location") or ""):
            raw = raw.strip().strip('"')
            if raw.lower().endswith(".exe") and Path(raw).is_file():
                return Path(raw)
            folder = Path(raw)
            if folder.is_dir():
                try:
                    found = next((p for p in folder.rglob("CapCut.exe") if p.is_file()), None)
                    if found:
                        return found
                except OSError:
                    pass
    for folder in _candidate_paths():
        try:
            if folder.is_dir():
                found = next((p for p in folder.rglob("CapCut.exe") if p.is_file()), None)
                if found:
                    return found
        except OSError:
            continue
    return None


def _version_of(exe: Path | None, entry: dict[str, str] | None = None) -> str:
    if entry and entry.get("version"):
        return str(entry["version"]).strip()
    if exe is None:
        return ""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             f"(Get-Item -LiteralPath '{str(exe).replace(chr(39), chr(39)+chr(39))}').VersionInfo.ProductVersion"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0,
        )
        text = (proc.stdout or "").strip()
        if text and re.search(r"\d", text):
            return text.splitlines()[0].strip()
    except Exception:  # noqa: BLE001
        pass
    return ""


def _running_windows() -> list[dict[str, Any]]:
    try:
        import desktop_tools
        text = desktop_tools.list_windows()
    except Exception:  # noqa: BLE001
        return []
    rows: list[dict[str, Any]] = []
    current: dict[str, Any] = {}
    for line in text.splitlines():
        head = re.search(r"hwnd=(\d+)\s*\|\s*(.*)", line)
        if head:
            if current:
                rows.append(current)
            current = {"hwnd": int(head.group(1)), "title": head.group(2).strip(), "process": ""}
        elif current:
            proc = re.search(r"process=([^\n]+)", line)
            if proc:
                current["process"] = proc.group(1).strip()
    if current:
        rows.append(current)
    return [row for row in rows if "capcut" in f"{row.get('title','')} {row.get('process','')}".lower()]


def _project_dirs() -> list[str]:
    candidates: list[Path] = []
    local = os.getenv("LOCALAPPDATA")
    if local:
        candidates += [
            Path(local) / "CapCut" / "User Data" / "Projects",
            Path(local) / "CapCut" / "User Data",
            Path(local) / "CapCut" / "Projects",
        ]
    candidates += [Path.home() / "Documents" / "CapCut", Path.home() / "Videos" / "CapCut"]
    found: list[str] = []
    for folder in candidates:
        try:
            if folder.is_dir():
                found.append(str(folder))
        except OSError:
            continue
    return found


def detect() -> dict[str, Any]:
    entries = _registry_entries()
    entry = next((item for item in entries if item.get("display")), None)
    exe = _find_exe()
    version = _version_of(exe, entry)
    running = _running_windows()
    tested_raw = _env("CAPCUT_TESTED_VERSIONS") or _env("CAPCUT_TESTED_VERSION")
    tested = [item.strip() for item in tested_raw.split(",") if item.strip()]
    automation = _env("CAPCUT_AUTOMATION", "0").lower() in {"1", "true", "yes", "on"}
    compatible = bool(version and any(version.startswith(item) or item in version for item in tested))
    return {
        "installed": bool(exe),
        "exe": str(exe) if exe else "",
        "version": version,
        "install_location": str(exe.parent) if exe else (entry.get("location") if entry else ""),
        "running": bool(running),
        "windows": running,
        "project_dirs": _project_dirs(),
        "tested_versions": tested,
        "compatible": compatible,
        "automation_ready": bool(compatible and automation),
        "api": "none",
    }


def detect_text(info: dict[str, Any] | None = None) -> str:
    data = info or detect()
    lines = ["[CAPCUT — PHÁT HIỆN]"]
    lines.append("Đã cài: " + ("có" if data.get("installed") else "không tìm thấy"))
    if data.get("exe"):
        lines.append(f"Đường dẫn: {data['exe']}")
    lines.append("Phiên bản: " + (data.get("version") or "không rõ"))
    lines.append("Đang chạy: " + ("có" if data.get("running") else "không"))
    if data.get("windows"):
        lines.append("Cửa sổ: " + "; ".join(f"{w.get('title')} (hwnd={w.get('hwnd')})" for w in data["windows"][:4]))
    if data.get("project_dirs"):
        lines.append("Thư mục dự án: " + "; ".join(data["project_dirs"][:4]))
    else:
        lines.append("Thư mục dự án: chưa tìm thấy")
    lines.append("Phiên bản đã kiểm thử: " + (", ".join(data.get("tested_versions") or []) or "chưa cấu hình"))
    lines.append("Adapter tự động: " + ("sẵn sàng" if data.get("automation_ready") else "chưa bật/chưa tương thích"))
    if not data.get("installed"):
        lines.append("Kết luận: chưa thể dựng tự động. Có thể xuất timeline/EDL để người dùng tự import hoặc hướng dẫn từng bước.")
    elif not data.get("compatible"):
        lines.append("Kết luận: phiên bản này chưa được kiểm thử; không hứa automation. Dùng guide/EDL.")
    return "\n".join(lines)


def requirements_text(info: dict[str, Any] | None = None) -> str:
    data = info or detect()
    try:
        free = shutil.disk_usage(Path.home())
        free_text = f"{free.free / (1024**3):.1f} GB trống"
    except OSError:
        free_text = "không đọc được dung lượng"
    checks = [
        ("CapCut desktop đã cài", data.get("installed")),
        ("Có phiên bản đã kiểm thử", data.get("compatible")),
        ("Adapter tự động được bật", data.get("automation_ready")),
        ("CapCut đang chạy", data.get("running")),
    ]
    lines = ["[CAPCUT — CHECKLIST]", detect_text(data), ""]
    for label, ok in checks:
        lines.append(("✓ " if ok else "✗ ") + label)
    lines += [
        f"Dung lượng ổ đĩa: {free_text}",
        "Cần: đăng nhập nếu bản CapCut yêu cầu để export; media đúng định dạng; quyền UI Automation/desktop đang bật.",
        "Không lách DRM/bản quyền; không thao tác ngoài cửa sổ CapCut đã mở.",
        "Nếu thiếu/không tương thích: dùng timeline/EDL hoặc guide-only; không hứa export tự động.",
    ]
    return "\n".join(lines)


def verify(expect_text: str = "") -> str:
    info = detect()
    if not info.get("running"):
        return "[CAPCUT — KIỂM CHỨNG] CapCut không chạy. " + ("Đã cài; hãy mở CapCut." if info.get("installed") else "Chưa cài CapCut.")
    window = (info.get("windows") or [{}])[0]
    try:
        import desktop_act
        return desktop_act.verify(expect_text, "CapCut", int(window.get("hwnd") or 0), str(window.get("title") or "CapCut"))
    except Exception as exc:  # noqa: BLE001
        return f"[CAPCUT — KIỂM CHỨNG] Không đọc được trạng thái cửa sổ CapCut: {exc}"


def _fmt_tc(seconds: float, fps: int) -> str:
    total = max(0, int(round(float(seconds) * fps)))
    frames = total % fps
    total //= fps
    return f"{total // 3600:02d}:{(total % 3600) // 60:02d}:{total % 60:02d}:{frames:02d}"


def _slug(value: str) -> str:
    text = re.sub(r"[^A-Za-z0-9._-]+", "-", str(value or "").strip()).strip("-")
    return text[:60] or "capcut-project"


def _segments(raw: Any, duration: float) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        try:
            start = max(0.0, float(item.get("start") or 0))
            end = float(item.get("end") or 0)
        except (TypeError, ValueError):
            continue
        if end <= start:
            continue
        if duration:
            end = min(end, duration)
        if end <= start:
            continue
        rows.append({
            "start": round(start, 3),
            "end": round(end, 3),
            "label": str(item.get("label") or item.get("title") or "")[:200],
            "reason": str(item.get("reason") or "")[:500],
        })
    rows.sort(key=lambda row: row["start"])
    return rows[:MAX_SEGMENTS]


def build_package(
    source: str,
    segments: Any,
    title: str = "",
    name: str = "",
    output_dir: str = "",
    subtitles: Any = None,
    texts: Any = None,
    music: str = "",
) -> dict[str, Any]:
    import tool_gateway as tg
    try:
        video_path = video_tools._resolve_video(source)
    except video_tools.VideoError as exc:
        raise CapCutError(str(exc)) from None
    info = video_tools.probe(str(video_path))
    duration = float(info.get("duration") or 0)
    rows = _segments(segments, duration)
    if not rows:
        raise CapCutError("Timeline chưa có đoạn hợp lệ (start < end).")
    fps = int(round(float((info.get("video") or {}).get("fps") or 30))) or 30
    if fps not in {23, 24, 25, 29, 30, 50, 59, 60}:
        fps = 30
    ws = tg.GATEWAY.workspace()
    if output_dir:
        raw = Path(os.path.expandvars(os.path.expanduser(output_dir)))
        target = raw if raw.is_absolute() else ((ws / raw) if ws else (video_tools._media_dir() / raw))
    elif ws is not None:
        target = ws / "capcut" / _slug(name or title or video_path.stem)
    else:
        target = video_tools._media_dir() / "capcut-plans" / _slug(name or title or video_path.stem)
    resolved = target.resolve(strict=False)
    media = video_tools._media_dir().resolve()
    if ws is not None and ws not in resolved.parents and resolved != ws and media not in resolved.parents:
        raise CapCutError("Thư mục xuất phải nằm trong workspace hoặc media.")
    if ws is None and tg.is_sensitive(resolved):
        raise CapCutError("Thư mục xuất nằm trong vùng nhạy cảm.")
    target.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    title = str(title or name or video_path.stem)[:200]
    record = 0.0
    edl = ["TITLE: " + title, "FCM: NON-DROP FRAME", ""]
    for index, row in enumerate(rows, start=1):
        length = row["end"] - row["start"]
        edl.append(
            f"{index:03d}  AX       V     C        "
            f"{_fmt_tc(row['start'], fps)} {_fmt_tc(row['end'], fps)} "
            f"{_fmt_tc(record, fps)} {_fmt_tc(record + length, fps)}"
        )
        edl.append(f"* FROM CLIP NAME: {video_path.name}")
        if row["label"]:
            edl.append(f"* COMMENT: {row['label']}")
        record += length
    edl_text = "\n".join(edl) + "\n"
    edl_path = target / f"timeline-{stamp}.edl"
    edl_path.write_text(edl_text, encoding="utf-8")
    shot_csv = io.StringIO()
    writer = csv.writer(shot_csv)
    writer.writerow(["index", "source_in", "source_out", "record_in", "label", "reason"])
    cursor = 0.0
    for index, row in enumerate(rows, start=1):
        writer.writerow([index, row["start"], row["end"], round(cursor, 3), row["label"], row["reason"]])
        cursor += row["end"] - row["start"]
    csv_path = target / f"shots-{stamp}.csv"
    csv_path.write_text("﻿" + shot_csv.getvalue(), encoding="utf-8")
    subtitle_rows = [str(item) for item in (subtitles or []) if str(item).strip()][:200]
    text_rows = [str(item) for item in (texts or []) if str(item).strip()][:80]
    data = {
        "version": 1,
        "kind": "capcut-package",
        "title": title,
        "source": str(video_path),
        "duration": duration,
        "fps": fps,
        "segments": rows,
        "subtitles": subtitle_rows,
        "texts": text_rows,
        "music": str(music or ""),
        "edl": str(edl_path),
        "shots_csv": str(csv_path),
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "no_video_generated": True,
        "automation": "fallback" if not detect().get("automation_ready") else "requested",
    }
    json_path = target / f"project-{stamp}.json"
    json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    md_lines = [f"# CapCut package: {title}", "", f"Nguồn: `{video_path}`  ", f"Thời lượng: {video_tools._fmt_time(duration)}  ", f"FPS: {fps}", ""]
    for index, row in enumerate(rows, start=1):
        md_lines.append(f"## {index}. {row['start']:.2f}s → {row['end']:.2f}s")
        if row["label"]:
            md_lines.append(f"**{row['label']}**")
        if row["reason"]:
            md_lines.append(row["reason"])
        md_lines.append("")
    if subtitle_rows:
        md_lines.append("## Phụ đề")
        md_lines.extend(f"- {item}" for item in subtitle_rows)
    if text_rows:
        md_lines.append("## Text/Title")
        md_lines.extend(f"- {item}" for item in text_rows)
    if music:
        md_lines.append(f"## Nhạc\n- {music}")
    md_path = target / f"storyboard-{stamp}.md"
    md_path.write_text("\n".join(md_lines), encoding="utf-8")
    data["json_path"] = str(json_path)
    data["storyboard_path"] = str(md_path)
    return data


def format_package(data: dict[str, Any], info: dict[str, Any] | None = None) -> str:
    detect_info = info or detect()
    lines = [
        f"[CAPCUT — GÓI DỰNG] {data.get('title')}",
        f"Adapter tự động: {'sẵn sàng' if detect_info.get('automation_ready') else 'CHƯA có bản kiểm thử/bật tự động'}",
        f"EDL: {data.get('edl')}",
        f"JSON: {data.get('json_path')}",
        f"Storyboard: {data.get('storyboard_path')}",
        f"Shots CSV: {data.get('shots_csv')}",
        "Đây là gói timeline/EDL, KHÔNG phải video đã dựng. Hãy import/kiểm tra trong CapCut hoặc dùng hướng dẫn.",
    ]
    if not detect_info.get("installed"):
        lines.append("CapCut chưa được phát hiện trên máy: không thể export tự động.")
    elif not detect_info.get("compatible"):
        lines.append("Phiên bản CapCut chưa được kiểm thử: chỉ dùng timeline/EDL hoặc guide, không hứa tự động.")
    return "\n".join(lines)


def package_view(data: dict[str, Any]) -> dict[str, Any] | None:
    import tool_gateway as tg
    path = Path(data.get("json_path") or "")
    if not path.is_file():
        return None
    ws = tg.GATEWAY.workspace()
    if ws is None:
        return {"path": str(path), "name": path.name, "kind": "text", "mime": "application/json", "size": path.stat().st_size}
    try:
        rel = path.resolve().relative_to(ws.resolve()).as_posix()
    except (OSError, ValueError):
        return None
    return {"path": rel, "name": path.name, "kind": "text", "mime": "application/json", "size": path.stat().st_size}


def export(path: str = "") -> str:
    info = detect()
    if not info.get("installed"):
        raise CapCutError("Chưa phát hiện CapCut desktop. Không thể export tự động; hãy dùng timeline/EDL hoặc cài CapCut rồi thử lại.")
    if not info.get("compatible") or not info.get("automation_ready"):
        raise CapCutError(
            "CapCut đã cài nhưng phiên bản chưa được kiểm thử hoặc adapter tự động chưa bật. "
            "Không hứa export tự động; hãy dùng guide-only hoặc import timeline/EDL."
        )
    raise CapCutError(
        "Adapter export CapCut chưa được triển khai trên phiên bản này. "
        "Hãy mở CapCut và dùng guide/EDL để hoàn tất; không có thao tác tự động nào được thực hiện."
    )