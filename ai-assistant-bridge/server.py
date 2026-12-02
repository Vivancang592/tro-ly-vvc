"""Bridge Trợ Lý Vvc: cầu nối giữa extension Chrome và các model (Ollama / API nhà cung cấp).

Chạy:  python server.py      (mặc định http://127.0.0.1:8787)
Khóa API và cấu hình lấy từ BIẾN MÔI TRƯỜNG của hệ điều hành (xem ENV.md), Bridge không đọc file .env.

  GET  /health   kiểm tra Bridge còn sống
  GET  /ready    chẩn đoán gói cài: frozen, skills, tools, FFmpeg, module quan sát (không lộ khóa)
  GET  /models   danh sách model, nhóm theo nhà cung cấp
  GET  /skills   danh sách skill (thư mục skills/)
  GET  /posts/status    kiểm tra cơ sở dữ liệu SQLite
  POST /posts/import    {text, skill?, source_name?, dry_run?}: đọc bài model viết theo mẫu skill rồi lưu nháp
  GET  /posts           danh sách bài đã lưu (?status=draft&limit=50)
  GET/PATCH/DELETE /posts/{id}   xem, sửa, xóa một bài
  GET  /images/check    kiểm tra khóa/model tạo ảnh và thư mục lưu ảnh (không gọi API nên không tốn tiền)
  POST /images/generate {post_ids?, batch_id?, only_missing?}: xếp hàng tạo ảnh cho bài chưa có ảnh
  GET  /images/status   tiến độ tạo ảnh
  GET  /library         danh sách ảnh trong thư mục media
  POST /library/upload  {name, mime, base64}: tải ảnh lên
  GET  /media/{path}    phục vụ file ảnh của bài
  GET  /ui/             trang quản lý bài (React build trong desktop/dist)
  GET  /tools/policy    workspace và quyền công cụ
  POST /tools/policy    {workspace}: đổi workspace (rỗng = tắt công cụ)
  POST /tools/approvals/{id} {decision: allow_once|deny}: trả lời hộp phê duyệt
  GET  /audit           nhật ký thao tác (?limit=100)
  DELETE /audit         xóa nhật ký
  GET  /workspace/tree   danh sách thư mục workspace cho cột file (?path=)
  GET  /workspace/file   đọc tệp văn bản để mở tab xem (?path=)
  GET  /edits           lịch sử ghi/sửa/xóa để hoàn tác (?limit=20)
  POST /edits/{id}/undo hoàn tác một thay đổi tệp
  GET  /db/info         thông tin engine, đường dẫn, số bài
  POST /db/backup       sao lưu SQLite vào thư mục backups
  POST /db/restore      {path}: phục hồi từ một file trong thư mục backups
  GET  /meta/check      kiểm tra Page Access Token và ID fanpage (không đăng gì)
  POST /meta/send       {post_id}: tải ảnh (nếu có) rồi gửi bài lên Meta kèm giờ hẹn, Meta tự đăng đúng giờ
  POST /chat     {model, messages, options} -> luồng văn bản (streaming)
                 options.webSearch: model được tra cứu web; tin nhắn mở đầu bằng "/tên-skill" thì dùng skill đó
                 options.events: cho phép chèn dòng trạng thái (bắt đầu bằng ký tự 0x1E) như "Đang tra cứu..."
                 attachments: ảnh (kind "image", base64) hoặc liên kết ảnh (kind "image_url") được gửi cho model đám mây
"""
from __future__ import annotations

import ast
import asyncio
import base64
import binascii
import contextlib
import hmac
from datetime import datetime
import json
import logging
import mimetypes
import os
import re
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import quote

import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

import audit
import image_providers
import image_worker
import leads
import meta_client
import posts
import providers
import router
import skills_loader
import skill_runner
import tool_gateway
import tts_tools
import video_tools
import network_tools
import desktop_act
import browser_hub
import desktop_tools
import guide_tools
import web_tools

log = logging.getLogger("bridge")

# Khi stdout bị chuyển vào file (sidecar desktop), Windows có thể dùng codepage cp1258
# và làm crash các dòng log tiếng Việt. Ép UTF-8 để log luôn an toàn.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

# Chỉ extension Chrome, app desktop (và nguồn bạn khai báo thêm) được gọi Bridge
EXTENSION_ORIGIN = r"^chrome-extension://[a-p]{32}$"
# WebView2 của app desktop: bản dev chạy Vite cổng 1420; bản đóng gói dùng tauri.localhost
DESKTOP_ORIGIN = r"^((https?://(127\.0\.0\.1|localhost):1420)|(https?://tauri\.localhost)|(tauri://localhost))$"
DESKTOP_TOKEN = os.getenv("VVC_DESKTOP_TOKEN", "").strip()
EXTRA_ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]
LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}
UI_DIR = Path(os.getenv("VVC_UI_DIR", "").strip() or (Path(__file__).parent.parent / "desktop" / "dist"))

app = FastAPI(title="Bridge Trợ Lý Vvc", version=os.getenv("VVC_APP_VERSION", "0.3.2"))
app.add_middleware(
    CORSMiddleware,
    allow_origins=EXTRA_ORIGINS,
    allow_origin_regex=f"({EXTENSION_ORIGIN})|({DESKTOP_ORIGIN})",
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-VVC-Token"],
)


@app.middleware("http")
async def local_only(request: Request, call_next):
    """Chặn trang web lạ gọi Bridge, kiểm tra token app desktop và chống DNS rebinding."""
    raw_host = (request.headers.get("host") or "").lower()
    host = raw_host.rsplit(":", 1)[0]
    if host not in LOCAL_HOSTS:
        return JSONResponse({"detail": "Host không hợp lệ"}, status_code=403)
    origin = request.headers.get("origin")
    # Trang quản lý bài do chính Bridge phục vụ gọi API cùng origin.
    self_origins = {f"http://{raw_host}", f"https://{raw_host}"} if raw_host else set()
    if origin and origin not in EXTRA_ORIGINS and origin not in self_origins and not re.match(EXTENSION_ORIGIN, origin) and not re.match(DESKTOP_ORIGIN, origin):
        return JSONResponse({"detail": "Nguồn gọi không được phép"}, status_code=403)
    if request.method != "OPTIONS" and DESKTOP_TOKEN:
        supplied = request.headers.get("x-vvc-token") or ""
        if request.url.path in {"/workspace/raw", "/desktop/shot", "/vision/image"}:
            supplied = supplied or request.query_params.get("t", "")
        if origin and re.match(DESKTOP_ORIGIN, origin) and not hmac.compare_digest(supplied, DESKTOP_TOKEN):
            return JSONResponse({"detail": "Token nội bộ của app desktop không hợp lệ"}, status_code=403)
        if request.url.path in {"/workspace/raw", "/desktop/shot", "/vision/image"} and not hmac.compare_digest(supplied, DESKTOP_TOKEN):
            return JSONResponse({"detail": "Token nội bộ của app desktop không hợp lệ"}, status_code=403)
    return await call_next(request)


class Attachment(BaseModel):
    name: str = "file"
    mime: str | None = None
    kind: str = "text"            # "text" | "image" | "image_url" | "binary" | "omitted"
    text: str | None = None
    base64: str | None = None
    url: str | None = None


class Message(BaseModel):
    role: str
    content: str = ""
    attachments: list[Attachment] = Field(default_factory=list)


class ImportRequest(BaseModel):
    text: str
    skill: str | None = None
    source_name: str | None = None
    dry_run: bool = False          # chỉ đọc thử, không lưu


class MetaSendRequest(BaseModel):
    post_id: int


class DbRestoreRequest(BaseModel):
    path: str


class PostUpdateRequest(BaseModel):
    topic: str | None = None
    tone: str | None = None
    content: str | None = None
    outline: str | None = None
    research: str | None = None
    hashtags: str | None = None
    sources: str | None = None
    image_prompt: str | None = None
    scheduled_at: str | None = None


class PostStatusRequest(BaseModel):
    status: str


class BrandRequest(BaseModel):
    name: str | None = None
    audience: str | None = None
    tone: str | None = None
    signature: str | None = None
    cta: str | None = None
    dos: str | None = None
    donts: str | None = None
    hashtags: str | None = None


class LeadProfileRequest(BaseModel):
    industry: str | None = None
    company_size: str | None = None
    location: str | None = None
    problems: str | None = None
    signals: str | None = None
    exclusions: str | None = None
    offer: str | None = None
    tone: str | None = None


class LeadUpdateRequest(BaseModel):
    name: str | None = None
    company: str | None = None
    website: str | None = None
    source_url: str | None = None
    source_name: str | None = None
    public_contact: str | None = None
    city: str | None = None
    industry: str | None = None
    signals: str | None = None
    score: int | None = None
    score_reason: str | None = None
    status: str | None = None
    outreach: str | None = None
    follow_up_at: str | None = None
    notes: str | None = None


class LeadImportRequest(BaseModel):
    text: str
    source_name: str = "manual"
    dry_run: bool = False


class RouterRequest(BaseModel):
    message: str
    model: str = ""
    skill: str = ""
    attachments: list[dict] = Field(default_factory=list)
    models: list[dict] = Field(default_factory=list)


class PostImageRequest(BaseModel):
    path: str


class ImageRequest(BaseModel):
    post_ids: list[int] | None = None
    batch_id: int | None = None
    only_missing: bool = True       # False = tạo lại cả những bài đã có ảnh


class ImageSelectRequest(BaseModel):
    provider: str = ""
    model: str = ""


class ProviderVisibilityRequest(BaseModel):
    provider: str
    hidden: bool


class SkillImportRequest(BaseModel):
    name: str
    text: str
    dry_run: bool = False


class SkillRollbackRequest(BaseModel):
    archive: str


class SkillRunRequest(BaseModel):
    session_id: str = ""
    step: int = 0


class LibraryUploadRequest(BaseModel):
    name: str = "upload"
    mime: str | None = None
    base64: str


class VideoUploadRequest(BaseModel):
    name: str = "video"
    mime: str | None = None
    base64: str


class LibraryDeleteRequest(BaseModel):
    path: str


class ChatRequest(BaseModel):
    model: str
    messages: list[Message]
    options: dict = Field(default_factory=dict)


class ToolPolicyRequest(BaseModel):
    workspace: str = ""


class BrowserResultRequest(BaseModel):
    id: str
    ok: bool = False
    message: str = ""
    data: dict = Field(default_factory=dict)


class WorkspaceSaveRequest(BaseModel):
    path: str
    content: str


class WorkspaceDeleteRequest(BaseModel):
    path: str


class TtsVoiceRequest(BaseModel):
    provider: str = "azure"
    region: str = ""


class TtsSpeakRequest(BaseModel):
    provider: str = "azure"
    model: str = ""
    text: str
    voice: str
    region: str = ""


class ApprovalDecision(BaseModel):
    decision: str




@app.get("/browser/status")
async def browser_status():
    return browser_hub.HUB.status()


@app.get("/browser/poll")
async def browser_poll(wait: float = 20, url: str = "", title: str = "", tab_id: int | None = None):
    browser_hub.HUB.note_tab(url, title, tab_id)
    command = await browser_hub.HUB.poll(wait)
    if command is None:
        return Response(status_code=204)
    return JSONResponse(command)


@app.post("/browser/result")
async def browser_result(req: BrowserResultRequest):
    payload = {"ok": bool(req.ok), "message": req.message, "data": req.data}
    delivered = await browser_hub.HUB.resolve(req.id, payload)
    return {"ok": delivered}


@app.get("/health")
async def health():
    return {"ok": True, "version": os.getenv("VVC_APP_VERSION", ""), "providers": providers.enabled_providers(), "search": web_tools.active_backend()}


@app.get("/network/check")
async def network_check():
    return await asyncio.to_thread(network_tools.check)


@app.get("/network/ping")
async def network_ping(host: str):
    return await asyncio.to_thread(network_tools.ping_tcp, host)


@app.get("/ready")
async def ready():
    """Chẩn đoán gói cài: module/FFmpeg/skills có sẵn. Không chứa khóa hay dữ liệu người dùng."""
    import importlib.util

    def has(name: str) -> bool:
        try:
            return importlib.util.find_spec(name) is not None
        except (ImportError, ValueError):
            return False

    try:
        ffmpeg = video_tools.ffmpeg_exe()
        ffmpeg_ok = bool(ffmpeg)
    except Exception as exc:  # noqa: BLE001
        ffmpeg, ffmpeg_ok = str(exc)[:300], False
    return {
        "ok": True,
        "frozen": bool(getattr(sys, "frozen", False)),
        "skills": len(skills_loader.list_skills()),
        "tools": len(tool_gateway.TOOL_DEFS),
        "ffmpeg": ffmpeg_ok,
        "ffmpeg_path": ffmpeg if ffmpeg_ok else "",
        "uiautomation": has("uiautomation"),
        "mss": has("mss"),
        "pillow": has("PIL"),
        "openpyxl": has("openpyxl"),
        "xlrd": has("xlrd"),
        "tkinter": has("tkinter"),
        "ui_dir": str(UI_DIR),
    }


@app.get("/skills")
async def skills():
    return {"skills": skills_loader.list_skills()}


@app.get("/skills/{name}")
async def skill_detail(name: str):
    data = await asyncio.to_thread(skills_loader.export_skill, name)
    if not data:
        return JSONResponse({"detail": "Không tìm thấy skill."}, status_code=404)
    data["versions"] = await asyncio.to_thread(skills_loader.versions, name)
    return data


@app.get("/skills/{name}/export")
async def skill_export(name: str):
    data = await asyncio.to_thread(skills_loader.export_skill, name)
    if not data:
        return JSONResponse({"detail": "Không tìm thấy skill."}, status_code=404)
    return PlainTextResponse(data["text"], media_type="text/markdown; charset=utf-8")


@app.post("/skills/import")
async def skill_import(req: SkillImportRequest):
    try:
        data = await asyncio.to_thread(skills_loader.import_skill, req.name, req.text, req.dry_run)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, **data}


@app.delete("/skills/{name}")
async def skill_delete(name: str):
    try:
        data = await asyncio.to_thread(skills_loader.delete_skill, name)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, **data}


@app.get("/skills/{name}/versions")
async def skill_versions(name: str):
    return {"versions": await asyncio.to_thread(skills_loader.versions, name)}


@app.post("/skills/{name}/rollback")
async def skill_rollback(name: str, req: SkillRollbackRequest):
    try:
        data = await asyncio.to_thread(skills_loader.rollback_skill, name, req.archive)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, **data}


@app.get("/skill/run")
async def skill_run_status(session_id: str = ""):
    run = await asyncio.to_thread(skill_runner.latest, session_id)
    return {"run": skill_runner.snapshot(run)}


@app.post("/skill/run/stop")
async def skill_run_stop(req: SkillRunRequest):
    run = await asyncio.to_thread(skill_runner.stop_session, req.session_id)
    await asyncio.to_thread(tool_gateway.GATEWAY.stop_desktop)
    return {"ok": True, "run": skill_runner.snapshot(run)}


@app.post("/skill/run/rollback")
async def skill_run_rollback(req: SkillRunRequest):
    run = await asyncio.to_thread(skill_runner.latest, req.session_id)
    if not run:
        return JSONResponse({"ok": False, "message": "Không tìm thấy lần chạy skill."}, status_code=404)
    result = await asyncio.to_thread(skill_runner.rollback, run, tool_gateway.GATEWAY, req.step)
    return result


@app.get("/leads/profile")
async def leads_profile_get():
    try:
        return {"ok": True, "profile": await asyncio.to_thread(leads.get_profile)}
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.put("/leads/profile")
async def leads_profile_put(req: LeadProfileRequest):
    fields = req.model_dump(exclude_unset=True)
    try:
        profile = await asyncio.to_thread(leads.save_profile, fields)
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="lead", action="profile_update", decision="allow", allowed=True,
              result_summary="Cập nhật hồ sơ ICP")
    return {"ok": True, "profile": profile}


@app.get("/leads/status")
async def leads_status():
    try:
        return {"ok": True, **await asyncio.to_thread(leads.stats)}
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.get("/leads/export.csv")
async def leads_export():
    try:
        rows = await asyncio.to_thread(leads.list_leads, None, "", 1000)
        content = await asyncio.to_thread(leads.export_csv, rows)
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
    audit.log(tool="lead", action="export", decision="allow", allowed=True,
              detail=f"{len(rows)} lead")
    return Response(
        content="﻿" + content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="vvc-leads.csv"'},
    )


@app.get("/leads")
async def leads_list(status: str | None = None, search: str = "", limit: int = 300):
    try:
        return {"ok": True, "leads": await asyncio.to_thread(
            leads.list_leads, status, search, max(1, min(limit, 1000))
        )}
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.post("/leads/import")
async def leads_import(req: LeadImportRequest):
    parsed, warnings = await asyncio.to_thread(leads.parse_leads, req.text)
    if not parsed:
        return JSONResponse({"ok": False, "message": " ".join(warnings), "warnings": warnings}, status_code=422)
    if req.dry_run:
        return {"ok": True, "dry_run": True, "count": len(parsed),
                "leads": [leads.public(item) for item in parsed], "warnings": warnings}
    try:
        result = await asyncio.to_thread(leads.save_leads, parsed, req.source_name)
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
    audit.log(tool="lead", action="import", decision="allow", allowed=True,
              detail=f"Tạo {result.get('created')}, trùng {result.get('duplicates')}")
    return {"ok": True, "count": len(parsed), **result, "warnings": warnings}


@app.get("/leads/{lead_id}")
async def lead_get(lead_id: int):
    try:
        item = await asyncio.to_thread(leads.get_lead, lead_id)
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
    if not item:
        return JSONResponse({"ok": False, "message": f"Không tìm thấy lead {lead_id}."}, status_code=404)
    return {"ok": True, "lead": item}


@app.patch("/leads/{lead_id}")
async def lead_update(lead_id: int, req: LeadUpdateRequest):
    fields = req.model_dump(exclude_unset=True)
    try:
        item = await asyncio.to_thread(leads.update_lead, lead_id, fields)
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="lead", action="update", decision="allow", allowed=True, path=str(lead_id),
              detail="Người dùng sửa lead")
    return {"ok": True, "lead": item}


@app.delete("/leads/{lead_id}")
async def lead_delete(lead_id: int):
    try:
        result = await asyncio.to_thread(leads.delete_lead, lead_id)
    except leads.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="lead", action="delete", decision="allow", allowed=True, path=str(lead_id))
    return result


@app.get("/tools/registry")
async def tools_registry():
    return await asyncio.to_thread(router.registry)


@app.get("/router/benchmark")
async def router_benchmark():
    return await asyncio.to_thread(router.benchmark)


@app.post("/router/route")
async def router_route(req: RouterRequest):
    skill = await asyncio.to_thread(skills_loader.get_skill, req.skill) if req.skill else None
    decision = await asyncio.to_thread(
        router.route, req.message, skill, req.model, req.models, req.attachments
    )
    audit.log(tool="router", action="route", decision="allow", allowed=True,
              detail=f"{decision.get('domain')} · {decision.get('confidence')}")
    return {"ok": True, "route": decision}


@app.get("/models")
async def models():
    items, errors = await providers.list_models()
    hidden = providers.hidden_providers()
    if hidden:
        items = [m for m in items if m.get("provider") not in hidden]
        errors = {k: v for k, v in errors.items() if k not in hidden}
    return {"models": items, "errors": errors}


@app.get("/providers/visibility")
async def providers_visibility():
    return {"providers": providers.provider_visibility()}


@app.post("/providers/visibility")
async def providers_set_visibility(req: ProviderVisibilityRequest):
    try:
        rows = await asyncio.to_thread(providers.set_provider_hidden, req.provider, req.hidden)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, "providers": rows}


@app.post("/guide/clear")
async def guide_clear():
    await asyncio.to_thread(guide_tools.clear)
    return {"ok": True}


@app.post("/desktop/stop")
async def desktop_stop():
    await asyncio.to_thread(tool_gateway.GATEWAY.stop_desktop)
    return {"ok": True}


@app.get("/tools/policy")
async def tools_policy():
    return await asyncio.to_thread(tool_gateway.GATEWAY.get_policy)


@app.post("/tools/policy")
async def set_tools_policy(req: ToolPolicyRequest):
    try:
        return await asyncio.to_thread(tool_gateway.GATEWAY.set_workspace, req.workspace)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)


@app.post("/tools/approvals/{approval_id}")
async def approve_tool(approval_id: str, req: ApprovalDecision):
    try:
        ok = tool_gateway.GATEWAY.resolve_approval(approval_id, req.decision)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    if not ok:
        return JSONResponse({"ok": False, "message": "Yêu cầu không tồn tại hoặc đã xử lý."}, status_code=404)
    return {"ok": True, "decision": req.decision}


@app.get("/audit")
async def audit_list(limit: int = 100):
    return {"entries": await asyncio.to_thread(tool_gateway.GATEWAY.audit_entries, limit)}


@app.delete("/audit")
async def audit_clear():
    removed = await asyncio.to_thread(tool_gateway.GATEWAY.clear_audit)
    return {"ok": True, "removed": removed}


@app.get("/edits")
async def edits_list(limit: int = 20):
    return {"changes": await asyncio.to_thread(tool_gateway.GATEWAY.list_changes, limit)}


@app.delete("/edits")
async def edits_clear():
    removed = await asyncio.to_thread(tool_gateway.GATEWAY.clear_changes)
    return {"ok": True, "removed": removed}


@app.post("/edits/{change_id}/undo")
async def edit_undo(change_id: str):
    try:
        change = await asyncio.to_thread(tool_gateway.GATEWAY.undo_change, change_id)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, "change": change}


@app.get("/workspace/file")
async def workspace_file(path: str):
    try:
        return await asyncio.to_thread(tool_gateway.GATEWAY.workspace_read, path)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)


@app.get("/workspace/preview")
async def workspace_preview(path: str):
    try:
        return await asyncio.to_thread(tool_gateway.GATEWAY.workspace_preview, path)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)


@app.get("/workspace/raw")
async def workspace_raw(path: str, t: str = ""):
    try:
        full = await asyncio.to_thread(tool_gateway.GATEWAY.workspace_raw_path, path)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    media = mimetypes.guess_type(full.name)[0] or "application/octet-stream"
    encoded = quote(full.name)
    return FileResponse(
        full,
        media_type=media,
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{encoded}",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=300",
        },
    )


@app.get("/vision/image")
async def vision_image(path: str, t: str = ""):
    try:
        full = await asyncio.to_thread(tool_gateway.GATEWAY._image_path, path)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    media = mimetypes.guess_type(full.name)[0] or "image/png"
    return FileResponse(full, media_type=media, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=120"})


@app.get("/desktop/shot")
async def desktop_shot(path: str, t: str = ""):
    root = desktop_tools._shot_dir().resolve()
    try:
        full = Path(path).expanduser().resolve()
    except OSError:
        return JSONResponse({"ok": False, "message": "Đường dẫn ảnh không hợp lệ."}, status_code=400)
    if root != full and root not in full.parents:
        return JSONResponse({"ok": False, "message": "Chỉ xem ảnh chụp do app tạo."}, status_code=400)
    if not full.is_file():
        return JSONResponse({"ok": False, "message": "Không tìm thấy ảnh."}, status_code=404)
    return FileResponse(
        full,
        media_type="image/png",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=120"},
    )


@app.post("/workspace/save")
async def workspace_save(req: WorkspaceSaveRequest):
    try:
        return await asyncio.to_thread(tool_gateway.GATEWAY.workspace_save, req.path, req.content)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)


@app.post("/tts/voices")
async def tts_voices(req: TtsVoiceRequest):
    if req.provider == "keys":
        voices, errors = await tts_tools.key_voices(req.region)
        message = ""
        if not voices:
            message = "Không tìm thấy model TTS đọc được từ các key đã cấu hình."
            if errors:
                message += " " + " · ".join(errors[:2])
        return {"ok": True, "voices": voices, "message": message}
    if req.provider != "azure":
        return JSONResponse(
            {"ok": False, "message": "Chưa hỗ trợ nhà cung cấp TTS này.", "voices": []},
            status_code=400,
        )
    try:
        voices = await tts_tools.azure_voices(req.region)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e), "voices": []}, status_code=400)
    return {
        "ok": True,
        "voices": voices,
        "message": "" if voices else "Key Azure không có giọng tiếng Việt đọc được.",
    }


@app.post("/tts/speak")
async def tts_speak(req: TtsSpeakRequest):
    try:
        if req.provider == "azure":
            audio = await tts_tools.azure_speak(req.text, req.voice, req.region)
            media_type = "audio/mpeg"
        elif req.provider == "qianwen":
            audio, media_type = await tts_tools.qianwen_speak(
                req.model, req.voice, req.text
            )
        else:
            audio, media_type = await tts_tools.provider_speak(
                req.provider, req.model, req.voice, req.text
            )
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    except Exception as e:  # noqa: BLE001
        return JSONResponse(
            {"ok": False, "message": f"Không đọc được bằng giọng từ key: {e}"},
            status_code=502,
        )
    return Response(
        content=audio,
        media_type=media_type,
        headers={"Cache-Control": "no-store"},
    )


@app.post("/workspace/delete")
async def workspace_delete(req: WorkspaceDeleteRequest):
    try:
        message = await tool_gateway.GATEWAY.delete_user_file(req.path, "manual")
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, "message": message}


@app.get("/workspace/tree")
async def workspace_tree(path: str = ""):
    try:
        return await asyncio.to_thread(tool_gateway.GATEWAY.workspace_tree, path)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)


@app.get("/posts/status")
async def posts_status():
    try:
        info = await asyncio.to_thread(posts.check_db)
        info["counts"] = await asyncio.to_thread(posts.counts_by_status)
        info["page_name"] = os.getenv("FB_PAGE_NAME", "Fanpage")
        return info
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.get("/posts/brand")
async def posts_brand_get():
    try:
        return {"ok": True, "brand": await asyncio.to_thread(posts.get_brand)}
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.put("/posts/brand")
async def posts_brand_put(req: BrandRequest):
    fields = req.model_dump(exclude_unset=True)
    try:
        brand = await asyncio.to_thread(posts.save_brand, fields)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="content", action="brand_update", decision="allow", allowed=True,
              result_summary="Cập nhật hồ sơ thương hiệu")
    return {"ok": True, "brand": brand}


@app.post("/posts/import")
async def posts_import(req: ImportRequest):
    parsed, warnings = posts.parse_posts(req.text)
    if not parsed:
        return JSONResponse({"ok": False, "message": " ".join(warnings), "warnings": warnings}, status_code=422)
    if req.dry_run:
        return {"ok": True, "dry_run": True, "count": len(parsed), "posts": [posts.public(p) for p in parsed], "warnings": warnings}
    try:
        result = await asyncio.to_thread(posts.save_posts, parsed, req.skill, req.source_name)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
    audit.log(tool="content", action="import", decision="allow", allowed=True,
              detail=f"{len(parsed)} bài, tạo {result.get('created')}, cập nhật {result.get('updated')}")
    return {"ok": True, "count": len(parsed), **result, "warnings": warnings}


@app.get("/posts")
async def posts_list(status: str | None = None, limit: int = 100):
    try:
        return {"ok": True, "posts": await asyncio.to_thread(posts.list_posts, status, max(1, min(limit, 500)))}
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.get("/posts/{post_id}")
async def post_get(post_id: int):
    try:
        item = await asyncio.to_thread(posts.get_post, post_id)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
    if not item:
        return JSONResponse({"ok": False, "message": f"Không tìm thấy bài số {post_id}."}, status_code=404)
    return {"ok": True, "post": item}


@app.patch("/posts/{post_id}")
async def post_update(post_id: int, req: PostUpdateRequest):
    fields = req.model_dump(exclude_unset=True)
    try:
        item = await asyncio.to_thread(posts.update_post, post_id, fields)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="content", action="post_update", decision="allow", allowed=True,
              path=str(post_id), detail="Người dùng sửa bài")
    return {"ok": True, "post": item}


@app.post("/posts/{post_id}/status")
async def post_status(post_id: int, req: PostStatusRequest):
    try:
        item = await asyncio.to_thread(posts.set_status, post_id, req.status)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="content", action="post_status", decision="allow", allowed=True,
              path=str(post_id), detail=f"Trạng thái: {req.status}")
    return {"ok": True, "post": item}


@app.delete("/posts/{post_id}")
async def post_delete(post_id: int):
    try:
        result = await asyncio.to_thread(posts.delete_post, post_id)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="content", action="post_delete", decision="allow", allowed=True, path=str(post_id))
    return result


@app.post("/posts/{post_id}/image")
async def post_set_image(post_id: int, req: PostImageRequest):
    try:
        item = await asyncio.to_thread(posts.set_post_image, post_id, req.path)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    audit.log(tool="content", action="post_image", decision="allow", allowed=True,
              path=str(post_id), detail=str(req.path)[:300])
    return {"ok": True, "post": item}


@app.get("/library")
async def library():
    items = await asyncio.to_thread(image_worker.list_media)
    return {"ok": True, "media_dir": str(image_worker.media_dir()), "images": items}


@app.post("/library/upload")
async def library_upload(req: LibraryUploadRequest):
    try:
        data = base64.b64decode(req.base64, validate=True)
        path = await asyncio.to_thread(image_worker.save_upload, req.name, data)
    except (ValueError, binascii.Error) as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    except OSError as e:
        return JSONResponse({"ok": False, "message": f"Không lưu được ảnh: {e}"}, status_code=500)
    return {"ok": True, "path": path, "url": f"/media/{path}"}


@app.post("/video/upload")
async def video_upload(req: VideoUploadRequest):
    try:
        data = base64.b64decode(req.base64, validate=True)
    except (ValueError, binascii.Error) as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    if not data:
        return JSONResponse({"ok": False, "message": "Video rỗng."}, status_code=422)
    if len(data) > 250 * 1024 * 1024:
        return JSONResponse({"ok": False, "message": "Video lớn hơn 250 MB. Hãy cắt bớt trước khi gửi."}, status_code=413)
    ext = Path(req.name or "video.mp4").suffix.lower()
    if ext not in {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".wmv", ".flv", ".mpeg", ".mpg", ".ts"}:
        return JSONResponse({"ok": False, "message": "Định dạng video chưa hỗ trợ."}, status_code=422)
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(req.name or "video").stem).strip("-")[:60] or "video"
    now = datetime.now()
    folder = image_worker.media_dir() / "video-uploads"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{now:%Y%m%d-%H%M%S}-{stem}{ext}"
    n = 1
    while target.exists():
        n += 1
        target = folder / f"{now:%Y%m%d-%H%M%S}-{stem}-{n}{ext}"
    target.write_bytes(data)
    audit.log(tool="video", action="upload", decision="allow", allowed=True,
              path=str(target), result_summary=f"{len(data)} byte")
    return {"ok": True, "path": str(target), "name": target.name}


@app.post("/library/delete")
async def library_delete(req: LibraryDeleteRequest):
    try:
        removed = await asyncio.to_thread(image_worker.delete_media, req.path)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)
    except OSError as e:
        return JSONResponse({"ok": False, "message": f"Không xóa được ảnh: {e}"}, status_code=500)
    return {"ok": True, "message": "Đã xóa ảnh.", "path": removed}


@app.get("/media/{path:path}")
async def media_file(path: str):
    root = image_worker.media_dir().resolve()
    full = (root / path).resolve()
    if root not in full.parents or not full.is_file() or full.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        return PlainTextResponse("Không tìm thấy ảnh.", status_code=404)
    return FileResponse(full, headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


@app.get("/ui")
async def ui_root():
    return RedirectResponse("/ui/")


@app.get("/ui/")
async def ui_index():
    index = UI_DIR / "index.html"
    if not index.is_file():
        return PlainTextResponse(
            f"Chưa có giao diện quản lý bài. Hãy chạy 'npm run build' trong thư mục desktop. Đang tìm: {UI_DIR}",
            status_code=503,
        )
    return FileResponse(index, headers={"X-Frame-Options": "DENY", "Cache-Control": "no-store"})


@app.get("/ui/{asset:path}")
async def ui_asset(asset: str):
    base = UI_DIR.resolve()
    full = (base / asset).resolve()
    if base not in full.parents or not full.is_file():
        return PlainTextResponse("Không tìm thấy file.", status_code=404)
    return FileResponse(full, headers={"X-Frame-Options": "DENY"})


@app.get("/db/info")
async def db_info():
    try:
        return await asyncio.to_thread(posts.db_info)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)


@app.post("/db/backup")
async def db_backup():
    try:
        return await asyncio.to_thread(posts.backup_db)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)


@app.post("/db/restore")
async def db_restore(req: DbRestoreRequest):
    try:
        return await asyncio.to_thread(posts.restore_db, req.path)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=422)


@app.get("/images/check")
async def images_check():
    info = image_providers.diagnose()
    media = image_worker.media_dir()
    try:
        media.mkdir(parents=True, exist_ok=True)
        probe = media / ".kiemtra"
        probe.write_text("ok")
        probe.unlink()
        info["media_dir"], info["media_ok"] = str(media), True
    except OSError as e:
        info["media_dir"], info["media_ok"], info["media_error"] = str(media), False, f"Không ghi được vào thư mục ảnh: {e}"
    info["ok"] = bool(info["provider_ok"] and info["media_ok"])
    return info


@app.get("/images/models")
async def images_models(provider: str = ""):
    data = await image_providers.available_models(provider)
    return {"ok": not bool(data.get("error")), **data}


@app.get("/images/options")
async def images_options():
    rows = [
        item for item in image_providers.options()
        if item.get("configured") and not item.get("hidden")
    ]
    return {"ok": True, "providers": rows, "selected": image_providers.selected()}


@app.post("/images/select")
async def images_select(req: ImageSelectRequest):
    try:
        chosen = await asyncio.to_thread(image_providers.select, req.provider, req.model)
    except ValueError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=400)
    return {"ok": True, "selected": chosen, "providers": image_providers.options()}


@app.post("/images/generate")
async def images_generate(req: ImageRequest):
    info = image_providers.diagnose()
    if not info.get("provider_ok"):
        return JSONResponse({"ok": False, "message": str(info.get("message") or "Chưa chọn model tạo ảnh.")}, status_code=400)
    try:
        jobs = await asyncio.to_thread(posts.select_for_images, req.post_ids, req.batch_id, req.only_missing)
        queued = await image_worker.worker.start(jobs)
    except posts.DbError as e:
        return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
    if not jobs:
        return {"ok": True, "queued": 0, "message": "Không có bài nào cần tạo ảnh (đã có ảnh, hoặc bài chưa có prompt ảnh)."}
    return {"ok": True, "queued": queued, "found": len(jobs)}


@app.get("/images/status")
async def images_status():
    return image_worker.worker.snapshot()


_sending: set[int] = set()          # bài đang được gửi, tránh bấm hai lần gửi trùng


def _media_file(rel: str) -> Path | None:
    """File ảnh của bài, chỉ nhận nếu nằm trong thư mục ảnh."""
    root = image_worker.media_dir().resolve()
    full = (root / rel).resolve()
    if root not in full.parents or not full.is_file() or full.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
        return None
    return full


@app.get("/meta/check")
async def meta_check():
    return await meta_client.check()


@app.post("/meta/send")
async def meta_send(req: MetaSendRequest):
    pid = req.post_id
    if pid in _sending:
        return JSONResponse({"ok": False, "message": "Bài này đang được gửi, hãy chờ vài giây."}, status_code=409)
    _sending.add(pid)
    try:
        try:
            post = await asyncio.to_thread(posts.get_post_for_meta, pid)
        except posts.DbError as e:
            return JSONResponse({"ok": False, "message": str(e)}, status_code=503)
        if not post:
            return JSONResponse({"ok": False, "message": f"Không tìm thấy bài số {pid}."}, status_code=404)
        if post["status"] in ("scheduled", "published") or post.get("meta_post_id"):
            return JSONResponse({"ok": False, "message": "Bài này đã được gửi lên Meta rồi."}, status_code=409)
        if post["status"] != "approved":
            return JSONResponse({"ok": False, "message": "Hãy duyệt bài trong Quản lý bài viết trước khi gửi Meta."}, status_code=422)
        if not post.get("scheduled_at"):
            return JSONResponse({"ok": False, "message": "Bài chưa có giờ đăng. Hãy chọn giờ đăng ở trang Sửa bài."}, status_code=422)
        if post["image_status"] in ("queued", "generating"):
            return JSONResponse({"ok": False, "message": "Ảnh của bài đang được tạo. Hãy chờ ảnh xong rồi gửi."}, status_code=409)

        image = None
        if post["image_status"] == "done" and post.get("image_path"):
            image = _media_file(post["image_path"])
            if image is None:
                return JSONResponse({"ok": False, "message": "Không tìm thấy file ảnh của bài trong thư mục ảnh. Hãy tạo lại ảnh hoặc chọn ảnh khác."}, status_code=422)
            if image.stat().st_size > 10 * 1024 * 1024:
                return JSONResponse({"ok": False, "message": "Ảnh lớn hơn 10 MB nên Facebook có thể từ chối. Hãy chọn ảnh nhỏ hơn."}, status_code=422)

        try:
            meta_id = await meta_client.send_scheduled_post(meta_client.build_message(post["content"], post.get("hashtags")), post["scheduled_at"], image)
        except meta_client.MetaError as e:
            with contextlib.suppress(posts.DbError):
                await asyncio.to_thread(posts.mark_send_failed, pid, str(e))
            audit.log(tool="meta", action="schedule_post", decision="error", allowed=False,
                      path=str(pid), detail=str(e)[:400])
            return JSONResponse({"ok": False, "message": str(e)}, status_code=502)

        when = post["scheduled_at"].strftime("%d/%m/%Y %H:%M")
        note = "" if image else " (bài không kèm ảnh)"
        try:
            await asyncio.to_thread(posts.mark_sent, pid, meta_id)
        except posts.DbError as e:
            audit.log(tool="meta", action="schedule_post", decision="allow_once", allowed=True,
                      path=str(pid), detail=f"Meta #{meta_id}, hẹn {when}; lỗi ghi DB: {e}")
            return {"ok": True, "meta_post_id": meta_id,
                    "message": f"Meta đã nhận bài và hẹn đăng lúc {when}{note} (mã bài {meta_id}), nhưng chưa ghi được vào danh sách: {e}"}
        audit.log(tool="meta", action="schedule_post", decision="allow_once", allowed=True,
                  path=str(pid), detail=f"Meta #{meta_id}, hẹn {when}")
        return {"ok": True, "meta_post_id": meta_id, "message": f"Đã gửi lên Meta, hẹn đăng lúc {when}{note}. Meta sẽ tự đăng đúng giờ."}
    finally:
        _sending.discard(pid)


def _messages_have_image(messages: list[dict]) -> bool:
    for message in messages:
        for att in message.get("attachments") or []:
            if (
                isinstance(att, dict)
                and att.get("kind") in {"image", "image_url"}
                and (att.get("base64") or att.get("url"))
            ):
                return True
        content = message.get("content")
        if isinstance(content, list):
            for block in content:
                if isinstance(block, dict) and block.get("type") in {"image", "image_url", "input_image"}:
                    return True
    return False


def _is_image_input_error(text: str) -> bool:
    low = str(text or "").lower()
    return any(phrase in low for phrase in (
        "image input modality",
        "image input is not enabled",
        "image input is not supported",
        "image input not supported",
        "does not support image input",
        "does not support image",
        "invalid image input",
    ))


def _image_input_error_hint(model_id: str, detail: str) -> str:
    return (
        f"Nhà cung cấp báo model “{providers.model_label(model_id)}” không nhận ảnh đầu vào. "
        "Đây là phản hồi từ nhà cung cấp, không phải app tự đặt. "
        "Hãy chọn model khác trong danh sách model hiện tại; app sẽ gửi ảnh cho model bạn chọn."
        + (chr(10) + "Chi tiết: " + detail[:300] if detail else "")
    )


@app.post("/chat")
async def chat(req: ChatRequest):
    desktop_act.clear_stop()
    messages = [m.model_dump() for m in req.messages]
    provider = (req.model or "").partition(":")[0].strip().lower()
    if provider not in providers.LOCAL_PROVIDERS:
        await providers.resolve_image_urls(messages)     # liên kết ảnh dán vào chat -> ảnh base64
    messages, skill = skills_loader.apply_skill(messages)
    options = dict(req.options)
    session_id = str(options.get("sessionId") or uuid.uuid4())
    options["systemExtra"] = (
        "QUY TẮC ĐỌC KỸ YÊU CẦU: Trước khi trả lời hoặc gọi công cụ, đọc toàn bộ tin nhắn, tệp đính kèm và ngữ cảnh. "
        "Tách thành từng việc cụ thể và làm đủ tất cả, không bỏ sót phần ở cuối; trước khi kết luận phải đối chiếu lại từng yêu cầu. Nếu yêu cầu vừa phân tích vừa hành động, phải làm cả hai; "
        "không dừng ở việc viết ra câu trả lời hay prompt khi người dùng đã yêu cầu thực hiện.\n\n"
        + str(options.get("systemExtra") or "")
        + "\n\nKHÔNG TỰ XEM TỆP/THƯ MỤC: không gọi list_dir/read_file/desktop_windows/desktop_screenshot "
          "để lấy ngữ cảnh hoặc mở workspace mỗi lượt. Chỉ dùng công cụ tệp/thư mục khi người dùng "
          "yêu cầu rõ ràng về tệp/thư mục đó; câu hỏi thông thường thì trả lời trực tiếp."
    ).strip()
    model_id = req.model
    image_input = _messages_have_image(messages)
    def _apply_skill_options(active: dict) -> None:
        options["skillName"] = active["name"]
        options["skillTools"] = list(active.get("tools") or [])
        options["skillAllowAll"] = bool(active.get("allow_all"))
        options["skillWeb"] = bool(active.get("web"))
        options["skillDryRun"] = bool(active.get("dry_run_requested"))
        options["skillVersion"] = active.get("version", "1.0.0")

    fresh_invocation = bool(skill.get("fresh_invocation")) if skill else False
    resumed_run = None
    if skill and not fresh_invocation:
        resumed_run = skill_runner.active(session_id)
        if resumed_run:
            resumed_skill = await asyncio.to_thread(skills_loader.get_skill, resumed_run.skill)
            if resumed_skill:
                skill = resumed_skill
                _apply_skill_options(skill)
                if resumed_run.state == "needs_user":
                    skill_runner.resume(resumed_run)
            else:
                skill = None
        if skill:
            _apply_skill_options(skill)
    elif skill:
        _apply_skill_options(skill)
    else:
        resumed_run = skill_runner.active(session_id)
        if resumed_run:
            resumed_skill = await asyncio.to_thread(skills_loader.get_skill, resumed_run.skill)
            if resumed_skill:
                skill = resumed_skill
                _apply_skill_options(skill)
                if resumed_run.state == "needs_user":
                    skill_runner.resume(resumed_run)
    run = resumed_run
    if skill and fresh_invocation and not resumed_run:
        run = skill_runner.start(skill, session_id)
        if not run:
            skill_runner.abandon(session_id)
    if run:
        options["skillRunId"] = run.id
        if run.research:
            options["webSearch"] = True
    if skill and skill["web"]:
        options["webSearch"] = True          # skill cần tra cứu thì tự bật công cụ web
    last_user = next((str(m.get("content") or "") for m in reversed(messages) if m.get("role") == "user"), "")
    last_attachments = next((list(m.get("attachments") or []) for m in reversed(messages) if m.get("role") == "user"), [])
    route_decision = router.route(last_user, skill, model_id, [], last_attachments)
    options["route"] = route_decision
    options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10)
                              + router.prompt(route_decision)).strip()
    audit.log(tool="router", action="route", decision="allow", allowed=True, session_id=session_id,
              detail=f"{route_decision.get('domain')} · {route_decision.get('confidence')}")
    content_skill = bool(skill and (skill.get("name") == "content" or "content" in str(skill.get("name") or "")))
    content_intent = content_skill or bool(re.search(
        r"(fanpage|bài\s*đăng|đăng\s*bài|lịch\s*đăng|nội\s*dung\s*mạng|social\s*post|facebook)",
        last_user, re.I,
    ))
    if content_intent:
        try:
            brand = await asyncio.to_thread(posts.get_brand)
            brand_text = posts.brand_prompt(brand)
        except posts.DbError:
            brand_text = ""
        rule_lines = [
            "Mỗi bài dùng đúng mẫu:",
            "### Bài N — YYYY-MM-DD HH:MM",
            "**Chủ đề:** ...",
            "**Giọng văn:** ...",
            "**Dàn ý:** ...",
            "**Nội dung bài viết:** ...",
            "**Hashtag:** ...",
            "**Nguồn tham khảo:** ...",
            "**Lịch đăng:** YYYY-MM-DD HH:MM",
        ]
        content_rule = (
            "QUY TẮC NỘI DUNG FANPAGE: Viết đúng hồ sơ thương hiệu nếu có; ghi nguồn khi dùng dữ liệu; "
            "lưu bài vào Quản lý bài viết bằng công cụ `save_fanpage_posts` (chỉ tạo bản nháp, không gửi Meta). "
            + chr(10).join(rule_lines) + chr(10)
            + "Không tự đăng/gửi Meta; không tự tạo ảnh. Ảnh minh hoạ do người dùng tải lên trong Quản lý bài viết. "
            "Sau khi lưu, nhắc người dùng mở Quản lý bài viết để duyệt và gửi Meta theo lịch."
        )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10)
                                  + (brand_text + chr(10) + chr(10) if brand_text else "") + content_rule).strip()
    lead_skill = bool(skill and ("lead" in str(skill.get("name") or "") or "sale" in str(skill.get("name") or "")))
    lead_intent = lead_skill or bool(re.search(
        r"(lead|khách\s*hàng\s*tiềm\s*năng|icp|outreach|prospect|tìm\s*khách|chăm\s*sóc\s*khách|danh\s*sách\s*khách)",
        last_user, re.I,
    ))
    if lead_intent:
        try:
            icp = await asyncio.to_thread(leads.get_profile)
            icp_text = leads.profile_prompt(icp)
        except leads.DbError:
            icp_text = ""
        lead_rule = (
            "QUY TẮC LEAD: Chỉ dùng nguồn công khai; không lấy dữ liệu riêng tư, không scrape sau đăng nhập, "
            "không vượt CAPTCHA. Mỗi lead phải có nguồn công khai, điểm ICP 0–100 và lý do điểm. "
            "Lưu vào Quản lý lead bằng `save_leads`; cập nhật nháp outreach bằng `update_lead`. "
            "Chỉ soạn nháp outreach; KHÔNG tự gửi email/tin nhắn, không tự đổi trạng thái liên hệ. "
            "Nhắc người dùng mở Quản lý lead để xem, sửa, xuất CSV và theo dõi."
        )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10)
                                  + (icp_text + chr(10) + chr(10) if icp_text else "") + lead_rule).strip()
    video_intent = bool(skill and skill.get("name") == "video") or bool(re.search(
        r"(video|quay\s*phim|dựng\s*phim|cắt\s*ghép|timeline|storyboard|highlight|phân\s*tích\s*clip|clip\s*này)",
        last_user, re.I,
    ))
    if video_intent:
        video_rule = (
            "QUY TẮC VIDEO: Video người dùng là dữ liệu. Luôn dùng video_probe trước, rồi video_scenes và "
            "video_frame_extract để xem khung hình. Chỉ gọi video_transcribe khi người dùng đồng ý rõ và máy đã cài "
            "faster-whisper. Tạo timeline/storyboard bằng video_plan với mốc start/end và lý do; không tạo video, "
            "không cắt video gốc. Cho người dùng xem timeline và xác nhận trước khi chuyển sang CapCut/dựng."
        )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10) + video_rule).strip()
    capcut_intent = bool(re.search(r"(capcut|dựng\s*phim|dựng\s*video|edit\s*video|export\s*video)", last_user, re.I))
    if capcut_intent:
        capcut_rule = (
            "QUY TẮC CAPCUT: Gọi capcut_detect và capcut_requirements trước. Nếu chưa cài hoặc phiên bản chưa "
            "kiểm thử, KHÔNG hứa automation/export; hãy xuất timeline/EDL/storyboard bằng video_plan/capcut_project/"
            "capcut_apply hoặc hướng dẫn bằng guide_*. Chỉ export tự động khi adapter đã kiểm thử; không lách DRM, "
            "không thao tác ngoài cửa sổ CapCut, không xóa/ghi đè project."
        )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10) + capcut_rule).strip()
    if re.search(r"(trang|cửa sổ|màn hình|tab|ứng dụng|app)\s+này", last_user, re.I):
        anchor = await asyncio.to_thread(desktop_tools.underlying_window)
        if anchor:
            options["anchorWindowId"] = anchor["hwnd"]
            options["anchorWindowTitle"] = anchor["title"]
            hint = (
                f"Cửa sổ người dùng đang nhìn phía sau app là “{anchor['title']}” (hwnd={anchor['hwnd']}). "
                "Khi người dùng nói trang/cửa sổ này, chỉ thao tác cửa sổ đó; không dùng window_id cũ hoặc cửa sổ khác. "
                "Hãy tự gọi desktop_windows/desktop_uia_tree/desktop_screenshot cho cửa sổ này trước khi trả lời; "
                "không hỏi lại người dùng thứ bạn có thể tự nhìn thấy."
            )
        else:
            hint = (
                "Người dùng đang nói về trang/cửa sổ đang hiển thị. Trước khi trả lời hoặc hỏi lại, "
                "hãy tự gọi desktop_windows và desktop_uia_tree/desktop_screenshot/desktop_ocr để xác định hiện trạng; "
                "không hỏi người dùng thứ bạn có thể tự nhìn thấy."
            )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + "\n\n" + hint).strip()
    has_image = image_input
    if has_image:
        hint = (
            "Người dùng đã đính kèm ảnh (có thể ở lượt trước trong cùng cuộc trò chuyện). "
            "Hãy phân tích ảnh được cung cấp trước và trả lời trực tiếp; "
            "không tự mở trình duyệt, không dùng desktop_* trừ khi người dùng yêu cầu thao tác cụ thể."
        )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10) + hint).strip()
        action_words = re.search(
            r"(mở|truy cập|bấm|nhấn|gõ|nhập|đăng|gửi|tải|chụp|đổi|chỉnh|sửa|thao tác|đưa|dán|tạo ảnh|open|click|type|navigate)",
            last_user,
            re.I,
        )
        options["imageOnly"] = not bool(action_words)
    wants_image = re.search(
        r"((tạo|sinh|vẽ|thiết kế|generate|make).{0,30}(ảnh|hình|tranh|logo|poster|banner))|((ảnh|hình|tranh|logo|poster|banner).{0,20}(tương tự|giống))|((^|\s)(vẽ|phác thảo)(\s|$))",
        last_user, re.I,
    )
    mentions_target = re.search(
        r"(chat\s*-?\s*gpt|midjourney|dall-?e|gemini|leonardo|copilot|firefly|canva|stable diffusion|comfyui|flux)",
        last_user, re.I,
    )
    if wants_image and not mentions_target:
        hint = (
            "Người dùng muốn tạo ảnh. Hãy dùng công cụ generate_image với prompt chi tiết; "
            "không mở ChatGPT/trình duyệt hay ứng dụng ngoài. Nếu có ảnh tham chiếu trong cuộc trò chuyện, "
            "phân tích ảnh đó trước rồi mô tả vào prompt (không tái tạo danh tính người thật cụ thể). "
            "Chỉ dùng model tạo ảnh người dùng đã chọn; nếu chưa chọn, báo họ vào Cài đặt → Khóa API và cấu hình. "
            "Tạo ảnh có thể tốn phí nên cần người dùng phê duyệt."
        )
        options["systemExtra"] = (str(options.get("systemExtra") or "") + chr(10) + chr(10) + hint).strip()
    extra_system = skills_loader.skill_prompt(skill) if skill else ""
    if run:
        extra_system = (extra_system + chr(10) + chr(10) + skill_runner.workflow_overview(run)).strip()

    try:
        options["contextWindow"] = await providers.context_window(model_id, options)
    except Exception:  # noqa: BLE001 - không để lỗi dò context chặn chat
        options["contextWindow"] = 8192

    def make_gen():
        return web_tools.run_tool_chat(
            model_id, messages, options, providers.stream_chat,
            extra_system=extra_system,
            gateway=tool_gateway.GATEWAY,
            session_id=session_id,
        )

    # Lấy đoạn đầu tiên trước khi trả lời để báo lỗi bằng mã HTTP rõ ràng nếu model/khóa có vấn đề.
    gen = make_gen()
    leading: list[str] = []
    try:
        first = await gen.__anext__()
        # run_tool_chat phát event skill_run trước khi gọi model. Giữ event này lại
        # để vẫn lấy được lỗi HTTP rõ ràng từ model (ảnh/khóa/model sai) ở đoạn đầu.
        if isinstance(first, str) and first.startswith(""):
            try:
                probe = json.loads(first[1:].strip())
            except ValueError:
                probe = {}
            if probe.get("type") == "skill_run":
                leading.append(first)
                first = await gen.__anext__()
    except StopAsyncIteration:
        with contextlib.suppress(Exception):
            await gen.aclose()
        return PlainTextResponse("")
    except providers.ProviderError as e:
        message = str(e)
        with contextlib.suppress(Exception):
            await gen.aclose()
        skill_runner.stop_session(session_id, "Không gọi được model; skill đã dừng.")
        if _is_image_input_error(message):
            return JSONResponse(
                {"detail": _image_input_error_hint(model_id, message)},
                status_code=400,
            )
        return PlainTextResponse(message, status_code=502)
    except Exception as e:  # noqa: BLE001
        with contextlib.suppress(Exception):
            await gen.aclose()
        log.exception("Lỗi không mong đợi khi gọi model")
        skill_runner.stop_session(session_id, "Lỗi gọi model; skill đã dừng.")
        return PlainTextResponse(tool_gateway._friendly_tool_error(e), status_code=500)

    async def body():
        try:
            for item in leading:
                yield item
            yield first
            async for piece in gen:
                yield piece
        except providers.ProviderError as e:
            message = _image_input_error_hint(model_id, str(e)) if _is_image_input_error(str(e)) else str(e)
            yield f"\n\n⚠️ {message}"                 # lỗi giữa chừng: nối vào câu trả lời
        except asyncio.CancelledError:
            raise                                      # người dùng bấm Dừng
        except Exception as e:  # noqa: BLE001
            log.exception("Lỗi giữa chừng khi stream")
            yield f"\n\n⚠️ Lỗi nội bộ của Bridge: {e}"
        finally:
            with contextlib.suppress(Exception):
                await gen.aclose()

    return StreamingResponse(
        body(),
        media_type="text/plain; charset=utf-8",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(message)s")
    for noisy in ("httpx", "httpcore"):           # các dòng log này in cả địa chỉ gọi API, không để lộ gì trong cửa sổ
        logging.getLogger(noisy).setLevel(logging.WARNING)
    host = os.getenv("BRIDGE_HOST", "127.0.0.1")
    port = int(os.getenv("BRIDGE_PORT", "8787"))
    print(f"Bridge Trợ Lý Vvc chạy tại http://{host}:{port}")
    print("Biến môi trường (chỉ hiện tên, không hiện giá trị):")
    for provider, var, is_set in providers.env_report():
        print(f"  {'✓ đã đặt ' if is_set else '✗ chưa đặt'}  {var}   ({providers.PROVIDER_LABELS[provider]})")
    print("Nhà cung cấp đang bật: " + ", ".join(providers.enabled_providers()))
    print(f"Tra cứu web bằng: {web_tools.active_backend()}   (đổi bằng TAVILY_API_KEY / BRAVE_API_KEY / SERPER_API_KEY / SEARXNG_URL / SEARCH_PROVIDER)")
    print(f"Cơ sở dữ liệu: {posts.db_label()}   (kiểm tra bằng /posts/status hoặc /db/info)")
    image_info = image_providers.diagnose()
    image_state = (
        image_providers.LABEL[image_info["provider"]] + ", model " + image_info["model"]
        if image_info.get("provider_ok") else str(image_info.get("message") or "chưa chọn model tạo ảnh")
    )
    print(f"Tạo ảnh: {image_state} | ảnh lưu tại {image_worker.media_dir()}")
    print(f"Meta: {meta_client.summary()}   (kiểm tra bằng địa chỉ /meta/check)")
    found = skills_loader.list_skills()
    print(f"Skill ({len(found)}): " + (", ".join("/" + k["name"] for k in found) or "chưa có, đặt trong thư mục skills/"))
    if Path(__file__).with_name(".env").exists():
        print("CẢNH BÁO: có file .env trong thư mục này nhưng Bridge KHÔNG đọc nó. "
              "Hãy xóa khóa khỏi file và đặt bằng biến môi trường (xem ENV.md).")
    uvicorn.run(app, host=host, port=port, log_level="warning")
