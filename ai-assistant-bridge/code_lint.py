"""Kiểm tra cú pháp nhẹ cho trình xem mã nguồn.

Ưu tiên parser thật khi có (Python ast, JSON, Node --check cho .js),
sau đó dùng kiểm tra ngoặc/chuỗi cho các ngôn ngữ còn lại; HTML dùng
HTMLParser + quét thẻ để phát hiện thẻ lệch/thiếu đóng. Mục tiêu là gợi ý
nhanh giống VS Code, không thay thế compiler/linter đầy đủ.
"""
from __future__ import annotations

import ast
import json
import re
import shutil
import subprocess
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

MAX_ERRORS = 30
VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "param", "source", "track", "wbr",
}
JS_EXT = {".js", ".mjs", ".cjs"}
BRACE_EXT = {
    ".ts", ".tsx", ".jsx", ".css", ".scss", ".sass", ".less", ".java",
    ".cs", ".c", ".h", ".cpp", ".cc", ".cxx", ".go", ".rs", ".php",
    ".vue", ".svelte", ".swift", ".kt", ".kts", ".dart",
}

# Ngôn ngữ theo đuôi tệp — dùng chung cho nhận diện và chọn bộ kiểm tra.
LANGUAGE_BY_EXT = {
    ".html": "html", ".htm": "html", ".vue": "vue", ".svelte": "svelte",
    ".css": "css", ".scss": "scss", ".sass": "scss", ".less": "less",
    ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".jsx": "jsx", ".ts": "typescript", ".tsx": "tsx",
    ".json": "json", ".jsonc": "json",
    ".py": "python", ".pyw": "python",
    ".xml": "xml", ".svg": "xml",
    ".md": "markdown", ".markdown": "markdown",
    ".yaml": "yaml", ".yml": "yaml", ".toml": "toml",
    ".ini": "ini", ".cfg": "ini", ".env": "ini",
    ".sql": "sql", ".sh": "shell", ".bash": "shell", ".zsh": "shell",
    ".ps1": "powershell", ".java": "java", ".cs": "csharp",
    ".c": "c", ".h": "c", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp",
    ".php": "php", ".go": "go", ".rs": "rust",
    ".swift": "swift", ".kt": "kotlin", ".kts": "kotlin", ".dart": "dart",
    ".bat": "bat", ".cmd": "bat", ".diff": "diff", ".patch": "diff",
}

LINTABLE_LANGUAGES = {
    "html", "vue", "svelte", "css", "scss", "less",
    "javascript", "jsx", "typescript", "tsx", "json",
    "python", "xml", "toml",
    "java", "csharp", "c", "cpp", "php", "go", "rust",
    "swift", "kotlin", "dart",
}

# Đuôi giả để gọi đúng bộ parser khi ngôn ngữ được nhận diện từ nội dung.
_LANG_SYNTHETIC_EXT = {
    "html": ".html", "vue": ".vue", "svelte": ".svelte",
    "css": ".css", "scss": ".scss", "less": ".less",
    "javascript": ".js", "jsx": ".jsx", "typescript": ".ts", "tsx": ".tsx",
    "json": ".json",
}

_NODE_LANGS = {"html", "vue", "svelte", "css", "scss", "less", "javascript", "jsx", "typescript", "tsx"}

_CLOSING_FOR = {"(": ")", "[": "]", "{": "}"}
_STRONG_HTML = re.compile(r"<!doctype|<html[\s>]|<head[\s>]|<body[\s>]", re.I)
_HTML_TAG = re.compile(r"<([a-zA-Z][\w:-]*)(?:\s[^<>]*)?/?>", re.I)
_PYTHON_STRONG = re.compile(r"(?m)^(?:\s*)(?:async\s+def|def|class|import|from)\s+[A-Za-z_.]")
_JS_STRONG = re.compile(r"\b(?:function|const|let|var|=>|import\s|export\s|require\()")
_TS_STRONG = re.compile(
    r"\b(?:interface|type)\s+[A-Za-z_$]|:\s*(?:string|number|boolean|void|any|unknown)\b|"
    r"\benum\s+[A-Za-z_$]|\bimplements\s+[A-Za-z_$]|\bas\s+const\b|satisfies\b"
)
_JSX_STRONG = re.compile(r"</[A-Z][\w.]*|<[A-Z][\w.]*(?:\s|/?>)")
_CSS_STRONG = re.compile(
    r"(?:^|\n)\s*(?:[.#][\w-]+|@media|@import|@font-face|[a-zA-Z][\w-]*)\s*\{[^}]*:[^}]*\}",
    re.S,
)


def _err(
    line: int,
    column: int,
    message: str,
    *,
    end_line: int | None = None,
    end_column: int | None = None,
    source: str = "",
    suggestion: str = "",
    fix: dict[str, Any] | None = None,
) -> dict[str, Any]:
    item: dict[str, Any] = {
        "line": max(1, int(line)),
        "column": max(1, int(column)),
        "message": message,
    }
    if end_line is not None:
        item["endLine"] = max(1, int(end_line))
    if end_column is not None:
        item["endColumn"] = max(1, int(end_column))
    if source:
        item["source"] = source
    if suggestion:
        item["suggestion"] = suggestion
    if fix:
        item["fix"] = fix
    return item


def _fix(
    title: str,
    line: int,
    column: int,
    end_line: int,
    end_column: int,
    replacement: str,
) -> dict[str, Any]:
    return {
        "title": title,
        "line": max(1, int(line)),
        "column": max(1, int(column)),
        "endLine": max(1, int(end_line)),
        "endColumn": max(1, int(end_column)),
        "replacement": replacement,
    }


def _pos(raw: str, offset: int) -> tuple[int, int]:
    """Đổi offset tuyệt đối thành (dòng, cột) 1-based."""
    offset = max(0, min(len(raw), int(offset)))
    line = raw.count("\n", 0, offset) + 1
    last = raw.rfind("\n", 0, offset)
    return line, offset - last


def _offset(raw: str, line: int, column: int) -> int:
    """Đổi (dòng, cột) 1-based thành offset tuyệt đối."""
    line = max(1, int(line))
    column = max(1, int(column))
    offset = 0
    for _ in range(1, line):
        newline = raw.find("\n", offset)
        if newline < 0:
            return len(raw)
        offset = newline + 1
    return min(len(raw), offset + column - 1)


def _eof(raw: str) -> tuple[int, int]:
    return _pos(raw, len(raw))


def _eof_fix(title: str, raw: str, replacement: str) -> dict[str, Any]:
    line, column = _eof(raw)
    return _fix(title, line, column, line, column, replacement)


def _detect_by_content(raw: str) -> str:
    """Nhận diện ngôn ngữ từ nội dung khi đuôi tệp thiếu hoặc không xác định."""
    sample = raw.lstrip("﻿ \t\r\n")
    if not sample:
        return "text"
    head = sample[:12000]
    text = head.strip()

    if sample.startswith("<?xml"):
        return "xml"
    if _STRONG_HTML.search(head):
        return "html"
    if text.startswith(("{", "[")):
        try:
            json.loads(text)
            return "json"
        except (ValueError, TypeError):
            pass
        if re.search(r'"(?:[^"\\]|\\.)+"\s*:', text) and not _JS_STRONG.search(text[:4000]):
            return "json"
        if not _JS_STRONG.search(text[:4000]) and not re.search(r"\b(?:return|function)\b|;", text[:400]):
            return "json"
    if sample.startswith("#!"):
        first = sample.splitlines()[0].lower()
        if "python" in first:
            return "python"
        if any(name in first for name in ("bash", "zsh", "sh", "node")):
            return "javascript" if "node" in first else "shell"
    if _PYTHON_STRONG.search(head) and not re.search(r"\b(?:function|const|let|var)\b|=>", head[:4000]):
        return "python"
    if _JS_STRONG.search(head) or _TS_STRONG.search(head) or _JSX_STRONG.search(head):
        if _TS_STRONG.search(head):
            return "tsx" if _JSX_STRONG.search(head) else "typescript"
        if _JSX_STRONG.search(head):
            return "jsx"
        return "javascript"
    if _CSS_STRONG.search(head):
        return "css"
    if _HTML_TAG.search(head) and re.search(r"</[a-zA-Z][\w:-]*>", head):
        return "html"
    if re.search(r"\bSELECT\b[\s\S]+\bFROM\b", head, re.I):
        return "sql"
    if re.search(r"(?m)^#{1,6}\s+\S|^```", head):
        return "markdown"
    if re.search(r"(?m)^\s*[\w.-]+\s*:\s+\S", head) and not re.search(r"[{};]", head):
        return "yaml"
    if re.search(r"(?m)^\s*\[[^\]]+\]\s*$", head) and re.search(r"(?m)^\s*[\w.-]+\s*=", head):
        return "toml"
    if re.search(r"(?m)^\s*[\w.-]+\s*=\s*\S", head):
        return "ini"
    return "text"


def detect_language(filename: str, raw: str) -> tuple[str, str]:
    """Trả (ngôn ngữ, nguồn nhận diện: extension|content|none)."""
    name = (filename or "").lower()
    if name in {".env", ".gitignore", ".editorconfig"}:
        return "ini", "extension"
    ext = Path(name).suffix.lower()
    if ext in LANGUAGE_BY_EXT:
        return LANGUAGE_BY_EXT[ext], "extension"
    language = _detect_by_content(raw)
    return language, "content" if language != "text" else "none"


def _dedupe(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    result: list[dict[str, Any]] = []
    for item in items:
        key = f"{item.get('line')}:{item.get('column')}:{item.get('message')}"
        if key in seen:
            continue
        seen.add(key)
        result.append(item)
        if len(result) >= MAX_ERRORS:
            break
    return result


def _scan_delimiters(raw: str, source: str = "Cú pháp") -> list[dict[str, Any]]:
    """Phát hiện ngoặc lệch và chuỗi chưa đóng cho ngôn ngữ kiểu C/JS/CSS."""
    pairs = {")": "(", "]": "[", "}": "{"}
    stack: list[tuple[str, int, int, int]] = []
    errors: list[dict[str, Any]] = []
    line = 1
    col = 0
    i = 0
    n = len(raw)
    quote = ""
    quote_line = 0
    quote_col = 0
    quote_offset = 0
    block_comment = False
    line_comment = False
    while i < n:
        ch = raw[i]
        nxt = raw[i + 1] if i + 1 < n else ""
        if ch == "\n":
            line += 1
            col = 0
            line_comment = False
            i += 1
            continue
        col += 1
        if block_comment:
            if ch == "*" and nxt == "/":
                block_comment = False
                i += 2
                col += 1
                continue
            i += 1
            continue
        if line_comment:
            i += 1
            continue
        if quote:
            if ch == "\\":
                i += 2
                col += 1
                continue
            if ch == quote:
                quote = ""
            i += 1
            continue
        if ch == "/" and nxt == "/":
            line_comment = True
            i += 2
            col += 1
            continue
        if ch == "/" and nxt == "*":
            block_comment = True
            i += 2
            col += 1
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            quote_line, quote_col = line, col
            quote_offset = i
            i += 1
            continue
        if ch in "([{":
            stack.append((ch, line, col, i))
        elif ch in ")]}":
            want = pairs[ch]
            if not stack or stack[-1][0] != want:
                if stack:
                    expected = _CLOSING_FOR.get(stack[-1][0], "")
                    fix = _fix(
                        f"Đổi '{ch}' thành '{expected}'", line, col, line, col + 1, expected
                    ) if expected else None
                    suggestion = (
                        f"Ngoặc gần nhất là '{stack[-1][0]}', cần đóng bằng '{expected}'."
                        if expected else "Ngoặc đóng này không có ngoặc mở tương ứng."
                    )
                else:
                    fix = _fix(f"Xóa '{ch}' thừa", line, col, line, col + 1, "")
                    suggestion = "Ngoặc đóng này không có ngoặc mở tương ứng."
                errors.append(
                    _err(
                        line, col, f"Ngoặc '{ch}' không khớp hoặc thừa.",
                        source=source, suggestion=suggestion, fix=fix,
                    )
                )
                if len(errors) >= MAX_ERRORS:
                    return errors
            else:
                stack.pop()
        i += 1
    if quote:
        end = raw.find("\n", quote_offset)
        if end < 0:
            end = n
        e_line, e_col = _pos(raw, end)
        fix = _fix(f"Thêm dấu {quote} vào cuối dòng", e_line, e_col, e_line, e_col, quote)
        errors.append(
            _err(
                quote_line, quote_col, f"Chuỗi {quote} chưa được đóng.",
                source=source,
                suggestion=f"Thêm dấu {quote} để đóng chuỗi đang mở.",
                fix=fix,
            )
        )
    for ch, ln, cl, _offset_value in stack[-8:]:
        close = _CLOSING_FOR.get(ch, "")
        # Chỉ tự chèn cho khối { ... } ở cuối tệp; ( và [ thường cần đóng
        # ở giữa dòng nên chỉ gợi ý, tránh chèn sai vị trí.
        fix = _eof_fix(f"Thêm '{close}' vào cuối tệp", raw, close) if ch == "{" and close else None
        errors.append(
            _err(
                ln, cl, f"Ngoặc '{ch}' chưa được đóng.",
                source=source,
                suggestion=f"Thêm '{close}' để đóng ngoặc." if close else "",
                fix=fix,
            )
        )
    return errors[:MAX_ERRORS]


class _HtmlChecker(HTMLParser):
    """Bắt thẻ lệch/thiếu đóng, tôn trọng các thẻ có đóng tùy chọn của HTML5."""

    OPTIONAL_CLOSE = {
        "p", "li", "dt", "dd", "option", "optgroup", "thead", "tbody",
        "tfoot", "tr", "td", "th", "colgroup", "caption", "rt", "rp",
    }
    BLOCK_CLOSES_P = {
        "address", "article", "aside", "blockquote", "details", "div", "dl",
        "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2",
        "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "main", "menu",
        "nav", "ol", "p", "pre", "section", "table", "ul",
    }

    def __init__(self, raw: str = "") -> None:
        super().__init__(convert_charrefs=True)
        self.raw = raw
        self.stack: list[tuple[str, int, int]] = []
        self.errors: list[dict[str, Any]] = []

    def _closes(self, open_tag: str, new_tag: str) -> bool:
        if open_tag == "p":
            return new_tag in self.BLOCK_CLOSES_P
        if open_tag == "li":
            return new_tag == "li"
        if open_tag in {"dt", "dd"}:
            return new_tag in {"dt", "dd"}
        if open_tag == "option":
            return new_tag in {"option", "optgroup"}
        if open_tag == "optgroup":
            return new_tag == "optgroup"
        if open_tag in {"thead", "tbody", "tfoot"}:
            return new_tag in {"thead", "tbody", "tfoot"}
        if open_tag == "tr":
            return new_tag == "tr"
        if open_tag in {"td", "th"}:
            return new_tag in {"td", "th", "tr"}
        if open_tag in {"rt", "rp"}:
            return new_tag in {"rt", "rp"}
        return False

    def _delete_fix(self, tag: str, line: int, col: int) -> dict[str, Any] | None:
        start = _offset(self.raw, line, col)
        end = start + len(tag) + 3
        if self.raw[start:end].lower() != f"</{tag}>":
            return None
        end_line, end_col = _pos(self.raw, end)
        return _fix(f"Xóa thẻ đóng </{tag}> thừa", line, col, end_line, end_col, "")

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        tag = tag.lower()
        if tag in VOID_TAGS:
            return
        line, col = self.getpos()
        while self.stack and self._closes(self.stack[-1][0], tag):
            self.stack.pop()
        self.stack.append((tag, line, col + 1))

    def handle_startendtag(self, tag: str, attrs) -> None:  # noqa: ANN001
        return

    def handle_endtag(self, tag: str) -> None:
        line, col = self.getpos()
        tag = tag.lower()
        if not self.stack:
            self.errors.append(
                _err(
                    line, col + 1, f"Thẻ đóng </{tag}> không có thẻ mở.",
                    source="HTML",
                    suggestion="Xóa thẻ đóng thừa hoặc thêm thẻ mở tương ứng.",
                    fix=self._delete_fix(tag, line, col + 1),
                )
            )
            return
        if self.stack[-1][0] == tag:
            self.stack.pop()
            return
        for index in range(len(self.stack) - 1, -1, -1):
            open_tag, _ol, _oc = self.stack[index]
            if open_tag != tag:
                continue
            for item, il, ic in self.stack[index + 1:]:
                if item not in self.OPTIONAL_CLOSE:
                    self.errors.append(
                        _err(
                            il, ic, f"Thẻ <{item}> chưa được đóng trước </{tag}>.",
                            source="HTML",
                            suggestion=f"Đóng thẻ <{item}> trước khi đóng <{tag}>.",
                            fix=_fix(
                                f"Thêm </{item}> trước </{tag}>",
                                line, col + 1, line, col + 1, f"</{item}>",
                            ),
                        )
                    )
            del self.stack[index:]
            return
        self.errors.append(
            _err(
                line, col + 1,
                f"Thẻ đóng </{tag}> không khớp thẻ mở gần nhất <{self.stack[-1][0]}>.",
                source="HTML",
                suggestion=f"Thẻ mở gần nhất là <{self.stack[-1][0]}>; kiểm tra lại thứ tự hoặc thêm thẻ đóng.",
            )
        )

    def close(self) -> None:
        super().close()
        for tag, line, col in self.stack:
            if tag not in self.OPTIONAL_CLOSE:
                self.errors.append(
                    _err(
                        line, col, f"Thẻ <{tag}> chưa được đóng.",
                        source="HTML",
                        suggestion=f"Thêm </{tag}> để đóng thẻ.",
                        fix=_eof_fix(f"Thêm </{tag}> vào cuối tệp", self.raw, f"</{tag}>"),
                    )
                )


def _scan_html_tags(raw: str) -> list[dict[str, Any]]:
    """Bắt thẻ thiếu '>' hoặc chuỗi thuộc tính chưa đóng mà HTMLParser bỏ qua."""
    errors: list[dict[str, Any]] = []
    i = 0
    line = 1
    col = 1
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == "\n":
            line += 1
            col = 1
            i += 1
            continue
        if ch != "<":
            col += 1
            i += 1
            continue
        start_line, start_col = line, col
        if raw.startswith("<!--", i):
            end = raw.find("-->", i + 4)
            if end == -1:
                errors.append(
                    _err(
                        start_line, start_col, "Chú thích HTML <!-- chưa được đóng -->.",
                        source="HTML",
                        suggestion="Thêm --> để đóng chú thích.",
                        fix=_eof_fix("Thêm --> vào cuối tệp", raw, "-->"),
                    )
                )
                break
            segment = raw[i:end + 3]
            line += segment.count("\n")
            col = len(segment.rsplit("\n", 1)[-1]) + (col if "\n" not in segment else 1)
            i = end + 3
            continue
        if raw.startswith("<!", i):
            end = raw.find(">", i + 2)
            if end == -1:
                errors.append(
                    _err(
                        start_line, start_col, "Khai báo <!...> chưa có dấu >.",
                        source="HTML",
                        suggestion="Thêm dấu > để kết thúc khai báo.",
                        fix=_eof_fix("Thêm > vào cuối tệp", raw, ">"),
                    )
                )
                break
            i = end + 1
            continue
        j = i + 1
        quote = ""
        tag_line = line
        while j < n:
            c = raw[j]
            if c == "\n":
                line += 1
            if quote:
                if c == quote:
                    quote = ""
            else:
                if c in ("'", '"'):
                    quote = c
                elif c == ">":
                    break
                elif c == "<" and j > i + 1:
                    jl, jc = _pos(raw, j)
                    errors.append(
                        _err(
                            start_line, start_col, "Thẻ HTML mới mở trước khi thẻ trước đóng dấu >.",
                            source="HTML",
                            suggestion="Thêm dấu > cho thẻ phía trước.",
                            fix=_fix("Thêm dấu >", jl, jc, jl, jc, ">"),
                        )
                    )
                    break
            j += 1
        if j >= n:
            errors.append(
                _err(
                    start_line, start_col,
                    "Thẻ HTML chưa có dấu đóng > hoặc chuỗi thuộc tính chưa đóng.",
                    source="HTML",
                    suggestion="Kiểm tra dấu > và dấu nháy của thuộc tính.",
                    fix=_eof_fix("Thêm dấu > vào cuối tệp", raw, ">"),
                )
            )
            break
        if raw[j] == "<":
            i = j
            continue
        segment = raw[i:j + 1]
        if quote:
            errors.append(
                _err(
                    start_line, start_col, "Chuỗi thuộc tính HTML chưa được đóng.",
                    source="HTML",
                    suggestion=f"Thêm dấu {quote} để đóng giá trị thuộc tính.",
                )
            )
        for match in re.finditer(r"\s([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?=[\s>]|$)", segment):
            errors.append(
                _err(
                    start_line, start_col, f"Thuộc tính “{match.group(1)}” thiếu giá trị.",
                    source="HTML",
                    suggestion=f'Thêm giá trị, ví dụ {match.group(1)}="".',
                )
            )
        i = j + 1
        line = tag_line + segment.count("\n")
    return _dedupe(errors)


def _node_check(raw: str, ext: str) -> list[dict[str, Any]]:
    node = shutil.which("node")
    if not node:
        return []
    path = ""
    # .js/.mjs được kiểm tra như ES module để import/export không bị báo sai.
    suffix = ".mjs" if ext in {".js", ".mjs"} else ext
    try:
        with tempfile.NamedTemporaryFile("w", suffix=suffix, delete=False, encoding="utf-8") as fh:
            fh.write(raw)
            path = fh.name
        proc = subprocess.run([node, "--check", path], capture_output=True, text=True, timeout=12)
        if proc.returncode == 0:
            return []
        text = (proc.stderr or proc.stdout or "").strip()
        match = re.search(r":(\d+)(?::(\d+))?\s*(?:\n|$)", text)
        line = int(match.group(1)) if match else 1
        column = int(match.group(2)) if match and match.group(2) else 1
        detail = ""
        for row in text.splitlines():
            row = row.strip()
            if row.startswith(("SyntaxError:", "ReferenceError:", "TypeError:", "Unexpected token")):
                detail = row
                break
        return [
            _err(
                line, column, f"JavaScript: {detail or 'Lỗi cú pháp JavaScript.'}",
                source="JavaScript",
                suggestion="Kiểm tra dấu ngoặc, dấu nháy và từ khóa quanh vị trí này.",
            )
        ]
    except (OSError, subprocess.SubprocessError):
        return []
    finally:
        if path:
            try:
                Path(path).unlink(missing_ok=True)
            except OSError:
                pass


def _node_vscode_lint(raw: str, filename: str) -> list[dict[str, Any]] | None:
    """Dùng đúng bộ parser VS Code (TS compiler, CSS service, parse5) qua Node.

    Trả None nếu không có Node/script để rơi về kiểm tra nội bộ.
    """
    import os

    node = shutil.which("node")
    if not node:
        return None
    configured = os.getenv("VVC_LINT_NODE", "").strip()
    script = Path(configured) if configured else (
        Path(__file__).resolve().parent.parent / "desktop" / "scripts" / "lint.mjs"
    )
    if not script.is_file():
        return None
    try:
        proc = subprocess.run(
            [node, str(script)],
            input=json.dumps({"filename": filename, "code": raw}),
            capture_output=True,
            text=True,
            timeout=20,
            encoding="utf-8",
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None
    try:
        data = json.loads(proc.stdout or "{}")
    except ValueError:
        return None
    rows = data.get("errors")
    if not isinstance(rows, list):
        return None
    result: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        try:
            line = max(1, int(row.get("line") or 1))
            column = max(1, int(row.get("column") or 1))
            end_line = int(row["endLine"]) if row.get("endLine") is not None else None
            end_column = int(row["endColumn"]) if row.get("endColumn") is not None else None
        except (TypeError, ValueError):
            continue
        fix = None
        raw_fix = row.get("fix")
        if isinstance(raw_fix, dict):
            try:
                fix = _fix(
                    str(raw_fix.get("title") or "Sửa"),
                    int(raw_fix.get("line") or line),
                    int(raw_fix.get("column") or column),
                    int(raw_fix.get("endLine") or raw_fix.get("line") or line),
                    int(raw_fix.get("endColumn") or raw_fix.get("column") or column),
                    str(raw_fix.get("replacement") or ""),
                )
            except (TypeError, ValueError):
                fix = None
        result.append(
            _err(
                line, column, str(row.get("message") or "Lỗi cú pháp"),
                end_line=end_line,
                end_column=end_column,
                source=str(row.get("source") or ""),
                suggestion=str(row.get("suggestion") or ""),
                fix=fix,
            )
        )
        if len(result) >= MAX_ERRORS:
            break
    return result


def _html_errors(raw: str) -> list[dict[str, Any]]:
    checker = _HtmlChecker(raw)
    try:
        checker.feed(raw)
        checker.close()
    except Exception as exc:  # noqa: BLE001
        checker.errors.append(_err(1, 1, f"HTML: {exc}", source="HTML"))
    return _dedupe(_scan_html_tags(raw) + checker.errors)


def _json_trailing_commas(raw: str):
    """Tìm dấu phẩy thừa trước }/] nhưng bỏ qua nội dung trong chuỗi."""
    in_string = False
    escaped = False
    for index, char in enumerate(raw):
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
            continue
        if char != ",":
            continue
        follow = index + 1
        while follow < len(raw) and raw[follow] in " \t\r\n":
            follow += 1
        if follow < len(raw) and raw[follow] in "}]":
            yield index


def _json_open_stack(raw: str) -> list[str]:
    stack: list[str] = []
    in_string = False
    escaped = False
    for char in raw:
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char in "{[":
            stack.append(char)
        elif char in "}]":
            want = "{" if char == "}" else "["
            if stack and stack[-1] == want:
                stack.pop()
    return stack


def _strip_jsonc(raw: str) -> str:
    """Bỏ chú thích và dấu phẩy thừa cho .jsonc, giữ nguyên độ dài/vị trí."""
    chars = list(raw)
    in_string = False
    escaped = False
    index = 0
    total = len(raw)
    while index < total:
        char = raw[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            index += 1
            continue
        if char == '"':
            in_string = True
            index += 1
            continue
        if char == "/" and index + 1 < total and raw[index + 1] == "/":
            chars[index] = chars[index + 1] = " "
            index += 2
            while index < total and raw[index] not in "\r\n":
                chars[index] = " "
                index += 1
            continue
        if char == "/" and index + 1 < total and raw[index + 1] == "*":
            chars[index] = chars[index + 1] = " "
            index += 2
            while index < total:
                if raw[index] == "*" and index + 1 < total and raw[index + 1] == "/":
                    chars[index] = chars[index + 1] = " "
                    index += 2
                    break
                if raw[index] not in "\r\n":
                    chars[index] = " "
                index += 1
            continue
        index += 1
    cleaned = "".join(chars)
    for offset in list(_json_trailing_commas(cleaned)):
        cleaned = cleaned[:offset] + " " + cleaned[offset + 1:]
    return cleaned


def _lint_json(raw: str, lenient: bool = False) -> list[dict[str, Any]]:
    target = _strip_jsonc(raw) if lenient else raw
    errors: list[dict[str, Any]] = []
    if not lenient:
        for offset in _json_trailing_commas(target):
            line, column = _pos(target, offset)
            errors.append(
                _err(
                    line, column, "JSON: dấu phẩy thừa trước } hoặc ].",
                    source="JSON",
                    suggestion="JSON không cho phép dấu phẩy ở cuối danh sách/đối tượng.",
                    fix=_fix("Xóa dấu phẩy thừa", line, column, line, column + 1, ""),
                )
            )
            if len(errors) >= MAX_ERRORS:
                break
    try:
        json.loads(target)
        return errors
    except json.JSONDecodeError as exc:
        line = exc.lineno or 1
        column = exc.colno or 1
        if any(item["line"] == line for item in errors):
            return errors
        message = str(exc.msg or "")
        suggestion = "Kiểm tra cú pháp JSON quanh vị trí này."
        lowered = message.lower()
        if "property name" in lowered and "double" in lowered:
            suggestion = "Dùng dấu nháy kép cho khóa và chuỗi; JSON không nhận dấu nháy đơn."
        elif "expecting ','" in lowered:
            suggestion = "Thiếu dấu phẩy ngăn cách giữa hai phần tử."
        elif "unterminated string" in lowered:
            suggestion = "Chuỗi chưa được đóng bằng dấu nháy kép."
        elif "extra data" in lowered:
            suggestion = "Có nội dung thừa sau giá trị JSON."
        if not lenient and exc.pos < len(target) and target[exc.pos] in "/*":
            suggestion = "JSON không hỗ trợ chú thích; hãy dùng .jsonc hoặc xóa chú thích."
        fix = None
        stack = _json_open_stack(target)
        if stack and exc.pos >= len(target.rstrip()):
            closers = "".join(_CLOSING_FOR.get(char, "") for char in reversed(stack))
            if closers:
                suggestion = f"Thiếu {closers} để đóng cấu trúc JSON."
                fix = _eof_fix(f"Thêm {closers} vào cuối tệp", target, closers)
        errors.append(
            _err(
                line, column, f"JSON: {message or 'lỗi cú pháp'}",
                source="JSON", suggestion=suggestion, fix=fix,
            )
        )
        return errors[:MAX_ERRORS]


def _lint_python(raw: str) -> list[dict[str, Any]]:
    try:
        ast.parse(raw)
        return []
    except SyntaxError as exc:
        line = exc.lineno or 1
        column = exc.offset or 1
        end_line = getattr(exc, "end_lineno", None)
        end_column = getattr(exc, "end_offset", None)
        message = str(exc.msg or "lỗi cú pháp")
        suggestion = ""
        fix = None
        lowered = message.lower()
        if "expected ':'" in lowered:
            suggestion = "Thiếu dấu : sau khai báo khối."
            start = _offset(raw, line, 1)
            end = raw.find("\n", start)
            if end < 0:
                end = len(raw)
            if "#" not in raw[start:end]:
                e_line, e_col = _pos(raw, end)
                fix = _fix("Thêm dấu :", e_line, e_col, e_line, e_col, ":")
        elif "was never closed" in lowered:
            match = re.search(r"'([\(\[\{])' was never closed", message)
            if match:
                close = _CLOSING_FOR.get(match.group(1), "")
                suggestion = (
                    f"Ngoặc '{match.group(1)}' chưa được đóng; thêm '{close}' đúng vị trí."
                    if close else "Có ngoặc chưa được đóng."
                )
        elif isinstance(exc, IndentationError):
            suggestion = "Dùng thụt lề nhất quán (4 dấu cách) và không trộn tab với dấu cách."
        elif "unexpected eof" in lowered:
            suggestion = "Tệp kết thúc khi khối hoặc ngoặc chưa đóng."
        elif "invalid syntax" in lowered:
            suggestion = f"Kiểm tra cú pháp quanh dòng {line}, cột {column}."
        return [
            _err(
                line, column, f"Python: {message}",
                end_line=end_line, end_column=end_column,
                source="Python", suggestion=suggestion, fix=fix,
            )
        ]


def _lint_xml(raw: str) -> list[dict[str, Any]]:
    try:
        import xml.etree.ElementTree as ET

        ET.fromstring(raw)
        return []
    except Exception as exc:  # noqa: BLE001
        line = 1
        column = 1
        position = getattr(exc, "position", None)
        if isinstance(position, tuple) and len(position) >= 2:
            line = max(1, int(position[0]))
            column = max(1, int(position[1]) + 1)
        return [
            _err(
                line, column, f"XML: {exc}",
                source="XML",
                suggestion="Kiểm tra thẻ mở/đóng, dấu nháy thuộc tính và ký tự đặc biệt.",
            )
        ]


def _lint_toml(raw: str) -> list[dict[str, Any]]:
    try:
        import tomllib
    except ImportError:
        return []
    try:
        tomllib.loads(raw)
        return []
    except Exception as exc:  # noqa: BLE001
        message = str(exc)
        match = re.search(r"line\s+(\d+),\s*column\s+(\d+)", message, re.I)
        line = int(match.group(1)) if match else 1
        column = int(match.group(2)) if match else 1
        return [
            _err(
                line, column, f"TOML: {message}",
                source="TOML",
                suggestion="Kiểm tra cú pháp TOML quanh vị trí này.",
            )
        ]


def _scan_css_semicolons(raw: str) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    lines = raw.split("\n")
    for index, line in enumerate(lines):
        text = line.strip()
        if not re.match(r"^[-a-zA-Z][\w-]*\s*:\s*\S", text):
            continue
        if text.endswith((";", "{", "}")) or "{" in text or "}" in text:
            continue
        follow = index + 1
        while follow < len(lines) and not lines[follow].strip():
            follow += 1
        if follow >= len(lines):
            continue
        next_text = lines[follow].strip()
        if not (re.match(r"^[-a-zA-Z][\w-]*\s*:", next_text) or next_text.startswith("}")):
            continue
        line_end = sum(len(item) + 1 for item in lines[:index]) + len(line)
        e_line, e_col = _pos(raw, line_end)
        errors.append(
            _err(
                index + 1, len(line) - len(line.lstrip()) + 1,
                "CSS: thiếu dấu ; sau khai báo.",
                source="CSS",
                suggestion="Thêm dấu ; ở cuối khai báo.",
                fix=_fix("Thêm dấu ;", e_line, e_col, e_line, e_col, ";"),
            )
        )
        if len(errors) >= MAX_ERRORS:
            break
    return errors


def _merge_html_errors(
    node_errors: list[dict[str, Any]], python_errors: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Ưu tiên lỗi Python có quick-fix; bỏ lỗi Node trùng thẻ/dòng."""
    merged = list(python_errors)
    known: set[tuple[Any, str]] = set()
    for item in python_errors:
        match = re.search(r"Thẻ <([\w:-]+)>", str(item.get("message") or ""))
        if match:
            known.add((item.get("line"), match.group(1)))
    missing_close = any("chưa có dấu đóng >" in str(item.get("message") or "") for item in python_errors)
    for item in node_errors:
        message = str(item.get("message") or "")
        match = re.search(r"Thẻ <([\w:-]+)>", message)
        if match and (item.get("line"), match.group(1)) in known:
            continue
        if missing_close and message.startswith("HTML (eof-in-tag)"):
            continue
        merged.append(item)
    return _dedupe(merged)


def _lint_for_language(language: str, raw: str, filename: str) -> list[dict[str, Any]]:
    ext = Path((filename or "").lower()).suffix
    if language in {"html", "vue", "svelte"}:
        node_name = filename if ext in {".html", ".htm", ".vue", ".svelte"} else "detected.html"
        node_errors = _node_vscode_lint(raw, node_name)
        return _merge_html_errors(node_errors or [], _html_errors(raw))
    if language in {"css", "scss", "less"}:
        node_name = filename if ext in {".css", ".scss", ".less"} else f"detected{_LANG_SYNTHETIC_EXT[language]}"
        node_errors = _node_vscode_lint(raw, node_name)
        if node_errors is not None:
            return node_errors
        return _dedupe(_scan_delimiters(raw, "CSS") + _scan_css_semicolons(raw))
    if language in {"javascript", "jsx", "typescript", "tsx"}:
        node_name = filename if ext in {".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"} else f"detected{_LANG_SYNTHETIC_EXT[language]}"
        node_errors = _node_vscode_lint(raw, node_name)
        if node_errors is not None:
            return node_errors
        fallback_ext = ext if ext in JS_EXT else ".js"
        return _dedupe(_node_check(raw, fallback_ext) + _scan_delimiters(raw, "JavaScript"))
    if language == "json":
        return _lint_json(raw, lenient=ext == ".jsonc")
    if language == "python":
        return _lint_python(raw)
    if language == "xml":
        return _lint_xml(raw)
    if language == "toml":
        return _lint_toml(raw)
    if ext in BRACE_EXT:
        return _scan_delimiters(raw)
    return []


def lint_text(raw: str, filename: str) -> dict[str, Any]:
    language, detected_by = detect_language(filename, raw)
    errors = _lint_for_language(language, raw, filename)
    return {
        "errors": _dedupe(errors),
        "language": language,
        "detectedBy": detected_by,
        "lintable": language in LINTABLE_LANGUAGES,
    }
