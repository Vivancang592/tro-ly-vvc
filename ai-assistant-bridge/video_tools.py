"""Phân tích video cục bộ cho Phần 19.

Dùng FFmpeg (ưu tiên imageio-ffmpeg đóng gói sẵn, sau đó PATH/FFMPEG_PATH).
Không tạo video, không tải video lên cloud. Transcript chỉ chạy nếu người dùng
đồng ý và máy đã cài faster-whisper; ngược lại báo rõ.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".wmv", ".flv", ".mpeg", ".mpg", ".ts"}
MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024
MAX_FRAMES = 12


class VideoError(Exception):
    pass


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def ffmpeg_exe() -> str:
    explicit = _env("FFMPEG_PATH") or _env("VVC_FFMPEG_PATH")
    if explicit and Path(explicit).is_file():
        return explicit
    candidates = []
    for folder in (_env("FFMPEG_DIR"), _env("VVC_FFMPEG_DIR")):
        if folder:
            candidates += [Path(folder) / "ffmpeg.exe", Path(folder) / "ffmpeg", Path(folder) / "bin" / "ffmpeg.exe", Path(folder) / "bin" / "ffmpeg"]
    here = Path(__file__).resolve().parent
    candidates += [here / "tools" / "ffmpeg" / "bin" / "ffmpeg.exe", here / "tools" / "ffmpeg" / "ffmpeg.exe", here.parent / "tools" / "ffmpeg" / "bin" / "ffmpeg.exe"]
    # PyInstaller/imageio-ffmpeg có thể giữ tên ffmpeg-win-x86_64-vX.exe.
    try:
        candidates += sorted((here / "tools" / "ffmpeg" / "bin").glob("ffmpeg*.exe"))
        candidates += sorted((here / "tools" / "ffmpeg").glob("ffmpeg*.exe"))
        candidates += sorted((here.parent / "tools" / "ffmpeg" / "bin").glob("ffmpeg*.exe"))
    except OSError:
        pass
    # Một số bản cài sẵn FFmpeg trong thư mục công cụ cục bộ (không bắt buộc).
    for base in (
        Path(os.getenv("LOCALAPPDATA", "")) / "hermes" / "tools",
        Path(os.getenv("LOCALAPPDATA", "")) / "Programs",
        Path(os.getenv("PROGRAMFILES", "")) / "ffmpeg",
    ):
        try:
            candidates += sorted(base.glob("ffmpeg*/bin/ffmpeg.exe"))
            candidates += sorted(base.glob("ffmpeg*/ffmpeg.exe"))
        except (OSError, ValueError):
            pass
    for item in candidates:
        if item.is_file():
            return str(item)
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    raise VideoError(
        "Chưa có FFmpeg. Hãy cài imageio-ffmpeg (pip install imageio-ffmpeg), "
        "hoặc đặt FFMPEG_PATH trỏ tới ffmpeg.exe / thư mục tools/ffmpeg/bin."
    )


def _run(cmd: list[str], timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
        timeout=timeout, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0,
    )


def _resolve_video(raw: str) -> Path:
    import tool_gateway as tg
    text = str(raw or "").strip()
    if not text:
        raise VideoError("Thiếu đường dẫn video.")
    candidate = Path(os.path.expandvars(os.path.expanduser(text)))
    ws = tg.GATEWAY.workspace()
    roots = []
    if ws is not None:
        roots.append(ws)
        if not candidate.is_absolute():
            candidate = ws / candidate
    else:
        try:
            roots.append(tg.image_worker.media_dir())
        except Exception:
            pass
    if not candidate.is_absolute():
        raise VideoError("Cần đường dẫn tuyệt đối hoặc đường dẫn trong workspace.")
    try:
        path = candidate.resolve(strict=True)
    except OSError:
        raise VideoError("Không tìm thấy video.") from None
    if tg.is_sensitive(path) or tg._is_link(path) or not path.is_file():
        raise VideoError("Video nằm ngoài vùng cho phép hoặc là liên kết bị chặn.")
    if ws is not None and not tg._within(path, ws):
        # Cho phép ảnh/video trong thư mục media của app (ảnh do người dùng tải lên).
        media = tg.image_worker.media_dir().resolve()
        if media not in path.parents:
            raise VideoError("Video phải nằm trong workspace hoặc thư mục media của app.")
    if path.suffix.lower() not in VIDEO_EXTS:
        raise VideoError("Định dạng video chưa hỗ trợ: " + path.suffix)
    if path.stat().st_size > MAX_VIDEO_BYTES:
        raise VideoError("Video lớn hơn 4 GB; hãy cắt bớt trước khi phân tích.")
    return path


def _duration_from_text(text: str) -> float:
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", text)
    if not match:
        return 0.0
    return int(match[1]) * 3600 + int(match[2]) * 60 + float(match[3])


def probe(path: str) -> dict[str, Any]:
    source = _resolve_video(path)
    try:
        proc = _run([ffmpeg_exe(), "-hide_banner", "-i", str(source)], timeout=30)
    except subprocess.TimeoutExpired:
        raise VideoError("FFmpeg đọc video quá lâu.") from None
    text = (proc.stderr or "") + "\n" + (proc.stdout or "")
    duration = _duration_from_text(text)
    video: dict[str, Any] = {}
    audio: list[dict[str, Any]] = []
    for line in text.splitlines():
        if "Stream #" in line and "Video:" in line:
            codec = re.search(r"Video:\s*([A-Za-z0-9_]+)", line)
            size = re.search(r"(\d{2,5})x(\d{2,5})", line)
            fps = re.search(r"([\d.]+)\s*fps", line)
            video = {
                "codec": codec.group(1) if codec else "",
                "width": int(size.group(1)) if size else 0,
                "height": int(size.group(2)) if size else 0,
                "fps": float(fps.group(1)) if fps else 0,
                "line": line.strip()[:300],
            }
        elif "Stream #" in line and "Audio:" in line:
            codec = re.search(r"Audio:\s*([A-Za-z0-9_]+)", line)
            rate = re.search(r"(\d+)\s*Hz", line)
            channels = re.search(r"(mono|stereo|[\d.]+\s*channels)", line)
            audio.append({
                "codec": codec.group(1) if codec else "",
                "sample_rate": int(rate.group(1)) if rate else 0,
                "channels": channels.group(1) if channels else "",
            })
    out = {
        "path": str(source),
        "name": source.name,
        "size": source.stat().st_size,
        "duration": round(duration, 3),
        "duration_text": _fmt_time(duration),
        "video": video,
        "audio": audio,
        "has_audio": bool(audio),
    }
    return out


def _fmt_time(seconds: float) -> str:
    seconds = max(0, float(seconds or 0))
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = seconds % 60
    return f"{h:02d}:{m:02d}:{s:06.3f}"


def format_probe(info: dict[str, Any]) -> str:
    video = info.get("video") or {}
    audio = info.get("audio") or []
    lines = [
        f"[VIDEO] {info['name']} — {info['duration_text']} ({info['size']} byte)",
        f"Đường dẫn: {info['path']}",
    ]
    if video:
        lines.append(f"Hình: {video.get('width')}x{video.get('height')} · {video.get('fps')} fps · {video.get('codec')}")
    if audio:
        lines.append("Âm thanh: " + ", ".join(f"{a.get('codec')} {a.get('sample_rate')}Hz {a.get('channels')}" for a in audio))
    else:
        lines.append("Âm thanh: không có")
    return "\n".join(lines)


def scenes(path: str, threshold: float = 0.3, max_scenes: int = 24) -> dict[str, Any]:
    source = _resolve_video(path)
    info = probe(str(source))
    threshold = min(0.9, max(0.15, float(threshold or 0.3)))
    limit = max(1, min(60, int(max_scenes or 24)))
    cmd = [
        ffmpeg_exe(), "-hide_banner", "-i", str(source),
        "-vf", f"select='gt(scene,{threshold})',showinfo", "-an", "-f", "null", "-",
    ]
    try:
        proc = _run(cmd, timeout=180)
    except subprocess.TimeoutExpired:
        raise VideoError("Phân tích cảnh quá lâu (video dài). Hãy thử video ngắn hơn hoặc tăng threshold.") from None
    text = proc.stderr or ""
    times: list[float] = [0.0]
    for match in re.finditer(r"pts_time:([0-9.]+)", text):
        value = float(match.group(1))
        if not times or value - times[-1] > 0.15:
            times.append(value)
    if info["duration"] and times[-1] < info["duration"]:
        times.append(round(info["duration"], 3))
    times = times[:limit]
    return {"path": str(source), "info": info, "threshold": threshold, "scenes": [round(t, 3) for t in times]}


def format_scenes(data: dict[str, Any]) -> str:
    times = data.get("scenes") or []
    info = data.get("info") or {}
    lines = [f"[CẢNH] {info.get('name', '')} — {max(0, len(times) - 1)} mốc cắt (threshold {data.get('threshold')})"]
    for index, value in enumerate(times[:40]):
        lines.append(f"{index + 1}. {_fmt_time(float(value))}")
    return "\n".join(lines)


def _media_dir() -> Path:
    try:
        import image_worker
        root = image_worker.media_dir()
    except Exception:
        root = Path(tempfile.gettempdir()) / "vvc-video"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _safe_token(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "-", value).strip("-")[:50] or "video"


def extract_frames(path: str, timestamps: list[Any], width: int = 640) -> dict[str, Any]:
    source = _resolve_video(path)
    info = probe(str(source))
    duration = float(info.get("duration") or 0)
    values: list[float] = []
    for item in timestamps or []:
        try:
            value = float(item)
        except (TypeError, ValueError):
            continue
        if value < 0 or (duration and value > duration + 0.5):
            continue
        if value not in values:
            values.append(round(value, 3))
    if not values:
        step = max(1.0, duration / 6) if duration else 1.0
        values = [round(min(duration, i * step), 3) for i in range(6)] if duration else [0]
    values = values[:MAX_FRAMES]
    folder = _media_dir() / "video-frames"
    folder.mkdir(parents=True, exist_ok=True)
    token = _safe_token(source.stem) + "-" + hashlib.sha1(str(source).encode()).hexdigest()[:8]
    frame_paths: list[tuple[float, Path]] = []
    for value in values:
        target = folder / f"{token}-{int(value * 1000):08d}.png"
        if not target.is_file():
            try:
                proc = _run([
                    ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-ss", f"{value:.3f}",
                    "-i", str(source), "-frames:v", "1", "-vf", f"scale={max(160, min(1280, int(width))) }:-1",
                    "-y", str(target),
                ], timeout=45)
            except subprocess.TimeoutExpired:
                continue
            if proc.returncode != 0 or not target.is_file():
                continue
        if target.is_file():
            frame_paths.append((value, target))
    sheet = _contact_sheet(frame_paths) if frame_paths else None
    return {
        "path": str(source),
        "info": info,
        "frames": [{"time": value, "time_text": _fmt_time(value), "path": str(frame)} for value, frame in frame_paths],
        "contact_sheet": str(sheet) if sheet else "",
    }


def _contact_sheet(frames: list[tuple[float, Path]]) -> Path | None:
    if not frames:
        return None
    cell_w, cell_h, cols = 320, 220, 3
    rows = (len(frames) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * cell_w, rows * cell_h + 24), (17, 24, 39))
    draw = ImageDraw.Draw(canvas)
    for index, (value, frame) in enumerate(frames):
        try:
            image = Image.open(frame).convert("RGB")
            image.thumbnail((cell_w - 8, cell_h - 38))
            x = (index % cols) * cell_w + 4
            y = (index // cols) * cell_h + 4
            canvas.paste(image, (x, y))
            draw.text((x, y + image.height + 4), _fmt_time(value), fill=(226, 232, 240))
        except OSError:
            continue
    target = _media_dir() / f"video-sheet-{int(time.time() * 1000)}.png"
    canvas.save(target, "PNG")
    return target


def format_frames(data: dict[str, Any]) -> str:
    lines = [f"[KHUNG HÌNH] {len(data.get('frames') or [])} ảnh từ {data.get('path')}"]
    for item in data.get("frames") or []:
        lines.append(f"- {item['time_text']}: {item['path']}")
    if data.get("contact_sheet"):
        lines.append(f"Contact sheet: {data['contact_sheet']}")
    return "\n".join(lines)


def transcribe(path: str, consent: bool = False, language: str = "") -> dict[str, Any]:
    if not consent:
        raise VideoError("Cần người dùng đồng ý trước khi chuyển giọng nói thành văn bản.")
    source = _resolve_video(path)
    info = probe(str(source))
    if not info.get("has_audio"):
        raise VideoError("Video không có âm thanh để chuyển thành văn bản.")
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception:
        raise VideoError(
            "Chưa cài faster-whisper nên chưa chuyển được giọng nói tại máy. "
            "Có thể cài: pip install faster-whisper (dung lượng lớn), hoặc dùng video có phụ đề."
        ) from None
    temp = Path(tempfile.gettempdir()) / f"vvc-audio-{hashlib.sha1(str(source).encode()).hexdigest()[:10]}.wav"
    try:
        proc = _run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-i", str(source), "-vn", "-ac", "1", "-ar", "16000", "-y", str(temp)], timeout=180)
        if proc.returncode != 0 or not temp.is_file():
            raise VideoError("Không tách được âm thanh từ video.")
        model_name = _env("VVC_WHISPER_MODEL", "small") or "small"
        model = WhisperModel(model_name, device="cpu", compute_type="int8")
        segments, detected = model.transcribe(str(temp), language=language or None, vad_filter=True)
        rows = [{"start": round(float(s.start), 3), "end": round(float(s.end), 3), "text": str(s.text).strip()} for s in segments]
        return {"path": str(source), "language": getattr(detected, "language", language), "segments": rows[:2000]}
    except VideoError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise VideoError(f"Không chuyển được giọng nói: {exc}") from None
    finally:
        temp.unlink(missing_ok=True)


def format_transcript(data: dict[str, Any]) -> str:
    lines = [f"[TRANSCRIPT] {data.get('language') or 'không rõ ngôn ngữ'}"]
    for item in data.get("segments") or []:
        lines.append(f"[{_fmt_time(float(item['start']))} → {_fmt_time(float(item['end']))}] {item['text']}")
    return "\n".join(lines)[:30000]


def plan(path: str, segments: list[Any], title: str = "", output_dir: str = "") -> dict[str, Any]:
    source = _resolve_video(path)
    info = probe(str(source))
    duration = float(info.get("duration") or 0)
    normalized: list[dict[str, Any]] = []
    for index, item in enumerate(segments or []):
        if not isinstance(item, dict):
            continue
        try:
            start = max(0.0, float(item.get("start") or 0))
            end = float(item.get("end") or 0)
        except (TypeError, ValueError):
            continue
        if end <= start:
            continue
        if duration and start > duration + 0.5:
            continue
        if duration:
            end = min(end, duration)
        normalized.append({
            "index": index + 1,
            "start": round(start, 3),
            "end": round(end, 3),
            "start_text": _fmt_time(start),
            "end_text": _fmt_time(end),
            "label": str(item.get("label") or item.get("title") or "")[:200],
            "reason": str(item.get("reason") or "")[:500],
        })
    if not normalized:
        raise VideoError("Timeline chưa có đoạn hợp lệ (start < end).")
    normalized.sort(key=lambda item: item["start"])
    for index, item in enumerate(normalized, start=1):
        item["index"] = index
    title = str(title or source.stem)[:200]
    generated = datetime.now().astimezone().isoformat(timespec="seconds")
    data = {
        "version": 1,
        "title": title,
        "source": str(source),
        "duration": duration,
        "duration_text": _fmt_time(duration),
        "generated_at": generated,
        "no_video_generated": True,
        "segments": normalized,
    }
    import tool_gateway as tg
    ws = tg.GATEWAY.workspace()
    if output_dir:
        raw_dir = Path(os.path.expandvars(os.path.expanduser(output_dir)))
        target_dir = raw_dir if raw_dir.is_absolute() else ((ws / raw_dir) if ws else _media_dir() / raw_dir)
        resolved = target_dir.resolve(strict=False)
        media = _media_dir().resolve()
        if ws is not None:
            if ws not in resolved.parents and resolved != ws and media not in resolved.parents:
                raise VideoError("Thư mục xuất timeline phải nằm trong workspace hoặc media.")
        elif tg.is_sensitive(resolved):
            raise VideoError("Thư mục xuất timeline nằm trong vùng nhạy cảm.")
    elif ws is not None:
        target_dir = ws / "video"
    else:
        target_dir = _media_dir() / "video-plans"
    target_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    json_path = target_dir / f"timeline-{stamp}.json"
    md_path = target_dir / f"storyboard-{stamp}.md"
    json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    md_lines = [f"# Storyboard: {title}", "", f"Nguồn: `{source}`  ", f"Thời lượng: {_fmt_time(duration)}", ""]
    for item in normalized:
        md_lines.append(f"## {item['index']}. {item['start_text']} → {item['end_text']}")
        if item["label"]:
            md_lines.append(f"**{item['label']}**")
        if item["reason"]:
            md_lines.append(item["reason"])
        md_lines.append("")
    md_path.write_text("\n".join(md_lines), encoding="utf-8")
    data["json_path"] = str(json_path)
    data["md_path"] = str(md_path)
    return data


def format_plan(data: dict[str, Any]) -> str:
    lines = [f"[TIMELINE] {data.get('title')} — {len(data.get('segments') or [])} đoạn", f"JSON: {data.get('json_path')}", f"Storyboard: {data.get('md_path')}"]
    for item in data.get("segments") or []:
        lines.append(f"- {item['start_text']} → {item['end_text']} · {item['label'] or '(chưa đặt tên)'}")
    return "\n".join(lines)


def plan_view(data: dict[str, Any]) -> dict[str, Any] | None:
    import tool_gateway as tg
    ws = tg.GATEWAY.workspace()
    json_path = Path(data["json_path"])
    if ws is None:
        return {"path": str(json_path), "name": json_path.name, "kind": "text", "mime": "application/json", "size": json_path.stat().st_size}
    try:
        rel = json_path.resolve().relative_to(ws.resolve()).as_posix()
    except (OSError, ValueError):
        return None
    return {"path": rel, "name": json_path.name, "kind": "text", "mime": "application/json", "size": json_path.stat().st_size}