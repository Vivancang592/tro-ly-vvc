"""TTS theo khóa người dùng: Azure Speech.

Chỉ trả về giọng đã tổng hợp thử thành công, để ô chọn giọng không hiện
những model/giọng mà key hiện tại không đọc được.
"""
from __future__ import annotations

import asyncio
import base64
import html
import os
import re
from typing import Any
from urllib.parse import urlparse

import httpx

import providers

AZURE_KEY_ENV = "AZURE_SPEECH_KEY"
AZURE_OUTPUT = "audio-24khz-48kbitrate-mono-mp3"
AZURE_MAX_TEXT = 5000
VERIFY_TEXT = "Xin chào, đây là thử giọng đọc."

OPENAI_VOICES = ["alloy", "nova", "onyx", "shimmer", "echo"]
GROQ_VOICES = ["Fritz-PlayAI", "Celeste-PlayAI", "Thunder-PlayAI", "Arista-PlayAI"]
QIANWEN_VOICES = ["Cherry", "Serena", "Ethan", "Dylan", "Jada", "Sunny", "Nofish"]
TTS_MODEL_RE = re.compile(r"(tts|audio|speech|voice|playai|sonic|kokoro|orpheus)", re.I)
TTS_MODEL_SKIP_RE = re.compile(
    r"(embed|whisper|transcrib|realtime|moderation|image|guard|rerank|gpt-audio|qwen-audio|audio-preview|asr)",
    re.I,
)


def _key() -> str:
    return os.getenv(AZURE_KEY_ENV, "").strip()


def _region(value: str) -> str:
    region = (value or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9-]{2,40}", region):
        raise ValueError("Region Azure không hợp lệ (ví dụ: southeastasia).")
    return region


def _voice(value: str) -> str:
    voice = (value or "").strip()
    if voice.startswith("azure:"):
        voice = voice[len("azure:"):]
    if not re.fullmatch(r"[A-Za-z0-9_-]{3,80}", voice):
        raise ValueError("Tên giọng Azure không hợp lệ.")
    return voice


def _headers(key: str) -> dict[str, str]:
    return {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": AZURE_OUTPUT,
        "User-Agent": "TroLyVvc",
    }


async def _synthesize(
    client: httpx.AsyncClient,
    region: str,
    key: str,
    voice: str,
    text: str,
) -> bytes:
    ssml = (
        "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='vi-VN'>"
        f"<voice name='{html.escape(voice, quote=True)}'>{html.escape(text)}</voice>"
        "</speak>"
    )
    response = await client.post(
        f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1",
        headers=_headers(key),
        content=ssml.encode("utf-8"),
        timeout=35,
    )
    if response.status_code != 200:
        detail = response.text[:220].replace("\n", " ").strip()
        raise ValueError(f"Azure TTS trả lỗi {response.status_code}: {detail or 'không rõ'}")
    if not response.content:
        raise ValueError("Azure TTS không trả về audio.")
    return response.content


def _provider_base_key(provider: str) -> tuple[str, str]:
    cfg = providers.OPENAI_COMPAT.get(provider)
    if not cfg or cfg.get("local"):
        return "", ""
    base = (os.getenv(str(cfg.get("base_env") or ""), "") or cfg["base"]).rstrip("/")
    key = os.getenv(str(cfg.get("key_env") or ""), "").strip()
    return base, key


async def _list_tts_models(client: httpx.AsyncClient, base: str, key: str) -> list[str]:
    response = await client.get(
        f"{base}/models",
        headers={"Authorization": f"Bearer {key}", "User-Agent": "TroLyVvc"},
        timeout=15,
    )
    if response.status_code != 200:
        return []
    try:
        data = response.json()
    except ValueError:
        return []
    rows = data.get("data") if isinstance(data, dict) else data
    if not isinstance(rows, list):
        return []
    models: list[str] = []
    for row in rows:
        model = str(row.get("id") if isinstance(row, dict) else row).strip()
        if not model or TTS_MODEL_SKIP_RE.search(model) or not TTS_MODEL_RE.search(model):
            continue
        if model not in models:
            models.append(model)
    priority = ["qwen3-tts", "gpt-4o-mini-tts", "tts-1-hd", "tts-1", "playai-tts"]
    models.sort(
        key=lambda item: (
            0 if any(item == name or item.startswith(name) for name in priority) else 1,
            item,
        )
    )
    return models[:3]


async def _provider_speech(
    client: httpx.AsyncClient,
    base: str,
    key: str,
    model: str,
    voice: str,
    text: str,
    timeout: float = 40,
) -> tuple[bytes, str]:
    response = await client.post(
        f"{base}/audio/speech",
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "User-Agent": "TroLyVvc",
        },
        json={"model": model, "input": text, "voice": voice},
        timeout=timeout,
    )
    if response.status_code != 200:
        detail = response.text[:300].replace("\n", " ").strip()
        try:
            data = response.json()
            error = data.get("error") if isinstance(data, dict) else None
            if isinstance(error, dict):
                detail = str(error.get("message") or error.get("code") or detail)
        except ValueError:
            pass
        lowered = detail.lower()
        if response.status_code == 402 or "insufficient" in lowered or "quota" in lowered:
            detail = "provider báo hết số dư/quota. " + detail
        raise ValueError(f"TTS trả lỗi {response.status_code}: {detail[:220]}")
    if not response.content:
        raise ValueError("TTS không trả về audio.")
    media_type = response.headers.get("content-type", "").split(";")[0].strip()
    if not media_type.startswith("audio/"):
        media_type = "audio/mpeg"
    return response.content, media_type


def _qianwen_endpoint() -> tuple[str, str]:
    base, key = _provider_base_key("qianwen")
    parsed = urlparse(base)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    return f"{origin}/api/v1/services/aigc/multimodal-generation/generation", key


async def _qianwen_generate(
    client: httpx.AsyncClient,
    endpoint: str,
    key: str,
    model: str,
    voice: str,
    text: str,
    timeout: float = 35,
) -> tuple[bytes, str]:
    response = await client.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "User-Agent": "TroLyVvc",
        },
        json={"model": model, "input": {"text": text, "voice": voice}},
        timeout=timeout,
    )
    if response.status_code != 200:
        detail = response.text[:300].replace("\n", " ").strip()
        try:
            data = response.json()
            if isinstance(data, dict):
                detail = str(data.get("message") or data.get("code") or detail)
        except ValueError:
            pass
        if "not activated" in detail.lower():
            detail = "model chưa được kích hoạt trên tài khoản. " + detail
        raise ValueError(f"Qianwen TTS trả lỗi {response.status_code}: {detail[:220]}")
    try:
        data = response.json()
    except ValueError:
        raise ValueError("Qianwen TTS trả dữ liệu không hợp lệ.") from None
    audio = ((data.get("output") or {}).get("audio") or {}) if isinstance(data, dict) else {}
    url = str(audio.get("url") or "").strip()
    raw = str(audio.get("data") or "").strip()
    if url:
        download = await client.get(url, timeout=timeout)
        if download.status_code != 200 or not download.content:
            raise ValueError("Không tải được audio từ Qianwen.")
        media_type = download.headers.get("content-type", "").split(";")[0].strip()
        if not media_type.startswith("audio/"):
            media_type = "audio/wav"
        return download.content, media_type
    if raw:
        try:
            return base64.b64decode(raw), "audio/wav"
        except (ValueError, TypeError):
            raise ValueError("Audio Qianwen trả về không hợp lệ.") from None
    raise ValueError("Qianwen TTS không trả về audio.")


async def qianwen_voices(models: list[str]) -> tuple[list[dict[str, Any]], list[str]]:
    endpoint, key = _qianwen_endpoint()
    if not key:
        return [], []
    voices: list[dict[str, Any]] = []
    errors: list[str] = []
    candidates = [model for model in models if model.startswith("qwen3-tts")][:2]
    if not candidates:
        return [], []
    semaphore = asyncio.Semaphore(3)

    async def verify(model: str, voice: str) -> dict[str, Any] | None:
        async with semaphore:
            async with httpx.AsyncClient(timeout=40) as client:
                try:
                    await _qianwen_generate(
                        client, endpoint, key, model, voice, VERIFY_TEXT, timeout=30
                    )
                except (ValueError, httpx.HTTPError) as exc:
                    errors.append(f"Qianwen · {model} · {voice}: {exc}")
                    return None
        return {
            "id": f"qianwen:{model}|{voice}",
            "name": f"{voice} · {model}",
            "lang": "đa ngữ",
            "provider": "qianwen",
            "providerLabel": "Qianwen",
            "model": model,
            "voice": voice,
        }

    results = await asyncio.gather(
        *(verify(model, voice) for model in candidates for voice in QIANWEN_VOICES)
    )
    voices.extend(item for item in results if item)
    return voices, errors


async def qianwen_speak(model: str, voice_value: str, text: str) -> tuple[bytes, str]:
    endpoint, key = _qianwen_endpoint()
    if not key:
        raise ValueError("Chưa nhập key Qianwen trong Cài đặt → Khóa API.")
    model = (model or "").strip()
    if not model.startswith("qwen3-tts"):
        raise ValueError("Model TTS Qianwen không hợp lệ.")
    voice = _voice(voice_value)
    clean = (text or "").strip()
    if not clean:
        raise ValueError("Không có nội dung để đọc.")
    if len(clean) > 1200:
        raise ValueError("Đoạn đọc Qianwen quá dài; giới hạn 1200 ký tự mỗi lần.")
    async with httpx.AsyncClient(timeout=45) as client:
        return await _qianwen_generate(client, endpoint, key, model, voice, clean)


async def key_voices(region_value: str = "") -> tuple[list[dict[str, Any]], list[str]]:
    """Dò giọng TTS từ Azure + các key model đang có; chỉ giữ giọng đọc thử được."""
    voices: list[dict[str, Any]] = []
    errors: list[str] = []

    if _key():
        if region_value.strip():
            try:
                voices.extend(await azure_voices(region_value))
            except ValueError as exc:
                errors.append(f"Azure: {exc}")
        else:
            errors.append("Azure: chưa nhập region.")

    hidden = providers.hidden_providers()
    async with httpx.AsyncClient(timeout=30) as client:
        for provider, cfg in providers.OPENAI_COMPAT.items():
            if cfg.get("local") or provider in hidden:
                continue
            base, key = _provider_base_key(provider)
            if not base or not key:
                continue
            label = providers.PROVIDER_LABELS.get(provider, str(cfg.get("label") or provider))
            try:
                models = await _list_tts_models(client, base, key)
            except (httpx.HTTPError, OSError) as exc:
                errors.append(f"{label}: {exc}")
                continue
            if not models:
                continue
            if provider == "qianwen":
                qianwen, qianwen_errors = await qianwen_voices(models)
                voices.extend(qianwen)
                errors.extend(qianwen_errors)
                continue
            test_voice = "Fritz-PlayAI" if provider == "groq" else "alloy"
            if provider == "openai":
                shown_voices = OPENAI_VOICES[:3]
            elif provider == "groq":
                shown_voices = GROQ_VOICES[:3]
            else:
                shown_voices = [test_voice]

            async def verify(model: str) -> str | None:
                try:
                    await _provider_speech(
                        client, base, key, model, test_voice, VERIFY_TEXT, timeout=15
                    )
                except (ValueError, httpx.HTTPError) as exc:
                    errors.append(f"{label} · {model}: {exc}")
                    return None
                return model

            verified = list(await asyncio.gather(*(verify(model) for model in models)))
            # Nếu provider có ít nhất một model đọc được, thử lại các model lỗi
            # tuần tự (một số provider giới hạn khi gọi song song).
            if any(verified):
                for index, model in enumerate(models):
                    if verified[index]:
                        continue
                    try:
                        await _provider_speech(
                            client, base, key, model, test_voice, VERIFY_TEXT, timeout=25
                        )
                    except (ValueError, httpx.HTTPError) as exc:
                        errors.append(f"{label} · {model}: {exc}")
                        continue
                    verified[index] = model
            for model in verified:
                if not model:
                    continue
                for voice in shown_voices:
                    voices.append(
                        {
                            "id": f"{provider}:{model}|{voice}",
                            "name": f"{voice} · {model}",
                            "lang": "đa ngữ",
                            "provider": provider,
                            "providerLabel": label,
                            "model": model,
                            "voice": voice,
                        }
                    )
    return voices, errors


async def azure_voices(region_value: str) -> list[dict[str, Any]]:
    """Liệt kê giọng tiếng Việt và chỉ giữ giọng đọc thử được."""
    key = _key()
    if not key:
        raise ValueError("Chưa nhập Azure Speech key trong Cài đặt → Khóa API.")
    region = _region(region_value)
    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.get(
            f"https://{region}.tts.speech.microsoft.com/cognitiveservices/voices/list",
            headers={"Ocp-Apim-Subscription-Key": key, "User-Agent": "TroLyVvc"},
        )
        if response.status_code != 200:
            detail = response.text[:220].replace("\n", " ").strip()
            raise ValueError(
                f"Azure voices trả lỗi {response.status_code}: {detail or 'không rõ'}"
            )
        try:
            rows = response.json()
        except ValueError:
            raise ValueError("Azure voices trả dữ liệu không hợp lệ.") from None
        if not isinstance(rows, list):
            raise ValueError("Azure voices trả dữ liệu không hợp lệ.")

        candidates = [
            row
            for row in rows
            if isinstance(row, dict)
            and str(row.get("Locale") or "").lower().startswith("vi")
            and str(row.get("VoiceType") or "").lower() == "neural"
            and str(row.get("ShortName") or "").strip()
        ]
        if not candidates:
            return []

        voices: list[dict[str, Any]] = []
        errors: list[str] = []
        for row in candidates[:6]:
            short = str(row.get("ShortName") or "").strip()
            try:
                await _synthesize(client, region, key, short, VERIFY_TEXT)
            except (ValueError, httpx.HTTPError) as exc:
                errors.append(f"{short}: {exc}")
                continue
            voices.append(
                {
                    "id": f"azure:{short}",
                    "name": str(row.get("DisplayName") or short),
                    "shortName": short,
                    "lang": str(row.get("Locale") or "vi-VN"),
                    "gender": str(row.get("Gender") or ""),
                    "provider": "azure",
                    "providerLabel": "Azure",
                    "model": short,
                    "voice": short,
                }
            )
    if not voices and errors:
        raise ValueError("Không có giọng Azure tiếng Việt đọc được. " + errors[0][:200])
    return voices


async def provider_speak(provider: str, model: str, voice_value: str, text: str) -> tuple[bytes, str]:
    cfg = providers.OPENAI_COMPAT.get(provider)
    if not cfg or cfg.get("local"):
        raise ValueError("Nhà cung cấp TTS không được hỗ trợ.")
    base, key = _provider_base_key(provider)
    label = providers.PROVIDER_LABELS.get(provider, str(cfg.get("label") or provider))
    if not key:
        raise ValueError(f"Chưa nhập key cho {label} trong Cài đặt → Khóa API.")
    model = (model or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9._:/@-]{1,160}", model):
        raise ValueError("Tên model TTS không hợp lệ.")
    voice = _voice(voice_value)
    clean = (text or "").strip()
    if not clean:
        raise ValueError("Không có nội dung để đọc.")
    if len(clean) > AZURE_MAX_TEXT:
        raise ValueError(
            f"Đoạn đọc quá dài ({len(clean)} ký tự); giới hạn {AZURE_MAX_TEXT} ký tự mỗi lần."
        )
    async with httpx.AsyncClient(timeout=40) as client:
        return await _provider_speech(client, base, key, model, voice, clean)


async def azure_speak(text: str, voice_value: str, region_value: str) -> bytes:
    key = _key()
    if not key:
        raise ValueError("Chưa nhập Azure Speech key trong Cài đặt → Khóa API.")
    region = _region(region_value)
    voice = _voice(voice_value)
    clean = (text or "").strip()
    if not clean:
        raise ValueError("Không có nội dung để đọc.")
    if len(clean) > AZURE_MAX_TEXT:
        raise ValueError(
            f"Đoạn đọc quá dài ({len(clean)} ký tự); giới hạn {AZURE_MAX_TEXT} ký tự mỗi lần."
        )
    async with httpx.AsyncClient(timeout=40) as client:
        return await _synthesize(client, region, key, voice, clean)
