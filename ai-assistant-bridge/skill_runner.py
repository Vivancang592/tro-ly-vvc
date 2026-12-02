"""Skill Runner cố định cho Phần 16.

Một skill có thể khai báo `workflow` (JSON) gồm các bước theo thứ tự. Runner:
- chỉ cho gọi công cụ thuộc bước hiện tại (cộng inspect_tools chỉ-đọc/research);
- bắt model gọi `skill_step_done` khi xong bước, `skill_step_skip` nếu bước optional;
- tự chạy kiểm chứng (verify) trước khi chuyển bước;
- dừng khẩn cấp, báo cáo từng bước, checkpoint thay đổi tệp và rollback;
- ghi audit cho mọi chuyển trạng thái.

Trạng thái chạy nằm trong bộ nhớ tiến trình Bridge (theo session). File thay đổi
vẫn dùng backup/undo của Tool Gateway nên rollback không cần lưu nội dung ở đây.
"""
from __future__ import annotations

import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

import audit

META_DONE = "skill_step_done"
META_SKIP = "skill_step_skip"
META_TOOLS = {META_DONE, META_SKIP}
MAX_STEPS = 20
MAX_RUNS = 60
RUN_TTL_SECONDS = 6 * 3600
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
STEP_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

_LOCK = threading.RLock()
_RUNS: dict[str, "Run"] = {}
_BY_SESSION: dict[str, str] = {}


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def _known_tools() -> set[str]:
    try:
        import tool_gateway
        known = set(tool_gateway.TOOL_DEFS)
    except Exception:  # noqa: BLE001
        known = set()
    return known | {"web_extract", "search", META_DONE, META_SKIP}


def _b(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    low = str(value or "").strip().lower()
    if low in {"1", "true", "yes", "on"}:
        return True
    if low in {"0", "false", "no", "off"}:
        return False
    return default


def _tool_list(value: Any) -> list[str]:
    if isinstance(value, str):
        raw = re.split(r"[,\s]+", value.strip())
    elif isinstance(value, (list, tuple)):
        raw = [str(item or "").strip() for item in value]
    else:
        raw = []
    out: list[str] = []
    for item in raw:
        if item and item not in out:
            out.append(item)
    return out


@dataclass
class StepState:
    id: str
    title: str
    kind: str                    # tool | model | confirm
    tools: list[str]
    optional: bool = False
    confirm: bool = False
    min_tools: int = 1
    retries: int = 1
    verify: dict[str, Any] | None = None
    on_error: str = "stop"
    reason: str = ""
    status: str = "pending"      # pending | running | done | skipped | failed | stopped
    calls: int = 0
    failures: int = 0
    confirmed: bool = False
    checkpoint: int = 0
    detail: str = ""
    error: str = ""
    started_at: str = ""
    finished_at: str = ""

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "type": self.kind,
            "tools": list(self.tools),
            "optional": self.optional,
            "confirm": self.confirm,
            "status": self.status,
            "calls": self.calls,
            "minTools": self.min_tools,
            "checkpoint": self.checkpoint,
            "detail": self.detail,
            "error": self.error,
        }


@dataclass
class Run:
    id: str
    session_id: str
    skill: str
    version: str
    steps: list[StepState]
    inspect_tools: list[str] = field(default_factory=list)
    research: bool = False
    state: str = "running"       # running | needs_user | failed | stopped | done | rolled_back
    current: int = 0
    message: str = ""
    changes: list[dict[str, Any]] = field(default_factory=list)
    created: float = field(default_factory=time.time)
    updated: float = field(default_factory=time.time)
    stopped: bool = False

    def step(self) -> StepState | None:
        if 0 <= self.current < len(self.steps):
            return self.steps[self.current]
        return None


def _normalize_workflow(skill: dict[str, Any]) -> tuple[list[StepState], list[str], bool] | None:
    raw = skill.get("workflow")
    if not isinstance(raw, dict):
        return None
    rows = raw.get("steps")
    if not isinstance(rows, list) or not rows or len(rows) > MAX_STEPS:
        return None
    known = _known_tools()
    inspect = _tool_list(raw.get("inspect_tools"))
    inspect = [name for name in inspect if name in known]
    try:
        import tool_gateway
        for name in inspect:
            spec = tool_gateway.TOOL_DEFS.get(name)
            if spec is not None and not spec.get("read_only"):
                return None
    except Exception:  # noqa: BLE001
        pass
    research = _b(raw.get("research"), False)
    steps: list[StepState] = []
    seen: set[str] = set()
    skill_tools = {str(item) for item in (skill.get("tools") or [])}
    allow_all = bool(skill.get("allow_all"))
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            return None
        title = str(row.get("title") or row.get("name") or f"Bước {index + 1}").strip()[:120]
        step_id = str(row.get("id") or f"step-{index + 1}").strip()
        if not STEP_ID_RE.match(step_id) or step_id in seen:
            return None
        seen.add(step_id)
        tools = _tool_list(row.get("tools"))
        kind = str(row.get("type") or ("tool" if tools else "model")).strip().lower()
        if kind not in {"tool", "model", "confirm"}:
            return None
        if kind == "tool" and not tools:
            return None
        for name in tools:
            if name not in known:
                return None
            if name not in META_TOOLS and not allow_all and name not in skill_tools and name not in {"web_extract", "search"}:
                return None
            if name in META_TOOLS:
                return None
        verify = row.get("verify")
        if verify is not None and not isinstance(verify, dict):
            return None
        if isinstance(verify, dict):
            verify_tool = str(verify.get("tool") or "").strip()
            if verify_tool and verify_tool not in known:
                return None
        min_tools = int(row.get("min_tools", 1 if kind == "tool" else 0) or 0)
        retries = int(row.get("retries", 1) or 0)
        steps.append(StepState(
            id=step_id,
            title=title,
            kind=kind,
            tools=tools,
            optional=_b(row.get("optional"), False),
            confirm=_b(row.get("confirm"), False),
            min_tools=max(0, min(20, min_tools)),
            retries=max(0, min(5, retries)),
            verify=dict(verify) if isinstance(verify, dict) else None,
            on_error="rollback" if str(row.get("on_error") or "").strip().lower() == "rollback" else "stop",
            reason=str(row.get("reason") or "").strip()[:300],
        ))
    if not steps:
        return None
    return steps, inspect, research


def _prune() -> None:
    now = time.time()
    dead = [run_id for run_id, run in _RUNS.items() if now - run.updated > RUN_TTL_SECONDS]
    for run_id in dead:
        run = _RUNS.pop(run_id, None)
        if run and _BY_SESSION.get(run.session_id) == run_id:
            _BY_SESSION.pop(run.session_id, None)
    if len(_RUNS) > MAX_RUNS:
        for run_id, _ in sorted(_RUNS.items(), key=lambda item: item[1].updated)[: len(_RUNS) - MAX_RUNS]:
            run = _RUNS.pop(run_id, None)
            if run and _BY_SESSION.get(run.session_id) == run_id:
                _BY_SESSION.pop(run.session_id, None)


def start(skill: dict[str, Any], session_id: str) -> Run | None:
    normalized = _normalize_workflow(skill)
    if normalized is None:
        return None
    steps, inspect, research = normalized
    name = str(skill.get("name") or "")
    run = Run(
        id=uuid.uuid4().hex,
        session_id=str(session_id or ""),
        skill=name,
        version=str(skill.get("version") or "1.0.0"),
        steps=steps,
        inspect_tools=inspect,
        research=research,
    )
    steps[0].status = "running"
    steps[0].started_at = _now()
    run.message = f"Bắt đầu /{name}: bước 1/{len(steps)} — {steps[0].title}"
    with _LOCK:
        _prune()
        old_id = _BY_SESSION.get(run.session_id)
        if old_id and old_id in _RUNS and _RUNS[old_id].state in {"running", "needs_user"}:
            old = _RUNS[old_id]
            old.state = "stopped"
            old.message = "Đã thay bằng lần chạy skill mới."
            audit.log(tool="skill", action="abandon", session_id=run.session_id,
                      path=old.skill, detail="Bắt đầu run mới")
        _RUNS[run.id] = run
        if run.session_id:
            _BY_SESSION[run.session_id] = run.id
    audit.log(tool="skill", action="run_start", allowed=True, session_id=run.session_id,
              path=run.skill, detail=f"{len(steps)} bước, v{run.version}")
    return run


def abandon(session_id: str) -> None:
    with _LOCK:
        run_id = _BY_SESSION.get(str(session_id or ""))
        run = _RUNS.get(run_id or "")
        if run and run.state in {"running", "needs_user"}:
            run.state = "stopped"
            run.stopped = True
            run.message = "Đã dừng run skill cũ."
            run.updated = time.time()
            audit.log(tool="skill", action="abandon", session_id=run.session_id, path=run.skill)


def get(run_id: str) -> Run | None:
    with _LOCK:
        return _RUNS.get(str(run_id or ""))


def latest(session_id: str) -> Run | None:
    with _LOCK:
        return _RUNS.get(_BY_SESSION.get(str(session_id or ""), ""))


def active(session_id: str) -> Run | None:
    with _LOCK:
        _prune()
        run = _RUNS.get(_BY_SESSION.get(str(session_id or ""), ""))
        if run and run.state in {"running", "needs_user"}:
            return run
        return None


def resume(run: Run) -> None:
    if run.state == "needs_user":
        run.state = "running"
        run.message = "Tiếp tục chạy skill sau khi người dùng xử lý quyền."
        run.updated = time.time()
        audit.log(tool="skill", action="resume", session_id=run.session_id, path=run.skill,
                  detail=f"Bước {run.current + 1}/{len(run.steps)}")


def stop_session(session_id: str, reason: str = "Người dùng dừng khẩn cấp.") -> Run | None:
    with _LOCK:
        run = _RUNS.get(_BY_SESSION.get(str(session_id or ""), ""))
        if not run:
            return None
        if run.state not in {"done", "failed", "stopped", "rolled_back"}:
            run.state = "stopped"
            run.stopped = True
            run.message = reason
            run.updated = time.time()
            step = run.step()
            if step and step.status == "running":
                step.status = "stopped"
                step.finished_at = _now()
            audit.log(tool="skill", action="run_stopped", session_id=run.session_id,
                      path=run.skill, detail=reason[:300])
        return run


def is_stopped(run: Run | None) -> bool:
    return bool(run and (run.stopped or run.state in {"stopped", "failed", "done", "rolled_back"}))


def _fail(run: Run, reason: str, rollback: bool = False) -> None:
    step = run.step()
    run.state = "failed"
    run.message = reason[:500]
    run.updated = time.time()
    if step:
        step.status = "failed"
        step.error = reason[:500]
        step.finished_at = _now()
    audit.log(tool="skill", action="step_failed", allowed=False, session_id=run.session_id,
              path=run.skill, detail=f"Bước {run.current + 1}: {reason}"[:500])
    if rollback:
        run.message += " Cần hoàn tác thay đổi nếu có."


def needs_user(run: Run, reason: str) -> None:
    run.state = "needs_user"
    run.message = reason[:500]
    run.updated = time.time()
    step = run.step()
    if step:
        step.detail = reason[:500]
    audit.log(tool="skill", action="needs_user", allowed=False, session_id=run.session_id,
              path=run.skill, detail=f"Bước {run.current + 1}: {reason}"[:500])


def tool_denied(run: Run, name: str, read_only: bool = False) -> str:
    if not run:
        return ""
    if name in META_TOOLS:
        return ""
    if run.state != "running":
        labels = {
            "needs_user": "đang chờ bạn xử lý quyền",
            "failed": "đã dừng vì lỗi",
            "stopped": "đã bị dừng",
            "done": "đã hoàn thành",
            "rolled_back": "đã hoàn tác",
        }
        return f"Skill Runner {labels.get(run.state, run.state)}; không gọi thêm {name}."
    step = run.step()
    if step is None:
        return "Skill Runner đã hoàn thành; không gọi thêm công cụ."
    if name in step.tools:
        return ""
    if name in run.inspect_tools:
        return ""
    if run.research and name in {"web_extract", "search"}:
        return ""
    allowed = ", ".join(step.tools) or "không có"
    extra = ""
    if run.inspect_tools:
        extra = " Quan sát/đọc thêm: " + ", ".join(run.inspect_tools) + "."
    if run.research:
        extra += " Được tra cứu web."
    return (
        f"Skill Runner: đang ở bước {run.current + 1}/{len(run.steps)} “{step.title}”, "
        f"chỉ được dùng: {allowed}.{extra} Không dùng {name}."
    )


def requires_confirm(run: Run) -> bool:
    step = run.step() if run else None
    return bool(step and step.confirm and not step.confirmed)


def mark_confirmed(run: Run) -> None:
    step = run.step() if run else None
    if step:
        step.confirmed = True
        run.updated = time.time()


def add_change(run: Run, change: dict[str, Any] | None, tool: str) -> None:
    if not run or not isinstance(change, dict) or not change.get("id"):
        return
    run.changes.append({
        "id": str(change.get("id")),
        "step": run.current,
        "stepId": run.step().id if run.step() else "",
        "tool": str(change.get("tool") or tool),
        "action": str(change.get("action") or ""),
        "path": str(change.get("path") or ""),
        "summary": str(change.get("summary") or ""),
        "undone": False,
    })
    run.updated = time.time()


def record_tool(run: Run, name: str, ok: bool, detail: str = "",
                change: dict[str, Any] | None = None) -> str:
    """Ghi một lần gọi công cụ của bước. Trả ok | retry | failed | ignored."""
    if not run or run.state != "running":
        return "ignored"
    step = run.step()
    if step is None or name not in step.tools:
        return "ignored"
    if change:
        add_change(run, change, name)
    if ok:
        step.calls += 1
        step.detail = detail[:500]
        run.updated = time.time()
        return "ok"
    step.failures += 1
    step.error = detail[:500]
    run.updated = time.time()
    if step.failures > step.retries:
        _fail(run, f"Bước “{step.title}” lỗi: {detail[:300]}", step.on_error == "rollback")
        audit.log(tool="skill", action="step_failed", allowed=False, session_id=run.session_id,
                  path=run.skill, detail=f"Bước {run.current + 1}: {detail[:300]}")
        return "failed"
    audit.log(tool="skill", action="step_retry", allowed=True, session_id=run.session_id,
              path=run.skill, detail=f"Bước {run.current + 1}: {detail[:300]}")
    return "retry"


def _advance(run: Run, detail: str = "") -> dict[str, Any]:
    step = run.step()
    if step is None:
        return snapshot(run)
    step.status = "done"
    step.detail = detail[:500] or step.detail
    step.finished_at = _now()
    prev = run.current + 1
    run.current += 1
    run.updated = time.time()
    if run.current >= len(run.steps):
        run.state = "done"
        run.message = f"Đã hoàn thành /{run.skill}: {len(run.steps)}/{len(run.steps)} bước."
        audit.log(tool="skill", action="run_done", allowed=True, session_id=run.session_id,
                  path=run.skill, detail=run.message)
        return snapshot(run)
    nxt = run.steps[run.current]
    nxt.status = "running"
    nxt.started_at = _now()
    nxt.checkpoint = len(run.changes)
    run.message = f"Xong bước {prev}/{len(run.steps)}. Tiếp: bước {run.current + 1}/{len(run.steps)} — {nxt.title}."
    audit.log(tool="skill", action="step_done", allowed=True, session_id=run.session_id,
              path=run.skill, detail=f"Bước {prev}/{len(run.steps)} “{step.title}”")
    return snapshot(run)


def check_verify(spec: dict[str, Any] | None, result: str) -> tuple[bool, str]:
    text = str(result or "")
    if not spec:
        return True, ""
    failed = any(marker in text for marker in (
        "[LỖI]", "Không thực hiện được", "Không quan sát được", "Bị chặn",
        "thất bại", "Thất bại", "❌",
    ))
    expect = str(spec.get("expect") or "").strip()
    if expect:
        try:
            failed = failed or not re.search(expect, text, re.I | re.S)
        except re.error:
            failed = failed or expect.lower() not in text.lower()
    absent = str(spec.get("absent") or "").strip()
    if absent:
        try:
            failed = failed or bool(re.search(absent, text, re.I | re.S))
        except re.error:
            failed = failed or absent.lower() in text.lower()
    return (not failed), text[:400]


def complete_model_step(run: Run, detail: str = "") -> dict[str, Any]:
    if not run or run.state != "running":
        return {"ok": False, "snapshot": snapshot(run) if run else None}
    step = run.step()
    if step is None or step.kind != "model":
        return {"ok": False, "snapshot": snapshot(run)}
    return {"ok": True, "snapshot": _advance(run, detail or "Mô hình đã hoàn thành phần trả lời.")}


def request_done(run: Run, summary: str = "", evidence: str = "") -> dict[str, Any]:
    if not run or run.state != "running":
        return {"ok": False, "message": "Không có bước skill đang chạy."}
    step = run.step()
    if step is None:
        return {"ok": False, "message": "Skill Runner đã hoàn thành."}
    if step.kind == "tool" and step.calls < step.min_tools:
        need = ", ".join(step.tools)
        return {
            "ok": False,
            "message": f"Chưa xong bước “{step.title}”: cần ít nhất {step.min_tools} lần gọi thành công ({need}); hiện {step.calls}.",
        }
    detail = " ".join(part for part in (summary.strip(), evidence.strip()) if part)[:500]
    if step.verify:
        return {"ok": True, "verify": step.verify, "detail": detail, "snapshot": snapshot(run)}
    return {"ok": True, "verify": None, "detail": detail, "snapshot": _advance(run, detail)}


def complete_verify(run: Run, ok: bool, detail: str = "") -> dict[str, Any]:
    if not run or run.state != "running":
        return {"ok": False, "snapshot": snapshot(run) if run else None, "message": "Run không còn chạy."}
    step = run.step()
    if not ok:
        if step:
            step.failures += 1
            step.error = detail[:500]
        run.updated = time.time()
        if step and step.failures > step.retries:
            _fail(run, f"Kiểm chứng bước “{step.title}” thất bại: {detail[:300]}",
                  step.on_error == "rollback")
            return {"ok": False, "failed": True, "snapshot": snapshot(run), "message": run.message}
        audit.log(tool="skill", action="verify_failed", allowed=False, session_id=run.session_id,
                  path=run.skill, detail=f"Bước {run.current + 1}: {detail[:300]}")
        return {
            "ok": False,
            "failed": False,
            "snapshot": snapshot(run),
            "message": f"Kiểm chứng chưa đạt: {detail[:300]}. Hãy sửa rồi gọi {META_DONE} lại.",
        }
    return {"ok": True, "snapshot": _advance(run, detail or "Kiểm chứng đạt.")}


def skip_current(run: Run, reason: str = "") -> dict[str, Any]:
    if not run or run.state != "running":
        return {"ok": False, "message": "Không có bước skill đang chạy."}
    step = run.step()
    if step is None:
        return {"ok": False, "message": "Skill đã hoàn thành."}
    if not step.optional:
        return {"ok": False, "message": f"Bước “{step.title}” là bắt buộc, không được bỏ qua."}
    step.status = "skipped"
    step.detail = reason[:500] or "Bỏ qua theo yêu cầu."
    step.finished_at = _now()
    run.current += 1
    run.updated = time.time()
    audit.log(tool="skill", action="step_skipped", allowed=True, session_id=run.session_id,
              path=run.skill, detail=f"Bước “{step.title}”: {reason[:300]}")
    if run.current >= len(run.steps):
        run.state = "done"
        run.message = f"Đã hoàn thành /{run.skill} (có bước bỏ qua)."
        audit.log(tool="skill", action="run_done", allowed=True, session_id=run.session_id, path=run.skill)
        return {"ok": True, "snapshot": snapshot(run), "message": run.message}
    nxt = run.steps[run.current]
    nxt.status = "running"
    nxt.started_at = _now()
    nxt.checkpoint = len(run.changes)
    run.message = f"Bỏ qua bước “{step.title}”. Tiếp: {run.current + 1}/{len(run.steps)} — {nxt.title}."
    return {"ok": True, "snapshot": snapshot(run), "message": run.message}


def approve_confirm_step(run: Run, allowed: bool, detail: str = "") -> dict[str, Any]:
    if not run or run.state != "running":
        return {"ok": False, "snapshot": snapshot(run) if run else None}
    step = run.step()
    if step is None or step.kind != "confirm":
        return {"ok": False, "snapshot": snapshot(run)}
    if not allowed:
        _fail(run, f"Người dùng từ chối xác nhận bước “{step.title}”.")
        return {"ok": False, "snapshot": snapshot(run)}
    step.confirmed = True
    return {"ok": True, "snapshot": _advance(run, detail or "Người dùng đã xác nhận.")}


def snapshot(run: Run | None) -> dict[str, Any] | None:
    if not run:
        return None
    step = run.step()
    return {
        "runId": run.id,
        "sessionId": run.session_id,
        "skill": run.skill,
        "version": run.version,
        "state": run.state,
        "current": run.current,
        "total": len(run.steps),
        "stepTitle": step.title if step else "",
        "stepType": step.kind if step else "",
        "message": run.message,
        "changes": len([item for item in run.changes if not item.get("undone")]),
        "canRollback": any(not item.get("undone") for item in run.changes),
        "steps": [item.public() for item in run.steps],
        "startedAt": run.steps[0].started_at if run.steps else "",
    }


def workflow_overview(run: Run | None) -> str:
    if not run:
        return ""
    lines = [
        f"SKILL RUNNER /{run.skill} v{run.version}: quy trình cố định {len(run.steps)} bước, không đổi thứ tự.",
        "Mỗi bước chỉ được dùng đúng công cụ của bước đó (và công cụ quan sát/đọc được khai báo).",
        f"Khi hoàn thành bước hiện tại, gọi công cụ `{META_DONE}` với summary/evidence. "
        f"Chỉ bỏ qua bước optional bằng `{META_SKIP}` khi thật sự không cần.",
    ]
    for index, step in enumerate(run.steps):
        mark = {"done": "✓", "running": "→", "skipped": "↷", "failed": "✗", "stopped": "■"}.get(step.status, "·")
        lines.append(f"{index + 1}. [{mark}] {step.title} ({step.kind}" + (f"; {', '.join(step.tools)}" if step.tools else "") + ")")
    return "\n".join(lines)


def step_prompt(run: Run | None) -> str:
    if not run:
        return ""
    if run.state == "done":
        return "SKILL RUNNER: đã hoàn thành tất cả các bước. Đưa ra báo cáo tổng kết cuối cùng; không gọi thêm công cụ."
    if run.state == "needs_user":
        return f"SKILL RUNNER ĐANG TẠM DỪNG: {run.message} Hãy nói người dùng xử lý quyền rồi tiếp tục; không gọi công cụ."
    if run.state != "running":
        return f"SKILL RUNNER ĐÃ DỪNG: {run.message} Hãy báo cáo trạng thái và hướng xử lý; không gọi thêm công cụ."
    step = run.step()
    if step is None:
        return ""
    allowed = ", ".join(step.tools) if step.tools else "không có (chỉ quan sát/đọc nếu được khai báo)"
    lines = [
        f"BƯỚC HIỆN TẠI {run.current + 1}/{len(run.steps)}: “{step.title}”.",
        f"Loại bước: {step.kind}. Công cụ được dùng: {allowed}.",
    ]
    if step.kind == "tool":
        lines.append(f"Cần ít nhất {step.min_tools} lần gọi công cụ thành công trong bước này.")
    if step.confirm:
        lines.append("Bước này cần người dùng xác nhận trước khi thực hiện thay đổi.")
    if step.optional:
        lines.append(f"Bước này optional: nếu không cần, gọi `{META_SKIP}` kèm lý do.")
    if step.verify:
        lines.append("Khi báo xong bước, hệ thống sẽ tự chạy kiểm chứng; nếu chưa đạt sẽ yêu cầu sửa lại.")
    lines.append(
        f"Khi xong bước, gọi `{META_DONE}` bằng đúng một khối tool:\n"
        f"```tool\n{{\"name\": \"{META_DONE}\", \"arguments\": {{\"summary\": \"...\", \"evidence\": \"...\"}}}}\n```"
    )
    if step.optional:
        lines.append(
            f"Nếu bỏ qua bước optional này, gọi:\n"
            f"```tool\n{{\"name\": \"{META_SKIP}\", \"arguments\": {{\"reason\": \"...\"}}}}\n```"
        )
    lines.append("Không gọi công cụ của bước khác, không nhảy bước.")
    return "\n".join(lines)


def rollback(run: Run, gateway: Any, to_step: int = 0) -> dict[str, Any]:
    """Hoàn tác các thay đổi tệp từ bước `to_step` trở đi (mặc định tất cả)."""
    if not run:
        return {"ok": False, "undone": 0, "errors": ["Không có run."], "snapshot": None}
    undone = 0
    errors: list[str] = []
    with _LOCK:
        run.state = "rolled_back"
        run.stopped = True
        run.updated = time.time()
    for change in reversed(run.changes):
        if change.get("undone") or int(change.get("step") or 0) < int(to_step or 0):
            continue
        try:
            gateway.undo_change(change["id"], run.session_id)
            change["undone"] = True
            undone += 1
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{change.get('path') or change['id']}: {exc}")
    run.message = f"Đã hoàn tác {undone} thay đổi tệp." + (f" {len(errors)} lỗi." if errors else "")
    audit.log(tool="skill", action="rollback", allowed=True, session_id=run.session_id,
              path=run.skill, detail=f"Undo {undone}, lỗi {len(errors)}, từ bước {to_step + 1}")
    return {"ok": not errors, "undone": undone, "errors": errors, "snapshot": snapshot(run)}


def reset_for_tests() -> None:
    with _LOCK:
        _RUNS.clear()
        _BY_SESSION.clear()