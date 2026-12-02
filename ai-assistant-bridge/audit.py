"""Nhật ký thao tác cục bộ (SQLite). Không bao giờ ghi nội dung file hay khóa API."""
from __future__ import annotations

import os
import sqlite3
import threading
from datetime import datetime
from pathlib import Path

from posts import data_dir


def audit_path() -> Path:
    custom = os.getenv("VVC_AUDIT_DB", "").strip()
    if custom:
        return Path(custom).expanduser()
    return data_dir() / "data" / "audit.sqlite3"


_LOCK = threading.RLock()
_READY: Path | None = None


def _connect() -> sqlite3.Connection:
    global _READY
    path = audit_path()
    with _LOCK:
        if _READY != path:
            path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(path), timeout=10)
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts TEXT NOT NULL,
                    session_id TEXT DEFAULT '',
                    tool TEXT NOT NULL,
                    action TEXT NOT NULL,
                    path TEXT DEFAULT '',
                    decision TEXT DEFAULT '',
                    allowed INTEGER NOT NULL DEFAULT 0,
                    detail TEXT DEFAULT '',
                    result_summary TEXT DEFAULT ''
                )
                """
            )
            conn.commit()
            conn.close()
            _READY = path
    conn = sqlite3.connect(str(path), timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def log(
    *,
    tool: str,
    action: str,
    decision: str = "",
    allowed: bool = False,
    session_id: str = "",
    path: str = "",
    detail: str = "",
    result_summary: str = "",
) -> None:
    try:
        with _LOCK:
            conn = _connect()
            try:
                conn.execute(
                    """INSERT INTO audit
                       (ts, session_id, tool, action, path, decision, allowed, detail, result_summary)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        datetime.now().astimezone().isoformat(timespec="seconds"),
                        session_id,
                        tool[:80],
                        action[:80],
                        path[:1000],
                        decision[:80],
                        1 if allowed else 0,
                        detail[:500],
                        result_summary[:500],
                    ),
                )
                conn.commit()
            finally:
                conn.close()
    except (OSError, sqlite3.Error):
        # Nhật ký không được làm hỏng thao tác chính.
        pass


def list_entries(limit: int = 100) -> list[dict]:
    limit = max(1, min(int(limit or 100), 500))
    with _LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM audit ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        finally:
            conn.close()
    return [dict(row) for row in rows]


def clear() -> int:
    with _LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM audit")
            conn.commit()
            return int(cur.rowcount or 0)
        finally:
            conn.close()