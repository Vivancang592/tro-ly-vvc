"""Gửi bài lên Facebook qua Meta Graph API: tải ảnh lên (nếu có) rồi tạo bài HẸN GIỜ để Meta tự đăng.

Cấu hình bằng BIẾN MÔI TRƯỜNG (khóa chỉ lấy từ biến môi trường, không đọc từ file):
    META_PAGE_ID=              ID của fanpage (không bí mật)
    META_PAGE_ACCESS_TOKEN=    Page Access Token của fanpage (BÍ MẬT). Cần quyền pages_manage_posts
                               (kèm pages_read_engagement, pages_show_list)
    META_APP_SECRET=           (tùy chọn, BÍ MẬT) chỉ cần nếu ứng dụng Meta của bạn bật "Require App Secret"
    META_GRAPH_VERSION=v25.0   phiên bản Graph API
    FB_TIMEZONE=Asia/Ho_Chi_Minh   múi giờ của "giờ đăng" đã lưu trong cơ sở dữ liệu
Bài được tạo với published=false + scheduled_publish_time (đơn vị giây Unix): Meta lưu bài và tự đăng đúng giờ,
máy của bạn không cần mở. Meta yêu cầu giờ hẹn cách hiện tại ít nhất 10 phút.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from datetime import datetime, timedelta, timezone, tzinfo
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx

MIN_LEAD_SECONDS = 10 * 60          # Meta: giờ hẹn phải cách hiện tại tối thiểu 10 phút
SAFETY_SECONDS = 60                 # chừa thêm thời gian tải ảnh và độ trễ mạng


class MetaError(Exception):
    """Lỗi khi gọi Meta, thông điệp tiếng Việt kèm cách xử lý."""


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def config() -> tuple[str, str, str, str]:
    """(page_id, token, app_secret, version). Thiếu cấu hình thì báo đúng tên biến cần đặt."""
    missing = [n for n in ("META_PAGE_ID", "META_PAGE_ACCESS_TOKEN") if not _env(n)]
    if missing:
        raise MetaError("Chưa cấu hình Meta: hãy đặt biến môi trường " + " và ".join(missing) + " (xem ENV.md), rồi tắt và mở lại cửa sổ chạy Bridge.")
    return _env("META_PAGE_ID"), _env("META_PAGE_ACCESS_TOKEN"), _env("META_APP_SECRET"), _env("META_GRAPH_VERSION", "v25.0") or "v25.0"


def summary() -> str:
    """Dòng tóm tắt để in khi khởi động (không bao giờ có khóa)."""
    pid = _env("META_PAGE_ID")
    return f"fanpage {pid}" if pid and _env("META_PAGE_ACCESS_TOKEN") else "CHƯA cấu hình (đặt META_PAGE_ID và META_PAGE_ACCESS_TOKEN)"


def _tz() -> tzinfo:
    name = _env("FB_TIMEZONE", "Asia/Ho_Chi_Minh") or "Asia/Ho_Chi_Minh"
    try:
        return ZoneInfo(name)
    except Exception:  # noqa: BLE001 - Windows thường thiếu cơ sở dữ liệu múi giờ
        if name == "Asia/Ho_Chi_Minh":
            return timezone(timedelta(hours=7))
        raise MetaError(f'Không nhận ra múi giờ "{name}". Kiểm tra biến FB_TIMEZONE (ví dụ Asia/Ho_Chi_Minh).') from None


def to_timestamp(when: datetime) -> int:
    """Giờ đăng đã lưu là giờ địa phương không kèm múi giờ -> số giây Unix."""
    if when.tzinfo is None:
        when = when.replace(tzinfo=_tz())
    return int(when.timestamp())


def build_message(content: str, hashtags: str | None) -> str:
    """Đúng như trang xem trước: nội dung, dòng trống, rồi hashtag."""
    msg = (content or "").strip()
    tags = (hashtags or "").strip()
    return f"{msg}\n\n{tags}" if tags else msg


def _auth(token: str, secret: str) -> dict[str, str]:
    out = {"access_token": token}
    if secret:
        out["appsecret_proof"] = hmac.new(secret.encode(), token.encode(), hashlib.sha256).hexdigest()
    return out


def explain(status: int, body: Any, text: str = "") -> MetaError:
    err = body.get("error") if isinstance(body, dict) else None
    if not isinstance(err, dict):
        return MetaError(f"Meta trả về lỗi {status}: {str(text)[:200]}")
    code, msg = err.get("code"), str(err.get("message") or "")[:300]
    low = msg.lower()
    if code == 190:
        return MetaError(f"Page Access Token không hợp lệ hoặc đã hết hạn ({msg}). Hãy tạo lại token rồi đặt lại biến META_PAGE_ACCESS_TOKEN.")
    if "appsecret_proof" in low:
        return MetaError("Ứng dụng Meta đang bật \"Require App Secret\". Hãy đặt thêm biến môi trường META_APP_SECRET (khóa bí mật của ứng dụng).")
    if code in (10, 200, 283) or "permission" in low:
        return MetaError(f"Thiếu quyền đăng bài ({msg}). Token cần quyền pages_manage_posts và bạn phải là quản trị viên của fanpage.")
    if code in (4, 17, 32, 613):
        return MetaError(f"Meta báo gọi quá nhiều lần ({msg}). Hãy chờ vài phút rồi thử lại.")
    if code == 368:
        return MetaError(f"Meta chặn thao tác này vì cho là vi phạm chính sách ({msg}).")
    if code == 100 and ("scheduled_publish_time" in low or "schedul" in low):
        return MetaError(f"Giờ hẹn không hợp lệ ({msg}). Giờ đăng phải cách hiện tại ít nhất 10 phút và không quá xa trong tương lai.")
    return MetaError(f"Meta báo lỗi {code or status}: {msg or str(text)[:200]}")


def _json(r: Any) -> Any:
    try:
        return r.json()
    except ValueError:
        return None


async def check() -> dict[str, Any]:
    """Kiểm tra token và ID fanpage mà KHÔNG đăng gì."""
    out: dict[str, Any] = {"ok": False, "configured": False}
    try:
        page_id, token, secret, ver = config()
        tz_name = _env("FB_TIMEZONE", "Asia/Ho_Chi_Minh")
        _tz()
    except MetaError as e:
        out["message"] = str(e)
        return out
    out.update(configured=True, page_id=page_id, graph_version=ver, timezone=tz_name)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0)) as c:
            r = await c.get(f"https://graph.facebook.com/{ver}/me", params={"fields": "id,name", **_auth(token, secret)})
    except httpx.HTTPError as e:
        out["message"] = f"Không kết nối được Meta: {e}"
        return out
    js = _json(r)
    if r.status_code >= 400:
        out["message"] = str(explain(r.status_code, js, r.text))
        return out
    got = str((js or {}).get("id") or "")
    out["page_name"] = (js or {}).get("name")
    if got != page_id:
        out["message"] = (f'Token này không phải Page Access Token của trang {page_id} (nó đang thuộc về "{out["page_name"]}", mã {got}). '
                          "Hãy lấy Page Access Token đúng của fanpage.")
        return out
    out["ok"] = True
    return out


async def send_scheduled_post(message: str, when: datetime, image: Path | None = None) -> str:
    """Tạo bài hẹn giờ trên fanpage (kèm ảnh nếu có). Trả về mã bài trên Facebook."""
    page_id, token, secret, ver = config()
    if not message.strip():
        raise MetaError("Bài chưa có nội dung nên chưa gửi được.")
    ts = to_timestamp(when)
    if ts - time.time() < MIN_LEAD_SECONDS + SAFETY_SECONDS:
        raise MetaError("Giờ đăng phải cách hiện tại ít nhất 11 phút (Meta yêu cầu tối thiểu 10 phút). Hãy sửa giờ đăng rồi gửi lại.")
    base = f"https://graph.facebook.com/{ver}"
    auth = _auth(token, secret)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(90.0, connect=20.0)) as c:
            media_id = None
            if image is not None:
                ext = image.suffix.lower().lstrip(".")
                mime = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp"}.get(ext, "application/octet-stream")
                r = await c.post(f"{base}/{page_id}/photos", data={"published": "false", "temporary": "true", **auth},
                                 files={"source": (image.name, image.read_bytes(), mime)})
                js = _json(r)
                if r.status_code >= 400:
                    raise explain(r.status_code, js, r.text)
                media_id = (js or {}).get("id")
                if not media_id:
                    raise MetaError("Meta nhận ảnh nhưng không trả về mã ảnh.")
                if ts - time.time() < MIN_LEAD_SECONDS:        # tải ảnh lâu làm giờ hẹn sát quá
                    raise MetaError("Tải ảnh mất quá lâu nên giờ đăng giờ đã quá gần. Hãy sửa giờ đăng rồi gửi lại.")
            data = {"message": message, "published": "false", "scheduled_publish_time": str(ts),
                    "unpublished_content_type": "SCHEDULED", **auth}
            if media_id:
                data["attached_media[0]"] = json.dumps({"media_fbid": media_id})
            r = await c.post(f"{base}/{page_id}/feed", data=data)
            js = _json(r)
            if r.status_code >= 400:
                raise explain(r.status_code, js, r.text)
            post_id = (js or {}).get("id")
            if not post_id:
                raise MetaError("Meta nhận bài nhưng không trả về mã bài. Hãy kiểm tra trong Meta Business Suite xem bài đã được hẹn chưa.")
            return str(post_id)
    except httpx.TimeoutException:
        raise MetaError("Meta không phản hồi kịp. Hãy kiểm tra trong Meta Business Suite xem bài đã được hẹn chưa trước khi gửi lại, tránh đăng trùng.") from None
    except httpx.HTTPError as e:
        raise MetaError(f"Lỗi mạng khi gọi Meta: {e}") from None
