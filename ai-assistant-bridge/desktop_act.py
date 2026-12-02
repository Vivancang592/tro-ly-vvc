"""Thao tác thiết bị có kiểm soát: bấm, gõ, phím, cuộn, cửa sổ và kiểm chứng.

Mọi hàm ở đây chỉ chạy khi Tool Gateway đã cho phép. UIA được ưu tiên để xác
định phần tử; toạ độ chỉ dùng cho trường hợp không có control rõ ràng.
"""
from __future__ import annotations

import ctypes
import os
import subprocess
import tempfile
import time
from typing import Any

import audit
import desktop_tools as dt
from desktop_tools import (
    _ensure_windows,
    _node_info,
    _process_path,
    _rect,
    _redact,
    _uia_threaded,
    _window_control,
    auto,
)

_STOP = False
if hasattr(ctypes, "windll"):
    _u32 = ctypes.windll.user32
    _k32 = ctypes.windll.kernel32
    _k32.GlobalAlloc.restype = ctypes.c_void_p
    _k32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
    _k32.GlobalLock.restype = ctypes.c_void_p
    _k32.GlobalLock.argtypes = [ctypes.c_void_p]
    _k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    _u32.GetClipboardData.restype = ctypes.c_void_p
    _u32.SetClipboardData.restype = ctypes.c_void_p
    _u32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
_SECURE_TITLES = (
    "user account control",
    "windows security",
    "bảo mật windows",
    "logonui",
    "lock screen",
    "màn hình khóa",
)
_SECURE_PROCESSES = ("consent.exe", "logonui.exe", "winlogon.exe")
_DANGEROUS_NAMES = (
    "delete",
    "remove",
    "uninstall",
    "format",
    "shutdown",
    "restart",
    "close and",
    "xóa",
    "gỡ cài",
    "định dạng",
    "tắt máy",
    "khởi động lại",
    "gửi",
    "đăng bài",
    "mua",
)


class DesktopStopped(ValueError):
    """Người dùng đã yêu cầu dừng khẩn cấp."""


def request_stop() -> None:
    global _STOP
    _STOP = True


def clear_stop() -> None:
    global _STOP
    _STOP = False


def stop_requested() -> bool:
    return _STOP


def _check_stop() -> None:
    if _STOP:
        raise DesktopStopped("Đã dừng khẩn cấp theo yêu cầu của người dùng.")


def _ensure_dpi() -> None:
    if not hasattr(ctypes, "windll"):
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:  # noqa: BLE001
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:  # noqa: BLE001
            pass


def _top(control: Any) -> Any:
    try:
        return control.GetTopLevelControl() or control
    except Exception:  # noqa: BLE001
        return control


def _window_bounds(window_id: int | None, title: str) -> tuple[int, int, int, int]:
    win = dt._window_control(window_id, title)
    rect = win.BoundingRectangle
    return int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)


def _relative_point(x: int, y: int, window_id: int | None, title: str) -> tuple[int, int, str]:
    if not (window_id or title.strip()):
        raise ValueError("Toạ độ tương đối cần kèm window_id hoặc title của cửa sổ.")
    left, top, right, bottom = _window_bounds(window_id, title)
    width, height = right - left, bottom - top
    if width < 4 or height < 4:
        raise ValueError("Cửa sổ quá nhỏ để xác định toạ độ.")
    if not (0 <= x <= width and 0 <= y <= height):
        raise ValueError(
            f"Toạ độ {x},{y} nằm ngoài cửa sổ {width}x{height}. "
            "Hãy dùng toạ độ tương đối tính từ góc trên-trái vùng ảnh chụp cửa sổ."
        )
    return left + x, top + y, f"tương đối {x},{y} trong cửa sổ {width}x{height}"


def _assert_safe(control: Any) -> None:
    if control is None:
        raise ValueError("Không xác định được cửa sổ đích.")
    top = _top(control)
    try:
        title = str(top.Name or "").lower()
    except Exception:  # noqa: BLE001
        title = ""
    if any(part in title for part in _SECURE_TITLES):
        raise ValueError("Không thao tác trên cửa sổ UAC, bảo mật Windows hoặc màn hình khóa.")
    try:
        pid = int(top.ProcessId or 0)
    except Exception:  # noqa: BLE001
        pid = 0
    path = _process_path(pid).lower()
    if any(path.endswith(name) for name in _SECURE_PROCESSES):
        raise ValueError("Không thao tác trên tiến trình bảo mật của Windows.")


def _is_password(control: Any) -> bool:
    try:
        return bool(getattr(control, "IsPassword", False))
    except Exception:  # noqa: BLE001
        return False


def _assert_not_password(control: Any) -> None:
    if control is not None and _is_password(control):
        raise ValueError("Không gõ vào ô mật khẩu.")


def _find_control(
    query: str = "",
    window_id: int | None = None,
    title: str = "",
    automation_id: str = "",
    control_type: str = "",
    wait: float = 0.0,
) -> tuple[Any, dict[str, Any], int]:
    _ensure_windows()
    needle = query.strip().lower()
    wanted_id = automation_id.strip().lower()
    deadline = time.monotonic() + max(0.0, float(wait or 0.0))
    last_error = ""
    while True:
        try:
            root = _window_control(window_id, title)
            _assert_safe(root)
            if not needle and not wanted_id:
                info = _node_info(root)
                if not info:
                    raise ValueError("Không đọc được cửa sổ đích.")
                return root, info, 1
            matches: list[tuple[int, Any, dict[str, Any]]] = []
            budget = [2500]
            stack = [root]
            while stack and budget[0] > 0 and len(matches) < 40:
                budget[0] -= 1
                control = stack.pop()
                info = _node_info(control)
                if info and info["enabled"]:
                    haystack = f"{info['name']} {info['automation_id']} {info['class']}".lower()
                    exact_name = bool(needle and info["name"].lower() == needle)
                    exact_id = bool(wanted_id and wanted_id == info["automation_id"].lower())
                    name_ok = exact_name or bool(needle and needle in haystack)
                    id_ok = exact_id or name_ok
                    type_ok = not control_type or control_type.lower() in info["type"].lower()
                    if (name_ok or id_ok) and type_ok:
                        score = 0
                        if exact_name:
                            score += 8
                        if exact_id:
                            score += 10
                        if needle and info["name"].lower().startswith(needle):
                            score += 3
                        if info["focusable"]:
                            score += 1
                        matches.append((score, control, info))
                try:
                    stack.extend(control.GetChildren())
                except Exception:  # noqa: BLE001
                    continue
            if matches:
                matches.sort(key=lambda row: (-row[0], row[2]["bounds"]["y"], row[2]["bounds"]["x"]))
                control, info = matches[0][1], matches[0][2]
                return control, info, len(matches)
            last_error = f"Không tìm thấy phần tử '{_redact(query or automation_id, 100)}' trong cửa sổ."
        except Exception as exc:  # noqa: BLE001 - cửa sổ có thể chưa xuất hiện
            last_error = str(exc)
        if time.monotonic() >= deadline:
            raise ValueError(last_error or "Không tìm thấy phần tử.")
        time.sleep(0.15)


def _foreground_summary() -> str:
    try:
        focused = auto.GetFocusedControl()
        top = _top(focused)
        title = _redact(top.Name, 120) or "(không tiêu đề)"
        info = _node_info(focused)
        if info:
            return f"Cửa sổ hiện tại: {title} · focus: [{info['type']}] {info['name'] or '(không tên)'}"
        return f"Cửa sổ hiện tại: {title}"
    except Exception:  # noqa: BLE001
        return "Cửa sổ hiện tại: không đọc được."


def _collect_text(control: Any, limit: int = 500) -> str:
    parts: list[str] = []
    budget = [600]
    stack = [control]
    while stack and budget[0] > 0 and len(" ".join(parts)) < 12000:
        budget[0] -= 1
        item = stack.pop()
        info = _node_info(item)
        if info:
            if info["name"]:
                parts.append(info["name"])
            if info["value"] and not info["password"]:
                parts.append(info["value"])
            if not info["password"] and any(tag in info["type"] for tag in ("Edit", "Document", "Text")):
                try:
                    pattern = item.GetPattern(auto.PatternId.TextPattern)
                    if pattern:
                        raw = pattern.DocumentRange.GetText(-1)
                        if raw:
                            parts.append(_redact(raw, 12000))
                except Exception:  # noqa: BLE001
                    pass
        try:
            stack.extend(item.GetChildren())
        except Exception:  # noqa: BLE001
            continue
        if len(parts) >= limit:
            break
    return " ".join(parts)


def _ocr_control(control: Any) -> str:
    """OCR vùng cửa sổ khi UIA không trả nội dung (ví dụ Notepad mới)."""
    if dt.mss is None or dt.Image is None:
        return ""
    rect = _rect(_top(control))
    if not rect:
        return ""
    left, top, width, height = rect["x"], rect["y"], rect["width"], rect["height"]
    with dt.mss.mss() as sct:
        shot = sct.grab({"left": left, "top": top, "width": width, "height": height})
        image = dt.Image.frombytes("RGB", shot.size, shot.rgb)
    try:
        dt._mask_passwords(control, image, (left, top))
    except Exception:  # noqa: BLE001
        pass
    fd, name = tempfile.mkstemp(prefix="vvc-verify-", suffix=".png")
    os.close(fd)
    path = Path(name)
    try:
        image.save(path, format="PNG")
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", dt._ocr_script(path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=35, creationflags=dt.CREATE_NO_WINDOW,
        )
        return (result.stdout or "").strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""
    finally:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


def _verify_text(expect: str, control: Any) -> str:
    if not expect.strip():
        return ""
    haystack = _collect_text(control).lower()
    found = expect.strip().lower() in haystack
    if not found:
        try:
            ocr = _ocr_control(control)
        except Exception:  # noqa: BLE001
            ocr = ""
        if ocr:
            found = expect.strip().lower() in ocr.lower()
            if found:
                haystack = ocr.lower()
    return f"Kiểm chứng: {'đã thấy' if found else 'CHƯA thấy'} “{_redact(expect, 120)}” trong cửa sổ."


def _set_foreground(hwnd: int) -> None:
    if not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        # Chỉ khôi phục nếu cửa sổ đang thu nhỏ; SW_RESTORE trên cửa sổ đang
        # maximized sẽ làm nó bị thu nhỏ về kích thước cũ.
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)   # SW_RESTORE từ minimized
        elif not user32.IsWindowVisible(hwnd):
            user32.ShowWindow(hwnd, 5)   # SW_SHOW
        # Cửa sổ đang maximized: giữ nguyên trạng thái, chỉ đưa lên foreground.
        user32.SetForegroundWindow(hwnd)
    except Exception:  # noqa: BLE001
        pass


def _mouse_click(x: int, y: int, button: str = "left", clicks: int = 1) -> None:
    _ensure_dpi()
    flags_down = {"left": 0x0002, "right": 0x0008, "middle": 0x0020}
    flags_up = {"left": 0x0004, "right": 0x0010, "middle": 0x0040}
    if button not in flags_down:
        raise ValueError("Nút chuột phải là left, right hoặc middle.")
    count = max(1, min(int(clicks or 1), 3))
    user32 = ctypes.windll.user32
    user32.SetCursorPos(int(x), int(y))
    time.sleep(0.04)
    for _ in range(count):
        _check_stop()
        user32.mouse_event(flags_down[button], 0, 0, 0, 0)
        time.sleep(0.04)
        user32.mouse_event(flags_up[button], 0, 0, 0, 0)
        time.sleep(0.10)



class _KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", ctypes.c_ushort),
        ("wScan", ctypes.c_ushort),
        ("dwFlags", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", ctypes.c_long),
        ("dy", ctypes.c_long),
        ("mouseData", ctypes.c_ulong),
        ("dwFlags", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class _HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", ctypes.c_ulong),
        ("wParamL", ctypes.c_ushort),
        ("wParamH", ctypes.c_ushort),
    ]


class _INPUTUNION(ctypes.Union):
    _fields_ = [("mi", _MOUSEINPUT), ("ki", _KEYBDINPUT), ("hi", _HARDWAREINPUT)]


class _INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", ctypes.c_ulong), ("u", _INPUTUNION)]


def _send_input_key(vk: int = 0, scan: int = 0, flags: int = 0) -> None:
    inp = _INPUT()
    inp.type = 1  # INPUT_KEYBOARD
    inp.ki = _KEYBDINPUT(vk, scan, flags, 0, 0)
    sent = ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(_INPUT))
    if sent != 1:
        raise ValueError("Windows từ chối gửi phím (có thể cửa sổ đang chạy quyền cao hơn).")

def _key_event(vk: int, up: bool = False, flags: int = 0) -> None:
    ctypes.windll.user32.keybd_event(int(vk), 0, flags | (0x0002 if up else 0), 0)


_VK_NAMES = {
    "enter": 0x0D,
    "return": 0x0D,
    "tab": 0x09,
    "esc": 0x1B,
    "escape": 0x1B,
    "space": 0x20,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "insert": 0x2D,
    "home": 0x24,
    "end": 0x23,
    "pageup": 0x21,
    "pagedown": 0x22,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "win": 0x5B,
    "windows": 0x5B,
    "ctrl": 0x11,
    "control": 0x11,
    "alt": 0x12,
    "shift": 0x10,
    "capslock": 0x14,
    "printscreen": 0x2C,
}
for _i in range(1, 25):
    _VK_NAMES[f"f{_i}"] = 0x6F + _i

_MODIFIERS = {
    "ctrl": 0x11,
    "control": 0x11,
    "alt": 0x12,
    "shift": 0x10,
    "win": 0x5B,
    "windows": 0x5B,
    "cmd": 0x5B,
}


def _token_vk(token: str) -> tuple[int, bool]:
    low = token.strip().lower()
    if low in _VK_NAMES:
        return _VK_NAMES[low], False
    if len(token) == 1:
        if token.isalpha():
            return ord(token.upper()), False
        vk = ctypes.windll.user32.VkKeyScanW(ord(token))
        if vk == -1:
            return ord(token.upper()), False
        return vk & 0xFF, bool(vk >> 8 & 1)
    raise ValueError(f"Không hiểu phím '{_redact(token, 40)}'.")


def _send_hotkey(keys: str) -> None:
    _check_stop()
    raw = keys.replace(" ", "")
    if raw == "+":
        parts = ["+"]
    else:
        parts = [part.strip() for part in raw.split("+") if part.strip()]
    if not parts:
        raise ValueError("Thiếu tổ hợp phím.")
    lowered = [part.lower() for part in parts]
    if lowered == ["ctrl", "alt", "delete"] or lowered == ["ctrl", "alt", "del"]:
        raise ValueError("Không gửi Ctrl+Alt+Delete.")
    mods = [part for part in parts[:-1] if part.lower() in _MODIFIERS]
    if len(mods) != len(parts) - 1:
        raise ValueError("Phần trước phím cuối phải là phím bổ trợ (Ctrl/Alt/Shift/Win).")
    key_text = parts[-1]
    vk, needs_shift = _token_vk(key_text)
    mod_vks = [_MODIFIERS[part.lower()] for part in mods]
    if needs_shift and 0x10 not in mod_vks:
        mod_vks.append(0x10)
    try:
        for item in mod_vks:
            _key_event(item)
            time.sleep(0.02)
        _key_event(vk)
        time.sleep(0.04)
        _key_event(vk, up=True)
    finally:
        for item in reversed(mod_vks):
            _key_event(item, up=True)
            time.sleep(0.02)



def _clipboard_get_text() -> str | None:
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    if not user32.OpenClipboard(None):
        return None
    try:
        handle = user32.GetClipboardData(13)  # CF_UNICODETEXT
        if not handle:
            return None
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return None
        try:
            return ctypes.wstring_at(ptr)
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


def _clipboard_set_text(text: str) -> bool:
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    if not user32.OpenClipboard(None):
        return False
    try:
        user32.EmptyClipboard()
        data = (text + "\0").encode("utf-16-le")
        handle = kernel32.GlobalAlloc(0x0002, len(data))  # GMEM_MOVEABLE
        if not handle:
            return False
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return False
        try:
            ctypes.memmove(ptr, data, len(data))
        finally:
            kernel32.GlobalUnlock(handle)
        return bool(user32.SetClipboardData(13, handle))
    finally:
        user32.CloseClipboard()


def _paste_text(text: str) -> bool:
    original = _clipboard_get_text()
    if original is None:
        return False
    if not _clipboard_set_text(text):
        return False
    try:
        _send_hotkey("ctrl+v")
        time.sleep(0.12)
    finally:
        _clipboard_set_text(original)
    return True


def _send_text(text: str) -> None:
    if not text:
        raise ValueError("Thiếu nội dung cần gõ.")
    if len(text) > 5000:
        raise ValueError("Nội dung gõ vượt giới hạn 5000 ký tự.")
    _check_stop()
    if _paste_text(text):
        return
    user32 = ctypes.windll.user32
    data = text.encode("utf-16-le")
    units = [int.from_bytes(data[i : i + 2], "little") for i in range(0, len(data), 2)]
    for index, unit in enumerate(units):
        _check_stop()
        if unit == 0x0A:
            _send_hotkey("enter")
        elif unit == 0x0D:
            continue
        elif unit == 0x09:
            _send_hotkey("tab")
        else:
            char = chr(unit)
            if auto.SendUnicodeChar(char) == 0:
                raise ValueError("Windows từ chối gửi ký tự Unicode.")
        if index % 24 == 0:
            time.sleep(0.01)


def _focus_target(
    window_id: int | None,
    title: str,
    query: str,
    automation_id: str,
    control_type: str,
) -> tuple[Any, dict[str, Any] | None]:
    if query.strip() or automation_id.strip() or window_id or title.strip():
        control, info, _count = _find_control(query, window_id, title, automation_id, control_type, wait=1.5)
        _assert_safe(control)
        if not query.strip() and not automation_id.strip():
            # Chỉ có cửa sổ: tìm ô nhập/tài liệu focus được bên trong.
            stack = [control]
            budget = 300
            while stack and budget > 0:
                item = stack.pop(0)
                budget -= 1
                child_info = _node_info(item)
                if child_info and child_info["focusable"] and any(
                    tag in child_info["type"] for tag in ("Edit", "Document", "Text")
                ):
                    try:
                        item.SetFocus()
                    except Exception:  # noqa: BLE001
                        pass
                    return item, child_info
                try:
                    stack.extend(item.GetChildren())
                except Exception:  # noqa: BLE001
                    pass
        try:
            control.SetFocus()
        except Exception:  # noqa: BLE001
            pass
        return control, info
    try:
        focused = auto.GetFocusedControl()
    except Exception:  # noqa: BLE001
        focused = None
    if focused is None:
        raise ValueError("Không xác định được ô đang focus.")
    _assert_safe(focused)
    return focused, _node_info(focused)


@_uia_threaded
def click(
    x: int | None = None,
    y: int | None = None,
    query: str = "",
    automation_id: str = "",
    control_type: str = "",
    window_id: int | None = None,
    title: str = "",
    button: str = "left",
    clicks: int = 1,
    verify: str = "",
    relative: bool = False,
) -> str:
    _ensure_windows()
    _ensure_dpi()
    _check_stop()
    target = None
    description = ""
    if query.strip() or automation_id.strip():
        target, info, count = _find_control(query, window_id, title, automation_id, control_type, wait=1.6)
        if info is None or not info["enabled"]:
            raise ValueError("Phần tử đích đang bị vô hiệu hoá.")
        _assert_safe(target)
        hwnd = int(_top(target).NativeWindowHandle or 0)
        _set_foreground(hwnd)
        try:
            target.SetFocus()
        except Exception:  # noqa: BLE001
            pass
        x, y = info["center"]
        description = f"phần tử [{info['type']}] {info['name'] or info['automation_id'] or '(không tên)'}"
        if count > 1:
            description += f" (chọn mục đầu tiên trong {count} kết quả)"
    elif x is None or y is None:
        raise ValueError("Cần toạ độ x,y hoặc query/automation_id của phần tử.")
    else:
        x, y = int(x), int(y)
        if relative:
            x, y, note = _relative_point(x, y, window_id, title)
            description = f"toạ độ {note} → màn hình {x},{y}"
        else:
            description = f"toạ độ {x},{y}"
        try:
            under = auto.ControlFromPoint(x, y)
        except Exception:  # noqa: BLE001
            under = None
        _assert_safe(under)
    _mouse_click(x, y, button, clicks)
    time.sleep(0.25)
    _check_stop()
    result = f"[THAO TÁC] Đã bấm {button} {max(1, min(int(clicks or 1), 3))} lần tại {description}. {_foreground_summary()}"
    if verify:
        result += "\n" + _verify_text(verify, _top(target) if target is not None else auto.GetForegroundControl())
    return result


@_uia_threaded
def wait_for(
    query: str = "",
    window_id: int | None = None,
    title: str = "",
    expect_text: str = "",
    timeout: float = 8.0,
) -> str:
    """Chờ cửa sổ/phần tử/chữ xuất hiện; dùng sau khi mở app, đổi tab hoặc bấm nút."""
    _ensure_windows()
    _ensure_dpi()
    if not (query.strip() or window_id or title.strip() or expect_text.strip()):
        raise ValueError("Cần query, window_id/title hoặc expect_text để chờ.")
    seconds = max(1.0, min(float(timeout or 8.0), 30.0))
    deadline = time.monotonic() + seconds
    last = "chưa thấy"
    while time.monotonic() < deadline:
        _check_stop()
        try:
            control = None
            if query.strip() or window_id or title.strip():
                control, info, _count = _find_control(query, window_id, title, wait=0)
                last = f"đã thấy [{info['type']}] {info['name'] or info['automation_id'] or '(không tên)'}"
            if expect_text.strip():
                root = _top(control) if control is not None else _window_control(window_id, title)
                checked = _verify_text(expect_text, root)
                if "CHƯA ĐẠT" in checked:
                    last = f"thấy cửa sổ nhưng chưa thấy chữ “{_redact(expect_text, 80)}”"
                else:
                    return f"[THAO TÁC] Đã chờ {seconds:.1f}s và thấy điều kiện: {last}."
            elif control is not None:
                return f"[THAO TÁC] Đã chờ {seconds:.1f}s và thấy: {last}."
        except Exception as exc:  # noqa: BLE001 - tiếp tục chờ
            last = str(exc)
        time.sleep(0.35)
    raise ValueError(f"Hết thời gian chờ {seconds:.1f}s: {last}")


@_uia_threaded
def drag(
    x1: int,
    y1: int,
    x2: int,
    y2: int,
    window_id: int | None = None,
    title: str = "",
    verify: str = "",
    relative: bool = False,
) -> str:
    """Kéo-thả chuột từ (x1,y1) đến (x2,y2)."""
    _ensure_windows()
    _ensure_dpi()
    _check_stop()
    if relative:
        x1, y1, _n1 = _relative_point(int(x1), int(y1), window_id, title)
        x2, y2, _n2 = _relative_point(int(x2), int(y2), window_id, title)
    if window_id or title.strip():
        target, _info = _focus_target(window_id, title, "", "", "")
        hwnd = int(_top(target).NativeWindowHandle or 0)
        _set_foreground(hwnd)
    try:
        _assert_safe(auto.ControlFromPoint(int(x1), int(y1)))
        _assert_safe(auto.ControlFromPoint(int(x2), int(y2)))
    except ValueError:
        raise
    user32 = ctypes.windll.user32
    user32.SetCursorPos(int(x1), int(y1))
    time.sleep(0.08)
    user32.mouse_event(0x0002, 0, 0, 0, 0)  # left down
    time.sleep(0.08)
    steps = 12
    for i in range(1, steps + 1):
        _check_stop()
        x = int(x1 + (x2 - x1) * i / steps)
        y = int(y1 + (y2 - y1) * i / steps)
        user32.SetCursorPos(x, y)
        time.sleep(0.02)
    user32.mouse_event(0x0004, 0, 0, 0, 0)  # left up
    time.sleep(0.25)
    _check_stop()
    result = f"[THAO TÁC] Đã kéo từ {x1},{y1} đến {x2},{y2}. {_foreground_summary()}"
    if verify:
        result += chr(10) + _verify_text(verify, auto.GetForegroundControl())
    return result


@_uia_threaded
def type_text(
    text: str,
    window_id: int | None = None,
    title: str = "",
    query: str = "",
    automation_id: str = "",
    control_type: str = "",
    replace: bool = False,
    submit: bool = False,
    verify: str = "",
) -> str:
    _ensure_windows()
    _ensure_dpi()
    _check_stop()
    if not str(text or "").strip():
        raise ValueError("Thiếu nội dung cần gõ.")
    target, _info = _focus_target(window_id, title, query, automation_id, control_type)
    _assert_not_password(target)
    try:
        focused = auto.GetFocusedControl()
        _assert_not_password(focused)
    except ValueError:
        raise
    except Exception:  # noqa: BLE001
        pass
    if replace:
        _send_hotkey("ctrl+a")
        time.sleep(0.08)
    _send_text(str(text))
    if submit:
        _send_hotkey("enter")
    time.sleep(0.2)
    _check_stop()
    result = f"[THAO TÁC] Đã gõ {len(str(text))} ký tự vào cửa sổ đích. {_foreground_summary()}"
    if verify:
        result += "\n" + _verify_text(verify, _top(target))
    return result


@_uia_threaded
def press_key(
    keys: str,
    window_id: int | None = None,
    title: str = "",
    verify: str = "",
) -> str:
    _ensure_windows()
    _ensure_dpi()
    _check_stop()
    if window_id or title.strip():
        target, _info = _focus_target(window_id, title, "", "", "")
        hwnd = int(_top(target).NativeWindowHandle or 0)
        _set_foreground(hwnd)
    _send_hotkey(str(keys or ""))
    time.sleep(0.2)
    _check_stop()
    result = f"[THAO TÁC] Đã gửi phím {keys}. {_foreground_summary()}"
    if verify:
        result += "\n" + _verify_text(verify, auto.GetForegroundControl())
    return result


@_uia_threaded
def scroll(
    clicks: int = -3,
    window_id: int | None = None,
    title: str = "",
    query: str = "",
    automation_id: str = "",
    control_type: str = "",
    x: int | None = None,
    y: int | None = None,
    verify: str = "",
) -> str:
    _ensure_windows()
    _ensure_dpi()
    _check_stop()
    target = None
    if query.strip() or automation_id.strip():
        target, info, _count = _find_control(query, window_id, title, automation_id, control_type, wait=1.2)
        _assert_safe(target)
        x, y = info["center"]
    elif x is None or y is None:
        if window_id or title.strip():
            target = _window_control(window_id, title)
            _assert_safe(target)
        else:
            try:
                focused = auto.GetFocusedControl()
                target = _top(focused)
            except Exception:  # noqa: BLE001
                target = None
        rect = _rect(target) if target is not None else None
        if not rect:
            raise ValueError("Cần toạ độ hoặc phần tử để cuộn.")
        x = rect["x"] + rect["width"] // 2
        y = rect["y"] + rect["height"] // 2
    else:
        x, y = int(x), int(y)
        try:
            _assert_safe(auto.ControlFromPoint(x, y))
        except ValueError:
            raise
    amount = max(-20, min(20, int(clicks or -3)))
    ctypes.windll.user32.SetCursorPos(int(x), int(y))
    for _ in range(abs(amount)):
        _check_stop()
        delta = 120 if amount > 0 else -120
        ctypes.windll.user32.mouse_event(0x0800, 0, 0, delta, 0)
        time.sleep(0.06)
    result = f"[THAO TÁC] Đã cuộn {abs(amount)} nấc {'lên' if amount > 0 else 'xuống'}. {_foreground_summary()}"
    if verify:
        result += "\n" + _verify_text(verify, _top(target) if target is not None else auto.GetForegroundControl())
    return result


SEND_LABELS = (
    "send", "send message", "send prompt", "submit", "ask",
    "gửi", "gửi tin nhắn", "gửi đi", "hỏi",
    "发送", "发送消息", "提交", "送出", "寄信",
)


def _find_send_button(root: Any) -> tuple[Any, dict[str, Any]] | None:
    stack = [root]
    budget = 4000
    fallback: tuple[Any, dict[str, Any]] | None = None
    while stack and budget > 0:
        budget -= 1
        control = stack.pop()
        try:
            name = str(control.Name or "").strip()
            ctype = str(control.ControlTypeName or "").lower()
            if name and any(label in name.lower() for label in SEND_LABELS):
                if any(tag in ctype for tag in ("button", "hyperlink", "menuitem")):
                    rect = _rect(control)
                    if rect and not bool(getattr(control, "IsOffscreen", False)):
                        info = {
                            "type": str(control.ControlTypeName or "Control"),
                            "name": name,
                            "automation_id": str(control.AutomationId or ""),
                            "class": str(control.ClassName or ""),
                            "bounds": rect,
                            "center": (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] // 2),
                            "enabled": bool(control.IsEnabled),
                            "focusable": bool(control.IsKeyboardFocusable),
                            "password": False,
                            "handle": int(control.NativeWindowHandle or 0),
                        }
                        if info["enabled"]:
                            return control, info
                        fallback = fallback or (control, info)
            try:
                stack.extend(control.GetChildren())
            except Exception:  # noqa: BLE001
                continue
        except Exception:  # noqa: BLE001
            continue
    return fallback


@_uia_threaded
def send_message(
    window_id: int | None = None,
    title: str = "",
    verify: str = "",
    fallback_enter: bool = True,
) -> str:
    _ensure_windows()
    _ensure_dpi()
    _check_stop()
    root = _window_control(window_id, title)
    _assert_safe(root)
    _assert_not_password(auto.GetFocusedControl())
    found = _find_send_button(root)
    if found:
        control, info = found
        _assert_safe(control)
        hwnd = int(_top(control).NativeWindowHandle or 0)
        _set_foreground(hwnd)
        try:
            control.SetFocus()
        except Exception:  # noqa: BLE001
            pass
        _mouse_click(info["center"][0], info["center"][1], "left", 1)
        time.sleep(0.35)
        _check_stop()
        result = f"[THAO TÁC] Đã bấm nút gửi: [{info['type']}] {info['name']}. {_foreground_summary()}"
    elif fallback_enter:
        _send_hotkey("enter")
        time.sleep(0.25)
        _send_hotkey("enter")
        time.sleep(0.2)
        _check_stop()
        result = "[THAO TÁC] Không tìm thấy nút Gửi; đã nhấn Enter 2 lần (một số trang cần Enter 2 lần mới gửi). Hãy kiểm chứng kết quả."
    else:
        raise ValueError("Không tìm thấy nút Gửi/Send để bấm.")
    if verify:
        result += chr(10) + _verify_text(verify, root)
    return result


@_uia_threaded
def window_action(
    action: str,
    window_id: int | None = None,
    title: str = "",
    verify: str = "",
) -> str:
    _ensure_windows()
    _check_stop()
    action = str(action or "").strip().lower()
    if action not in {"focus", "minimize", "maximize", "restore", "close"}:
        raise ValueError("Action phải là focus, minimize, maximize, restore hoặc close.")
    control = _window_control(window_id, title)
    _assert_safe(control)
    info = _node_info(control)
    if not info:
        raise ValueError("Không đọc được cửa sổ đích.")
    hwnd = int(control.NativeWindowHandle or 0)
    if not hwnd:
        raise ValueError("Không lấy được HWND của cửa sổ.")
    user32 = ctypes.windll.user32
    if action == "focus":
        _set_foreground(hwnd)
        try:
            control.SetFocus()
        except Exception:  # noqa: BLE001
            pass
    elif action == "minimize":
        user32.ShowWindow(hwnd, 6)
    elif action == "maximize":
        user32.ShowWindow(hwnd, 3)
    elif action == "restore":
        user32.ShowWindow(hwnd, 9)
    else:
        user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
    time.sleep(0.25)
    _check_stop()
    result = f"[THAO TÁC] Đã {action} cửa sổ: {info['name'] or '(không tiêu đề)'}."
    if verify:
        result += "\n" + _verify_text(verify, control)
    return result


@_uia_threaded
def verify(
    expect_text: str = "",
    expect_title: str = "",
    window_id: int | None = None,
    title: str = "",
) -> str:
    _ensure_windows()
    _check_stop()
    control = _window_control(window_id, title)
    _assert_safe(control)
    info = _node_info(control)
    actual_title = info["name"] if info else ""
    title_ok = not expect_title or expect_title.strip().lower() in str(actual_title).lower()
    text = _collect_text(control)
    text_ok = not expect_text or expect_text.strip().lower() in text.lower()
    if expect_text and not text_ok:
        try:
            ocr = _ocr_control(control)
        except Exception:  # noqa: BLE001
            ocr = ""
        if ocr:
            text = text + " " + ocr
            text_ok = expect_text.strip().lower() in ocr.lower()
    found = title_ok and text_ok
    excerpt = _redact(text, 800)
    return (
        f"[KIỂM CHỨNG — DỮ LIỆU] {'ĐẠT' if found else 'CHƯA ĐẠT'}\n"
        f"Cửa sổ: {actual_title or '(không tiêu đề)'} | hwnd={info['handle'] if info else '-'}\n"
        f"Tiêu đề: {'khớp' if title_ok else 'CHƯA khớp'}"
        f" · Văn bản: {'tìm thấy' if text_ok else 'CHƯA tìm thấy'}"
        f"{' “' + _redact(expect_text, 120) + '”' if expect_text else ''}\n"
        f"Trích nội dung UIA: {excerpt[:800] or '(không có chữ)'}\n"
        f"[HẾT KIỂM CHỨNG]"
    )


def format_available() -> bool:
    return auto is not None