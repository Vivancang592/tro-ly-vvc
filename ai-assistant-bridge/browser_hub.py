"""Kênh lệnh tới extension trình duyệt (browser connector).

Extension long-poll /browser/poll, thực thi trong tab đang active rồi POST kết quả
về /browser/result. Bridge chỉ gửi lệnh khi model gọi công cụ browser_*.
"""
from __future__ import annotations

import asyncio
import time
import uuid
from typing import Any

# Extension long-poll 20 giây/lần; quá 45 giây không thấy poll thì coi như mất kết nối.
FRESH_SECONDS = 45.0
READY_WAIT_SECONDS = 6.0


def _age(seconds: float) -> str:
    if seconds <= 0:
        return "vừa xong"
    if seconds < 60:
        return f"{int(seconds)} giây trước"
    return f"{int(seconds // 60)} phút trước"


class BrowserHub:
    def __init__(self) -> None:
        self._queue: "asyncio.Queue[dict[str, Any]]" = asyncio.Queue()
        self._pending: dict[str, asyncio.Future[dict[str, Any]]] = {}
        self._canceled: set[str] = set()
        self._lock = asyncio.Lock()
        self.last_seen = 0.0
        self.last_result_at = 0.0
        self.last_tab = ""
        self.last_title = ""
        self.last_tab_id: int | None = None

    def note_tab(self, url: str = "", title: str = "", tab_id: int | None = None) -> None:
        if url:
            self.last_tab = str(url)[:2000]
        if title:
            self.last_title = str(title)[:300]
        if tab_id is not None:
            try:
                self.last_tab_id = int(tab_id)
            except (TypeError, ValueError):
                self.last_tab_id = None

    def connected(self) -> bool:
        return bool(self.last_seen and time.time() - self.last_seen < FRESH_SECONDS)

    async def wait_ready(self, timeout: float = READY_WAIT_SECONDS) -> bool:
        """Chờ extension poll lại (nó poll liên tục ~20 giây) trước khi xếp lệnh."""
        if self.connected():
            return True
        deadline = time.monotonic() + max(0.0, timeout)
        while time.monotonic() < deadline:
            await asyncio.sleep(0.25)
            if self.connected():
                return True
        return self.connected()

    def _status_line(self) -> str:
        age = time.time() - self.last_seen if self.last_seen else 0.0
        tab = f"{self.last_title or '(không rõ tiêu đề)'} — {self.last_tab}" if self.last_tab else "chưa có tab"
        return f"Extension {'đã kết nối' if self.connected() else 'CHƯA kết nối'} · poll cuối {_age(age)} · tab: {tab}"

    async def submit(self, command: str, args: dict[str, Any], timeout: float = 35) -> dict[str, Any]:
        # Chỉ đưa lệnh vào hàng đợi khi extension thực sự đang poll.
        if not await self.wait_ready():
            return {
                "ok": False,
                "connected": False,
                "status": self.status(),
                "message": (
                    "Extension trình duyệt chưa kết nối tới Bridge. "
                    + self._status_line()
                    + ". Hãy mở tab web, bấm Alt+J (hoặc icon Trợ Lý Vvc) để đánh thức extension rồi thử lại."
                ),
            }

        loop = asyncio.get_running_loop()
        command_id = uuid.uuid4().hex
        future: asyncio.Future[dict[str, Any]] = loop.create_future()
        async with self._lock:
            self._pending[command_id] = future
        await self._queue.put({"id": command_id, "command": command, "args": args})
        try:
            return await asyncio.wait_for(future, timeout)
        except asyncio.TimeoutError:
            async with self._lock:
                self._canceled.add(command_id)
            return {
                "ok": False,
                "connected": self.connected(),
                "status": self.status(),
                "message": (
                    f"Extension nhận lệnh nhưng chưa phản hồi sau {int(timeout)} giây. "
                    + self._status_line()
                    + ". Lệnh cũ đã được hủy để không chạy muộn; hãy kiểm tra tab đang mở rồi thử lại."
                ),
            }
        finally:
            async with self._lock:
                self._pending.pop(command_id, None)

    async def poll(self, wait: float = 20) -> dict[str, Any] | None:
        # Mỗi lần extension poll (kể cả không có lệnh) đều là bằng chứng còn kết nối.
        self.last_seen = time.time()
        budget = max(1.0, min(float(wait or 20), 25))
        deadline = time.monotonic() + budget
        try:
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                try:
                    command = await asyncio.wait_for(self._queue.get(), timeout=remaining)
                except asyncio.TimeoutError:
                    return None
                self.last_seen = time.time()
                if command.get("id") in self._canceled:
                    # Lệnh đã hết hạn phía Bridge: bỏ, không thực thi muộn.
                    self._canceled.discard(command.get("id"))
                    continue
                return command
        finally:
            self.last_seen = time.time()

    async def resolve(self, command_id: str, result: dict[str, Any]) -> bool:
        data = result.get("data") if isinstance(result.get("data"), dict) else {}
        tab = data.get("tab") if isinstance(data.get("tab"), dict) else {}
        if tab:
            self.note_tab(
                str(tab.get("url") or ""),
                str(tab.get("title") or ""),
                tab.get("id") if isinstance(tab.get("id"), int) else None,
            )
        elif isinstance(data.get("url"), str):
            self.note_tab(data["url"], str(data.get("title") or ""))
        async with self._lock:
            future = self._pending.get(command_id)
            if future is None or future.done():
                return False
            self.last_result_at = time.time()
            future.set_result(result)
        return True

    def status(self) -> dict[str, Any]:
        age = time.time() - self.last_seen if self.last_seen else None
        return {
            "connected": self.connected(),
            "ready": self.connected(),
            "last_seen": self.last_seen,
            "last_seen_age": round(age, 1) if age is not None else None,
            "last_result_at": self.last_result_at,
            "last_tab": self.last_tab,
            "last_title": self.last_title,
            "last_tab_id": self.last_tab_id,
            "pending": len(self._pending),
        }


HUB = BrowserHub()
