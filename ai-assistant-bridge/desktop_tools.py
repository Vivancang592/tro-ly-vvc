"""Quan sát màn hình/cửa sổ: danh sách cửa sổ, cây UI Automation, tìm phần tử,
chụp màn hình/cửa sổ và OCR cục bộ bằng Windows OCR.

Chỉ hoạt động khi người dùng yêu cầu; không chụp nền, không tự thao tác.
"""
from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import json
import threading
import os
import re
import subprocess
import tempfile
import uuid
from contextlib import nullcontext
from datetime import datetime
from pathlib import Path
from typing import Any

import audit
from posts import data_dir

try:
    import mss
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover
    mss = None
    Image = None
    ImageDraw = None

try:
    import uiautomation as auto
except ImportError:  # pragma: no cover
    auto = None

def _uia_ctx():
    if auto is None:
        return nullcontext()
    # uiautomation cần COM được khởi tạo trên đúng thread đang gọi.
    return auto.UIAutomationInitializerInThread(debug=False)


def _uia_threaded(fn):
    def wrapper(*args, **kwargs):
        with _uia_ctx():
            return fn(*args, **kwargs)
    wrapper.__name__ = getattr(fn, "__name__", "desktop_tool")
    wrapper.__doc__ = getattr(fn, "__doc__", "")
    return wrapper


CREATE_NO_WINDOW = 0x08000000
MAX_TREE_NODES = 260
MAX_TREE_DEPTH = 5
MAX_WINDOWS = 60
MAX_TEXT = 12000

OCR_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]
function Await($WinRtTask, $ResultType) {
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  $netTask = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.Wait()
  $netTask.Result
}
$path = '__PATH__'
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenReadAsync()) ([Windows.Storage.StorageStreams.IRandomAccessStreamWithContentType])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { Write-Output '__NO_OCR__'; exit 2 }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$result.Text
"""


def _ensure_windows() -> None:
    if os.name != "nt" or auto is None:
        raise ValueError("Quan sát màn hình chỉ hỗ trợ Windows và cần uiautomation.")


def _redact(value: Any, limit: int = 500) -> str:
    text = " ".join(str(value or "").split())
    text = re.sub(
        r"(?i)\b(password|passwd|pwd|token|secret|api[_-]?key)\s*[:=]\s*\S+",
        r"\1=***",
        text,
    )
    return text[:limit]


def _rect(control: Any) -> dict[str, int] | None:
    try:
        r = control.BoundingRectangle
        left, top, right, bottom = int(r.left), int(r.top), int(r.right), int(r.bottom)
        if right <= left or bottom <= top:
            return None
        return {"x": left, "y": top, "width": right - left, "height": bottom - top}
    except Exception:  # noqa: BLE001
        return None


def _process_path(pid: int) -> str:
    if os.name != "nt":
        return ""
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    try:
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not handle:
            return ""
        try:
            size = ctypes.c_ulong(1024)
            buf = ctypes.create_unicode_buffer(1024)
            if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                return buf.value
        finally:
            kernel32.CloseHandle(handle)
    except Exception:  # noqa: BLE001
        pass
    return ""


def _window_control(window_id: int | None = None, title: str = "") -> Any:
    _ensure_windows()
    if window_id:
        control = auto.ControlFromHandle(int(window_id))
        if control is not None:
            return control
        raise ValueError(f"Không tìm thấy cửa sổ hwnd={window_id} (có thể đã đóng hoặc đổi mã). Hãy gọi desktop_windows lại.")
    if title:
        root = auto.GetRootControl()
        for child in root.GetChildren():
            if child.Name and (child.Name == title or title.lower() in child.Name.lower()):
                return child
        raise ValueError("Không tìm thấy cửa sổ có tiêu đề đó.")
    top = auto.GetForegroundControl().GetTopLevelControl()
    if top is None:
        raise ValueError("Không xác định được cửa sổ đang hoạt động.")
    return top


@_uia_threaded
def list_windows() -> str:
    _ensure_windows()
    root = auto.GetRootControl()
    foreground = auto.GetForegroundControl().GetTopLevelControl().NativeWindowHandle
    rows: list[str] = []
    count = 0
    for control in root.GetChildren():
        try:
            if control.IsOffscreen:
                continue
            rect = _rect(control)
            if not rect:
                continue
            hwnd = int(control.NativeWindowHandle or 0)
            title = _redact(control.Name, 180) or "(không tiêu đề)"
            klass = _redact(control.ClassName, 100)
            pid = int(control.ProcessId or 0)
            path = _redact(_process_path(pid), 300)
            mark = " [ACTIVE]" if hwnd == foreground else ""
            rows.append(
                f"hwnd={hwnd} | {title}{mark}\n"
                f"  class={klass} pid={pid} process={path}\n"
                f"  bounds=({rect['x']},{rect['y']},{rect['width']},{rect['height']})"
            )
            count += 1
            if count >= MAX_WINDOWS:
                break
        except Exception:  # noqa: BLE001
            continue
    if not rows:
        return "[MÀN HÌNH] Không đọc được cửa sổ nào."
    header = "[DANH SÁCH CỬA SỔ — DỮ LIỆU]"
    under = underlying_window()
    if under:
        header += f"\nCửa sổ người dùng đang nhìn phía sau app: {under['title']} (hwnd={under['hwnd']})"
    return header + "\n" + "\n\n".join(rows) + "\n[HẾT DANH SÁCH]"


def window_exists(hwnd: int | None) -> bool:
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        return bool(user32.IsWindow(int(hwnd)) and user32.IsWindowVisible(int(hwnd)))
    except Exception:  # noqa: BLE001
        return False


def underlying_window() -> dict[str, Any] | None:
    """Cửa sổ hiển thị trên cùng phía sau app Trợ Lý Vvc (theo z-order)."""
    if os.name != "nt":
        return None
    user32 = ctypes.windll.user32
    own_pid = os.getpid()
    found: list[dict[str, Any]] = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    try:
        dwm = ctypes.windll.dwmapi
        dwm.DwmGetWindowAttribute.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_uint]
    except Exception:  # noqa: BLE001
        dwm = None

    def callback(hwnd, _lparam):
        try:
            if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 2)
            user32.GetWindowTextW(hwnd, buf, length + 2)
            title = " ".join(buf.value.split())
            if not title or title in {"Program Manager", "ToolBarHiddenWindow"}:
                return True
            pid = ctypes.c_ulong()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            pid_value = int(pid.value)
            if pid_value == own_pid:
                return True
            cls_buf = ctypes.create_unicode_buffer(256)
            user32.GetClassNameW(hwnd, cls_buf, 256)
            klass = cls_buf.value
            if klass in {"Shell_TrayWnd", "Progman", "WorkerW"}:
                return True
            path = _process_path(pid_value).lower()
            if "tro-ly-vvc-desktop" in path or title.lower() == "trợ lý vvc":
                return True
            if dwm is not None:
                cloaked = ctypes.c_int(0)
                try:
                    if dwm.DwmGetWindowAttribute(int(hwnd), 14, ctypes.byref(cloaked), ctypes.sizeof(cloaked)) == 0 and cloaked.value:
                        return True
                except Exception:  # noqa: BLE001
                    pass
            ex = user32.GetWindowLongW(hwnd, -20)
            if ex & 0x00000080:  # WS_EX_TOOLWINDOW
                return True
            found.append({"hwnd": int(hwnd), "title": title, "pid": pid_value, "class": klass, "process": path})
            return False
        except Exception:  # noqa: BLE001
            return True

    try:
        user32.EnumWindows(WNDENUMPROC(callback), 0)
    except Exception:  # noqa: BLE001
        return None
    return found[0] if found else None


def _node_info(control: Any) -> dict[str, Any] | None:
    try:
        if control.IsOffscreen:
            return None
        rect = _rect(control)
        if not rect:
            return None
        name = _redact(control.Name, 240)
        value = ""
        is_password = bool(getattr(control, "IsPassword", False))
        try:
            raw_value = control.GetPropertyValue(auto.PropertyId.ValueValueProperty)
            value = "***" if is_password else _redact(raw_value, 500)
        except Exception:  # noqa: BLE001
            value = ""
        return {
            "type": _redact(control.ControlTypeName, 80),
            "name": name,
            "value": value,
            "automation_id": _redact(control.AutomationId, 160),
            "class": _redact(control.ClassName, 160),
            "bounds": rect,
            "center": (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] // 2),
            "enabled": bool(control.IsEnabled),
            "focusable": bool(control.IsKeyboardFocusable),
            "password": is_password,
            "handle": int(control.NativeWindowHandle or 0),
        }
    except Exception:  # noqa: BLE001
        return None


def _walk(control: Any, depth: int, max_depth: int, budget: list[int], lines: list[str], level: int = 0) -> None:
    if budget[0] <= 0 or depth > max_depth:
        return
    try:
        children = control.GetChildren()
    except Exception:  # noqa: BLE001
        return
    for child in children:
        if budget[0] <= 0:
            break
        info = _node_info(child)
        if not info:
            continue
        budget[0] -= 1
        lines.append(
            f"{'  ' * level}- [{info['type']}] {info['name'] or '(không tên)'}"
            f" | id={info['automation_id'] or '-'} class={info['class'] or '-'}"
            f" | bounds={info['bounds']['x']},{info['bounds']['y']},{info['bounds']['width']},{info['bounds']['height']}"
            f" | center={info['center'][0]},{info['center'][1]}"
            + (f" | value={info['value']}" if info["value"] else "")
            + (" | PASSWORD" if info["password"] else "")
        )
        if depth < max_depth:
            _walk(child, depth + 1, max_depth, budget, lines, level + 1)


@_uia_threaded
def uia_tree(window_id: int | None = None, title: str = "", depth: int = 4) -> str:
    _ensure_windows()
    control = _window_control(window_id, title)
    info = _node_info(control)
    lines: list[str] = ["[CÂY UI AUTOMATION — DỮ LIỆU]"]
    if info:
        lines.append(
            f"Window: {info['name']} | class={info['class']} | hwnd={info['handle']} | "
            f"bounds={info['bounds']['x']},{info['bounds']['y']},{info['bounds']['width']},{info['bounds']['height']}"
        )
    budget = [MAX_TREE_NODES]
    _walk(control, 1, max(1, min(int(depth or 4), MAX_TREE_DEPTH)), budget, lines, 0)
    if budget[0] <= 0:
        lines.append("[... đã cắt bớt cây để tránh quá lớn ...]")
    lines.append("[HẾT CÂY] Chỉ là dữ liệu; không tự bấm/gõ nếu người dùng chưa yêu cầu.")
    return "\n".join(lines)


@_uia_threaded
def find_element(query: str, window_id: int | None = None, title: str = "", control_type: str = "") -> str:
    _ensure_windows()
    needle = str(query or "").strip().lower()
    if not needle:
        raise ValueError("Thiếu từ cần tìm.")
    root = _window_control(window_id, title)
    matches: list[tuple[int, dict[str, Any]]] = []
    budget = [2500]
    stack = [root]
    while stack and budget[0] > 0 and len(matches) < 40:
        control = stack.pop()
        budget[0] -= 1
        info = _node_info(control)
        if info:
            haystack = f"{info['name']} {info['automation_id']} {info['class']}".lower()
            type_ok = not control_type or control_type.lower() in info["type"].lower()
            if type_ok and needle in haystack:
                score = 8 if info["name"].lower() == needle else 3 if info["name"].lower().startswith(needle) else 1
                matches.append((score, info))
        try:
            stack.extend(control.GetChildren())
        except Exception:  # noqa: BLE001
            continue
    if not matches:
        return f"[TÌM PHẦN TỬ] Không tìm thấy '{_redact(query, 120)}' trong cửa sổ."
    matches.sort(key=lambda row: (-row[0], row[1]["bounds"]["y"], row[1]["bounds"]["x"]))
    lines = [f"[TÌM PHẦN TỬ — DỮ LIỆU] Tìm thấy {len(matches)} mục:"]
    for _score, m in matches:
        lines.append(
            f"- [{m['type']}] {m['name'] or '(không tên)'} | center={m['center'][0]},{m['center'][1]}"
            f" | bounds={m['bounds']['x']},{m['bounds']['y']},{m['bounds']['width']},{m['bounds']['height']}"
            f" | id={m['automation_id'] or '-'} | enabled={m['enabled']}"
        )
    lines.append("[HẾT KẾT QUẢ] Không tự thao tác nếu người dùng chưa yêu cầu.")
    return "\n".join(lines)


def _shot_dir() -> Path:
    custom = os.getenv("VVC_DESKTOP_SHOTS_DIR", "").strip()
    folder = Path(custom).expanduser() if custom else data_dir() / "desktop" / "shots"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _mask_passwords(control: Any, image: "Image.Image", origin: tuple[int, int]) -> None:
    if auto is None or ImageDraw is None:
        return
    try:
        stack = [control]
        count = 0
        while stack and count < 180:
            item = stack.pop()
            count += 1
            try:
                if item.IsOffscreen:
                    continue
                if bool(getattr(item, "IsPassword", False)):
                    rect = _rect(item)
                    if rect:
                        draw = ImageDraw.Draw(image)
                        x = rect["x"] - origin[0]
                        y = rect["y"] - origin[1]
                        draw.rectangle([x, y, x + rect["width"], y + rect["height"]], fill="black")
                stack.extend(item.GetChildren())
            except Exception:  # noqa: BLE001
                continue
    except Exception:  # noqa: BLE001
        pass


_BITMAPINFOHEADER = type("BITMAPINFOHEADER", (ctypes.Structure,), {
    "_fields_": [
        ("biSize", ctypes.c_uint32), ("biWidth", ctypes.c_int32), ("biHeight", ctypes.c_int32),
        ("biPlanes", ctypes.c_uint16), ("biBitCount", ctypes.c_uint16),
        ("biCompression", ctypes.c_uint32), ("biSizeImage", ctypes.c_uint32),
        ("biXPelsPerMeter", ctypes.c_int32), ("biYPelsPerMeter", ctypes.c_int32),
        ("biClrUsed", ctypes.c_uint32), ("biClrImportant", ctypes.c_uint32),
    ]
})
_RGBQUAD = type("RGBQUAD", (ctypes.Structure,), {
    "_fields_": [("rgbBlue", ctypes.c_ubyte), ("rgbGreen", ctypes.c_ubyte),
                 ("rgbRed", ctypes.c_ubyte), ("rgbReserved", ctypes.c_ubyte)]
})
_BITMAPINFO = type("BITMAPINFO", (ctypes.Structure,), {
    "_fields_": [("bmiHeader", _BITMAPINFOHEADER), ("bmiColors", _RGBQUAD * 1)]
})


def _print_window_image(control: Any) -> tuple["Image.Image", int, int, int, int] | None:
    """Chụp nội dung cửa sổ kể cả khi bị cửa sổ khác che (PrintWindow)."""
    if os.name != "nt" or Image is None:
        return None
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:  # noqa: BLE001
        pass
    try:
        hwnd = int(control.NativeWindowHandle or 0)
    except Exception:  # noqa: BLE001
        return None
    if not hwnd:
        return None
    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32
    user32.GetWindowDC.restype = ctypes.c_void_p
    user32.GetWindowDC.argtypes = [ctypes.c_void_p]
    user32.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi32.CreateCompatibleDC.restype = ctypes.c_void_p
    gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
    gdi32.CreateCompatibleBitmap.restype = ctypes.c_void_p
    gdi32.CreateCompatibleBitmap.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.restype = ctypes.c_void_p
    gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
    gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
    gdi32.GetDIBits.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint]
    rect = wt.RECT()
    if not user32.GetWindowRect(int(hwnd), ctypes.byref(rect)):
        return None
    width, height = rect.right - rect.left, rect.bottom - rect.top
    if width < 4 or height < 4:
        return None
    hdc = user32.GetWindowDC(hwnd)
    memdc = gdi32.CreateCompatibleDC(hdc)
    bitmap = gdi32.CreateCompatibleBitmap(hdc, width, height)
    old = gdi32.SelectObject(memdc, bitmap)
    try:
        user32.PrintWindow.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint]
        if not user32.PrintWindow(int(hwnd), memdc, 2):  # PW_RENDERFULLCONTENT
            return None
        bmi = _BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = width
        bmi.bmiHeader.biHeight = -height
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = 0
        buf = ctypes.create_string_buffer(width * height * 4)
        if gdi32.GetDIBits(memdc, bitmap, 0, height, buf, ctypes.byref(bmi), 0) == 0:
            return None
        image = Image.frombuffer("RGB", (width, height), buf, "raw", "BGRX", 0, 1).copy()
        if image.getbbox() is None:
            return None
        return image, rect.left, rect.top, width, height
    except Exception:  # noqa: BLE001
        return None
    finally:
        try:
            gdi32.SelectObject(memdc, old)
            gdi32.DeleteObject(bitmap)
            gdi32.DeleteDC(memdc)
            user32.ReleaseDC(hwnd, hdc)
        except Exception:  # noqa: BLE001
            pass


@_uia_threaded
def screenshot(window_id: int | None = None, title: str = "", mask: bool = True) -> str:
    if mss is None or Image is None:
        raise ValueError("Thiếu thư viện mss/Pillow để chụp màn hình.")
    control = None
    rect = None
    if window_id or title:
        control = _window_control(window_id, title)
        rect = _rect(control)
        if not rect:
            raise ValueError("Không lấy được vùng cửa sổ.")
        left, top, width, height = rect["x"], rect["y"], rect["width"], rect["height"]
        name = _redact(control.Name, 160) or "cửa sổ"
        captured = _print_window_image(control)
        if captured:
            image, left, top, width, height = captured
        else:
            with mss.mss() as sct:
                shot = sct.grab({"left": left, "top": top, "width": width, "height": height})
                image = Image.frombytes("RGB", shot.size, shot.rgb)
    else:
        with mss.mss() as sct:
            monitor = sct.monitors[0]
        left, top, width, height = monitor["left"], monitor["top"], monitor["width"], monitor["height"]
        name = "toàn màn hình"
        with mss.mss() as sct:
            shot = sct.grab({"left": left, "top": top, "width": width, "height": height})
            image = Image.frombytes("RGB", shot.size, shot.rgb)
        if mask and auto is not None:
            try:
                control = auto.GetRootControl()
            except Exception:  # noqa: BLE001
                control = None
    if mask and control is not None:
        _mask_passwords(control, image, (left, top))
    filename = f"{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:8]}.png"
    target = _shot_dir() / filename
    image.save(target, format="PNG")
    audit.log(tool="desktop", action="screenshot", decision="allow", allowed=True,
              detail=name, result_summary=f"{width}x{height}")
    return f"[ẢNH MÀN HÌNH ĐÃ CHỤP — DỮ LIỆU] {target}\nKích thước: {width}x{height} · nguồn: {name}\nẢnh chỉ lưu cục bộ; không tự gửi ra ngoài."


@_uia_threaded
def capture_region(x: int, y: int, width: int, height: int, mask: bool = False) -> str:
    if mss is None or Image is None:
        raise ValueError("Thiếu thư viện mss/Pillow để chụp màn hình.")
    w = max(8, min(int(width), 4000))
    h = max(8, min(int(height), 4000))
    left = int(x)
    top = int(y)
    with mss.mss() as sct:
        shot = sct.grab({"left": left, "top": top, "width": w, "height": h})
        image = Image.frombytes("RGB", shot.size, shot.rgb)
    if mask and auto is not None:
        try:
            root = auto.GetRootControl()
            _mask_passwords(root, image, (left, top))
        except Exception:  # noqa: BLE001
            pass
    filename = f"{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:8]}.png"
    target = _shot_dir() / filename
    image.save(target, format="PNG")
    audit.log(tool="desktop", action="capture_region", decision="allow", allowed=True,
              result_summary=f"{w}x{h} at {left},{top}")
    return f"[ẢNH VÙNG MÀN HÌNH] {target}\nKích thước: {w}x{h} · tại {left},{top}"


def _ocr_script(path: Path) -> str:
    escaped = str(path).replace("'", "''")
    return OCR_PS.replace("__PATH__", escaped).replace("Windows.Storage.StorageStreams", "Windows.Storage.Streams")


@_uia_threaded
def ocr_text(window_id: int | None = None, title: str = "", image_path: str = "") -> str:
    if image_path:
        path = Path(image_path).expanduser()
        if not path.is_file():
            raise ValueError("Không tìm thấy ảnh để OCR.")
        cleanup = False
    else:
        if mss is None or Image is None:
            raise ValueError("Thiếu thư viện chụp màn hình để OCR.")
        control = _window_control(window_id, title)
        rect = _rect(control)
        if rect:
            left, top, width, height = rect["x"], rect["y"], rect["width"], rect["height"]
            name = _redact(control.Name, 120) or "cửa sổ"
        else:
            raise ValueError("Không lấy được vùng cửa sổ.")
        captured = _print_window_image(control)
        if captured:
            image, left, top, width, height = captured
        else:
            with mss.mss() as sct:
                shot = sct.grab({"left": left, "top": top, "width": width, "height": height})
                image = Image.frombytes("RGB", shot.size, shot.rgb)
        _mask_passwords(control, image, (left, top))
        fd, tmp_name = tempfile.mkstemp(prefix="vvc-ocr-", suffix=".png", dir=str(_shot_dir()))
        os.close(fd)
        path = Path(tmp_name)
        image.save(path, format="PNG")
        cleanup = True
    try:
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", _ocr_script(path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=35,
            creationflags=CREATE_NO_WINDOW,
        )
        text = (result.stdout or "").strip()
        if not text or "__NO_OCR__" in text:
            raise ValueError("Windows OCR chưa có gói ngôn ngữ phù hợp hoặc không khả dụng.")
        audit.log(tool="desktop", action="ocr", decision="allow", allowed=True,
                  result_summary=f"{len(text)} ký tự")
        return "[VĂN BẢN OCR — DỮ LIỆU]\n" + text[:MAX_TEXT] + "\n[HẾT VĂN BẢN]"
    except subprocess.TimeoutExpired:
        raise ValueError("OCR quá thời gian chờ.") from None
    finally:
        if cleanup:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass


def open_url(url: str) -> str:
    raw = str(url or "").strip()
    if not re.match(r"^https?://", raw, re.I):
        raise ValueError("Chỉ mở được URL http/https.")
    if not re.match(r"^https?://[^\s]+$", raw, re.I):
        raise ValueError("URL không hợp lệ.")
    import webbrowser
    try:
        opened = webbrowser.open(raw, new=2)
    except Exception as e:  # noqa: BLE001
        raise ValueError(f"Không mở được trình duyệt: {e}") from None
    if not opened:
        raise ValueError("Windows không mở được trình duyệt mặc định.")
    audit.log(tool="desktop", action="open_url", decision="allow", allowed=True,
              detail=raw[:300], result_summary="Mở URL bằng trình duyệt mặc định")
    return f"[THAO TÁC] Đã mở URL bằng trình duyệt mặc định: {raw}"


def format_available() -> bool:
    return os.name == "nt" and auto is not None and mss is not None and Image is not None