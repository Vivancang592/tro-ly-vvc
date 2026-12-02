"""Hướng dẫn trên màn hình thật: overlay trong suốt, click-through, khoanh vùng.

Overlay chạy bằng Tk trong một luồng riêng của sidecar. Người dùng vẫn thao tác
được với ứng dụng bên dưới; overlay chỉ vẽ viền, số thứ tự, mũi tên và panel bước.
"""
from __future__ import annotations

import ctypes
import queue
import threading
import time
import tkinter as tk
from typing import Any

import audit
import desktop_act
import desktop_tools

TRANSPARENT = "#010203"
ACCENT = "#2dd4bf"
PANEL_BG = "#0b1311"
TEXT = "#e8f3ef"
MUTED = "#8fa39e"


def _clamp_rect(target: dict[str, Any], width: int, height: int) -> dict[str, int] | None:
    try:
        x = max(0, int(target.get("x", 0)))
        y = max(0, int(target.get("y", 0)))
        w = max(1, int(target.get("width", 0)))
        h = max(1, int(target.get("height", 0)))
    except (TypeError, ValueError):
        return None
    if x >= width or y >= height:
        return None
    w = min(w, width - x)
    h = min(h, height - y)
    if w < 3 or h < 3:
        return None
    return {"x": x, "y": y, "width": w, "height": h}


class _Overlay:
    def __init__(self) -> None:
        self._queue: "queue.Queue[tuple[str, Any]]" = queue.Queue()
        self._ready = threading.Event()
        self._root: tk.Tk | None = None
        self._canvas: tk.Canvas | None = None
        self._visible = False
        self._thread = threading.Thread(target=self._run, name="vvc-guide-overlay", daemon=True)
        self._thread.start()
        self._ready.wait(timeout=5)

    def _run(self) -> None:
        try:
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(2)
            except Exception:  # noqa: BLE001
                pass
            root = tk.Tk()
            root.withdraw()
            root.overrideredirect(True)
            root.configure(bg=TRANSPARENT)
            try:
                root.attributes("-transparentcolor", TRANSPARENT)
            except tk.TclError:
                pass
            root.attributes("-topmost", True)
            canvas = tk.Canvas(root, bg=TRANSPARENT, highlightthickness=0, bd=0)
            canvas.pack(fill="both", expand=True)
            self._root = root
            self._canvas = canvas
            self._ready.set()
            root.after(30, self._drain)
            root.mainloop()
        except Exception:  # noqa: BLE001
            import traceback
            traceback.print_exc()
            self._ready.set()

    def _drain(self) -> None:
        while True:
            try:
                kind, payload = self._queue.get_nowait()
            except queue.Empty:
                break
            try:
                if kind == "show":
                    self._show(payload)
                elif kind == "hide":
                    self._hide()
            except Exception as exc:  # noqa: BLE001
                import traceback
                traceback.print_exc()
        if self._root is not None:
            self._root.after(30, self._drain)

    def _style_clickthrough(self) -> None:
        if self._root is None:
            return
        try:
            user32 = ctypes.windll.user32
            hwnd = user32.GetParent(self._root.winfo_id()) or self._root.winfo_id()
            get_long = user32.GetWindowLongPtrW
            set_long = user32.SetWindowLongPtrW
            get_long.restype = ctypes.c_size_t
            set_long.restype = ctypes.c_size_t
            get_long.argtypes = [ctypes.c_void_p, ctypes.c_int]
            set_long.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_size_t]
            ex = int(get_long(hwnd, -20))
            ex |= 0x00000020  # WS_EX_TRANSPARENT
            ex |= 0x00080000  # WS_EX_LAYERED
            ex |= 0x08000000  # WS_EX_NOACTIVATE
            ex |= 0x00000080  # WS_EX_TOOLWINDOW
            set_long(hwnd, -20, ex)
            user32.SetWindowPos(hwnd, -1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)
        except Exception:  # noqa: BLE001
            pass

    def _hide(self) -> None:
        if self._root is None:
            return
        self._root.withdraw()
        self._visible = False

    def _show(self, payload: dict[str, Any]) -> None:
        if self._root is None or self._canvas is None:
            raise ValueError("Không khởi tạo được overlay.")
        root = self._root
        canvas = self._canvas
        width = root.winfo_screenwidth()
        height = root.winfo_screenheight()
        root.geometry(f"{width}x{height}+0+0")
        root.deiconify()
        root.attributes("-topmost", True)
        canvas.delete("all")
        targets = []
        for item in payload.get("targets") or []:
            rect = _clamp_rect(item, width, height)
            if rect:
                rect["label"] = str(item.get("label") or "")
                rect["number"] = item.get("number")
                targets.append(rect)
        instruction = str(payload.get("instruction") or "")
        title = str(payload.get("title") or "Hướng dẫn")
        step = int(payload.get("step") or 1)
        total = int(payload.get("total") or 1)
        panel_w = min(380, max(280, width // 5))
        panel_x = (width - panel_w) // 2
        if targets:
            cx = targets[0]["x"] + targets[0]["width"] // 2
            panel_x = max(24, width - panel_w - 24) if cx < width // 2 else 24
        panel_y = 64
        text_w = panel_w - 28
        title_id = canvas.create_text(
            panel_x + 14, panel_y + 14, anchor="nw",
            text=f"BƯỚC {step}/{total} — {title}",
            fill=ACCENT, font=("Segoe UI", 10, "bold"), width=text_w,
        )
        instruction_id = canvas.create_text(
            panel_x + 14, panel_y + 42, anchor="nw",
            text=instruction, fill=TEXT, font=("Segoe UI", 10), width=text_w,
        )
        instr_box = canvas.bbox(instruction_id) or (0, 0, 0, 0)
        footer_y = max(panel_y + 78, instr_box[3] + 18)
        panel_h = min(height - panel_y - 16, footer_y + 58 - panel_y)
        panel = canvas.create_rectangle(
            panel_x, panel_y, panel_x + panel_w, panel_y + panel_h,
            fill=PANEL_BG, outline=ACCENT, width=2,
        )
        canvas.tag_lower(panel)
        canvas.create_text(
            panel_x + 14, footer_y, anchor="nw",
            text="Bấm vào vùng đánh dấu để tiếp tục · Dừng trong app",
            fill=MUTED, font=("Segoe UI", 8), width=text_w,
        )
        # Bảo đảm tiêu đề không bị panel che.
        canvas.tag_raise(title_id)
        canvas.tag_raise(instruction_id)
        for index, rect in enumerate(targets):
            x, y, w, h = rect["x"], rect["y"], rect["width"], rect["height"]
            canvas.create_rectangle(x, y, x + w, y + h, outline=ACCENT, width=4)
            badge = rect.get("number") or (index + 1)
            bx, by = max(12, x - 10), max(12, y - 10)
            canvas.create_oval(bx - 13, by - 13, bx + 13, by + 13, fill=ACCENT, outline="")
            canvas.create_text(bx, by, text=str(badge), fill="#04201c", font=("Segoe UI", 10, "bold"))
            label = rect.get("label") or payload.get("label") or ""
            if label:
                canvas.create_text(
                    x + 6, y + h + 8, anchor="nw", text=label,
                    fill=TEXT, font=("Segoe UI", 9, "bold"),
                )
            # Mũi tên từ panel tới mục tiêu.
            px = panel_x + panel_w if x > panel_x + panel_w else panel_x
            py = panel_y + 42
            tx = x + w // 2
            ty = y + h // 2
            if abs(tx - px) > 30 or abs(ty - py) > 30:
                canvas.create_line(px, py, tx, ty, fill=ACCENT, width=2, arrow=tk.LAST, dash=(5, 4))
        root.update_idletasks()
        self._style_clickthrough()
        root.lift()
        self._visible = True

    def show(self, payload: dict[str, Any]) -> None:
        self._queue.put(("show", payload))

    def hide(self) -> None:
        self._queue.put(("hide", None))

    def visible(self) -> bool:
        return self._visible


_OVERLAY: _Overlay | None = None
_LOCK = threading.Lock()

# Theo dõi cú bấm chuột trái vào vùng đã khoanh khi overlay đang hiện.
_TARGETS: list[dict[str, Any]] = []
_CLICK_LOCK = threading.Lock()
_CLICK_EVENT = threading.Event()
_CLICK_DATA: dict[str, Any] | None = None
_WATCH_STOP = threading.Event()
_WATCH_THREAD: threading.Thread | None = None


def _set_targets(targets: list[dict[str, Any]]) -> None:
    global _WATCH_THREAD, _CLICK_DATA
    with _CLICK_LOCK:
        _TARGETS[:] = [dict(item) for item in targets]
        _CLICK_DATA = None
        _CLICK_EVENT.clear()
    _WATCH_STOP.clear()
    if _WATCH_THREAD is None or not _WATCH_THREAD.is_alive():
        _WATCH_THREAD = threading.Thread(
            target=_watch_clicks, name="vvc-guide-click-watch", daemon=True
        )
        _WATCH_THREAD.start()


def _stop_watch() -> None:
    global _WATCH_THREAD, _CLICK_DATA
    thread = _WATCH_THREAD
    _WATCH_STOP.set()
    with _CLICK_LOCK:
        _TARGETS.clear()
        _CLICK_DATA = None
        _CLICK_EVENT.clear()
    if thread is not None and thread.is_alive():
        thread.join(timeout=0.5)
    _WATCH_THREAD = None


def _watch_clicks() -> None:
    global _CLICK_DATA
    try:
        import ctypes.wintypes as wintypes

        user32 = ctypes.windll.user32
        last_down = bool(user32.GetAsyncKeyState(0x01) & 0x8000)
        while not _WATCH_STOP.is_set():
            with _CLICK_LOCK:
                targets = [dict(item) for item in _TARGETS]
            if not targets:
                break
            down = bool(user32.GetAsyncKeyState(0x01) & 0x8000)
            if down and not last_down:
                point = wintypes.POINT()
                if user32.GetCursorPos(ctypes.byref(point)):
                    for item in targets:
                        x = int(item.get("x", 0))
                        y = int(item.get("y", 0))
                        width = int(item.get("width", 0))
                        height = int(item.get("height", 0))
                        if x <= point.x < x + width and y <= point.y < y + height:
                            with _CLICK_LOCK:
                                if not _CLICK_EVENT.is_set():
                                    _CLICK_DATA = {
                                        "x": point.x,
                                        "y": point.y,
                                        "label": str(item.get("label") or ""),
                                        "number": item.get("number"),
                                    }
                                    _CLICK_EVENT.set()
                            break
            last_down = down
            time.sleep(0.03)
    except Exception:  # noqa: BLE001
        import traceback
        traceback.print_exc()


def _overlay() -> _Overlay:
    global _OVERLAY
    with _LOCK:
        if _OVERLAY is None:
            _OVERLAY = _Overlay()
        return _OVERLAY


def clear() -> None:
    _stop_watch()
    if _OVERLAY is not None:
        _OVERLAY.hide()


def _payload(
    instruction: str,
    title: str,
    step: int,
    total: int,
    targets: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "instruction": instruction.strip() or "Làm theo vùng được đánh dấu.",
        "title": title.strip() or "Hướng dẫn",
        "step": max(1, int(step or 1)),
        "total": max(1, int(total or 1)),
        "targets": targets,
        "active": True,
    }


@desktop_tools._uia_threaded
def show_step(
    instruction: str,
    query: str = "",
    window_id: int | None = None,
    window_title: str = "",
    control_type: str = "",
    title: str = "",
    step: int = 1,
    total: int = 1,
    label: str = "",
) -> tuple[str, dict[str, Any]]:
    targets: list[dict[str, Any]] = []
    located = ""
    if query.strip():
        control, info, count = desktop_act._find_control(
            query=query, window_id=window_id, title=window_title, control_type=control_type
        )
        if not info:
            raise ValueError("Không xác định được phần tử để khoanh vùng.")
        targets.append({
            "x": info["bounds"]["x"], "y": info["bounds"]["y"],
            "width": info["bounds"]["width"], "height": info["bounds"]["height"],
            "label": label or info["name"], "number": 1,
        })
        located = f" · vùng {info['bounds']['x']},{info['bounds']['y']} {info['bounds']['width']}x{info['bounds']['height']}"
        if count > 1:
            located += f" (chọn mục đầu tiên trong {count})"
    payload = _payload(instruction, title, step, total, targets)
    _set_targets(payload["targets"])
    _overlay().show(payload)
    audit.log(tool="guide", action="step", decision="allow", allowed=True,
              result_summary=f"Bước {payload['step']}/{payload['total']}: {payload['title']}")
    return f"[HƯỚNG DẪN] Đang hiện bước {payload['step']}/{payload['total']} — {payload['title']}.{located}\nPanel và vùng khoanh là overlay click-through; người dùng vẫn thao tác được.", payload


def show_targets(
    targets: list[dict[str, Any]],
    instruction: str,
    title: str = "",
    step: int = 1,
    total: int = 1,
) -> tuple[str, dict[str, Any]]:
    clean: list[dict[str, Any]] = []
    for item in targets or []:
        try:
            clean.append({
                "x": int(item.get("x", 0)), "y": int(item.get("y", 0)),
                "width": int(item.get("width", 0)), "height": int(item.get("height", 0)),
                "label": str(item.get("label") or ""), "number": item.get("number"),
            })
        except (TypeError, ValueError):
            continue
    if not clean:
        raise ValueError("Cần ít nhất một vùng hợp lệ.")
    payload = _payload(instruction, title, step, total, clean)
    _set_targets(payload["targets"])
    _overlay().show(payload)
    audit.log(tool="guide", action="overlay", decision="allow", allowed=True,
              result_summary=f"Bước {payload['step']}/{payload['total']}: {len(clean)} vùng")
    return f"[HƯỚNG DẪN] Đã khoanh {len(clean)} vùng cho bước {payload['step']}/{payload['total']}.", payload


@desktop_tools._uia_threaded
def locate(
    query: str,
    window_id: int | None = None,
    window_title: str = "",
    control_type: str = "",
    label: str = "",
) -> tuple[str, dict[str, Any]]:
    control, info, count = desktop_act._find_control(
        query=query, window_id=window_id, title=window_title, control_type=control_type
    )
    if not info:
        raise ValueError("Không tìm thấy phần tử.")
    message = (
        f"[ĐỊNH VỊ — DỮ LIỆU] [{info['type']}] {info['name'] or info['automation_id']}\n"
        f"center={info['center'][0]},{info['center'][1]} · bounds={info['bounds']}"
        f" · số kết quả={count}"
    )
    return message, {}


@desktop_tools._uia_threaded
def verify(
    expect_text: str = "",
    expect_title: str = "",
    window_id: int | None = None,
    title: str = "",
) -> tuple[str, dict[str, Any]]:
    control = desktop_tools._window_control(window_id, title)
    desktop_act._assert_safe(control)
    info = desktop_tools._node_info(control)
    actual_title = info["name"] if info else ""
    title_ok = not expect_title or expect_title.strip().lower() in str(actual_title).lower()
    text = desktop_act._collect_text(control)
    text_ok = not expect_text or expect_text.strip().lower() in text.lower()
    if expect_text and not text_ok:
        try:
            ocr = desktop_act._ocr_control(control)
        except Exception:  # noqa: BLE001
            ocr = ""
        if ocr:
            text = text + " " + ocr
            text_ok = expect_text.strip().lower() in ocr.lower()
    found = title_ok and text_ok
    audit.log(tool="guide", action="verify", decision="allow", allowed=True,
              result_summary=f"{'ĐẠT' if found else 'CHƯA ĐẠT'}")
    payload = {"active": True, "checked": True, "found": found}
    return (
        f"[KIỂM CHỨNG HƯỚNG DẪN] {'ĐẠT' if found else 'CHƯA ĐẠT'}\n"
        f"Cửa sổ: {actual_title or '(không tiêu đề)'} · tiêu đề {'khớp' if title_ok else 'chưa khớp'}"
        f" · văn bản {'tìm thấy' if text_ok else 'chưa tìm thấy'}"
        f"{' “' + expect_text[:120] + '”' if expect_text else ''}\n"
        f"[HẾT KIỂM CHỨNG]"
    ), payload


def wait_click(timeout: float = 60) -> tuple[str, dict[str, Any]]:
    """Chờ người dùng bấm chuột trái vào một trong các vùng đã khoanh."""
    global _CLICK_DATA
    with _CLICK_LOCK:
        has_targets = bool(_TARGETS)
    if not has_targets:
        raise ValueError("Chưa có vùng khoanh để chờ bấm; hãy gọi guide_step/guide_overlay trước.")
    wait = max(3.0, min(float(timeout or 60), 120.0))
    deadline = time.monotonic() + wait
    clicked = False
    cancelled = False
    while time.monotonic() < deadline:
        if _CLICK_EVENT.wait(timeout=min(0.1, max(0.0, deadline - time.monotonic()))):
            clicked = True
            break
        if _WATCH_STOP.is_set():
            cancelled = True
            break
    data: dict[str, Any] | None = None
    if clicked:
        with _CLICK_LOCK:
            data = _CLICK_DATA
            _CLICK_DATA = None
            _CLICK_EVENT.clear()
    if cancelled:
        audit.log(
            tool="guide", action="wait_click", decision="allow", allowed=True,
            result_summary="Đã dừng chờ bấm",
        )
        return "[HƯỚNG DẪN] Đã dừng chờ người dùng bấm.", {
            "active": False,
            "clicked": False,
        }
    if not clicked or not data:
        audit.log(
            tool="guide", action="wait_click", decision="allow", allowed=True,
            result_summary="CHƯA THẤY BẤM",
        )
        return (
            f"[HƯỚNG DẪN] Chưa thấy người dùng bấm vào vùng khoanh trong {int(wait)} giây. "
            "Hỏi người dùng hoặc cập nhật lại vùng; không lặp lại vô hạn."
        ), {"active": True, "clicked": False}
    label = str(data.get("label") or "")
    number = data.get("number")
    audit.log(
        tool="guide", action="wait_click", decision="allow", allowed=True,
        result_summary=f"ĐÃ BẤM {data.get('x')},{data.get('y')} {label or number or ''}".strip(),
    )
    return (
        f"[HƯỚNG DẪN] ĐÃ BẤM vào vùng {label or number or ''} tại "
        f"{data.get('x')},{data.get('y')}. Tiếp tục kiểm chứng rồi sang bước tiếp theo."
    ), {"active": True, "clicked": True, **data}


def hide() -> tuple[str, dict[str, Any]]:
    clear()
    audit.log(tool="guide", action="clear", decision="allow", allowed=True, result_summary="Ẩn overlay")
    return "[HƯỚNG DẪN] Đã ẩn overlay hướng dẫn.", {"active": False}


def shutdown() -> None:
    clear()
    global _OVERLAY
    _OVERLAY = None