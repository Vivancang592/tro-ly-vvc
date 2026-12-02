"""Lịch sử thay đổi tệp + bản sao lưu để hoàn tác (Phần 7).

Mỗi thay đổi có một id, bản sao lưu (nếu tệp đã tồn tại trước đó), hash trước/sau
và trạng thái hoàn tác. Không lưu nội dung tệp trong SQLite; nội dung nằm trong
thư mục backup cục bộ.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import sqlite3
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from posts import data_dir

MAX_RECORDS = 50
MAX_BACKUP_BYTES = 8 * 1024 * 1024

_LOCK = threading.RLock()
_READY: Path | None = None


def changes_db() -> Path:
    custom = os.getenv("VVC_CHANGES_DB", "").strip()
    if custom:
        return Path(custom).expanduser()
    return data_dir() / "data" / "changes.sqlite3"


def backup_root() -> Path:
    custom = os.getenv("VVC_BACKUP_DIR", "").strip()
    if custom:
        return Path(custom).expanduser()
    return data_dir() / "backups" / "edits"


def new_id() -> str:
    return uuid.uuid4().hex


def file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def backup_file(source: Path, change_id: str) -> Path:
    """Sao chép nguyên trạng một tệp trước khi sửa/xóa. Trả về đường dẫn bản sao."""
    if not source.is_file():
        raise ValueError("Chỉ sao lưu được tệp.")
    size = source.stat().st_size
    if size > MAX_BACKUP_BYTES:
        raise ValueError(
            f"Tệp {size} byte vượt giới hạn sao lưu {MAX_BACKUP_BYTES} byte; "
            "hãy xử lý thủ công để vẫn có thể hoàn tác."
        )
    folder = backup_root() / change_id
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (source.name or "file.bak")
    shutil.copy2(source, target)
    return target


def drop_backup(change_id: str) -> None:
    shutil.rmtree(backup_root() / change_id, ignore_errors=True)


def _connect() -> sqlite3.Connection:
    global _READY
    path = changes_db()
    with _LOCK:
        if _READY != path:
            path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(path), timeout=10)
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS changes (
                    id TEXT PRIMARY KEY,
                    ts TEXT NOT NULL,
                    tool TEXT NOT NULL,
                    action TEXT NOT NULL,
                    path TEXT NOT NULL,
                    dest TEXT DEFAULT '',
                    backup TEXT DEFAULT '',
                    before_hash TEXT DEFAULT '',
                    after_hash TEXT DEFAULT '',
                    summary TEXT DEFAULT '',
                    undone INTEGER NOT NULL DEFAULT 0,
                    undone_at TEXT DEFAULT ''
                )
                """
            )
            conn.commit()
            conn.close()
            _READY = path
    conn = sqlite3.connect(str(path), timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def add(
    *,
    id: str,
    tool: str,
    action: str,
    path: str,
    dest: str = "",
    backup: str = "",
    before_hash: str = "",
    after_hash: str = "",
    summary: str = "",
) -> dict[str, Any]:
    ts = datetime.now().astimezone().isoformat(timespec="seconds")
    with _LOCK:
        conn = _connect()
        try:
            conn.execute(
                """INSERT INTO changes
                   (id, ts, tool, action, path, dest, backup, before_hash, after_hash, summary)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (id, ts, tool[:40], action[:40], path[:1000], dest[:1000], backup[:1000],
                 before_hash[:64], after_hash[:64], summary[:500]),
            )
            conn.commit()
        finally:
            conn.close()
        _prune()
    return {
        "id": id,
        "ts": ts,
        "tool": tool,
        "action": action,
        "path": path,
        "dest": dest,
        "backup": backup,
        "before_hash": before_hash,
        "after_hash": after_hash,
        "summary": summary,
        "undone": 0,
        "undone_at": "",
    }


def get(change_id: str) -> dict[str, Any] | None:
    with _LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM changes WHERE id = ?", (change_id,)).fetchone()
        finally:
            conn.close()
    return dict(row) if row else None


def list_changes(limit: int = 20) -> list[dict[str, Any]]:
    limit = max(1, min(int(limit or 20), 100))
    with _LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM changes ORDER BY rowid DESC LIMIT ?", (limit,)
            ).fetchall()
        finally:
            conn.close()
    return [dict(row) for row in rows]


def clear() -> int:
    """Xóa toàn bộ lịch sử thay đổi và các bản sao lưu đi kèm.

    Sau thao tác này không thể hoàn tác các thay đổi cũ; tệp hiện tại giữ nguyên.
    """
    with _LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM changes")
            conn.commit()
            removed = int(cur.rowcount or 0)
        finally:
            conn.close()
        root = backup_root()
        if root.is_dir():
            for child in root.iterdir():
                try:
                    if child.is_dir():
                        shutil.rmtree(child, ignore_errors=True)
                    else:
                        child.unlink(missing_ok=True)
                except OSError:
                    pass
    return removed


def mark_undone(change_id: str) -> bool:
    ts = datetime.now().astimezone().isoformat(timespec="seconds")
    with _LOCK:
        conn = _connect()
        try:
            cur = conn.execute(
                "UPDATE changes SET undone = 1, undone_at = ? WHERE id = ? AND undone = 0",
                (ts, change_id),
            )
            conn.commit()
            return bool(cur.rowcount)
        finally:
            conn.close()


def _prune() -> None:
    with _LOCK:
        conn = _connect()
        try:
            old = conn.execute(
                "SELECT id FROM changes ORDER BY rowid DESC LIMIT -1 OFFSET ?",
                (MAX_RECORDS,),
            ).fetchall()
            if not old:
                return
            for row in old:
                conn.execute("DELETE FROM changes WHERE id = ?", (row["id"],))
                drop_backup(row["id"])
            conn.commit()
        finally:
            conn.close()