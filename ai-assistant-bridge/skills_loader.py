"""Skill v2: mỗi skill là một gói quy trình + allowlist công cụ.

Cấu trúc:
    skills/<tên>/SKILL.md
    skills/<tên>/.history/<thời-gian>-<version>.md   (bản cũ để rollback)

Frontmatter hỗ trợ:
    description: mô tả ngắn
    version: 1.0.0
    tools: security_scan, security_fix, security_undo
    permissions: read, approval, desktop, browser, web
    web: true
    dry_run: true

Gọi skill: /<tên> [--dry-run] nội dung yêu cầu
- tools rỗng hoặc "all" = không giới hạn (tương thích skill cũ).
- tools: none = không được gọi công cụ.
- tools: web = skill cũ, bật web và không giới hạn công cụ.
- --dry-run: chỉ cho công cụ chỉ-đọc; chặn ghi/thao tác.
"""
from __future__ import annotations

import json
import os
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
INVOKE_RE = re.compile(r"^/([a-z0-9][a-z0-9_-]{0,63})(?=\s|$)[ \t]*(.*)$", re.S)
DRY_RE = re.compile(r"(?:^|\s)--dry-run\b", re.I)
MAX_BODY = 20000
MAX_IMPORT = 80000
VERSION_RE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z._-]{0,31}$")
WORKFLOW_RE = re.compile(r"```workflow[ \t]*\r?\n(.*?)\r?\n```", re.S | re.I)


def skills_dir() -> Path:
    return Path(os.getenv("SKILLS_DIR", "").strip() or Path(__file__).with_name("skills"))


def _parse(text: str) -> tuple[dict[str, str], str]:
    text = text.lstrip("﻿")
    meta: dict[str, str] = {}
    m = re.match(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*\r?\n?", text, re.S)
    if not m:
        return meta, text.strip()
    for line in m.group(1).splitlines():
        if ":" in line and not line.lstrip().startswith("#"):
            k, _, v = line.partition(":")
            meta[k.strip().lower()] = re.sub(r"\s+#.*$", "", v).strip().strip("\"'")
    return meta, text[m.end():].strip()


def _bool(value: str, default: bool = False) -> bool:
    low = str(value or "").strip().lower()
    if low in {"true", "yes", "1", "on"}:
        return True
    if low in {"false", "no", "0", "off"}:
        return False
    return default


def _split(value: str) -> list[str]:
    return [part for part in re.split(r"[,\s]+", str(value or "").strip()) if part]


def _tools(meta: dict[str, str]) -> tuple[list[str], bool, bool]:
    """Trả (allowlist, allow_all, web)."""
    raw = _split(meta.get("tools", ""))
    web = _bool(meta.get("web", "")) or any(item.lower() == "web" for item in raw)
    items = [item for item in raw if item.lower() != "web"]
    if not items:
        return [], True, web
    if any(item.lower() in {"all", "*"} for item in items):
        return [], True, web
    if len(items) == 1 and items[0].lower() == "none":
        return [], False, web
    return [item for item in items if item], False, web


def _workflow(body: str) -> tuple[dict[str, Any] | None, str]:
    match = WORKFLOW_RE.search(body or "")
    if not match:
        return None, ""
    try:
        data = json.loads(match.group(1))
    except (ValueError, TypeError) as exc:
        return None, f"WORKFLOW JSON lỗi: {exc}"
    if not isinstance(data, dict):
        return None, "WORKFLOW phải là một object JSON."
    return data, ""


def _skill_dir(name: str) -> Path | None:
    if not NAME_RE.match(name or ""):
        return None
    root = skills_dir().resolve()
    path = (root / name).resolve()
    if path != root and root not in path.parents:
        return None
    return path


def get_skill(name: str) -> dict[str, Any] | None:
    folder = _skill_dir(name)
    if folder is None:
        return None
    path = folder / "SKILL.md"
    if not path.is_file():
        return None
    try:
        raw = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    meta, body = _parse(raw)
    tools, allow_all, web = _tools(meta)
    workflow, workflow_error = _workflow(body)
    body_clean = WORKFLOW_RE.sub("", body).strip() if workflow else body
    return {
        "name": name,
        "description": meta.get("description", ""),
        "version": str(meta.get("version") or "1.0.0")[:32],
        "tools": tools,
        "allow_all": allow_all,
        "permissions": _split(meta.get("permissions", "")),
        "web": web,
        "dry_run": _bool(meta.get("dry_run", ""), True),
        "body": body_clean[:MAX_BODY],
        "raw": raw[:MAX_IMPORT],
        "workflow": workflow,
        "workflow_error": workflow_error,
    }


def list_skills() -> list[dict[str, Any]]:
    root = skills_dir()
    out: list[dict[str, Any]] = []
    if root.is_dir():
        for folder in sorted(root.iterdir()):
            if not folder.is_dir() or folder.name.startswith("."):
                continue
            skill = get_skill(folder.name)
            if skill:
                out.append({
                    "name": skill["name"],
                    "description": skill["description"],
                    "version": skill["version"],
                    "tools": skill["tools"],
                    "allow_all": skill["allow_all"],
                    "permissions": skill["permissions"],
                    "web": skill["web"],
                    "dry_run": skill["dry_run"],
                    "workflow": bool(skill.get("workflow")),
                    "workflow_steps": len((skill.get("workflow") or {}).get("steps") or []),
                    "workflow_error": skill.get("workflow_error", ""),
                })
    return out


def apply_skill(messages: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Tìm skill gần nhất; hỗ trợ --dry-run; bỏ phần /tên khỏi tin nhắn.

    fresh_invocation=True chỉ khi tin nhắn người dùng CUỐI CÙNG bắt đầu bằng /skill.
    Nhờ vậy một skill đã gọi trước đó vẫn giữ ngữ cảnh, nhưng không khởi động lại
    Skill Runner ở mỗi lượt trả lời tiếp theo.
    """
    out = [dict(m) for m in messages]
    active = None
    user_indexes = [i for i, m in enumerate(out) if m.get("role") == "user"]
    last_user = user_indexes[-1] if user_indexes else -1
    for index, message in enumerate(out):
        if message.get("role") != "user":
            continue
        hit = INVOKE_RE.match(str(message.get("content") or "").lstrip())
        skill = get_skill(hit.group(1)) if hit else None
        if not skill:
            continue
        rest = hit.group(2).strip()
        dry_run = bool(DRY_RE.search(rest))
        rest = DRY_RE.sub(" ", rest, count=1).strip()
        skill["dry_run_requested"] = dry_run
        skill["fresh_invocation"] = index == last_user
        active = skill
        if not rest:
            rest = "(Đã gửi file đính kèm cho skill)" if message.get("attachments") else f"(Chạy skill /{skill['name']})"
        message["content"] = rest
    return out, active


def skill_prompt(skill: dict[str, Any]) -> str:
    tools = "không giới hạn" if skill.get("allow_all") else (", ".join(skill.get("tools") or []) or "none")
    lines = [
        f"ĐANG DÙNG SKILL /{skill['name']} v{skill.get('version', '1.0.0')}"
        + (f": {skill['description']}" if skill.get("description") else ""),
        f"Công cụ được phép: {tools}.",
    ]
    if skill.get("permissions"):
        lines.append("Quyền khai báo: " + ", ".join(skill.get("permissions") or []) + ".")
    if skill.get("web"):
        lines.append("Được bật tra cứu web cho skill này.")
    if skill.get("dry_run_requested"):
        lines.append(
            "DRY-RUN: chỉ lập kế hoạch và xem trước. Chỉ được dùng công cụ chỉ-đọc; "
            "tuyệt đối không ghi/sửa/xóa, không bấm/gõ/gửi, không tạo ảnh. "
            "Nêu rõ từng bước, công cụ dự kiến và tiêu chí đạt; chờ người dùng xác nhận."
        )
    steps = (skill.get("workflow") or {}).get("steps")
    if isinstance(steps, list) and steps:
        lines.append(f"Skill Runner sẽ chạy quy trình cố định {len(steps)} bước; không đổi thứ tự, không nhảy bước.")
    if skill.get("workflow_error"):
        lines.append("Cảnh báo workflow: " + str(skill["workflow_error"])[:300])
    lines.append("Hãy làm theo playbook dưới đây cho yêu cầu của người dùng.")
    lines.append("---")
    lines.append(skill["body"])
    lines.append("---")
    return "\n".join(lines)


def export_skill(name: str) -> dict[str, Any] | None:
    skill = get_skill(name)
    if not skill:
        return None
    return {
        "name": skill["name"],
        "version": skill["version"],
        "description": skill["description"],
        "tools": skill["tools"],
        "allow_all": skill["allow_all"],
        "permissions": skill["permissions"],
        "web": skill["web"],
        "dry_run": skill["dry_run"],
        "workflow": skill.get("workflow"),
        "workflow_error": skill.get("workflow_error", ""),
        "text": skill["raw"],
    }


def _known_tools() -> set[str]:
    try:
        import tool_gateway
        known = set(tool_gateway.TOOL_DEFS)
    except Exception:  # noqa: BLE001
        known = set()
    return known | {"web", "web_extract", "search"}


def _safe_archive_name(name: str) -> bool:
    return bool(re.match(r"^[0-9A-Za-z._-]{1,80}\.md$", name or ""))


def versions(name: str) -> list[dict[str, str]]:
    folder = _skill_dir(name)
    if folder is None:
        return []
    current = get_skill(name)
    rows: list[dict[str, str]] = []
    if current:
        rows.append({"archive": "", "version": current["version"], "current": "1"})
    history = folder / ".history"
    if history.is_dir():
        for path in sorted(history.glob("*.md"), reverse=True):
            meta, _ = _parse(path.read_text(encoding="utf-8", errors="ignore"))
            rows.append({"archive": path.name, "version": str(meta.get("version") or "?"), "current": ""})
    return rows


def _archive_current(folder: Path) -> None:
    current = folder / "SKILL.md"
    if not current.is_file():
        return
    meta, _ = _parse(current.read_text(encoding="utf-8", errors="ignore"))
    version = str(meta.get("version") or "0.0.0")
    history = folder / ".history"
    history.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = history / f"{stamp}-{version}.md"
    n = 1
    while target.exists():
        n += 1
        target = history / f"{stamp}-{version}-{n}.md"
    shutil.copy2(current, target)


def import_skill(name: str, text: str, dry_run: bool = False) -> dict[str, Any]:
    folder = _skill_dir(name)
    if folder is None:
        raise ValueError("Tên skill không hợp lệ (chữ thường, số, gạch ngang/gạch dưới).")
    raw = str(text or "").lstrip("﻿")
    if not raw.strip():
        raise ValueError("Nội dung SKILL.md đang trống.")
    if len(raw.encode("utf-8")) > MAX_IMPORT:
        raise ValueError(f"Nội dung skill vượt giới hạn {MAX_IMPORT} byte.")
    meta, body = _parse(raw)
    if not meta.get("description"):
        raise ValueError("Thiếu 'description' trong frontmatter.")
    version = str(meta.get("version") or "1.0.0")
    if not VERSION_RE.match(version):
        raise ValueError("Version không hợp lệ.")
    tools, allow_all, web = _tools(meta)
    if not allow_all:
        known = _known_tools()
        unknown = [tool for tool in tools if tool not in known]
        if unknown:
            raise ValueError("Công cụ chưa tồn tại trong registry: " + ", ".join(unknown))
    parsed = {
        "name": name,
        "description": meta.get("description", ""),
        "version": version,
        "tools": tools,
        "allow_all": allow_all,
        "permissions": _split(meta.get("permissions", "")),
        "web": web,
        "dry_run": _bool(meta.get("dry_run", ""), True),
        "body": body[:MAX_BODY],
        "warnings": [],
    }
    if len(body) > MAX_BODY:
        parsed["warnings"].append(f"Nội dung dài hơn {MAX_BODY} ký tự sẽ bị cắt khi dùng.")
    if dry_run:
        parsed["text"] = raw
        parsed["preview"] = True
        return parsed
    folder.mkdir(parents=True, exist_ok=True)
    _archive_current(folder)
    target = folder / "SKILL.md"
    tmp = target.with_suffix(".tmp")
    tmp.write_text(raw, encoding="utf-8")
    tmp.replace(target)
    parsed["preview"] = False
    return parsed


def delete_skill(name: str) -> dict[str, str]:
    """Ẩn/xóa skill khỏi danh sách bằng cách chuyển vào skills/.trash (có thể khôi phục thủ công)."""
    folder = _skill_dir(name)
    if folder is None or not (folder / "SKILL.md").is_file():
        raise ValueError("Không tìm thấy skill.")
    root = skills_dir().resolve()
    trash = root / ".trash"
    trash.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = trash / f"{name}-{stamp}"
    n = 1
    while target.exists():
        n += 1
        target = trash / f"{name}-{stamp}-{n}"
    shutil.move(str(folder), str(target))
    return {"name": name, "trash": str(target)}


def rollback_skill(name: str, archive: str) -> dict[str, Any]:
    folder = _skill_dir(name)
    if folder is None or not _safe_archive_name(archive):
        raise ValueError("Bản lưu không hợp lệ.")
    path = (folder / ".history" / archive).resolve()
    history = (folder / ".history").resolve()
    if history not in path.parents or not path.is_file():
        raise ValueError("Không tìm thấy bản lưu.")
    text = path.read_text(encoding="utf-8")
    return import_skill(name, text, dry_run=False)