"""Các nhà cung cấp model cho Bridge Trợ Lý Vvc.

- Liệt kê model:  list_models()   -> (danh sách model, lỗi theo từng nhà cung cấp)
- Trò chuyện:     stream_chat()   -> trả về từng đoạn văn bản của câu trả lời (streaming)

Khóa API và mọi cấu hình đều lấy từ BIẾN MÔI TRƯỜNG của hệ điều hành (xem ENV.md), không đọc từ file nào.
Id model có dạng "<nhà cung cấp>:<tên model>", ví dụ "ollama:qwen3.5:9b" hoặc "openai:gpt-4o".
Cần Python 3.10 trở lên.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import time
from contextlib import aclosing
from datetime import datetime
from pathlib import Path
from typing import Any, AsyncIterator
from urllib.parse import urljoin, urlparse

import httpx


class ProviderError(Exception):
    """Lỗi có thông điệp tiếng Việt, hiển thị thẳng cho người dùng."""


# ---------------------------------------------------------------- cấu hình

def _env(name: str | None, default: str = "") -> str:
    return (os.getenv(name, default) if name else default).strip()


# Các dịch vụ dùng giao thức tương thích OpenAI (/chat/completions)
OPENAI_COMPAT: dict[str, dict[str, Any]] = {
    "openai":     {"label": "OpenAI",         "base": "https://api.openai.com/v1", "base_env": "OPENAI_BASE_URL", "key_env": "OPENAI_API_KEY"},
    "gemini":     {"label": "Google Gemini",  "base": "https://generativelanguage.googleapis.com/v1beta/openai", "key_env": "GEMINI_API_KEY"},
    "openrouter": {"label": "OpenRouter",     "base": "https://openrouter.ai/api/v1", "key_env": "OPENROUTER_API_KEY"},
    "groq":       {"label": "Groq",           "base": "https://api.groq.com/openai/v1", "key_env": "GROQ_API_KEY"},
    "kiraai":       {"label": "KiraAI",           "base": "https://kiraai.vn/api/v1", "key_env": "KIRA_API_KEY"},
    "qianwen":       {"label": "Qianwen",           "base": "https://maas.qianwenaiapi.com/compatible-mode/v1", "key_env": "QIANWEN_API_KEY"},
    "mistral":    {"label": "Mistral AI",     "base": "https://api.mistral.ai/v1", "key_env": "MISTRAL_API_KEY"},
    "deepseek":   {"label": "DeepSeek",       "base": "https://api.deepseek.com/v1", "key_env": "DEEPSEEK_API_KEY"},
    "xai":        {"label": "xAI",            "base": "https://api.x.ai/v1", "key_env": "XAI_API_KEY"},
    "together":   {"label": "Together AI",    "base": "https://api.together.xyz/v1", "key_env": "TOGETHER_API_KEY"},
    # Chạy cục bộ, không cần khóa; chỉ bật khi có LMSTUDIO_URL
    "lmstudio":   {"label": "LM Studio · chạy cục bộ", "base": "", "base_env": "LMSTUDIO_URL", "key_env": None, "local": True},
}

PROVIDER_LABELS = {
    "ollama": "Ollama · chạy cục bộ",
    "anthropic": "Anthropic",
    **{k: v["label"] for k, v in OPENAI_COMPAT.items()},
}
LOCAL_PROVIDERS = {"ollama", "lmstudio"}

ANTHROPIC_BASE = "https://api.anthropic.com/v1"
ANTHROPIC_VERSION = "2023-06-01"

LIST_TIMEOUT = httpx.Timeout(8.0)
CHAT_TIMEOUT = httpx.Timeout(connect=10.0, read=300.0, write=30.0, pool=10.0)

# Bỏ các model không phải để chat (embedding, giọng nói, tạo ảnh...)
_NOT_CHAT = ("embed", "whisper", "tts", "dall-e", "moderation", "audio", "realtime", "transcribe", "image", "rerank", "guard", ":batch")

DEFAULT_SYSTEM_PROMPT = (
    "Bạn là Trợ Lý Vvc, trợ lý AI chạy cục bộ trên máy của người dùng. "
    "Luôn trả lời bằng tiếng Việt, trừ khi người dùng viết bằng ngôn ngữ khác hoặc yêu cầu khác. "
    "Trả lời rõ ràng, ngắn gọn và chính xác. Nếu không chắc chắn hoặc thiếu thông tin thì nói rõ, không bịa. "
    "Nếu câu hỏi cần thông tin mới nhất mà bạn không có công cụ để tra cứu, hãy nói rõ rằng thông tin của bạn có thể đã cũ."
)


def _base_and_key(provider: str) -> tuple[str, str]:
    cfg = OPENAI_COMPAT[provider]
    base = (_env(cfg.get("base_env")) or cfg["base"]).rstrip("/")
    return base, _env(cfg.get("key_env"))


def is_enabled(provider: str) -> bool:
    if provider == "ollama":
        return True
    if provider == "anthropic":
        return bool(_env("ANTHROPIC_API_KEY"))
    cfg = OPENAI_COMPAT.get(provider)
    if not cfg:
        return False
    if cfg.get("local"):
        return bool(_env(cfg.get("base_env")))
    return bool(_env(cfg.get("key_env")))


def env_report() -> list[tuple[str, str, bool]]:
    """(nhà cung cấp, TÊN biến môi trường, đã đặt hay chưa). Chỉ trả về tên, không bao giờ trả về giá trị khóa."""
    rows = [("anthropic", "ANTHROPIC_API_KEY", bool(_env("ANTHROPIC_API_KEY")))]
    for p, cfg in OPENAI_COMPAT.items():
        name = cfg.get("key_env") or cfg.get("base_env")
        rows.append((p, name, bool(_env(name))))
    return rows


def enabled_providers() -> list[str]:
    names = ["ollama", "anthropic", *OPENAI_COMPAT.keys()]
    return [n for n in names if is_enabled(n)]


# Nhà cung cấp có khóa API và có thể ẩn khỏi ô chọn model (không xóa khóa).
PROVIDER_KEY_ENV: dict[str, str] = {"anthropic": "ANTHROPIC_API_KEY"}
for _p, _cfg in OPENAI_COMPAT.items():
    if _cfg.get("key_env"):
        PROVIDER_KEY_ENV[_p] = str(_cfg["key_env"])


def _data_dir() -> Path:
    env = os.getenv("FB_DATA_DIR", "").strip()
    if env:
        return Path(env).expanduser()
    if os.name == "nt":
        base = os.getenv("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "TroLyVvc"
    return Path.home() / ".trolyvvc"


def _visibility_path() -> Path:
    return _data_dir() / "data" / "provider_visibility.json"


def hidden_providers() -> set[str]:
    try:
        raw = json.loads(_visibility_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    if not isinstance(raw, list):
        return set()
    return {str(item) for item in raw if str(item) in PROVIDER_KEY_ENV}


def provider_visibility() -> list[dict[str, Any]]:
    hidden = hidden_providers()
    return [
        {
            "provider": provider,
            "label": PROVIDER_LABELS.get(provider, provider),
            "key_env": key_env,
            "configured": is_enabled(provider),
            "hidden": provider in hidden,
        }
        for provider, key_env in PROVIDER_KEY_ENV.items()
    ]


def set_provider_hidden(provider: str, hidden: bool) -> list[dict[str, Any]]:
    name = str(provider or "").strip().lower()
    if name not in PROVIDER_KEY_ENV:
        raise ValueError("Nhà cung cấp không hợp lệ.")
    current = hidden_providers()
    if hidden:
        current.add(name)
    else:
        current.discard(name)
    path = _visibility_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(sorted(current), ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)
    except OSError as e:
        raise ValueError(f"Không lưu được lựa chọn ẩn/hiện: {e}") from None
    return provider_visibility()


# ---------------------------------------------------------------- tiện ích

def model_label(model_id: str) -> str:
    provider, _, model = str(model_id or "").partition(":")
    name = PROVIDER_LABELS.get(provider, provider)
    return f"{name} · {model}" if name and model else str(model_id or "")


def _entry(provider: str, model: str, label: str | None = None,
           vision: bool | None = None) -> dict[str, Any]:
    """vision chỉ lấy từ metadata nhà cung cấp; None = chưa biết, để lần gọi thật kiểm tra."""
    return {
        "id": f"{provider}:{model}",
        "label": label or model,
        "provider": provider,
        "provider_label": PROVIDER_LABELS[provider],
        "group": "local" if provider in LOCAL_PROVIDERS else "cloud",
        "vision": vision,
    }


def _is_chat_model(model_id: str) -> bool:
    low = model_id.lower()
    return not any(word in low for word in _NOT_CHAT)


def _error_message(label: str, status: int, body: str) -> str:
    msg = body.strip()
    try:
        js = json.loads(body)
        err = js.get("error", js) if isinstance(js, dict) else js
        if isinstance(err, dict):
            msg = str(err.get("message") or err)
        elif isinstance(err, str):
            msg = err
    except (ValueError, AttributeError):
        pass
    hint = " (kiểm tra biến môi trường chứa API key)" if status in (401, 403) else ""
    return f"{label} trả về lỗi {status}: {msg[:300]}{hint}"


def _check(label: str, r: Any) -> None:
    if r.status_code >= 400:
        raise ProviderError(_error_message(label, r.status_code, r.text))


def _thinking_event(text: str) -> str:
    """Gói phần suy nghĩ thành dòng sự kiện để tách khỏi nội dung trả lời."""
    return chr(30) + json.dumps({"type": "thinking", "text": text}, ensure_ascii=False) + chr(10)


async def _stream_error(label: str, r: Any) -> ProviderError:
    body = (await r.aread()).decode("utf-8", "replace")
    return ProviderError(_error_message(label, r.status_code, body))


async def _guard(label: str, hint: str, agen: AsyncIterator[str]) -> AsyncIterator[str]:
    """Đổi lỗi mạng của httpx thành ProviderError có thông điệp dễ hiểu."""
    try:
        async with aclosing(agen) as g:
            async for piece in g:
                yield piece
    except ProviderError:
        raise
    except httpx.ConnectError:
        raise ProviderError(f"Không kết nối được {label}. {hint}") from None
    except httpx.TimeoutException:
        raise ProviderError(f"{label} không phản hồi kịp (quá thời gian chờ).") from None
    except httpx.HTTPError as e:
        raise ProviderError(f"Lỗi mạng khi gọi {label}: {e}") from None


# ---------------------------------------------------------------- tin nhắn

def build_system_prompt(options: dict[str, Any] | None = None) -> str:
    opts = options or {}
    base = _env("SYSTEM_PROMPT") or DEFAULT_SYSTEM_PROMPT
    now = datetime.now().astimezone().strftime("%d/%m/%Y %H:%M (%Z)")
    # Giao diện (extension) có thể thêm chỉ dẫn, ví dụ cách điều khiển trình duyệt
    extra = str(opts.get("systemExtra") or "").strip()[:20000]
    try:
        window = int(opts.get("contextWindow") or 0)
    except (TypeError, ValueError):
        window = 0
    if window and window < 20000:
        # Model local nhỏ: giữ chỉ dẫn cốt lõi, lược bớt phần giữa để không nuốt hết context.
        limit = max(2500, int(window * 1.4))
        if len(extra) > limit:
            head = int(limit * 0.72)
            tail = max(400, limit - head - 48)
            extra = (
                extra[:head].rstrip()
                + "\n[… chỉ dẫn phụ đã được lược bớt cho vừa context model …]\n"
                + extra[-tail:].lstrip()
            )
    return f"{base}\nThời điểm hiện tại: {now}." + (f"\n\n{extra}" if extra else "")


# ---------------------------------------------------------------- ảnh đính kèm

MAX_IMAGE_BYTES = 5 * 1024 * 1024          # mỗi ảnh (giới hạn an toàn của Anthropic)
MAX_IMAGES_PER_MESSAGE = 4
IMAGE_FETCH_TIMEOUT = httpx.Timeout(20.0)


def _sniff_image(head: bytes) -> str | None:
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def _image_from_attachment(a: dict[str, Any]) -> tuple[dict[str, str] | None, str | None]:
    """Đọc ảnh trong một tệp đính kèm. Trả (ảnh, lỗi); (None, None) nếu không phải ảnh."""
    name = a.get("name") or "ảnh"
    raw = str(a.get("base64") or "").strip()
    if raw.startswith("data:"):
        _, _, raw = raw.partition(",")
    if not raw:
        if a.get("kind") == "image":
            return None, f'Không đọc được ảnh "{name}".'
        return None, None
    try:
        head = base64.b64decode(raw[:64] + "=" * (-len(raw[:64]) % 4))
    except (ValueError, TypeError):
        return None, f'Ảnh "{name}" bị hỏng hoặc không phải ảnh hợp lệ.'
    mime = _sniff_image(head)
    if not mime:
        if a.get("kind") == "binary":
            return None, None              # tệp nhị phân khác: giữ cách báo cũ
        return None, f'Ảnh "{name}" bị hỏng hoặc không thuộc định dạng hỗ trợ (PNG, JPEG, WebP, GIF).'
    if len(raw) * 3 // 4 > MAX_IMAGE_BYTES:
        return None, f'Ảnh "{name}" lớn hơn {MAX_IMAGE_BYTES // (1024 * 1024)} MB nên không gửi được.'
    return {"mime": mime, "b64": raw}, None


def _with_attachments(m: dict[str, Any], allow_images: bool = True) -> tuple[str, list[dict[str, str]]]:
    content = str(m.get("content") or "")
    limit = int(_env("MAX_ATTACH_CHARS", "60000") or 60000)
    parts = [content]
    images: list[dict[str, str]] = []
    for a in m.get("attachments") or []:
        name = a.get("name") or "file"
        kind = a.get("kind")
        if kind == "text":
            text = str(a.get("text") or "")
            note = ""
            if len(text) > limit:
                text, note = text[:limit], f"\n[... đã cắt bớt, chỉ lấy {limit} ký tự đầu ...]"
            parts.append(f"\n\n--- File đính kèm: {name} ---\n{text}{note}\n--- Hết file {name} ---")
        elif kind == "path":
            path = str(a.get("text") or "").strip()
            if path:
                parts.append(
                    f"\n\n[Người dùng kéo đường dẫn tệp/thư mục vào chat: {path}\n"
                    "Hãy dùng công cụ tệp (workspace_tree/workspace_preview/workspace_read) để mở đúng đường dẫn này khi cần; "
                    "không tự đoán nội dung.]"
                )
        elif kind == "omitted":
            parts.append(f'\n\n[Người dùng đã đính kèm file "{name}" ở lượt trước; nội dung không còn được gửi lại.]')
        elif kind == "image_url":
            url = str(a.get("url") or "").strip()
            if allow_images:
                parts.append(f'\n\n[Không tải được ảnh từ liên kết "{url}". Hãy báo cho người dùng biết.]')
            else:
                parts.append(f'\n\n[Người dùng đính kèm ảnh từ liên kết "{url}" nhưng model đang dùng chạy trên máy nên chưa xem được ảnh. Hãy báo cho người dùng biết.]')
        elif kind == "image_error":
            parts.append(f'\n\n[Không gửi được ảnh "{name}": {a.get("text") or "lỗi tải ảnh"}. Hãy báo cho người dùng.]')
        else:
            image, problem = _image_from_attachment(a)
            if image:
                if not allow_images:
                    parts.append(f'\n\n[Người dùng đính kèm ảnh "{name}" nhưng model đang dùng chạy trên máy nên chưa xem được ảnh. Hãy báo cho người dùng biết.]')
                elif len(images) >= MAX_IMAGES_PER_MESSAGE:
                    parts.append(f'\n\n[Còn ảnh "{name}" nhưng mỗi lượt chỉ gửi tối đa {MAX_IMAGES_PER_MESSAGE} ảnh nên đã bỏ qua.]')
                else:
                    images.append(image)
            elif problem:
                parts.append(f"\n\n[{problem}]")
            elif kind == "binary":
                parts.append(f'\n\n[Người dùng đã đính kèm file "{name}" nhưng định dạng này chưa đọc được ở phiên bản hiện tại.]')
    return "".join(parts), images


def prepare_messages(messages: list[dict[str, Any]], options: dict[str, Any] | None = None,
                     allow_images: bool = True) -> list[dict[str, Any]]:
    out = [{"role": "system", "content": build_system_prompt(options)}]
    for m in messages:
        role = m.get("role")
        if role not in ("user", "assistant"):   # không nhận system từ phía giao diện
            continue
        content, images = _with_attachments(m, allow_images)
        if content.strip() or images:
            item: dict[str, Any] = {"role": role, "content": content}
            if images:
                item["images"] = images
            out.append(item)
    return out


def _check_image_url(url: str) -> None:
    """Liên kết do người dùng tự dán nên được phép trỏ tới máy chủ nội bộ."""
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise ProviderError("Liên kết ảnh phải bắt đầu bằng http:// hoặc https://.")


async def _fetch_image_url(url: str) -> dict[str, str]:
    """Tải ảnh từ liên kết về base64, tự kiểm tra từng bước chuyển hướng."""
    cur = url.strip()
    async with httpx.AsyncClient(timeout=IMAGE_FETCH_TIMEOUT,
                                 headers={"User-Agent": "Mozilla/5.0 (compatible; TroLyVvc)"}) as c:
        for _ in range(5):
            _check_image_url(cur)
            async with c.stream("GET", cur, follow_redirects=False) as r:
                if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                    cur = urljoin(cur, r.headers["location"])
                    continue
                if r.status_code >= 400:
                    raise ProviderError(f"Trang ảnh trả về lỗi {r.status_code}.")
                raw = bytearray()
                async for chunk in r.aiter_bytes():
                    raw.extend(chunk)
                    if len(raw) > MAX_IMAGE_BYTES:
                        raise ProviderError(f"Ảnh lớn hơn {MAX_IMAGE_BYTES // (1024 * 1024)} MB nên không tải.")
                break
        else:
            raise ProviderError("Liên kết ảnh chuyển hướng quá nhiều lần.")
    if not raw:
        raise ProviderError("Liên kết không trả về nội dung ảnh.")
    mime = _sniff_image(bytes(raw[:16]))
    if not mime:
        raise ProviderError("Liên kết này không phải ảnh (chỉ nhận PNG, JPEG, WebP, GIF).")
    return {"kind": "image", "mime": mime, "base64": base64.b64encode(bytes(raw)).decode("ascii")}


async def resolve_image_urls(messages: list[dict[str, Any]]) -> None:
    """Đổi các đính kèm kind "image_url" thành ảnh base64 trước khi gọi model."""
    for m in messages:
        for a in m.get("attachments") or []:
            if a.get("kind") != "image_url":
                continue
            url = str(a.get("url") or "").strip()
            try:
                a.update(await _fetch_image_url(url))
            except (ProviderError, httpx.HTTPError, ValueError) as e:
                a.update(kind="image_error", text=str(e))
            a.pop("url", None)


# ---------------------------------------------------------------- liệt kê model

async def _list_ollama() -> list[dict[str, Any]]:
    url = _env("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
    async with httpx.AsyncClient(timeout=LIST_TIMEOUT) as c:
        r = await c.get(f"{url}/api/tags")
    _check("Ollama", r)
    names = [m.get("name") for m in r.json().get("models", []) if m.get("name")]
    return [_entry("ollama", n) for n in sorted(names) if "embed" not in n.lower()]


def _vision_from_metadata(row: dict[str, Any]) -> bool | None:
    """Đọc khả năng nhận ảnh từ metadata nhà cung cấp (OpenRouter có input_modalities)."""
    arch = row.get("architecture") if isinstance(row, dict) else None
    if not isinstance(arch, dict):
        return None
    mods = arch.get("input_modalities") or arch.get("input_modality")
    if isinstance(mods, str):
        mods = [mods]
    if isinstance(mods, list) and mods:
        return "image" in {str(x).lower() for x in mods}
    return None


_CONTEXT_CACHE: dict[str, int] = {}


def _remember_context(provider: str, model: str, value: Any) -> None:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return
    if number >= 2048:
        _CONTEXT_CACHE[f"{provider}:{model}"] = number


async def _list_openai_compat(provider: str) -> list[dict[str, Any]]:
    label = OPENAI_COMPAT[provider]["label"]
    base, key = _base_and_key(provider)
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    async with httpx.AsyncClient(timeout=LIST_TIMEOUT) as c:
        r = await c.get(f"{base}/models", headers=headers)
    _check(label, r)
    js = r.json()
    rows = js if isinstance(js, list) else (js.get("data") or js.get("models") or [])
    found: dict[str, bool | None] = {}
    for row in rows:
        if isinstance(row, dict):
            if row.get("type") not in (None, "chat", "language"):   # Together AI có trường type
                continue
            mid = row.get("id")
            vision = _vision_from_metadata(row)
            if mid:
                _remember_context(
                    provider,
                    str(mid).removeprefix("models/"),
                    row.get("context_length") or row.get("context_window") or row.get("max_context_length"),
                )
        else:
            mid = str(row)
            vision = None
        if mid:
            mid = str(mid).removeprefix("models/")
            if _is_chat_model(mid):
                found[mid] = vision
    return [_entry(provider, n, vision=found[n]) for n in sorted(found)]


async def _list_anthropic() -> list[dict[str, Any]]:
    headers = {"x-api-key": _env("ANTHROPIC_API_KEY"), "anthropic-version": ANTHROPIC_VERSION}
    async with httpx.AsyncClient(timeout=LIST_TIMEOUT) as c:
        r = await c.get(f"{ANTHROPIC_BASE}/models", headers=headers, params={"limit": 100})
    _check("Anthropic", r)
    return [_entry("anthropic", m["id"], m.get("display_name")) for m in r.json().get("data", []) if m.get("id")]


def _describe(exc: BaseException) -> str:
    if isinstance(exc, ProviderError):
        return str(exc)
    if isinstance(exc, httpx.ConnectError):
        return "Không kết nối được"
    if isinstance(exc, httpx.TimeoutException):
        return "Quá thời gian chờ"
    return f"{type(exc).__name__}: {exc}"


_cache: dict[str, Any] = {"t": 0.0, "models": [], "errors": {}}
CACHE_SECONDS = 15


async def list_models() -> tuple[list[dict[str, Any]], dict[str, str]]:
    if time.monotonic() - _cache["t"] < CACHE_SECONDS:
        return _cache["models"], _cache["errors"]

    jobs: dict[str, Any] = {}
    for p in enabled_providers():
        if p == "ollama":
            jobs[p] = _list_ollama()
        elif p == "anthropic":
            jobs[p] = _list_anthropic()
        else:
            jobs[p] = _list_openai_compat(p)

    results = await asyncio.gather(*jobs.values(), return_exceptions=True)
    models: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    for provider, res in zip(jobs.keys(), results):
        if isinstance(res, BaseException):
            errors[provider] = _describe(res)
        else:
            models.extend(res)

    _cache.update(t=time.monotonic(), models=models, errors=errors)
    return models, errors


def _total_ram_gb() -> float:
    """RAM vật lý để chọn mức context an toàn cho model local."""
    try:
        if os.name == "nt":
            import ctypes

            class _MemoryStatus(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            status = _MemoryStatus()
            status.dwLength = ctypes.sizeof(_MemoryStatus)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
                return float(status.ullTotalPhys) / (1024 ** 3)
        with open("/proc/meminfo", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("MemTotal:"):
                    return float(line.split()[1]) / (1024 ** 2)
    except Exception:  # noqa: BLE001
        pass
    return 16.0


def _safe_local_window() -> int:
    ram = _total_ram_gb()
    if ram < 8:
        return 4096
    if ram < 16:
        return 8192
    if ram < 32:
        return 16384
    return 32768


async def _ollama_context(model: str) -> int | None:
    cached = _CONTEXT_CACHE.get(f"ollama:{model}")
    if cached:
        return cached
    url = _env("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=LIST_TIMEOUT) as c:
            r = await c.post(f"{url}/api/show", json={"name": model})
            if r.status_code >= 400:
                r = await c.post(f"{url}/api/show", json={"model": model})
        if r.status_code >= 400:
            return None
        data = r.json()
        info = data.get("model_info") if isinstance(data.get("model_info"), dict) else {}
        for key, value in info.items():
            if str(key).endswith("context_length") or str(key) == "context_length":
                _remember_context("ollama", model, value)
                return _CONTEXT_CACHE.get(f"ollama:{model}")
        import re as _re

        match = _re.search(r"num_ctx\s+(\d+)", str(data.get("parameters") or ""))
        if match:
            _remember_context("ollama", model, match.group(1))
            return _CONTEXT_CACHE.get(f"ollama:{model}")
    except (httpx.HTTPError, ValueError):
        return None
    return None


def _fallback_window(provider: str, model: str) -> int:
    name = model.lower()
    if provider == "anthropic":
        return 200000
    if provider == "gemini":
        return 1048576
    if provider == "openai":
        if "gpt-4.1" in name or "gpt-4o" in name or name.startswith("o3") or name.startswith("o4"):
            return 128000
        return 16384
    if provider in {"deepseek", "qianwen", "xai", "mistral", "groq"}:
        return 131072
    if provider == "openrouter":
        return 32768
    if provider in LOCAL_PROVIDERS:
        return _safe_local_window()
    return 32768


async def context_window(model_id: str, options: dict[str, Any] | None = None) -> int:
    """Context window thực tế/ước lượng cho model; model local bị giới hạn theo RAM."""
    provider, _, model = (model_id or "").partition(":")
    cached = _CONTEXT_CACHE.get(f"{provider}:{model}")
    if provider == "ollama":
        detected = cached or await _ollama_context(model) or int(_env("OLLAMA_NUM_CTX", "8192") or 8192)
        explicit = _env("OLLAMA_NUM_CTX")
        if explicit:
            try:
                return max(2048, min(detected, int(explicit)))
            except ValueError:
                pass
        return max(2048, min(detected, _safe_local_window()))
    if provider == "lmstudio":
        try:
            return max(2048, int(_env("LMSTUDIO_CONTEXT", "") or 8192))
        except ValueError:
            return 8192
    return cached or _fallback_window(provider, model)


# ---------------------------------------------------------------- trò chuyện (streaming)

def _ollama_messages(msgs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for m in msgs:
        row: dict[str, Any] = {"role": m["role"], "content": m.get("content") or ""}
        images = m.get("images") or []
        if images:
            row["images"] = [i["b64"] for i in images]
        out.append(row)
    return out


def _openai_messages(msgs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Định dạng tin nhắn của giao thức OpenAI: ảnh là content part image_url (data URI)."""
    out = []
    for m in msgs:
        images = m.get("images") or []
        if not images:
            out.append({"role": m["role"], "content": m.get("content") or ""})
            continue
        parts: list[dict[str, Any]] = []
        text = m.get("content") or ""
        if text.strip():
            parts.append({"type": "text", "text": text})
        for img in images:
            parts.append({"type": "image_url",
                          "image_url": {"url": f"data:{img['mime']};base64,{img['b64']}"}})
        out.append({"role": m["role"], "content": parts})
    return out


def _anthropic_messages(msgs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Định dạng tin nhắn của Anthropic: ảnh là content block kiểu image/base64."""
    out = []
    for m in msgs:
        images = m.get("images") or []
        text = m.get("content") or ""
        if not images:
            out.append({"role": m["role"], "content": text})
            continue
        blocks: list[dict[str, Any]] = []
        if text.strip():
            blocks.append({"type": "text", "text": text})
        for img in images:
            blocks.append({"type": "image",
                           "source": {"type": "base64", "media_type": img["mime"], "data": img["b64"]}})
        out.append({"role": m["role"], "content": blocks})
    return out


async def _ollama_stream(model: str, msgs: list[dict[str, Any]],
                         options: dict[str, Any] | None = None) -> AsyncIterator[str]:
    url = _env("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
    try:
        num_ctx = int((options or {}).get("contextWindow") or _env("OLLAMA_NUM_CTX", "8192") or 8192)
    except (TypeError, ValueError):
        num_ctx = 8192
    payload = {
        "model": model,
        "messages": _ollama_messages(msgs),
        "stream": True,
        "options": {"num_ctx": max(2048, num_ctx)},
    }
    async with httpx.AsyncClient(timeout=CHAT_TIMEOUT) as c:
        async with c.stream("POST", f"{url}/api/chat", json=payload) as r:
            if r.status_code >= 400:
                raise await _stream_error("Ollama", r)
            async for line in r.aiter_lines():
                if not line.strip():
                    continue
                try:
                    data = json.loads(line)
                except ValueError:
                    continue
                if data.get("error"):
                    raise ProviderError(f"Ollama báo lỗi: {data['error']}")
                message = data.get("message") or {}
                think = message.get("thinking") or message.get("reasoning_content")
                if isinstance(think, str) and think:
                    yield _thinking_event(think)
                piece = message.get("content")
                if piece:
                    yield piece
                if data.get("done"):
                    break


async def _openai_compat_stream(provider: str, model: str, msgs: list[dict[str, Any]]) -> AsyncIterator[str]:
    label = OPENAI_COMPAT[provider]["label"]
    base, key = _base_and_key(provider)
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    payload = {"model": model, "messages": _openai_messages(msgs), "stream": True}
    async with httpx.AsyncClient(timeout=CHAT_TIMEOUT) as c:
        async with c.stream("POST", f"{base}/chat/completions", headers=headers, json=payload) as r:
            if r.status_code >= 400:
                raise await _stream_error(label, r)
            async for line in r.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    obj = json.loads(data)
                except ValueError:
                    continue
                if isinstance(obj, dict) and obj.get("error"):
                    raise ProviderError(f"{label} báo lỗi: {obj['error']}")
                for ch in (obj.get("choices") or []) if isinstance(obj, dict) else []:
                    delta = ch.get("delta") or {}
                    think = delta.get("reasoning_content") or delta.get("reasoning") or delta.get("thinking")
                    if isinstance(think, str) and think:
                        yield _thinking_event(think)
                    piece = delta.get("content")
                    if piece:
                        yield piece


async def _anthropic_stream(model: str, msgs: list[dict[str, Any]]) -> AsyncIterator[str]:
    system = "\n\n".join(str(m.get("content") or "") for m in msgs if m["role"] == "system")
    conv = [m for m in msgs if m["role"] != "system"]
    payload: dict[str, Any] = {
        "model": model,
        "max_tokens": int(_env("MAX_TOKENS", "4096") or 4096),
        "stream": True,
        "messages": _anthropic_messages(conv),
    }
    if system:
        payload["system"] = system
    headers = {"x-api-key": _env("ANTHROPIC_API_KEY"), "anthropic-version": ANTHROPIC_VERSION}
    async with httpx.AsyncClient(timeout=CHAT_TIMEOUT) as c:
        async with c.stream("POST", f"{ANTHROPIC_BASE}/messages", headers=headers, json=payload) as r:
            if r.status_code >= 400:
                raise await _stream_error("Anthropic", r)
            async for line in r.aiter_lines():
                if not line.startswith("data:"):
                    continue
                try:
                    obj = json.loads(line[5:].strip())
                except ValueError:
                    continue
                kind = obj.get("type")
                if kind == "content_block_delta":
                    delta = obj.get("delta") or {}
                    if delta.get("type") == "thinking_delta" and delta.get("thinking"):
                        yield _thinking_event(delta["thinking"])
                    elif delta.get("type") == "text_delta" and delta.get("text"):
                        yield delta["text"]
                elif kind == "error":
                    raise ProviderError(f"Anthropic báo lỗi: {(obj.get('error') or {}).get('message', obj)}")
                elif kind == "message_stop":
                    break


async def stream_chat(model_id: str, messages: list[dict[str, Any]], options: dict[str, Any] | None = None) -> AsyncIterator[str]:
    provider, _, model = (model_id or "").partition(":")
    if not model:
        raise ProviderError(f'Id model "{model_id}" không hợp lệ (cần dạng "nhà-cung-cấp:tên-model").')
    if provider not in PROVIDER_LABELS:
        raise ProviderError(f'Nhà cung cấp "{provider}" chưa được hỗ trợ.')
    if not is_enabled(provider):
        what = OPENAI_COMPAT.get(provider, {}).get("key_env") or ("ANTHROPIC_API_KEY" if provider == "anthropic" else "LMSTUDIO_URL")
        raise ProviderError(f"Chưa cấu hình {PROVIDER_LABELS[provider]}: hãy đặt biến môi trường {what} (xem ENV.md), mở lại cửa sổ terminal rồi chạy lại Bridge.")

    # Model đám mây nhận ảnh (lỗi định dạng sẽ được báo rõ); model chạy máy chỉ nhận ảnh nếu đã biết là model vision.
    msgs = prepare_messages(
        messages, options,
        allow_images=True,
    )
    if len(msgs) <= 1:
        raise ProviderError("Không có nội dung nào để gửi cho model.")

    label = PROVIDER_LABELS[provider].split(" ·")[0]   # tên ngắn trong thông báo lỗi
    if provider == "ollama":
        hint = f"Hãy mở Ollama ({_env('OLLAMA_URL', 'http://127.0.0.1:11434')}) rồi thử lại."
        inner = _ollama_stream(model, msgs, options)
    elif provider == "anthropic":
        hint = "Kiểm tra kết nối mạng."
        inner = _anthropic_stream(model, msgs)
    else:
        hint = "Kiểm tra kết nối mạng hoặc địa chỉ API." if provider != "lmstudio" else "Hãy bật Local Server trong LM Studio."
        inner = _openai_compat_stream(provider, model, msgs)

    async with aclosing(_guard(label, hint, inner)) as g:
        async for piece in g:
            yield piece
