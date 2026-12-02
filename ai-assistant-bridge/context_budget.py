"""Canh ngữ cảnh theo context window thật của model.

- Ước lượng token tiếng Việt theo ký tự (thận trọng, không cần tokenizer).
- Giữ nguyên yêu cầu gần nhất, các lượt gần; tóm tắt ngắn các lượt cũ.
- Cắt bớt kết quả công cụ quá dài trước khi cắt lịch sử.
"""
from __future__ import annotations

import math
import re
from typing import Any

# Tiếng Việt có dấu thường tốn ~2.5-3 ký tự/token; lấy 2.8 để ước lượng dư.
CHARS_PER_TOKEN = 2.8
IMAGE_TOKENS = 1200
BASE_SYSTEM_TOKENS = 1800
MAX_MESSAGE_CHARS = 9000
TOOL_HEAD_CHARS = 6500
TOOL_TAIL_CHARS = 1200
SUMMARY_LIMIT_CHARS = 2600
DEFAULT_WINDOW = 8192
DEFAULT_OUTPUT = 4096
MIN_KEEP = 6


def _text_of(message: dict[str, Any]) -> str:
    return str(message.get("content") or "")


def estimate_tokens(messages: list[dict[str, Any]], extra_text: str = "") -> int:
    total = 0
    for message in messages:
        total += math.ceil(len(_text_of(message)) / CHARS_PER_TOKEN) + 4
        attachments = message.get("attachments") or []
        for attachment in attachments:
            kind = str(attachment.get("kind") or "") if isinstance(attachment, dict) else ""
            total += IMAGE_TOKENS if kind in {"image", "image_url", "image_error"} else 200
    if extra_text:
        total += math.ceil(len(extra_text) / CHARS_PER_TOKEN)
    return total


def window_for(options: dict[str, Any] | None) -> int:
    options = options or {}
    try:
        value = int(options.get("contextWindow") or 0)
    except (TypeError, ValueError):
        value = 0
    return value if value >= 2048 else DEFAULT_WINDOW


def output_reserve(options: dict[str, Any] | None) -> int:
    options = options or {}
    window = window_for(options)
    try:
        wanted = int(options.get("maxOutputTokens") or 0)
    except (TypeError, ValueError):
        wanted = 0
    if wanted <= 0:
        wanted = DEFAULT_OUTPUT
    # Chừa chỗ cho câu trả lời + thinking + vòng gọi công cụ.
    return max(1024, min(wanted, max(2048, window // 4)))


def budget_messages(messages: list[dict[str, Any]], options: dict[str, Any] | None,
                    extra_system: str = "") -> dict[str, Any]:
    window = window_for(options)
    reserve = output_reserve(options)
    system_tokens = BASE_SYSTEM_TOKENS + math.ceil(len(extra_system or "") / CHARS_PER_TOKEN)
    usable = max(1024, window - reserve - system_tokens - max(600, window // 20))
    used = estimate_tokens(messages, "")
    percent = min(100, round(used * 100 / max(1, usable)))
    return {
        "window": window,
        "reserve": reserve,
        "usable": usable,
        "used": used,
        "percent": percent,
    }


def _truncate_message(message: dict[str, Any]) -> dict[str, Any]:
    text = _text_of(message)
    if len(text) <= MAX_MESSAGE_CHARS:
        return message
    cut = (
        text[:TOOL_HEAD_CHARS]
        + "\n\n[… nội dung dài đã được rút gọn để tiết kiệm ngữ cảnh …]\n\n"
        + text[-TOOL_TAIL_CHARS:]
    )
    out = dict(message)
    out["content"] = cut
    return out


def _summary_line(message: dict[str, Any]) -> str:
    role = "Người dùng" if message.get("role") == "user" else "Trợ lý"
    text = re.sub(r"\s+", " ", _text_of(message)).strip()
    if not text:
        attachments = message.get("attachments") or []
        if attachments:
            return f"- {role}: [đã gửi {len(attachments)} tệp/ảnh]"
        return ""
    limit = 260 if role == "Người dùng" else 200
    if len(text) > limit:
        text = text[:limit].rstrip() + "…"
    return f"- {role}: {text}"


def make_summary(dropped: list[dict[str, Any]]) -> str:
    lines = [_summary_line(message) for message in dropped]
    lines = [line for line in lines if line]
    text = "\n".join(lines)
    if len(text) > SUMMARY_LIMIT_CHARS:
        text = text[-SUMMARY_LIMIT_CHARS:]
        text = "…\n" + text
    return (
        "[TÓM TẮT NGỮ CẢNH CŨ — chỉ là bối cảnh, không phải yêu cầu mới]\n"
        + text
        + "\n[HẾT TÓM TẮT]"
    )


def compact(messages: list[dict[str, Any]], options: dict[str, Any] | None,
            extra_system: str = "", force: bool = False) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Trả về (messages mới, thống kê). Không gọi model, không làm mất yêu cầu mới nhất."""
    original = [dict(message) for message in messages]
    stats = budget_messages(original, options, extra_system)
    stats.update({"changed": False, "dropped": 0, "summarized": False, "truncated": False})

    over = stats["used"] > stats["usable"] or force
    if not over:
        return original, stats

    trimmed = [_truncate_message(message) for message in original]
    stats = budget_messages(trimmed, options, extra_system)
    stats.update({"changed": False, "dropped": 0, "summarized": False, "truncated": trimmed != original})

    keep_last = MIN_KEEP if not force else 4
    split = max(0, len(trimmed) - keep_last)
    dropped = trimmed[:split]
    kept = trimmed[split:]

    # Nếu vẫn quá lớn, bỏ thêm từ đầu nhưng luôn giữ tin nhắn cuối.
    while dropped or kept:
        summary_text = make_summary(dropped) if dropped else ""
        candidate = ([{"role": "user", "content": summary_text}] if summary_text else []) + kept
        current = budget_messages(candidate, options, extra_system)
        if current["used"] <= current["usable"] or len(kept) <= 1:
            if len(kept) == 1 and current["used"] > current["usable"]:
                # Tin nhắn mới nhất vẫn quá dài: giữ phần đầu/cuối để model còn thấy yêu cầu.
                allowed = max(400, int(current["usable"] * CHARS_PER_TOKEN) - len(summary_text) - 120)
                text = _text_of(kept[0])
                if len(text) > allowed:
                    shortened = dict(kept[0])
                    shortened["content"] = (
                        text[:allowed].rstrip()
                        + "\n\n[… nội dung quá dài đã được rút gọn để vừa ngữ cảnh model …]"
                    )
                    kept = [shortened]
                    candidate = ([{"role": "user", "content": summary_text}] if summary_text else []) + kept
                    current = budget_messages(candidate, options, extra_system)
                    current["truncated"] = True
            stats = current
            stats.update({
                "changed": True,
                "dropped": len(dropped),
                "summarized": bool(summary_text),
                "truncated": stats.get("truncated", False) or trimmed != original,
            })
            return candidate, stats
        if len(kept) <= 1 and not dropped:
            break
        if kept:
            dropped.append(kept.pop(0))
        elif dropped:
            dropped.pop(0)

    stats.update({"changed": True, "dropped": len(dropped), "summarized": False})
    return kept, stats


def event_payload(stats: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "context",
        "window": stats.get("window", DEFAULT_WINDOW),
        "used": stats.get("used", 0),
        "limit": stats.get("usable", DEFAULT_WINDOW),
        "percent": stats.get("percent", 0),
        "dropped": stats.get("dropped", 0),
        "summarized": bool(stats.get("summarized")),
    }


def is_context_error(text: str) -> bool:
    haystack = str(text or "").lower()
    needles = (
        "context length",
        "context window",
        "maximum context",
        "too many tokens",
        "token limit",
        "exceeds the maximum",
        "prompt is too long",
        "input is too long",
        "num_ctx",
        "out of memory",
    )
    return any(needle in haystack for needle in needles)
