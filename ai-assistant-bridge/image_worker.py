"""Kho ảnh và hàng đợi tạo ảnh cho bài viết: media, tải lên, tạo ảnh bằng model của nhà cung cấp.

Biến môi trường (tùy chọn):
    FB_MEDIA_DIR=            thư mục lưu ảnh. Mặc định: <FB_DATA_DIR>\\media
"""
from __future__ import annotations

import asyncio
import os
import re
from datetime import datetime
from pathlib import Path
from typing import Any


import image_providers
import posts


def media_dir() -> Path:
    env = os.getenv("FB_MEDIA_DIR", "").strip()
    if env:
        return Path(env)
    return posts.data_dir() / "media"


MEDIA_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif")
MAX_UPLOAD_BYTES = 10 * 1024 * 1024


def _sniff_image(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def list_media(limit: int = 300) -> list[dict[str, Any]]:
    """Liệt kê ảnh trong thư mục media, mới nhất trước."""
    root = media_dir()
    if not root.is_dir():
        return []
    items: list[dict[str, Any]] = []
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MEDIA_EXT:
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        rel = path.relative_to(root).as_posix()
        items.append({
            "path": rel,
            "name": path.name,
            "abs_path": str(path),
            "generated": path.name.lower().startswith(("generated-", "post-", "vvc_")),
            "size": stat.st_size,
            "modified": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M"),
        })
    items.sort(key=lambda item: item["modified"], reverse=True)
    return items[:limit]


def delete_media(rel_path: str) -> str:
    """Xóa một ảnh trong thư viện media (đưa vào Thùng rác nếu có thể)."""
    root = media_dir().resolve()
    full = (root / str(rel_path or "")).resolve()
    if root not in full.parents or not full.is_file():
        raise ValueError("Chỉ xóa được ảnh trong thư viện của app.")
    if full.suffix.lower() not in MEDIA_EXT:
        raise ValueError("Tệp không phải ảnh PNG/JPEG/WebP/GIF.")
    try:
        from send2trash import send2trash  # type: ignore
        send2trash(str(full))
    except Exception:  # noqa: BLE001 - thiếu send2trash hoặc Thùng rác lỗi
        full.unlink()
    return str(full)


def save_upload(name: str, data: bytes) -> str:
    """Lưu ảnh người dùng tải lên, trả đường dẫn tương đối trong media."""
    if not data:
        raise ValueError("File ảnh rỗng.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError(f"Ảnh lớn hơn {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    ext = _sniff_image(data)
    if not ext:
        raise ValueError("Chỉ nhận ảnh PNG, JPEG, WebP hoặc GIF.")
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(name or "upload").stem).strip("-")[:60] or "upload"
    now = datetime.now()
    rel = f"{now:%Y/%m}/upload-{now:%Y%m%d-%H%M%S}-{stem}.{ext}"
    target = media_dir() / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(target)
    return rel


def save_generated(data: bytes, ext: str = "") -> str:
    """Lưu ảnh model tạo, tên ngắn dạng vvc_YYYYMMDD-HHMMSS.ext."""
    if not data:
        raise ValueError("Ảnh rỗng.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError(f"Ảnh lớn hơn {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    chosen = (ext or _sniff_image(data) or "png").lstrip(".").lower()
    if chosen not in {"png", "jpg", "jpeg", "webp", "gif"}:
        chosen = "png"
    now = datetime.now()
    stem = f"vvc_{now:%Y%m%d-%H%M%S}"
    rel = f"{now:%Y/%m}/{stem}.{chosen}"
    target = media_dir() / rel
    counter = 2
    while target.exists():
        rel = f"{now:%Y/%m}/{stem}-{counter}.{chosen}"
        target = media_dir() / rel
        counter += 1
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(target)
    return rel


def save_image(post_id: int, data: bytes, ext: str, now: datetime | None = None) -> str:
    """Lưu ảnh, trả về đường dẫn TƯƠNG ĐỐI (dạng 2026/11/post-12-20261113-101500.png) để lưu vào SQLite."""
    now = now or datetime.now()
    rel = f"{now:%Y/%m}/post-{int(post_id)}-{now:%Y%m%d-%H%M%S}.{ext}"
    target = media_dir() / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(target)                     # ghi xong mới đổi tên để trang web không bao giờ thấy ảnh dở dang
    return rel


class ImageWorker:
    def __init__(self) -> None:
        self.queue: list[dict[str, Any]] = []
        self.ids: set[int] = set()
        self.task: asyncio.Task | None = None
        self.state: dict[str, Any] = self._fresh(0)

    @staticmethod
    def _fresh(total: int) -> dict[str, Any]:
        return {"running": False, "total": total, "done": 0, "failed": 0, "current": None, "errors": [], "message": ""}

    def snapshot(self) -> dict[str, Any]:
        return {**self.state, "queued": len(self.queue), "errors": list(self.state["errors"][-10:])}

    async def start(self, jobs: list[dict[str, Any]]) -> int:
        new = [j for j in jobs if j["id"] not in self.ids]
        if not new:
            return 0
        await asyncio.to_thread(posts.mark_queued, [j["id"] for j in new])
        if not (self.task and not self.task.done()):
            self.state = self._fresh(0)
        self.queue.extend(new)
        self.ids.update(j["id"] for j in new)
        self.state["total"] += len(new)
        if not (self.task and not self.task.done()):
            self.task = asyncio.create_task(self._run())
        return len(new)

    async def _run(self) -> None:
        self.state["running"] = True
        try:
            while self.queue:
                job = self.queue.pop(0)
                pid = job["id"]
                self.state["current"] = {"id": pid, "topic": job.get("topic")}
                try:
                    await asyncio.to_thread(posts.set_image, pid, "generating")
                    data, ext = await image_providers.generate_image(job["image_prompt"])
                    rel = await asyncio.to_thread(save_image, pid, data, ext)
                    await asyncio.to_thread(posts.set_image, pid, "done", rel)
                    self.state["done"] += 1
                except image_providers.ImageUnavailable as e:    # thiếu/sai khóa, hết hạn mức, mất mạng: dừng cả đợt, trả các bài còn lại về "chưa tạo"
                    await self._fail(pid, str(e))
                    for rest in self.queue:
                        await asyncio.to_thread(posts.set_image, rest["id"], "none")
                        self.ids.discard(rest["id"])
                    self.queue.clear()
                    self.state["message"] = str(e)
                except (image_providers.ImageError, OSError, posts.DbError) as e:
                    await self._fail(pid, str(e))
                finally:
                    self.ids.discard(pid)
        except Exception as e:  # noqa: BLE001
            self.state["message"] = f"Lỗi không mong đợi: {e}"
        finally:
            self.state["running"] = False
            self.state["current"] = None
            for rest in self.queue:
                self.ids.discard(rest["id"])
            self.queue.clear()

    async def _fail(self, pid: int, message: str) -> None:
        self.state["failed"] += 1
        self.state["errors"].append({"id": pid, "message": message})
        try:
            await asyncio.to_thread(posts.set_image, pid, "failed", None, message)
        except posts.DbError:
            pass


worker = ImageWorker()
