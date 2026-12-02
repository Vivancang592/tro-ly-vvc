"""Phần 21: Tool Registry + Model/Tool Router theo miền.

Nguyên tắc:
- Không tự đổi model người dùng đã chọn. Router chỉ phân loại miền, gợi ý
  công cụ/fallback và chỉ ra khi model hiện tại có thể không đủ khả năng.
- Tool metadata lấy từ TOOL_DEFS + bảng DOMAIN_TOOLS/FALLBACKS bên dưới.
- Benchmark chỉ đo khả dụng/độ trễ cục bộ, không gọi API model/cloud.
"""
from __future__ import annotations

import os
import re
import time
from typing import Any

DOMAIN_LABEL = {
    "security": "Bảo mật",
    "desktop": "Thao tác thiết bị",
    "guide": "Hướng dẫn màn hình",
    "browser": "Trình duyệt",
    "vision": "Ảnh / thị giác",
    "video": "Video",
    "capcut": "CapCut",
    "content": "Nội dung fanpage",
    "lead": "Lead / kinh doanh",
    "files": "Tệp / workspace",
    "general": "Chung",
}

DOMAIN_TOOLS: dict[str, list[str]] = {
    "security": ["security_scan", "security_fix", "security_undo"],
    "desktop": [
        "desktop_windows", "desktop_uia_tree", "desktop_find_element", "desktop_screenshot",
        "desktop_ocr", "desktop_wait", "desktop_click", "desktop_type", "desktop_key",
        "desktop_scroll", "desktop_window", "desktop_verify", "desktop_send", "desktop_drag",
        "desktop_open_url",
    ],
    "guide": ["desktop_windows", "desktop_uia_tree", "desktop_find_element", "desktop_screenshot", "desktop_ocr", "guide_locate", "guide_step", "guide_overlay", "guide_wait_click", "guide_verify", "guide_clear"],
    "browser": ["browser_snapshot", "browser_act", "browser_navigate", "browser_highlight", "browser_verify", "browser_status", "web_extract"],
    "vision": ["vision_analyze", "ocr_image", "screen_region_capture", "attachment_ingest", "generate_image"],
    "video": ["video_probe", "video_scenes", "video_frame_extract", "video_transcribe", "video_plan"],
    "capcut": ["capcut_detect", "capcut_requirements", "capcut_project", "capcut_apply", "capcut_export", "capcut_verify"],
    "content": ["web_extract", "read_file", "list_dir", "write_file", "edit_file", "show_file", "save_fanpage_posts", "generate_image"],
    "lead": ["web_extract", "read_file", "list_dir", "write_file", "edit_file", "show_file", "save_leads", "update_lead"],
    "files": ["read_file", "list_dir", "write_file", "edit_file", "show_file", "move", "delete"],
    "general": [],
}

FALLBACKS: dict[str, list[str]] = {
    "desktop_uia_tree": ["desktop_screenshot", "desktop_ocr"],
    "desktop_find_element": ["desktop_uia_tree", "desktop_screenshot"],
    "desktop_ocr": ["desktop_screenshot", "vision_analyze"],
    "desktop_screenshot": ["desktop_ocr"],
    "desktop_wait": ["desktop_uia_tree", "desktop_screenshot"],
    "browser_act": ["browser_snapshot", "browser_verify"],
    "browser_navigate": ["browser_snapshot"],
    "browser_verify": ["browser_snapshot"],
    "vision_analyze": ["ocr_image", "desktop_screenshot"],
    "ocr_image": ["desktop_ocr", "vision_analyze"],
    "video_scenes": ["video_probe"],
    "video_frame_extract": ["video_probe"],
    "capcut_project": ["video_plan", "guide_step"],
    "capcut_apply": ["video_plan", "guide_overlay"],
    "capcut_export": ["guide_step", "desktop_verify"],
    "web_extract": ["browser_snapshot"],
    "generate_image": ["vision_analyze"],
}

SKILL_DOMAIN = {
    "security": "security", "desktop-act": "desktop", "guide": "guide", "browser": "browser",
    "vision": "vision", "video": "video", "capcut": "capcut", "content": "content",
    "lead-gen": "lead",
}

KEYWORDS: dict[str, list[tuple[str, int]]] = {
    "security": [("bảo mật", 3), ("bao mat", 3), ("defender", 3), ("firewall", 2), ("uac", 2), ("bitlocker", 3), ("virus", 2), ("quét máy", 3), ("quét bảo mật", 4)],
    "desktop": [("mở ứng dụng", 2), ("mở app", 2), ("bấm", 2), ("gõ", 2), ("nhập vào", 2), ("cửa sổ", 2), ("notepad", 3), ("excel", 2), ("word", 2), ("máy tính", 1), ("chuột", 2), ("phím", 2), ("kéo", 1), ("thao tác", 2), ("tự động", 1)],
    "guide": [("hướng dẫn", 4), ("chỉ tôi", 3), ("bấm vào đâu", 3), ("làm sao", 1), ("chỗ nào", 2), ("từng bước", 2)],
    "browser": [("trình duyệt", 3), ("chrome", 3), ("edge", 3), ("tab", 2), ("trang web", 2), ("extension", 2), ("tiện ích", 2), ("web", 1)],
    "vision": [("ảnh", 3), ("hình", 2), ("ocr", 4), ("chữ trong ảnh", 4), ("phân tích ảnh", 4), ("screenshot", 2), ("màn hình", 1)],
    "content": [("fanpage", 4), ("bài viết", 3), ("bài đăng", 3), ("nội dung", 2), ("content", 2), ("hashtag", 3), ("lịch đăng", 3), ("đăng bài", 3)],
    "lead": [("lead", 4), ("khách hàng tiềm năng", 5), ("icp", 4), ("outreach", 4), ("prospect", 3), ("tìm khách", 3), ("chăm sóc khách", 2)],
    "capcut": [("capcut", 5), ("cắt ghép", 3), ("dựng video", 3), ("export video", 3), ("dựng phim", 2)],
    "video": [("video", 3), ("clip", 2), ("timeline", 4), ("storyboard", 4), ("phân tích video", 5), ("mốc cảnh", 3), ("highlight", 2)],
    "files": [("tệp", 2), ("file", 1), ("thư mục", 2), ("workspace", 2), ("đọc file", 3), ("ghi file", 3), ("xóa file", 3)],
}

MODEL_HINTS = {
    "vision": ("vision", "vl", "gpt-4o", "gpt-4.1", "claude", "gemini", "llava", "pixtral", "internvl", "qwen-vl", "qwen2-vl", "qwen2.5-vl", "molmo"),
    "reasoning": ("reason", "thinking", "o1", "o3", "o4", "r1", "qwq", "deepseek-r", "sonnet", "opus"),
    "long_context": ("128k", "200k", "1m", "long", "sonnet", "gemini", "gpt-4.1"),
}


def _skill_domain(skill: dict[str, Any] | None) -> str:
    if not skill:
        return ""
    name = str(skill.get("name") or "")
    if name in SKILL_DOMAIN:
        return SKILL_DOMAIN[name]
    if "content" in name:
        return "content"
    if "lead" in name or "sale" in name:
        return "lead"
    if "capcut" in name:
        return "capcut"
    if "video" in name:
        return "video"
    return ""


def classify(message: str, skill: dict[str, Any] | None = None, attachments: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    text = str(message or "").lower()
    scores = {key: 0 for key in DOMAIN_LABEL}
    hits: dict[str, list[str]] = {key: [] for key in DOMAIN_LABEL}
    for domain, words in KEYWORDS.items():
        for word, weight in words:
            if word in text:
                scores[domain] += weight
                hits[domain].append(word)
    for item in attachments or []:
        kind = str(item.get("kind") or "")
        name = str(item.get("name") or "")
        if kind in {"image", "image_url"}:
            scores["vision"] += 5
            hits["vision"].append("ảnh đính kèm")
        if kind == "path" and re.search(r"\.(mp4|mov|mkv|avi|webm|m4v)$", name, re.I):
            scores["video"] += 4
            hits["video"].append("video đính kèm")
            if "capcut" in text:
                scores["capcut"] += 3
    skill_domain = _skill_domain(skill)
    if skill_domain:
        scores[skill_domain] += 10
        hits[skill_domain].append("skill đang dùng")
    domain = max(scores, key=lambda key: scores[key])
    if scores[domain] <= 0:
        domain = "general"
    ranked = sorted(((value, key) for key, value in scores.items() if key != "general" and value > 0), reverse=True)
    confidence = 0.5 if domain == "general" else min(0.97, 0.5 + 0.08 * scores[domain])
    if skill_domain == domain:
        confidence = max(confidence, 0.92)
    return {
        "domain": domain,
        "label": DOMAIN_LABEL.get(domain, domain),
        "confidence": round(confidence, 3),
        "reasons": hits.get(domain, [])[:8],
        "alternatives": [{"domain": key, "label": DOMAIN_LABEL[key], "score": value} for value, key in ranked[:3] if key != domain],
        "preferred_tools": DOMAIN_TOOLS.get(domain, [])[:20],
        "fallbacks": {name: FALLBACKS[name] for name in DOMAIN_TOOLS.get(domain, []) if name in FALLBACKS},
    }


def _tool_defs() -> dict[str, Any]:
    try:
        import tool_gateway
        return tool_gateway.TOOL_DEFS
    except Exception:
        return {}


def available_tools(domain: str) -> dict[str, bool]:
    defs = _tool_defs()
    names = DOMAIN_TOOLS.get(domain) or list(defs.keys())
    out: dict[str, bool] = {}
    desktop_ok = None
    for name in names:
        ok = name in defs
        try:
            if name.startswith("desktop_") or name.startswith("guide_"):
                if desktop_ok is None:
                    import desktop_tools
                    desktop_ok = bool(desktop_tools.format_available())
                ok = ok and desktop_ok
            elif name.startswith("browser_"):
                import browser_hub
                ok = ok and bool(browser_hub.HUB.status().get("connected"))
            elif name.startswith("video_"):
                import video_tools
                video_tools.ffmpeg_exe()
            elif name.startswith("capcut_"):
                import capcut_tools
                info = capcut_tools.detect()
                ok = ok and (bool(info.get("installed")) or name in {"capcut_detect", "capcut_requirements"})
        except Exception:
            ok = False
        out[name] = ok
    return out


def registry() -> dict[str, Any]:
    defs = _tool_defs()
    rows: list[dict[str, Any]] = []
    for domain, names in DOMAIN_TOOLS.items():
        if domain == "general":
            continue
        availability = available_tools(domain)
        for name in names:
            spec = defs.get(name) or {}
            rows.append({
                "name": name,
                "label": spec.get("label") or name,
                "domain": domain,
                "domain_label": DOMAIN_LABEL.get(domain, domain),
                "risk": spec.get("risk") or "unknown",
                "read_only": bool(spec.get("read_only")),
                "available": availability.get(name, False),
                "fallback": FALLBACKS.get(name, []),
            })
    return {"domains": [{"key": key, "label": label, "tools": len(DOMAIN_TOOLS.get(key, []))} for key, label in DOMAIN_LABEL.items()], "tools": rows}


def fallback_for(tool_name: str, limit: int = 2) -> list[str]:
    return [name for name in FALLBACKS.get(str(tool_name or ""), [])][:limit]


def _match_hints(model_id: str, capability: str) -> bool:
    low = str(model_id or "").lower()
    return any(token in low for token in MODEL_HINTS.get(capability, ()))


def route_model(model: str, domain: str, requires_vision: bool = False, models: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Gợi ý model nhưng KHÔNG tự đổi model người dùng đã chọn."""
    current = str(model or "")
    need = "vision" if requires_vision or domain == "vision" else "reasoning" if domain in {"security", "content", "lead"} else ""
    current_match = _match_hints(current, need) if current and need else None
    candidates: list[dict[str, Any]] = []
    for item in models or []:
        mid = str(item.get("id") or "")
        if not mid or mid == current:
            continue
        if need and _match_hints(mid, need):
            candidates.append({"id": mid, "label": item.get("label") or mid, "reason": f"tên model có dấu hiệu hỗ trợ {need}"})
    return {
        "current": current,
        "need": need,
        "current_match": current_match,
        "recommendations": candidates[:5],
        "auto_switch": False,
        "note": (
            "Giữ model người dùng đã chọn. Không tự đổi model. "
            + ("Nếu model hiện tại không nhận ảnh, hãy báo và để người dùng chọn model khác trong danh sách."
               if need == "vision" else "Nếu model lỗi/không phù hợp, báo để người dùng chọn model khác.")
        ),
    }


def route(message: str, skill: dict[str, Any] | None = None, model: str = "",
          models: list[dict[str, Any]] | None = None,
          attachments: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    data = classify(message, skill, attachments)
    data["model"] = route_model(model, data["domain"], data["domain"] == "vision", models)
    return data


def prompt(decision: dict[str, Any]) -> str:
    domain = str(decision.get("domain") or "general")
    label = decision.get("label") or domain
    preferred = decision.get("preferred_tools") or []
    lines = [
        f"BỘ ĐỊNH TUYẾN: miền={domain} ({label}), độ tin cậy={decision.get('confidence')}.",
    ]
    if preferred:
        lines.append("Công cụ ưu tiên cho miền: " + ", ".join(preferred[:16]) + ".")
    fallbacks = decision.get("fallbacks") or {}
    if fallbacks:
        lines.append("Fallback khi công cụ lỗi/thiếu: " + "; ".join(f"{key} → {', '.join(value)}" for key, value in list(fallbacks.items())[:6]) + ".")
    model = decision.get("model") or {}
    lines.append(str(model.get("note") or "Giữ model người dùng đã chọn; không tự đổi model."))
    if domain == "general":
        lines.append("Không ép công cụ nếu không cần; chỉ dùng khi yêu cầu thực sự cần.")
    return "\n".join(lines)


def benchmark() -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    checks = {
        "security": _bench_security,
        "desktop": _bench_desktop,
        "guide": _bench_guide,
        "browser": _bench_browser,
        "vision": _bench_vision,
        "video": _bench_video,
        "capcut": _bench_capcut,
        "content": _bench_content,
        "lead": _bench_lead,
        "files": _bench_files,
    }
    for domain, func in checks.items():
        started = time.perf_counter()
        try:
            available, count, note = func()
        except Exception as exc:  # noqa: BLE001
            available, count, note = False, 0, str(exc)[:200]
        rows.append({
            "domain": domain,
            "label": DOMAIN_LABEL.get(domain, domain),
            "available": bool(available),
            "tools": count,
            "fallback": sum(1 for name in DOMAIN_TOOLS.get(domain, []) if name in FALLBACKS),
            "latency_ms": round((time.perf_counter() - started) * 1000, 1),
            "note": note,
        })
    return {"ok": True, "measured_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "domains": rows}


def _bench_security() -> tuple[bool, int, str]:
    import security_tools  # noqa: F401
    return True, len(DOMAIN_TOOLS["security"]), "module sẵn sàng; quét thật do người dùng kích hoạt"


def _bench_desktop() -> tuple[bool, int, str]:
    import desktop_tools
    ok = bool(desktop_tools.format_available())
    return ok, len(DOMAIN_TOOLS["desktop"]), "UI Automation/screenshot" if ok else "thiếu thư viện desktop"


def _bench_guide() -> tuple[bool, int, str]:
    import desktop_tools
    ok = bool(desktop_tools.format_available())
    return ok, len(DOMAIN_TOOLS["guide"]), "overlay + UI Automation" if ok else "thiếu thư viện desktop"


def _bench_browser() -> tuple[bool, int, str]:
    import browser_hub
    status = browser_hub.HUB.status()
    connected = bool(status.get("connected"))
    return connected, len(DOMAIN_TOOLS["browser"]), "extension đã kết nối" if connected else "extension chưa kết nối"


def _bench_vision() -> tuple[bool, int, str]:
    try:
        from PIL import Image  # noqa: F401
        return True, len(DOMAIN_TOOLS["vision"]), "Pillow + OCR/vision tùy model"
    except Exception:
        return False, len(DOMAIN_TOOLS["vision"]), "thiếu Pillow"


def _bench_video() -> tuple[bool, int, str]:
    import video_tools
    exe = video_tools.ffmpeg_exe()
    return True, len(DOMAIN_TOOLS["video"]), f"FFmpeg: {exe}"


def _bench_capcut() -> tuple[bool, int, str]:
    import capcut_tools
    info = capcut_tools.detect()
    return bool(info.get("installed")), len(DOMAIN_TOOLS["capcut"]), "đã cài" if info.get("installed") else "chưa cài; fallback EDL/guide"


def _bench_content() -> tuple[bool, int, str]:
    import posts
    info = posts.check_db()
    return bool(info.get("ok")), len(DOMAIN_TOOLS["content"]), f"{info.get('engine')} · {info.get('posts')} bài"


def _bench_lead() -> tuple[bool, int, str]:
    import leads
    data = leads.stats()
    return True, len(DOMAIN_TOOLS["lead"]), f"{data['counts'].get('all', 0)} lead"


def _bench_files() -> tuple[bool, int, str]:
    return True, len(DOMAIN_TOOLS["files"]), "workspace/device-wide policy"