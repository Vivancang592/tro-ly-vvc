"""Bài viết: đọc bài do model viết theo mẫu của skill, rồi lưu vào SQLite.

Dùng SQLite duy nhất (không cần XAMPP/MySQL). Cấu hình:
    FB_DATA_DIR=   (mặc định %LOCALAPPDATA%\\TroLyVvc trên Windows)
    FB_DB_PATH=    (mặc định <FB_DATA_DIR>\\data\\vvc.sqlite3)
Cấu trúc nằm trong schema_sqlite.sql (tự tạo).
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import sqlite3
import sys
import unicodedata
from datetime import datetime
from pathlib import Path
from typing import Any


class DbError(Exception):
    """Lỗi cơ sở dữ liệu, thông điệp tiếng Việt dành cho người dùng."""


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


# ============================================================ ĐỌC BÀI MODEL VIẾT

def _norm(s: str) -> str:
    s = unicodedata.normalize("NFD", str(s)).lower().replace("đ", "d")
    return re.sub(r"[\u0300-\u036f]", "", s)


LABELS = {
    "topic": {"chu de", "tieu de", "chu de bai"},
    "tone": {"giong van", "giong dieu"},
    "content": {"noi dung bai viet", "noi dung bai dang", "noi dung", "bai viet", "caption"},
    "outline": {"dan y", "dàn ý", "outline", "cau truc bai", "cấu trúc bài"},
    "research": {"nghien cuu", "nghiên cứu", "ghi chu nghien cuu", "ghi chú nghiên cứu", "research", "tu lieu", "tư liệu"},
    "hashtags": {"hashtag", "hashtags", "the hashtag"},
    "sources": {"nguon tham khao", "nguon"},
    # "prompt anh comfyui" giữ lại để đọc được file chủ đề soạn từ phiên bản cũ
    "image_prompt": {"prompt anh", "prompt anh comfyui", "image prompt", "prompt hinh anh", "prompt"},
    "schedule": {"lich dang", "ngay dang", "gio dang", "thoi gian dang", "dang luc"},
}
LABEL_OF = {name: key for key, names in LABELS.items() for name in names}

HEAD_HASH = re.compile(r"^\s*#{1,6}\s*(?:bài|bai|post)\b", re.I)
HEAD_PLAIN = re.compile(r"^\s*(?:\*\*|__)?\s*(?:bài|bai|post)\s*(?:số\s*)?\d+", re.I)
HEAD_PREFIX = re.compile(r"^\s*(?:#{1,6}\s*|\*\*\s*|__\s*)?(?:bài|bai|post)\s*(?:số\s*)?\d*\s*[\.\):—–\-]*\s*", re.I)
SEPARATOR = re.compile(r"^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$")
CLOSING = re.compile(r"(xem lại|chỉnh sửa|trước khi đăng|không tự đăng|viết tiếp|tiếp tục viết)", re.I)


def _split_label(line: str) -> tuple[str, str] | None:
    s = line.strip()
    s = re.sub(r"^(?:[-•>]\s+|\*\s+)", "", s)       # gạch đầu dòng
    s = re.sub(r"^(?:\*\*|__)\s*", "", s)            # mở đầu in đậm
    i = s.find(":")
    if i < 1 or i > 80:
        return None
    raw = re.sub(r"\([^)]*\)", "", s[:i]).strip(" *_`\t")
    key = LABEL_OF.get(_norm(raw).strip())
    if not key:
        return None
    return key, re.sub(r"^[\s*_]+", "", s[i + 1:]).strip()


def _plain(text: str) -> str:
    """Bỏ định dạng markdown vì Facebook hiển thị nguyên các dấu * và #."""
    out = []
    for ln in text.splitlines():
        ln = re.sub(r"^\s*#{1,6}\s*", "", ln)
        ln = re.sub(r"^\s*[-*]\s+", "• ", ln)
        ln = re.sub(r"(\*\*|__)(.+?)\1", r"\2", ln)
        out.append(ln.replace("`", "").rstrip())
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def _hashtags(text: str) -> str:
    tags = re.findall(r"#[^\s#,;]+", text)
    if tags:
        seen, out = set(), []
        for t in tags:
            if t.lower() not in seen:
                seen.add(t.lower())
                out.append(t)
        return " ".join(out[:15])
    return _plain(text)[:500]


def parse_when(text: str, now: datetime | None = None) -> tuple[datetime | None, str]:
    """Tìm ngày giờ trong một dòng. Trả về (thời điểm, ghi chú nếu phải đoán)."""
    now = now or datetime.now()
    y = mo = d = None
    m = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", text)
    if m:
        y, mo, d = int(m[1]), int(m[2]), int(m[3])
    else:
        m = re.search(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", text)
        if m:
            d, mo, y = int(m[1]), int(m[2]), int(m[3])
        else:
            m = re.search(r"(?<![\d:])(\d{1,2})/(\d{1,2})(?![\d/:])", text)
            if m:
                d, mo, y = int(m[1]), int(m[2]), now.year
    if y is None:
        return None, ""
    hh = mm = None
    t = re.search(r"(?<!\d)(\d{1,2})[:h](\d{2})(?!\d)", text) or re.search(r"(?<!\d)(\d{1,2})\s*(?:h|giờ)(?![a-zA-Z\d])", text, re.I)
    if t:
        hh, mm = int(t[1]), int(t[2]) if t.lastindex and t.lastindex >= 2 and t[2] else 0
    note = ""
    if hh is None:
        hh, mm, note = 9, 0, "không ghi giờ nên đặt 09:00"
    try:
        return datetime(y, mo, d, hh, mm), note
    except ValueError:
        return None, ""


def _clean_block_tail(lines: list[str]) -> list[str]:
    while lines and (not lines[-1].strip() or SEPARATOR.match(lines[-1])):
        lines.pop()
    return lines


def parse_posts(text: str, now: datetime | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    """Đọc câu trả lời của model theo mẫu "### Bài N — ngày giờ" + các dòng "**Nhãn:** nội dung"."""
    now = now or datetime.now()
    lines = str(text or "").replace("\r\n", "\n").split("\n")
    heads = [i for i, ln in enumerate(lines) if HEAD_HASH.match(ln) or HEAD_PLAIN.match(ln)]
    warnings: list[str] = []
    blocks: list[tuple[str, list[str]]] = []
    if heads:
        for n, start in enumerate(heads):
            end = heads[n + 1] if n + 1 < len(heads) else len(lines)
            blocks.append((lines[start], lines[start + 1:end]))
    elif any(_split_label(ln) and _split_label(ln)[0] == "content" for ln in lines):   # model quên dòng tiêu đề "Bài N"
        blocks.append(("", lines))

    posts: list[dict[str, Any]] = []
    for idx, (head, body) in enumerate(blocks, start=1):
        num = re.search(r"\d+", head or "")
        seq = int(num.group()) if num else idx
        fields: dict[str, list[str]] = {k: [] for k in LABELS}
        loose: list[str] = []
        cur: str | None = None
        for ln in body:
            if SEPARATOR.match(ln):
                cur = None
                continue
            lab = _split_label(ln)
            if lab:
                cur = lab[0]
                if lab[1]:
                    fields[cur].append(lab[1])
                continue
            if not ln.strip():
                if cur == "content":
                    fields["content"].append("")
                elif cur:
                    cur = None            # các trường ngắn kết thúc ở dòng trống, phần sau là lời của model
                continue
            if cur:
                fields[cur].append(ln.rstrip())
            elif not any(fields[k] for k in fields):
                loose.append(ln.rstrip())

        content_lines = _clean_block_tail(fields["content"]) or loose
        if blocks and idx == len(blocks) and content_lines:     # lời nhắc cuối của model dính vào bài cuối
            paras = "\n".join(content_lines).split("\n\n")
            if len(paras) > 1 and CLOSING.search(paras[-1]):
                content_lines = "\n\n".join(paras[:-1]).split("\n")
        content = _plain("\n".join(content_lines))

        when, note = parse_when(head, now)
        if when is None and fields["schedule"]:
            when, note = parse_when(" ".join(fields["schedule"]), now)

        title_rest = HEAD_PREFIX.sub("", head or "")
        title_rest = re.sub(r"\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{4})?|\d{1,2}[:h]\d{2}|\d{1,2}\s*giờ", " ", title_rest)
        title_rest = re.sub(r"[*_#\s—–\-:|,()]+", " ", title_rest).strip()
        topic = _plain(" ".join(fields["topic"])) or title_rest or (content[:60] + "…" if content else "")

        p_warn: list[str] = []
        if len(content) < 20:
            warnings.append(f"Bài {seq}: không thấy nội dung bài viết nên bỏ qua.")
            continue
        if when is None:
            p_warn.append("không có ngày giờ đăng")
        else:
            if note:
                p_warn.append(note)
            if when < now:
                p_warn.append(f"giờ đăng {when:%d/%m/%Y %H:%M} đã qua")
        prompt = re.sub(r"\s+", " ", " ".join(fields["image_prompt"])).strip(" \"'`*")[:1000]
        warnings.extend(f"Bài {seq}: {w}." for w in p_warn)

        posts.append({
            "seq": seq, "topic": topic[:500], "tone": _plain(" ".join(fields["tone"]))[:120] or None,
            "content": content, "outline": _plain("\n".join(fields["outline"])) or None,
            "research": _plain("\n".join(fields["research"])) or None,
            "hashtags": _hashtags(" ".join(fields["hashtags"])) or None,
            "sources": _plain("\n".join(fields["sources"])) or None, "image_prompt": prompt or None,
            "scheduled_at": when,
        })

    if not posts and not warnings:
        warnings.append('Không tìm thấy bài viết nào theo mẫu ("### Bài 1 — ngày giờ" rồi các dòng "**Nội dung bài viết:** ...").')
    return posts, warnings


def public(post: dict[str, Any]) -> dict[str, Any]:
    """Bản dùng được cho JSON (đổi datetime thành chuỗi)."""
    return {k: (v.strftime("%Y-%m-%d %H:%M") if isinstance(v, datetime) else v) for k, v in post.items()}


# ============================================================ CƠ SỞ DỮ LIỆU

def data_dir() -> Path:
    env = _env("FB_DATA_DIR")
    if env:
        return Path(env).expanduser()
    if os.name == "nt":
        base = os.getenv("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "TroLyVvc"
    return Path.home() / ".trolyvvc"


def sqlite_path() -> Path:
    env = _env("FB_DB_PATH")
    return Path(env).expanduser() if env else data_dir() / "data" / "vvc.sqlite3"


def db_label() -> str:
    return f"SQLite {sqlite_path()}"


def _explain(e: Exception) -> str:
    if isinstance(e, sqlite3.Error):
        msg = str(e)
        low = msg.lower()
        if "unable to open" in low or "readonly" in low or "permission" in low:
            return f"Không mở/ghi được file SQLite tại {sqlite_path()}. Kiểm tra quyền thư mục hoặc biến FB_DB_PATH. Lỗi: {msg}"
        if "database is locked" in low:
            return "SQLite đang bị khóa bởi tiến trình khác. Hãy đóng app khác hoặc thử lại sau vài giây."
        if "no such table" in low:
            return f"Chưa có bảng trong SQLite ({msg}). File schema_sqlite.sql sẽ tự tạo bảng; kiểm tra quyền ghi."
        return f"Lỗi SQLite: {msg}"
    return f"Lỗi cơ sở dữ liệu: {str(e)[:200]}"


def _adapt_sql(sql: str) -> str:
    return sql.replace("%s", "?").replace("SUBSTRING(", "substr(")


class _SQLiteCursor:
    def __init__(self, connection: sqlite3.Connection):
        self._cursor = connection.cursor()

    def execute(self, sql: str, args: tuple[Any, ...] = ()) -> sqlite3.Cursor:
        return self._cursor.execute(_adapt_sql(sql), args)

    def fetchone(self) -> dict[str, Any] | None:
        row = self._cursor.fetchone()
        return dict(row) if row is not None else None

    def fetchall(self) -> list[dict[str, Any]]:
        return [dict(row) for row in self._cursor.fetchall()]

    @property
    def lastrowid(self) -> int | None:
        return self._cursor.lastrowid

    @property
    def rowcount(self) -> int:
        return self._cursor.rowcount

    def __enter__(self) -> "_SQLiteCursor":
        return self

    def __exit__(self, *_exc: object) -> bool:
        self._cursor.close()
        return False


class _SQLiteConnection:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(path), timeout=5.0)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        self._conn.execute("PRAGMA journal_mode = WAL")
        self._conn.execute("PRAGMA busy_timeout = 5000")
        candidates = [Path(__file__).with_name("schema_sqlite.sql")]
        if getattr(sys, "frozen", False):
            meipass = getattr(sys, "_MEIPASS", "")
            if meipass:
                candidates.append(Path(meipass) / "schema_sqlite.sql")
            candidates.append(Path(sys.executable).resolve().parent / "schema_sqlite.sql")
            candidates.append(Path(sys.executable).resolve().parent / "_internal" / "schema_sqlite.sql")
        schema = next((candidate for candidate in candidates if candidate.is_file()), None)
        if schema is None:
            raise DbError("Thiếu file schema_sqlite.sql trong bộ cài: " + ", ".join(str(c) for c in candidates))
        self._conn.executescript(schema.read_text(encoding="utf-8"))
        # Nâng cấp DB cũ: thêm cột mới nếu chưa có.
        columns = {row[1] for row in self._conn.execute("PRAGMA table_info(vvc_posts)")}
        for name, ddl in (
            ("outline", "ALTER TABLE vvc_posts ADD COLUMN outline TEXT"),
            ("research", "ALTER TABLE vvc_posts ADD COLUMN research TEXT"),
        ):
            if name not in columns:
                self._conn.execute(ddl)
        self._conn.commit()

    def cursor(self) -> _SQLiteCursor:
        return _SQLiteCursor(self._conn)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


def _connect():
    try:
        return _SQLiteConnection(sqlite_path())
    except DbError:
        raise
    except (sqlite3.Error, OSError, UnicodeDecodeError) as e:
        raise DbError(_explain(e)) from None


def _db_dt(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    return value


def _parse_dt(value: Any) -> Any:
    if isinstance(value, str) and value.strip():
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S"):
            try:
                return datetime.strptime(value[:19], fmt)
            except ValueError:
                pass
    return value


def _jsonable(row: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in row.items():
        if isinstance(value, datetime):
            out[key] = value.strftime("%Y-%m-%d %H:%M")
        elif isinstance(value, str) and key in ("scheduled_at", "created_at", "updated_at"):
            out[key] = value[:16]
        else:
            out[key] = value
    return out


def fingerprint(skill: str | None, post: dict[str, Any]) -> str:
    when = post["scheduled_at"].strftime("%Y-%m-%d %H:%M") if post.get("scheduled_at") else ""
    return hashlib.sha1(f"{skill or ''}|{when}|{_norm(post['topic']).strip()}".encode("utf-8")).hexdigest()


def check_db() -> dict[str, Any]:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS n FROM vvc_posts")
            n = cur.fetchone()["n"]
        return {"ok": True, "engine": "sqlite", "database": db_label(), "posts": n}
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def db_info() -> dict[str, Any]:
    info: dict[str, Any] = {"engine": "sqlite", "database": db_label(), "data_dir": str(data_dir())}
    path = sqlite_path()
    info["path"] = str(path)
    info["exists"] = path.is_file()
    info["size"] = path.stat().st_size if path.is_file() else 0
    info["backups_dir"] = str(data_dir() / "backups")
    try:
        info["posts"] = check_db()["posts"]
    except DbError as e:
        info["posts_error"] = str(e)
    return info


def backup_db() -> dict[str, Any]:
    """Sao lưu SQLite (dùng backup API, an toàn khi đang chạy)."""
    source_path = sqlite_path()
    if not source_path.is_file():
        raise DbError("Chưa có file SQLite để sao lưu. Hãy lưu ít nhất một bài trước.")
    dest_dir = data_dir() / "backups"
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"vvc-{datetime.now():%Y%m%d-%H%M%S-%f}.sqlite3"
    source = sqlite3.connect(str(source_path))
    try:
        target = sqlite3.connect(str(dest))
        try:
            source.backup(target)
        finally:
            target.close()
    finally:
        source.close()
    return {"ok": True, "path": str(dest), "size": dest.stat().st_size}


def restore_db(path: str) -> dict[str, Any]:
    """Phục hồi từ một file trong thư mục backups; tự sao lưu bản hiện tại trước."""
    backups = (data_dir() / "backups").resolve()
    source = Path(path).expanduser().resolve()
    if backups not in source.parents:
        raise DbError("Chỉ phục hồi từ thư mục backups của Trợ Lý Vvc.")
    if not source.is_file() or source.suffix.lower() != ".sqlite3":
        raise DbError("File phục hồi không hợp lệ (cần file .sqlite3 trong thư mục backups).")
    target = sqlite_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    safety = backup_db() if target.is_file() else None
    for suffix in ("-wal", "-shm"):
        side = Path(str(target) + suffix)
        if side.exists():
            side.unlink()
    shutil.copy2(source, target)
    return {"ok": True, "restored": str(target), "safety_backup": safety["path"] if safety else None}


def save_posts(posts: list[dict[str, Any]], skill: str | None = None, source_name: str | None = None) -> dict[str, Any]:
    """Lưu bài ở trạng thái nháp. Lưu lại cùng bài (cùng giờ + chủ đề) thì cập nhật bản nháp, không tạo trùng."""
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("INSERT INTO vvc_batches (skill, source_name) VALUES (%s, %s)", (skill, source_name))
            batch_id = cur.lastrowid
            results: list[dict[str, Any]] = []
            for p in posts:
                fp = fingerprint(skill, p)
                cur.execute("SELECT id, status, image_prompt FROM vvc_posts WHERE fingerprint = %s", (fp,))
                old = cur.fetchone()
                base = {"seq": p["seq"], "topic": p["topic"]}
                if old and old["status"] != "draft":
                    results.append({**base, "id": old["id"], "action": "skipped", "reason": f"đã ở trạng thái {old['status']} nên không ghi đè"})
                elif old:
                    changed = (old["image_prompt"] or "") != (p["image_prompt"] or "")
                    cur.execute(
                        "UPDATE vvc_posts SET batch_id=%s, seq=%s, topic=%s, tone=%s, content=%s, outline=%s, research=%s, "
                        "hashtags=%s, sources=%s, image_prompt=%s, scheduled_at=%s"
                        + (", image_status='none', image_path=NULL, image_error=NULL" if changed else "")
                        + " WHERE id=%s",
                        (batch_id, p["seq"], p["topic"], p["tone"], p["content"],
                         p.get("outline"), p.get("research"), p["hashtags"], p["sources"],
                         p["image_prompt"], _db_dt(p["scheduled_at"]), old["id"]))
                    results.append({**base, "id": old["id"], "action": "updated"})
                else:
                    cur.execute(
                        "INSERT INTO vvc_posts (batch_id, skill, seq, fingerprint, topic, tone, content, outline, research, "
                        "hashtags, sources, image_prompt, scheduled_at) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                        (batch_id, skill, p["seq"], fp, p["topic"], p["tone"], p["content"],
                         p.get("outline"), p.get("research"), p["hashtags"], p["sources"],
                         p["image_prompt"], _db_dt(p["scheduled_at"])))
                    results.append({**base, "id": cur.lastrowid, "action": "created"})
        conn.commit()
    except DbError:
        conn.rollback()
        raise
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()
    count = lambda a: sum(1 for r in results if r["action"] == a)  # noqa: E731
    return {"batch_id": batch_id, "created": count("created"), "updated": count("updated"), "skipped": count("skipped"), "results": results}


def list_posts(status: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            sql = ("SELECT id, batch_id, skill, seq, topic, tone, SUBSTRING(content, 1, 200) AS preview, scheduled_at, status, image_status, image_path, image_prompt "
                   "FROM vvc_posts" + (" WHERE status = %s" if status else "") + " ORDER BY scheduled_at IS NULL, scheduled_at, id LIMIT %s")
            cur.execute(sql, ((status, int(limit)) if status else (int(limit),)))
            return [_jsonable(r) for r in cur.fetchall()]
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


# ============================================================ SỬA / XÓA / ĐẾM BÀI

STATUSES = ("draft", "approved", "scheduled", "published", "failed", "rejected")
LOCKED_STATUSES = ("scheduled", "published")


def counts_by_status() -> dict[str, int]:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT status, COUNT(*) AS n FROM vvc_posts GROUP BY status")
            rows = cur.fetchall()
        counts = {status: 0 for status in STATUSES}
        for row in rows:
            counts[str(row["status"])] = int(row["n"])
        counts["all"] = sum(counts.values())
        return counts
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def get_post(post_id: int) -> dict[str, Any] | None:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM vvc_posts WHERE id = %s", (int(post_id),))
            row = cur.fetchone()
            return _jsonable(row) if row else None
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def set_status(post_id: int, status: str) -> dict[str, Any]:
    """Đổi trạng thái duyệt: draft / approved / rejected. Không đổi bài đã gửi Meta."""
    if status not in ("draft", "approved", "rejected"):
        raise DbError("Trạng thái duyệt không hợp lệ.")
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT status FROM vvc_posts WHERE id = %s", (int(post_id),))
            row = cur.fetchone()
            if not row:
                raise DbError(f"Không tìm thấy bài số {post_id}.")
            if row["status"] in LOCKED_STATUSES:
                raise DbError("Bài đã gửi lên Meta nên không đổi trạng thái duyệt được nữa.")
            cur.execute("UPDATE vvc_posts SET status=%s WHERE id=%s", (status, int(post_id)))
        conn.commit()
    except DbError:
        conn.rollback()
        raise
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()
    return get_post(post_id) or {}


BRAND_FIELDS = ("name", "audience", "tone", "signature", "cta", "dos", "donts", "hashtags")


def get_brand() -> dict[str, Any]:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, audience, tone, signature, cta, dos, donts, hashtags, updated_at FROM vvc_brand WHERE id = 1")
            row = cur.fetchone()
        if not row:
            return {key: "" for key in BRAND_FIELDS}
        return {key: (row.get(key) or "") for key in BRAND_FIELDS}
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def save_brand(fields: dict[str, Any]) -> dict[str, Any]:
    values = {key: str(fields.get(key) or "").strip()[:4000] for key in BRAND_FIELDS}
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE vvc_brand SET name=%s, audience=%s, tone=%s, signature=%s, cta=%s, "
                "dos=%s, donts=%s, hashtags=%s, updated_at=CURRENT_TIMESTAMP WHERE id=1",
                tuple(values[key] for key in BRAND_FIELDS),
            )
            cur.execute("SELECT id FROM vvc_brand WHERE id = 1")
            if not cur.fetchone():
                cur.execute(
                    "INSERT INTO vvc_brand (id, name, audience, tone, signature, cta, dos, donts, hashtags) "
                    "VALUES (1,%s,%s,%s,%s,%s,%s,%s,%s)",
                    tuple(values[key] for key in BRAND_FIELDS),
                )
        conn.commit()
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()
    return get_brand()


def brand_prompt(brand: dict[str, Any] | None) -> str:
    brand = brand or {}
    rows = [(key, str(brand.get(key) or "").strip()) for key in BRAND_FIELDS]
    if not any(value for _, value in rows):
        return ""
    labels = {
        "name": "Tên thương hiệu/fanpage",
        "audience": "Khách hàng mục tiêu",
        "tone": "Giọng văn bắt buộc",
        "signature": "Chữ ký/đặc điểm nhận diện",
        "cta": "CTA ưu tiên",
        "dos": "Nên làm",
        "donts": "Không được làm",
        "hashtags": "Hashtag mặc định",
    }
    lines = ["HỒ SƠ THƯƠNG HIỆU (ưu tiên khi viết nội dung fanpage):"]
    for key, value in rows:
        if value:
            lines.append(f"- {labels[key]}: {value}")
    lines.append(
        "Viết đúng hồ sơ này; không bịa số liệu/nguồn; không tự đăng lên Meta; "
        "chỉ dùng ảnh do người dùng cung cấp, không tự tạo ảnh nếu người dùng chưa yêu cầu."
    )
    return "\n".join(lines)


def _input_dt(value: Any) -> datetime | None:
    if value is None or str(value).strip() == "":
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).strip().replace("T", " ")
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(text[:19], fmt)
        except ValueError:
            pass
    raise DbError("Giờ đăng không hợp lệ (cần dạng YYYY-MM-DDTHH:MM).")


def update_post(post_id: int, fields: dict[str, Any]) -> dict[str, Any]:
    """Cập nhật các trường người dùng sửa. Bài đã gửi Meta thì không sửa."""
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT status FROM vvc_posts WHERE id = %s", (int(post_id),))
            row = cur.fetchone()
            if not row:
                raise DbError(f"Không tìm thấy bài số {post_id}.")
            if row["status"] in LOCKED_STATUSES:
                raise DbError("Bài đã gửi lên Meta nên không sửa được nữa.")

            editable = ("topic", "tone", "content", "outline", "research", "hashtags", "sources", "image_prompt", "scheduled_at")
            sets: list[str] = []
            args: list[Any] = []
            for key in editable:
                if key not in fields:
                    continue
                value = fields[key]
                if key in ("topic", "content"):
                    value = str(value or "").strip()
                    if not value:
                        raise DbError("Chủ đề và nội dung bài không được để trống.")
                elif key == "scheduled_at":
                    value = _db_dt(_input_dt(value))
                else:
                    value = str(value).strip() if value is not None else ""
                    value = value or None
                sets.append(f"{key}=%s")
                args.append(value)

            if not sets:
                return get_post(post_id) or {}
            if row["status"] == "approved":
                sets.append("status='draft'")     # sửa nội dung đã duyệt thì phải duyệt lại
            cur.execute("UPDATE vvc_posts SET " + ", ".join(sets) + " WHERE id=%s", (*args, int(post_id)))
        conn.commit()
    except DbError:
        conn.rollback()
        raise
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()
    return get_post(post_id) or {}


def _media_root() -> Path:
    try:
        import image_worker
        return image_worker.media_dir().resolve()
    except Exception as e:  # noqa: BLE001
        raise DbError(f"Không xác định được thư mục ảnh: {e}") from None


def set_post_image(post_id: int, path: str) -> dict[str, Any]:
    """Gán một ảnh có sẵn trong thư mục media cho bài."""
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT status FROM vvc_posts WHERE id = %s", (int(post_id),))
            row = cur.fetchone()
            if not row:
                raise DbError(f"Không tìm thấy bài số {post_id}.")
            if row["status"] in LOCKED_STATUSES:
                raise DbError("Bài đã gửi lên Meta nên không đổi ảnh được nữa.")
    except DbError:
        raise
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()

    root = _media_root()
    full = (root / str(path)).resolve()
    if root not in full.parents or not full.is_file():
        raise DbError("Ảnh không nằm trong thư mục media hoặc không tồn tại.")
    set_image(post_id, "done", str(path))
    return get_post(post_id) or {}


def delete_post(post_id: int) -> dict[str, Any]:
    """Xóa bài; xóa file ảnh nếu không còn bài nào dùng ảnh đó."""
    conn = _connect()
    image_path: str | None = None
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, image_path FROM vvc_posts WHERE id = %s", (int(post_id),))
            row = cur.fetchone()
            if not row:
                raise DbError(f"Không tìm thấy bài số {post_id}.")
            image_path = row.get("image_path")
            cur.execute("DELETE FROM vvc_posts WHERE id = %s", (int(post_id),))
        conn.commit()
    except DbError:
        conn.rollback()
        raise
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()

    image_removed = False
    if image_path:
        conn = _connect()
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) AS n FROM vvc_posts WHERE image_path = %s", (image_path,))
                still_used = int(cur.fetchone()["n"]) > 0
        except Exception:  # noqa: BLE001
            still_used = True
        finally:
            conn.close()
        if not still_used:
            try:
                root = _media_root()
                full = (root / image_path).resolve()
                if root in full.parents and full.is_file():
                    full.unlink()
                    image_removed = True
            except (DbError, OSError):
                pass
    return {"ok": True, "deleted": int(post_id), "image_removed": image_removed}


# ============================================================ ẢNH CỦA BÀI VIẾT

def select_for_images(post_ids: list[int] | None = None, batch_id: int | None = None, only_missing: bool = True, limit: int = 200) -> list[dict[str, Any]]:
    """Các bài có prompt ảnh và cần tạo ảnh (chưa có ảnh, hoặc đang lỗi / dang dở)."""
    conds = ["image_prompt IS NOT NULL", "image_prompt <> ''", "status NOT IN ('published', 'rejected')"]
    params: list[Any] = []
    if post_ids:
        conds.append("id IN (" + ",".join(["%s"] * len(post_ids)) + ")")
        params += [int(i) for i in post_ids]
    elif batch_id:
        conds.append("batch_id = %s")
        params.append(int(batch_id))
    if only_missing:
        conds.append("image_status <> 'done'")
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, topic, image_prompt FROM vvc_posts WHERE " + " AND ".join(conds) +
                        " ORDER BY scheduled_at IS NULL, scheduled_at, id LIMIT %s", (*params, int(limit)))
            return list(cur.fetchall())
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def mark_queued(ids: list[int]) -> None:
    if not ids:
        return
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("UPDATE vvc_posts SET image_status='queued', image_error=NULL WHERE id IN (" + ",".join(["%s"] * len(ids)) + ")", tuple(int(i) for i in ids))
        conn.commit()
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def set_image(post_id: int, status: str, path: str | None = None, error: str | None = None) -> None:
    """status: none | queued | generating | done | failed"""
    if status not in ("none", "queued", "generating", "done", "failed"):
        raise DbError(f"Trạng thái ảnh không hợp lệ: {status}")
    conn = _connect()
    try:
        with conn.cursor() as cur:
            sql = ("UPDATE vvc_posts SET image_status=%s, image_error=%s"
                   + (", image_path=%s" if path is not None else "")
                   + ", status=CASE WHEN status='approved' THEN 'draft' ELSE status END WHERE id=%s")
            args: tuple[Any, ...] = (status, (error or "")[:500] or None) + ((path,) if path is not None else ()) + (int(post_id),)
            cur.execute(sql, args)
        conn.commit()
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


# ============================================================ GỬI LÊN META

def get_post_for_meta(post_id: int) -> dict[str, Any] | None:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, topic, content, hashtags, scheduled_at, status, image_status, image_path, meta_post_id "
                        "FROM vvc_posts WHERE id = %s", (int(post_id),))
            row = cur.fetchone()
            if row:
                row["scheduled_at"] = _parse_dt(row.get("scheduled_at"))
            return row
    except Exception as e:  # noqa: BLE001
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def mark_sent(post_id: int, meta_post_id: str) -> None:
    """Bài đã được Meta nhận và hẹn giờ."""
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("UPDATE vvc_posts SET status='scheduled', meta_post_id=%s, meta_error=NULL WHERE id=%s", (str(meta_post_id)[:100], int(post_id)))
        conn.commit()
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()


def mark_send_failed(post_id: int, error: str) -> None:
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute("UPDATE vvc_posts SET status='failed', meta_error=%s WHERE id=%s AND status NOT IN ('scheduled', 'published')", (str(error)[:2000], int(post_id)))
        conn.commit()
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        raise DbError(_explain(e)) from None
    finally:
        conn.close()