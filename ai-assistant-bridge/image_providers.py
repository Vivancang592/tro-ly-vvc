"""Tạo ảnh minh họa bằng model của nhà cung cấp: OpenAI, Google Gemini hoặc Qianwen (Qwen-Image).

Cấu hình bằng BIẾN MÔI TRƯỜNG (khóa chỉ lấy từ biến môi trường, không đọc từ file):
    OPENAI_API_KEY / GEMINI_API_KEY / QIANWEN_API_KEY   khóa của nhà cung cấp (dùng chung với phần chat)
    IMAGE_PROVIDER=openai | gemini | qianwen   (bỏ trống = tự chọn theo khóa có: OpenAI, rồi Gemini, rồi Qianwen)
    IMAGE_MODEL=                               tên model ảnh. Mặc định: OpenAI "gpt-image-2",
                                               Gemini "gemini-2.5-flash-image", Qianwen "qwen-image-3.0-pro"
    IMAGE_ASPECT=square | landscape | portrait khung ảnh (mặc định square = vuông)
    IMAGE_QUALITY=low | medium | high | auto   chất lượng (chỉ OpenAI, mặc định medium; càng cao càng tốn tiền)
    IMAGE_PROMPT_SUFFIX=                       chuỗi nối vào cuối mọi prompt, ví dụ ", no text, no watermark"
    IMAGE_TIMEOUT=180                          số giây tối đa chờ một ảnh
    QIANWEN_BASE_URL=                          đổi địa chỉ API Qianwen (mặc định https://maas.qianwenaiapi.com/compatible-mode/v1)
Mỗi ảnh tạo ra đều TÍNH PHÍ theo bảng giá của nhà cung cấp.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import time
from pathlib import Path
from typing import Any

import httpx


class ImageError(Exception):
    """Lỗi tạo ảnh của riêng một bài (ví dụ prompt bị từ chối), thông điệp tiếng Việt."""


class ImageUnavailable(ImageError):
    """Lỗi chung (thiếu khóa, sai khóa, hết hạn mức, mất mạng): dừng cả đợt thay vì thử tiếp từng ảnh."""


def _env(name: str | None, default: str = "") -> str:
    return (os.getenv(name, default) if name else default).strip()


KEY_VAR = {"openai": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY", "qianwen": "QIANWEN_API_KEY"}
DEFAULT_MODEL = {"openai": "gpt-image-2", "gemini": "gemini-2.5-flash-image", "qianwen": "qwen-image-3.0-pro"}
LABEL = {"openai": "OpenAI", "gemini": "Google Gemini", "qianwen": "Qianwen (Qwen-Image)"}

# Mọi provider OpenAI-compatible đã có khóa đều có thể xuất hiện trong ô tạo ảnh;
# model ảnh sẽ lấy từ danh sách thật của provider. Không cố định chỉ 3 nhà.
try:
    import providers as _chat_providers
    for _p, _cfg in _chat_providers.OPENAI_COMPAT.items():
        if _cfg.get("local") or not _cfg.get("key_env"):
            continue
        KEY_VAR.setdefault(_p, str(_cfg["key_env"]))
        LABEL.setdefault(_p, _chat_providers.PROVIDER_LABELS.get(_p, _p))
        DEFAULT_MODEL.setdefault(_p, "")
except Exception:  # noqa: BLE001
    pass
ASPECTS = ("square", "landscape", "portrait")
OPENAI_SIZES = {"square": "1024x1024", "landscape": "1536x1024", "portrait": "1024x1536"}
DALLE3_SIZES = {"square": "1024x1024", "landscape": "1792x1024", "portrait": "1024x1792"}
GEMINI_RATIOS = {"square": "1:1", "landscape": "16:9", "portrait": "4:5"}
QIANWEN_BASE = "https://maas.qianwenaiapi.com/compatible-mode/v1"
QIANWEN_SIZES = {"square": "1024x1024", "landscape": "1536x1024", "portrait": "1024x1536"}


def _data_dir() -> Path:
    env = os.getenv("FB_DATA_DIR", "").strip()
    if env:
        return Path(env).expanduser()
    if os.name == "nt":
        base = os.getenv("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "TroLyVvc"
    return Path.home() / ".trolyvvc"


def _config_path() -> Path:
    return _data_dir() / "data" / "image_config.json"


def _clean_model(provider: str, raw: str) -> str:
    """Nhận cả 'provider:model', 'models/model' hoặc tên trần; trả tên model thuần."""
    value = str(raw or "").strip()
    prefix = f"{provider}:"
    if value.lower().startswith(prefix):
        value = value[len(prefix):].strip()
    if value.lower().startswith("models/"):
        value = value[7:].strip()
    return value


def selected() -> dict[str, str]:
    """Lựa chọn tạo ảnh do người dùng đặt trong app; không tự chọn theo khóa có sẵn."""
    try:
        raw = json.loads(_config_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    if isinstance(raw, dict):
        prov = str(raw.get("provider") or "").strip().lower()
        model = str(raw.get("model") or "").strip()
        if prov in KEY_VAR:
            return {"provider": prov, "model": _clean_model(prov, model) or DEFAULT_MODEL[prov]}
    forced = _env("IMAGE_PROVIDER").lower()
    if forced in KEY_VAR:
        return {"provider": forced, "model": _clean_model(forced, _env("IMAGE_MODEL")) or DEFAULT_MODEL[forced]}
    return {}


def select(provider: str, model: str = "") -> dict[str, str]:
    """Lưu lựa chọn của người dùng. provider rỗng = bỏ chọn."""
    prov = str(provider or "").strip().lower()
    if not prov:
        try:
            _config_path().unlink()
        except FileNotFoundError:
            pass
        except OSError as e:
            raise ValueError(f"Không xóa được lựa chọn tạo ảnh: {e}") from None
        return {}
    if prov not in KEY_VAR:
        raise ValueError("Nhà cung cấp tạo ảnh không hợp lệ.")
    if not _env(KEY_VAR[prov]):
        raise ValueError(f"Chưa có khóa {KEY_VAR[prov]} cho {LABEL[prov]}.")
    chosen_model = _clean_model(prov, str(model or "")) or DEFAULT_MODEL[prov]
    if not chosen_model:
        raise ValueError(f"Hãy nhập tên model ảnh cho {LABEL.get(prov, prov)}.")
    path = _config_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"provider": prov, "model": chosen_model}, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)
    except OSError as e:
        raise ValueError(f"Không lưu được lựa chọn tạo ảnh: {e}") from None
    return {"provider": prov, "model": chosen_model}


def options() -> list[dict[str, Any]]:
    sel = selected()
    return [
        {
            "provider": prov,
            "label": LABEL[prov],
            "configured": bool(_env(var)),
            "hidden": _is_hidden(prov),
            "default_model": DEFAULT_MODEL[prov],
            "selected": sel.get("provider") == prov,
            "selected_model": sel.get("model") if sel.get("provider") == prov else "",
        }
        for prov, var in KEY_VAR.items()
    ]


def _is_hidden(provider: str) -> bool:
    try:
        import providers as chat_providers
        return provider in chat_providers.hidden_providers()
    except Exception:  # noqa: BLE001 - Bridge vẫn chạy nếu chưa có module
        return False


def provider() -> str | None:
    sel = selected()
    prov = sel.get("provider")
    if prov in KEY_VAR and _env(KEY_VAR[prov]) and not _is_hidden(prov):
        return prov
    return None


def model_name(prov: str) -> str:
    sel = selected()
    if sel.get("provider") == prov and sel.get("model"):
        return _clean_model(prov, sel["model"])
    return _clean_model(prov, _env("IMAGE_MODEL")) or DEFAULT_MODEL[prov]


def aspect() -> str:
    a = _env("IMAGE_ASPECT", "square").lower()
    return a if a in ASPECTS else "square"


def _timeout() -> httpx.Timeout:
    return httpx.Timeout(max(30.0, float(_env("IMAGE_TIMEOUT", "180") or 180)), connect=15.0)


def _error_text(r: Any) -> str:
    try:
        js = r.json()
        err = js.get("error", js) if isinstance(js, dict) else js
        if isinstance(err, dict):
            return str(err.get("message") or err)[:300]
        return str(err)[:300]
    except (ValueError, AttributeError):
        return (r.text or "")[:300]


def _fail(label: str, r: Any) -> ImageError:
    msg = _error_text(r)
    low = msg.lower()
    if r.status_code in (401, 403) or "api key" in low or "api_key" in low:
        openai_hint = ", và với OpenAI có thể cần xác minh tổ chức để dùng model ảnh" if label == "OpenAI" and r.status_code == 403 else ""
        hint = " Kiểm tra biến môi trường chứa khóa" + openai_hint + "."
        return ImageUnavailable(f"{label} từ chối khóa API hoặc quyền dùng model ảnh ({r.status_code}): {msg}{hint}")
    if r.status_code == 429 or "quota" in low or "billing" in low or "insufficient" in low:
        return ImageUnavailable(f"{label} báo hết hạn mức hoặc gọi quá nhanh ({r.status_code}): {msg}")
    if r.status_code == 404:
        return ImageUnavailable(f"{label} không có model này ({msg}). Kiểm tra Cài đặt → Model tạo ảnh rồi chọn model có trong danh sách.")
    return ImageError(f"{label} không tạo được ảnh ({r.status_code}): {msg}")


async def _openai(prompt: str) -> tuple[bytes, str]:
    model = model_name("openai")
    dalle = model.lower().startswith("dall-e")
    payload: dict[str, Any] = {"model": model, "prompt": prompt, "n": 1, "size": (DALLE3_SIZES if dalle else OPENAI_SIZES)[aspect()]}
    if dalle:
        payload["response_format"] = "b64_json"
    else:
        q = _env("IMAGE_QUALITY", "medium").lower()
        payload["quality"] = q if q in ("low", "medium", "high", "auto") else "medium"
    base = (_env("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    async with httpx.AsyncClient(timeout=_timeout()) as c:
        r = await c.post(f"{base}/images/generations", headers={"Authorization": f"Bearer {_env('OPENAI_API_KEY')}"}, json=payload)
        if r.status_code >= 400:
            raise _fail("OpenAI", r)
        item = ((r.json() or {}).get("data") or [{}])[0]
        if item.get("b64_json"):
            return base64.b64decode(item["b64_json"]), "png"
        if item.get("url"):                       # dall-e có thể trả đường dẫn
            d = await c.get(item["url"])
            if d.status_code < 400:
                return d.content, "png"
    raise ImageError("OpenAI trả về kết quả nhưng không có ảnh.")


async def _generic_openai_image(provider: str, prompt: str) -> tuple[bytes, str]:
    """OpenAI-compatible image endpoint cho provider khác (OpenRouter, Together, KiraAI...)."""
    try:
        import providers as chat_providers
        cfg = chat_providers.OPENAI_COMPAT.get(provider)
    except Exception:  # noqa: BLE001
        cfg = None
    if not cfg:
        raise ImageUnavailable(f"{LABEL.get(provider, provider)} chưa hỗ trợ tạo ảnh.")
    base = (_env(cfg.get("base_env")) or cfg.get("base") or "").rstrip("/")
    key = _env(cfg.get("key_env") or "")
    model = model_name(provider)
    if not base or not key:
        raise ImageUnavailable(f"Chưa cấu hình đủ địa chỉ/khóa cho {LABEL.get(provider, provider)}.")
    if not model:
        raise ImageUnavailable(f"Chưa nhập model ảnh cho {LABEL.get(provider, provider)}.")
    label = LABEL.get(provider, provider)
    endpoint = f"{base}/images" if provider == "openrouter" else f"{base}/images/generations"
    size = OPENAI_SIZES[aspect()]
    payload: dict[str, Any] = {"model": model, "prompt": prompt}
    if provider != "openrouter":
        payload.update({"n": 1, "size": size})
    headers = {"Authorization": f"Bearer {key}"}
    async with httpx.AsyncClient(timeout=_timeout()) as c:
        r = await c.post(endpoint, headers=headers, json=payload)
        if r.status_code == 400 and "size" in (r.text or "").lower() and provider != "openrouter":
            width, height = size.split("x")
            payload.pop("size", None)
            payload.update({"width": int(width), "height": int(height)})
            r = await c.post(endpoint, headers=headers, json=payload)
        if r.status_code >= 400:
            raise _fail(label, r)
        js = r.json() or {}
        rows = js.get("data") or js.get("images") or js.get("results") or []
        if isinstance(rows, dict):
            rows = [rows]
        for item in rows:
            if not isinstance(item, dict):
                continue
            if item.get("b64_json"):
                return base64.b64decode(item["b64_json"]), "png"
            link = item.get("url") or item.get("image_url")
            if link:
                d = await c.get(str(link))
                if d.status_code < 400 and d.content:
                    return d.content, _image_ext(d.content, d.headers.get("content-type", ""))
    raise ImageError(f"{label} trả về kết quả nhưng không có ảnh.")


async def _gemini(prompt: str) -> tuple[bytes, str]:
    model = model_name("gemini")
    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseModalities": ["TEXT", "IMAGE"], "imageConfig": {"aspectRatio": GEMINI_RATIOS[aspect()]}},
    }
    async with httpx.AsyncClient(timeout=_timeout()) as c:
        r = await c.post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                         headers={"x-goog-api-key": _env("GEMINI_API_KEY")}, json=body)
    if r.status_code >= 400:
        raise _fail("Google Gemini", r)
    js = r.json() or {}
    texts: list[str] = []
    for cand in js.get("candidates") or []:
        for part in (cand.get("content") or {}).get("parts") or []:
            if part.get("thought"):
                continue                         # bỏ ảnh/ý nghĩ nháp của model
            blob = part.get("inlineData") or part.get("inline_data")
            if blob and blob.get("data"):
                mime = (blob.get("mimeType") or blob.get("mime_type") or "image/png").lower()
                return base64.b64decode(blob["data"]), "jpg" if "jpeg" in mime else "webp" if "webp" in mime else "png"
            if part.get("text"):
                texts.append(str(part["text"]))
    reason = (js.get("promptFeedback") or {}).get("blockReason")
    why = f"bị chặn ({reason})" if reason else (texts[0][:200] if texts else "không rõ lý do")
    raise ImageError(f"Google Gemini không trả về ảnh: {why}")


def _qianwen_base() -> str:
    return (_env("QIANWEN_BASE_URL") or QIANWEN_BASE).rstrip("/")


def _qianwen_root() -> str:
    explicit = _env("QIANWEN_ROOT")
    if explicit:
        return explicit.rstrip("/")
    base = _qianwen_base()
    suffix = "/compatible-mode/v1"
    return base[:-len(suffix)].rstrip("/") if base.endswith(suffix) else base


def _image_ext(data: bytes, ctype: str = "") -> str:
    """Đoán đuôi file từ nội dung ảnh; không tin hoàn toàn vào Content-Type."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    low = (ctype or "").lower()
    if "jpeg" in low or "jpg" in low:
        return "jpg"
    if "webp" in low:
        return "webp"
    return "png"


async def _qianwen_dashscope(prompt: str, model: str) -> tuple[bytes, str]:
    """Wan/Image models qua DashScope async (text2image/image-synthesis) của gateway."""
    root = _qianwen_root()
    url = f"{root}/api/v1/services/aigc/text2image/image-synthesis"
    size = QIANWEN_SIZES[aspect()].replace("x", "*")
    payload = {
        "model": model,
        "input": {"prompt": prompt},
        "parameters": {"size": size, "n": 1},
    }
    headers = {
        "Authorization": f"Bearer {_env('QIANWEN_API_KEY')}",
        "Content-Type": "application/json",
        "X-DashScope-Async": "enable",
    }
    timeout = max(30.0, float(_env("IMAGE_TIMEOUT", "180") or 180))
    async with httpx.AsyncClient(timeout=_timeout()) as c:
        r = await c.post(url, headers=headers, json=payload)
        if r.status_code >= 400:
            raise _fail("Qianwen", r)
        js = r.json() or {}
        output = js.get("output") or {}
        task_id = str(output.get("task_id") or js.get("task_id") or "").strip()
        if not task_id:
            results = output.get("results") or js.get("results") or []
            if results and isinstance(results[0], dict) and results[0].get("url"):
                d = await c.get(results[0]["url"])
                if d.status_code < 400 and d.content:
                    return d.content, _image_ext(d.content, d.headers.get("content-type", ""))
            raise ImageError(f"Qianwen không trả về task_id ảnh: {_error_text(r)}")
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            await asyncio.sleep(3)
            t = await c.get(f"{root}/api/v1/tasks/{task_id}",
                            headers={"Authorization": f"Bearer {_env('QIANWEN_API_KEY')}"})
            if t.status_code >= 400:
                raise _fail("Qianwen", t)
            task = t.json() or {}
            out = task.get("output") or {}
            status = str(out.get("task_status") or out.get("status") or task.get("task_status") or "").upper()
            if status in {"SUCCEEDED", "SUCCESS", "DONE"}:
                results = out.get("results") or task.get("results") or []
                for item in results:
                    link = str((item or {}).get("url") or "") if isinstance(item, dict) else ""
                    if link:
                        d = await c.get(link)
                        if d.status_code < 400 and d.content:
                            return d.content, _image_ext(d.content, d.headers.get("content-type", ""))
                raise ImageError("Qianwen báo xong nhưng không có URL ảnh.")
            if status in {"FAILED", "CANCELED", "CANCELLED", "ERROR"}:
                msg = out.get("message") or task.get("message") or str(task)[:300]
                raise ImageError(f"Qianwen tạo ảnh thất bại: {msg}")
    raise ImageError(f"Qianwen không trả ảnh kịp (quá {int(timeout)} giây).")


async def _qianwen(prompt: str) -> tuple[bytes, str]:
    """Gọi Qianwen: Qwen-Image qua OpenAI-compatible; Wan qua DashScope async."""
    model = model_name("qianwen")
    if "wan" in model.lower():
        return await _qianwen_dashscope(prompt, model)
    size = QIANWEN_SIZES[aspect()]
    payload: dict[str, Any] = {"model": model, "prompt": prompt, "n": 1, "size": size}
    if model.lower().startswith("qwen-image-3.0"):
        payload["response_format"] = "b64_json"      # chỉ dòng 3.0 hỗ trợ trả base64 đồng bộ
    url = f"{_qianwen_base()}/images/generations"
    headers = {"Authorization": f"Bearer {_env('QIANWEN_API_KEY')}"}
    async with httpx.AsyncClient(timeout=_timeout()) as c:
        r = await c.post(url, headers=headers, json=payload)
        if r.status_code == 400 and "x" in size and ("size" in r.text.lower() or "分辨率" in r.text):
            payload["size"] = size.replace("x", "*")   # một số bản API dùng 1024*1024
            r = await c.post(url, headers=headers, json=payload)
        if r.status_code == 400 and "url error" in (r.text or "").lower():
            return await _qianwen_dashscope(prompt, model)
        if r.status_code >= 400:
            raise _fail("Qianwen", r)
        item = ((r.json() or {}).get("data") or [{}])[0]
        if item.get("b64_json"):
            data = base64.b64decode(item["b64_json"])
            return data, _image_ext(data)
        link = item.get("url") or item.get("image_url")
        if link:
            d = await c.get(link)
            if d.status_code < 400 and d.content:
                return d.content, _image_ext(d.content, d.headers.get("content-type", ""))
            raise ImageError(f"Qianwen tạo ảnh nhưng không tải được file ảnh ({d.status_code}).")
    raise ImageError("Qianwen trả về kết quả nhưng không có ảnh.")



async def available_models(provider: str) -> dict[str, Any]:
    """Danh sách model ảnh mà nhà cung cấp công bố (không gọi tạo ảnh, không tốn phí)."""
    prov = str(provider or "").strip().lower()
    if prov not in KEY_VAR:
        return {"models": [], "error": "Nhà cung cấp không hợp lệ."}
    key = _env(KEY_VAR[prov])
    if not key:
        return {"models": [], "error": f"Chưa có khóa {KEY_VAR[prov]}."}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=8.0)) as c:
            if prov == "openai":
                base = (_env("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
                r = await c.get(f"{base}/models", headers={"Authorization": f"Bearer {key}"})
                if r.status_code >= 400:
                    return {"models": [], "error": f"OpenAI trả lỗi {r.status_code}: {_error_text(r)}"}
                rows = (r.json() or {}).get("data") or []
                names = [str(row.get("id") or "") for row in rows if isinstance(row, dict)]
            elif prov == "gemini":
                r = await c.get("https://generativelanguage.googleapis.com/v1beta/models",
                                headers={"x-goog-api-key": key})
                if r.status_code >= 400:
                    return {"models": [], "error": f"Google Gemini trả lỗi {r.status_code}: {_error_text(r)}"}
                rows = (r.json() or {}).get("models") or []
                names = [str(row.get("name") or "").removeprefix("models/") for row in rows if isinstance(row, dict)]
            elif prov == "qianwen":
                r = await c.get(f"{_qianwen_base()}/models", headers={"Authorization": f"Bearer {key}"})
                if r.status_code >= 400:
                    return {"models": [], "error": f"Qianwen trả lỗi {r.status_code}: {_error_text(r)}"}
                js = r.json() or {}
                rows = js if isinstance(js, list) else (js.get("data") or js.get("models") or [])
                names = [str(row.get("id") if isinstance(row, dict) else row or "") for row in rows]
            else:
                import providers as chat_providers
                cfg = chat_providers.OPENAI_COMPAT.get(prov)
                if not cfg:
                    return {"models": [], "error": "Nhà cung cấp chưa hỗ trợ tạo ảnh."}
                base = (_env(cfg.get("base_env")) or cfg.get("base") or "").rstrip("/")
                if not base:
                    return {"models": [], "error": "Nhà cung cấp chưa có địa chỉ API."}
                r = await c.get(f"{base}/models", headers={"Authorization": f"Bearer {key}"})
                if r.status_code >= 400:
                    return {"models": [], "error": f"{LABEL[prov]} trả lỗi {r.status_code}: {_error_text(r)}"}
                js = r.json() or {}
                rows = js if isinstance(js, list) else (js.get("data") or js.get("models") or [])
                names = [str(row.get("id") if isinstance(row, dict) else row or "") for row in rows]
    except httpx.HTTPError as e:
        return {"models": [], "error": f"Không lấy được danh sách model: {e}"}
    markers = ("image", "imagen", "dall-e", "wan", "qwen-image", "flux", "stable-diffusion")
    models = sorted({name for name in names if name and any(m in name.lower() for m in markers)})
    return {"models": models, "error": "" if models else "Nhà cung cấp không trả về model ảnh trong danh sách."}

async def generate_image(prompt: str) -> tuple[bytes, str]:
    """Tạo một ảnh từ prompt. Trả về (nội dung ảnh, đuôi file)."""
    prov = provider()
    if not prov:
        info = diagnose()
        raise ImageUnavailable(str(info.get("message") or "Chưa chọn model tạo ảnh. Vào Cài đặt để chọn."))
    if not _env(KEY_VAR[prov]):
        raise ImageUnavailable(f"Đã chọn {LABEL[prov]} để tạo ảnh nhưng chưa đặt biến môi trường {KEY_VAR[prov]}.")
    if not model_name(prov):
        raise ImageUnavailable(f"Chưa nhập model ảnh cho {LABEL[prov]}. Vào Cài đặt → Model tạo ảnh để chọn.")
    text = prompt.strip() + _env("IMAGE_PROMPT_SUFFIX")
    if not text.strip():
        raise ImageError("Prompt ảnh đang trống.")
    try:
        if prov == "openai":
            return await _openai(text)
        if prov == "gemini":
            return await _gemini(text)
        if prov == "qianwen":
            return await _qianwen(text)
        return await _generic_openai_image(prov, text)
    except httpx.TimeoutException:
        raise ImageError(f"{LABEL[prov]} không trả ảnh kịp (quá {_env('IMAGE_TIMEOUT', '180')} giây).") from None
    except httpx.ConnectError:
        raise ImageUnavailable(f"Không kết nối được {LABEL[prov]}. Kiểm tra kết nối mạng.") from None
    except httpx.HTTPError as e:
        raise ImageError(f"Lỗi mạng khi gọi {LABEL[prov]}: {e}") from None


def diagnose() -> dict[str, Any]:
    """Kiểm tra cấu hình mà KHÔNG gọi API (mỗi lần gọi tạo ảnh đều tốn tiền)."""
    sel = selected()
    prov = provider()
    out: dict[str, Any] = {"provider_ok": False, "provider": None, "selected": sel}
    if not prov:
        if sel.get("provider"):
            name = sel["provider"]
            if _is_hidden(name):
                out["message"] = (
                    f"Nhà cung cấp {LABEL.get(name, name)} đang bị ẩn bằng icon mắt. "
                    "Hãy hiện lại trong Cài đặt → Khóa API và cấu hình hoặc chọn nhà cung cấp khác."
                )
            else:
                out["message"] = (
                    f"Đã chọn {LABEL.get(name, name)} nhưng chưa có khóa "
                    f"{KEY_VAR.get(name, '')}. Hãy nhập khóa hoặc chọn nhà cung cấp khác trong Cài đặt."
                )
        elif any(_env(var) for var in KEY_VAR.values()):
            out["message"] = "Chưa chọn model tạo ảnh. Vào Cài đặt → Khóa API và cấu hình để chọn nhà cung cấp/model tạo ảnh."
        else:
            out["message"] = "Chưa có khóa tạo ảnh. Hãy đặt biến môi trường OPENAI_API_KEY, GEMINI_API_KEY hoặc QIANWEN_API_KEY."
        return out
    out.update(provider=prov, provider_label=LABEL[prov], model=model_name(prov), aspect=aspect(), key_var=KEY_VAR[prov])
    if not out["model"]:
        out["message"] = f"Chưa nhập model ảnh cho {LABEL[prov]}. Vào Cài đặt → Model tạo ảnh để chọn model."
        return out
    if not _env(KEY_VAR[prov]):
        out["message"] = f"Đã chọn {LABEL[prov]} nhưng chưa đặt biến môi trường {KEY_VAR[prov]}."
        return out
    out["provider_ok"] = True
    return out
