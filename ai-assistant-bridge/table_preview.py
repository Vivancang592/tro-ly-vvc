"""Chuyển bảng tính (XLSX/XLSM/CSV/TSV/ODS) sang HTML để xem trước trong app."""
from __future__ import annotations

import csv
import html
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

_STYLE = (
    "body{font-family:Segoe UI,sans-serif;padding:28px 36px;color:#1f2937;background:#fff}"
    "h3{margin:18px 0 8px;font-size:14px;color:#0f766e}"
    "table{border-collapse:collapse;margin-bottom:20px;font-size:12px;max-width:100%}"
    "td,th{border:1px solid #d1d5db;padding:3px 6px;text-align:left;vertical-align:top;white-space:pre-wrap}"
    "tr:first-child td{background:#f3f4f6;font-weight:600}"
    ".note{color:#6b7280;font-size:11px;margin:4px 0 12px}"
)


def _doc(sections: list[str], note: str = "") -> str:
    body = (f"<p class='note'>{html.escape(note)}</p>" if note else "") + "".join(sections)
    return f"<!doctype html><html><head><meta charset='utf-8'><style>{_STYLE}</style></head><body>{body}</body></html>"


def csv_html(path: Path, delimiter: str | None = None) -> str:
    raw = path.read_bytes()[:4_000_000]
    text = ""
    for encoding in ("utf-8-sig", "utf-8", "cp1258", "latin-1"):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if not text and raw:
        raise ValueError("Không giải mã được tệp CSV.")
    if not delimiter:
        sample = text[:8192]
        try:
            delimiter = csv.Sniffer().sniff(sample, delimiters=",;	|").delimiter
        except csv.Error:
            counts = {sep: sample.count(sep) for sep in (",", ";", "	", "|")}
            delimiter = max(counts, key=counts.get) if any(counts.values()) else ","
    rows: list[str] = []
    for index, row in enumerate(csv.reader(text.splitlines(), delimiter=delimiter)):
        if index >= 2000:
            rows.append("<tr><td colspan='8'>(đã cắt bớt)</td></tr>")
            break
        cells = [f"<td>{html.escape(str(value))}</td>" for value in row[:80]]
        if cells:
            rows.append("<tr>" + "".join(cells) + "</tr>")
    return _doc([f"<table>{''.join(rows)}</table>"], "Bảng CSV")


def _xlsx_xml(path: Path) -> list[str]:
    ns = {"a": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for item in root.findall(".//a:si", ns):
                shared.append("".join(node.text or "" for node in item.findall(".//a:t", ns)))
        sheet_names = sorted(
            name for name in archive.namelist()
            if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        sections: list[str] = []
        for sheet_name in sheet_names:
            root = ET.fromstring(archive.read(sheet_name))
            rows: list[str] = []
            for row in root.findall(".//a:row", ns):
                cells: dict[int, str] = {}
                for cell in row.findall("a:c", ns):
                    ref = str(cell.get("r") or "")
                    letters = "".join(ch for ch in ref if ch.isalpha())
                    col = 0
                    for ch in letters:
                        col = col * 26 + (ord(ch.upper()) - 64)
                    col = max(0, col - 1)
                    kind = str(cell.get("t") or "")
                    value = cell.find("a:v", ns)
                    text = value.text if value is not None and value.text else ""
                    if kind == "s" and text.isdigit() and int(text) < len(shared):
                        text = shared[int(text)]
                    elif kind == "inlineStr":
                        node = cell.find("a:is", ns)
                        text = "".join(t.text or "" for t in node.findall(".//a:t", ns)) if node is not None else ""
                    elif kind == "b":
                        text = "TRUE" if text == "1" else "FALSE"
                    elif not text:
                        formula = cell.find("a:f", ns)
                        text = formula.text if formula is not None and formula.text else ""
                    cells[col] = text
                if cells:
                    last = min(max(cells), 79)
                    rows.append("<tr>" + "".join(
                        f"<td>{html.escape(cells.get(i, ''))}</td>" for i in range(last + 1)
                    ) + "</tr>")
            sections.append(f"<h3>{html.escape(sheet_name.split('/')[-1])}</h3><table>{''.join(rows)}</table>")
    return sections


def xlsx_html(path: Path) -> str:
    sections: list[str] = []
    try:
        import openpyxl  # type: ignore
    except Exception:  # noqa: BLE001
        openpyxl = None
    if openpyxl is not None:
        try:
            workbook = openpyxl.load_workbook(path, read_only=True, data_only=True)
            for sheet in workbook.worksheets:
                rows: list[str] = []
                for index, row in enumerate(sheet.iter_rows(values_only=True)):
                    if index >= 1500:
                        rows.append("<tr><td colspan='8'>(đã cắt bớt)</td></tr>")
                        break
                    values = list(row)[:80]
                    while values and values[-1] in (None, ""):
                        values.pop()
                    if not values:
                        continue
                    cells = []
                    for value in values:
                        if value is None:
                            text = ""
                        elif hasattr(value, "isoformat"):
                            text = value.isoformat()
                        else:
                            text = str(value)
                        cells.append(f"<td>{html.escape(text)}</td>")
                    rows.append("<tr>" + "".join(cells) + "</tr>")
                sections.append(f"<h3>{html.escape(sheet.title)}</h3><table>{''.join(rows)}</table>")
            workbook.close()
        except Exception:  # noqa: BLE001 - fallback XML
            sections = []
    if not sections:
        try:
            sections = _xlsx_xml(path)
        except (OSError, KeyError, zipfile.BadZipFile, ET.ParseError) as exc:
            raise ValueError(f"Không đọc được XLSX: {exc}") from None
    if not sections:
        raise ValueError("Không đọc được nội dung XLSX.")
    return _doc(sections, "Bảng tính Excel")


def ods_html(path: Path) -> str:
    table_ns = "urn:oasis:names:tc:opendocument:xmlns:table:1.0"
    text_ns = "urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    ns = {"table": table_ns, "text": text_ns}
    try:
        with zipfile.ZipFile(path) as archive:
            root = ET.fromstring(archive.read("content.xml"))
    except (OSError, KeyError, zipfile.BadZipFile, ET.ParseError) as exc:
        raise ValueError(f"Không đọc được ODS: {exc}") from None
    sections: list[str] = []
    for sheet in root.findall(".//table:table", ns):
        title = sheet.get(f"{{{table_ns}}}name") or "Sheet"
        rows: list[str] = []
        for row in sheet.findall("table:table-row", ns)[:1500]:
            cells = []
            for cell in row.findall("table:table-cell", ns)[:80]:
                text = "".join(node.itertext() for node in cell.findall(".//text:p", ns))
                cells.append(f"<td>{html.escape(text)}</td>")
            if cells:
                rows.append("<tr>" + "".join(cells) + "</tr>")
        sections.append(f"<h3>{html.escape(title)}</h3><table>{''.join(rows)}</table>")
    if not sections:
        raise ValueError("Không đọc được nội dung ODS.")
    return _doc(sections, "Bảng tính OpenDocument")

def xls_html(path: Path) -> str:
    """Đọc .xls cũ bằng xlrd (nếu đã cài)."""
    try:
        import xlrd  # type: ignore
    except Exception:  # noqa: BLE001
        raise ValueError("Chưa cài xlrd để xem .xls; hãy lưu sang .xlsx hoặc .csv.") from None
    try:
        book = xlrd.open_workbook(str(path), on_demand=True)
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"Không đọc được XLS: {exc}") from None
    sections: list[str] = []
    for sheet in book.sheets():
        rows: list[str] = []
        for index in range(min(sheet.nrows, 1500)):
            values = []
            for col in range(min(sheet.ncols, 80)):
                cell = sheet.cell(index, col)
                value = cell.value
                if cell.ctype == xlrd.XL_CELL_DATE:
                    try:
                        value = xlrd.xldate_as_datetime(value, book.datemode).isoformat()
                    except Exception:  # noqa: BLE001
                        value = str(value)
                values.append(f"<td>{html.escape(str(value))}</td>")
            if values:
                rows.append("<tr>" + "".join(values) + "</tr>")
        sections.append(f"<h3>{html.escape(sheet.name)}</h3><table>{''.join(rows)}</table>")
    try:
        book.release_resources()
    except Exception:  # noqa: BLE001
        pass
    if not sections:
        raise ValueError("Không đọc được nội dung XLS.")
    return _doc(sections, "Bảng tính Excel (.xls)")
