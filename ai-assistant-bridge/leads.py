"""Lead generation (Phần 18): hồ sơ ICP, danh sách lead công khai, chấm điểm,
nháp outreach và nhắc theo dõi. Không có chức năng tự gửi tin nhắn/email.
"""
from __future__ import annotations

import csv
import io
import json
import re
import unicodedata
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import posts

DbError = posts.DbError

PROFILE_FIELDS = ("industry", "company_size", "location", "problems", "signals", "exclusions", "offer", "tone")
STATUSES = ("new", "qualified", "contacted", "replied", "won", "lost", "unsubscribed")
STATUS_LABEL = {
    "new": "Mới",
    "qualified": "Đủ ICP",
    "contacted": "Đã liên hệ",
    "replied": "Đã phản hồi",
    "won": "Chốt",
    "lost": "Không phù hợp",
    "unsubscribed": "Từ chối nhận",
}
LEAD_FIELDS = (
    "name", "company", "website", "source_url", "source_name", "public_contact",
    "city", "industry", "signals", "score", "score_reason", "status",
    "outreach", "follow_up_at", "notes",
)

LABELS = {
    "name": {"ten", "ten lead", "ten khach hang", "name", "lead"},
    "company": {"cong ty", "doanh nghiep", "company", "business"},
    "website": {"website", "trang web", "domain", "web"},
    "source_url": {"nguon", "nguon cong khai", "link nguon", "source", "source url", "source_url"},
    "source_name": {"ten nguon", "source name", "nguon du lieu"},
    "public_contact": {"lien he", "lien he cong khai", "public contact", "email", "dien thoai", "contact"},
    "city": {"khu vuc", "thanh pho", "location", "city", "dia chi"},
    "industry": {"nganh", "linh vuc", "industry", "sector"},
    "signals": {"tin hieu", "signals", "dau hieu", "nhu cau"},
    "score": {"diem", "diem icp", "score", "lead score"},
    "score_reason": {"ly do diem", "ly do", "score reason", "reason"},
    "outreach": {"outreach", "nhap outreach", "tin nhan", "draft", "noi dung outreach"},
    "follow_up_at": {"theo doi", "nhac theo doi", "follow up", "follow_up", "ngay theo doi"},
    "notes": {"ghi chu", "notes", "note"},
}
LABEL_OF = {name: key for key, names in LABELS.items() for name in names}


def _norm(value: str) -> str:
    value = unicodedata.normalize("NFD", str(value or "")).lower().replace("đ", "d")
    return re.sub(r"[̀-ͯ]", "", value)


def _split_label(line: str) -> tuple[str, str] | None:
    text = line.strip()
    text = re.sub(r"^(?:[-•>]\s+|\*\s+)", "", text)
    text = re.sub(r"^(?:\*\*|__)\s*", "", text)
    index = text.find(":")
    if index < 1 or index > 90:
        return None
    key = LABEL_OF.get(_norm(re.sub(r"\([^)]*\)", "", text[:index]).strip(" *_`\t")))
    if not key:
        return None
    return key, re.sub(r"^[\s*_]+", "", text[index + 1:]).strip()


def _plain(text: str) -> str:
    return re.sub(r"\n{3,}", "\n\n", str(text or "").strip())


def _score(value: Any) -> int:
    match = re.search(r"\d{1,3}", str(value or ""))
    return max(0, min(100, int(match.group()))) if match else 0


def parse_leads(text: str) -> tuple[list[dict[str, Any]], list[str]]:
    """Đọc danh sách lead dạng “### Lead N” + các nhãn tiếng Việt/Anh."""
    lines = str(text or "").replace("\r\n", "\n").split("\n")
    heads = [i for i, line in enumerate(lines) if re.match(r"^\s*#{1,6}\s*(?:lead|khách hàng|khach hang)\b", line, re.I)]
    blocks: list[tuple[str, list[str]]] = []
    if heads:
        for index, start in enumerate(heads):
            end = heads[index + 1] if index + 1 < len(heads) else len(lines)
            blocks.append((lines[start], lines[start + 1:end]))
    else:
        blocks = [("", lines)]
    out: list[dict[str, Any]] = []
    warnings: list[str] = []
    for seq, (head, body) in enumerate(blocks, start=1):
        fields: dict[str, list[str]] = {key: [] for key in LABELS}
        current: str | None = None
        for line in body:
            label = _split_label(line)
            if label:
                current = label[0]
                if label[1]:
                    fields[current].append(label[1])
                continue
            if current:
                fields[current].append(line.rstrip())
        name = _plain(" ".join(fields["name"])) or re.sub(r"^.*?(?:lead|khách hàng|khach hang)\s*\d*\s*[—–:.-]*\s*", "", head, flags=re.I).strip()
        if not name:
            warnings.append(f"Lead {seq}: thiếu tên nên bỏ qua.")
            continue
        source_url = " ".join(fields["source_url"]).strip().split()[0] if fields["source_url"] else ""
        source_name = _plain(" ".join(fields["source_name"]))
        if not source_url and not source_name:
            warnings.append(f"Lead “{name}”: thiếu nguồn công khai nên bỏ qua.")
            continue
        if source_url and not re.match(r"^https?://", source_url, re.I):
            source_url = "https://" + source_url.lstrip("/")
        follow, note = (None, "")
        follow_text = " ".join(fields["follow_up_at"]).strip()
        if follow_text:
            follow, note = posts.parse_when(follow_text)
        score = _score(" ".join(fields["score"]))
        if score == 0:
            warnings.append(f"Lead “{name}”: chưa có điểm ICP.")
        if not _plain(" ".join(fields["score_reason"])):
            warnings.append(f"Lead “{name}”: thiếu lý do điểm.")
        out.append({
            "seq": seq,
            "name": name[:300],
            "company": _plain(" ".join(fields["company"]))[:300],
            "website": _plain(" ".join(fields["website"]))[:500],
            "source_url": source_url[:1000],
            "source_name": source_name[:300],
            "public_contact": _plain(" ".join(fields["public_contact"]))[:500],
            "city": _plain(" ".join(fields["city"]))[:200],
            "industry": _plain(" ".join(fields["industry"]))[:200],
            "signals": _plain("\n".join(fields["signals"]))[:3000],
            "score": score,
            "score_reason": _plain(" ".join(fields["score_reason"]))[:2000],
            "status": "new",
            "outreach": _plain("\n".join(fields["outreach"]))[:8000],
            "follow_up_at": follow,
            "notes": _plain("\n".join(fields["notes"]))[:4000],
        })
        if note:
            warnings.append(f"Lead “{name}”: {note}.")
    if not out and not warnings:
        warnings.append("Không tìm thấy lead theo mẫu “### Lead 1” và các nhãn Tên/Website/Nguồn/Điểm ICP.")
    return out, warnings


def public(lead: dict[str, Any]) -> dict[str, Any]:
    return posts.public(lead)


def domain_of(value: str) -> str:
    text = str(value or "").strip().lower()
    if not text:
        return ""
    if "://" not in text and "@" in text:
        return text.rsplit("@", 1)[-1]
    if "://" not in text:
        text = "https://" + text
    try:
        host = urlparse(text).hostname or ""
    except ValueError:
        host = ""
    return host.lower().removeprefix("www.")


def dedupe_key(lead: dict[str, Any]) -> str:
    domain = domain_of(str(lead.get("website") or "")) or domain_of(str(lead.get("public_contact") or ""))
    if domain:
        return "domain:" + domain
    base = _norm(str(lead.get("name") or "")) + "|" + _norm(str(lead.get("city") or ""))
    return "name:" + base


def get_profile() -> dict[str, Any]:
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, industry, company_size, location, problems, signals, exclusions, offer, tone, updated_at FROM vvc_lead_profile WHERE id = 1")
            row = cur.fetchone()
        if not row:
            return {key: "" for key in PROFILE_FIELDS}
        return {key: (row.get(key) or "") for key in PROFILE_FIELDS}
    except Exception as exc:  # noqa: BLE001
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()


def save_profile(fields: dict[str, Any]) -> dict[str, Any]:
    values = {key: str(fields.get(key) or "").strip()[:4000] for key in PROFILE_FIELDS}
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE vvc_lead_profile SET industry=%s, company_size=%s, location=%s, problems=%s, "
                "signals=%s, exclusions=%s, offer=%s, tone=%s, updated_at=CURRENT_TIMESTAMP WHERE id=1",
                tuple(values[key] for key in PROFILE_FIELDS),
            )
            cur.execute("SELECT id FROM vvc_lead_profile WHERE id = 1")
            if not cur.fetchone():
                cur.execute(
                    "INSERT INTO vvc_lead_profile (id, industry, company_size, location, problems, signals, exclusions, offer, tone) "
                    "VALUES (1,%s,%s,%s,%s,%s,%s,%s,%s)",
                    tuple(values[key] for key in PROFILE_FIELDS),
                )
        conn.commit()
    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()
    return get_profile()


def profile_prompt(profile: dict[str, Any] | None) -> str:
    profile = profile or {}
    labels = {
        "industry": "Ngành", "company_size": "Quy mô", "location": "Khu vực",
        "problems": "Vấn đề cần giải", "signals": "Tín hiệu mua", "exclusions": "Loại trừ",
        "offer": "Ưu đãi/giá trị", "tone": "Giọng outreach",
    }
    rows = [(key, str(profile.get(key) or "").strip()) for key in PROFILE_FIELDS]
    if not any(value for _, value in rows):
        return ""
    lines = ["HỒ SƠ ICP (khách hàng tiềm năng):"]
    for key, value in rows:
        if value:
            lines.append(f"- {labels[key]}: {value}")
    lines.append(
        "Chỉ dùng nguồn công khai; không lấy dữ liệu riêng tư, không scrape sau đăng nhập, không vượt CAPTCHA. "
        "Mỗi lead phải có nguồn và lý do điểm 0–100. Chỉ soạn nháp outreach; không tự gửi."
    )
    return "\n".join(lines)


def _insert(cur: Any, lead: dict[str, Any], source_name: str) -> int:
    cur.execute(
        "INSERT INTO vvc_leads (name, company, website, domain, source_url, source_name, public_contact, city, "
        "industry, signals, score, score_reason, status, outreach, follow_up_at, notes, dedupe_key) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        (
            lead["name"], lead.get("company"), lead.get("website"), domain_of(str(lead.get("website") or "")),
            lead.get("source_url"), lead.get("source_name") or source_name, lead.get("public_contact"),
            lead.get("city"), lead.get("industry"), lead.get("signals"), int(lead.get("score") or 0),
            lead.get("score_reason"), "new", lead.get("outreach"), posts._db_dt(lead.get("follow_up_at")),
            lead.get("notes"), dedupe_key(lead),
        ),
    )
    return int(cur.lastrowid or 0)


def save_leads(leads: list[dict[str, Any]], source_name: str = "chat") -> dict[str, Any]:
    conn = posts._connect()
    results: list[dict[str, Any]] = []
    try:
        with conn.cursor() as cur:
            for lead in leads:
                key = dedupe_key(lead)
                cur.execute("SELECT id, name, status FROM vvc_leads WHERE dedupe_key = %s", (key,))
                old = cur.fetchone()
                if old:
                    results.append({"name": lead["name"], "id": old["id"], "action": "duplicate", "reason": "đã có trong danh sách"})
                else:
                    new_id = _insert(cur, lead, source_name)
                    results.append({"name": lead["name"], "id": new_id, "action": "created"})
            cur.execute("INSERT INTO vvc_lead_batches (source_name, count) VALUES (%s, %s)", (source_name, len(leads)))
            batch_id = cur.lastrowid
        conn.commit()
    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()
    created = sum(1 for item in results if item["action"] == "created")
    return {
        "batch_id": batch_id,
        "created": created,
        "duplicates": len(results) - created,
        "results": results,
    }


def list_leads(status: str | None = None, search: str = "", limit: int = 300) -> list[dict[str, Any]]:
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            where: list[str] = []
            args: list[Any] = []
            if status and status != "all":
                where.append("status = %s")
                args.append(status)
            if search.strip():
                where.append("(name LIKE %s OR company LIKE %s OR website LIKE %s OR signals LIKE %s)")
                needle = "%" + search.strip() + "%"
                args += [needle, needle, needle, needle]
            sql = "SELECT * FROM vvc_leads" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY score DESC, updated_at DESC LIMIT %s"
            args.append(max(1, min(int(limit or 300), 1000)))
            cur.execute(sql, tuple(args))
            return [posts._jsonable(row) for row in cur.fetchall()]
    except Exception as exc:  # noqa: BLE001
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()


def find_lead(lead_id: int | None = None, website: str = "", name: str = "") -> dict[str, Any] | None:
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            if lead_id:
                cur.execute("SELECT * FROM vvc_leads WHERE id = %s", (int(lead_id),))
            elif website.strip():
                domain = domain_of(website)
                if domain:
                    cur.execute("SELECT * FROM vvc_leads WHERE domain = %s ORDER BY id LIMIT 1", (domain,))
                else:
                    cur.execute("SELECT * FROM vvc_leads WHERE website LIKE %s ORDER BY id LIMIT 1", ("%" + website.strip() + "%",))
            elif name.strip():
                cur.execute("SELECT * FROM vvc_leads WHERE name LIKE %s ORDER BY id LIMIT 1", ("%" + name.strip() + "%",))
            else:
                return None
            row = cur.fetchone()
            return posts._jsonable(row) if row else None
    except Exception as exc:  # noqa: BLE001
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()


def get_lead(lead_id: int) -> dict[str, Any] | None:
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM vvc_leads WHERE id = %s", (int(lead_id),))
            row = cur.fetchone()
            return posts._jsonable(row) if row else None
    except Exception as exc:  # noqa: BLE001
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()


def update_lead(lead_id: int, fields: dict[str, Any]) -> dict[str, Any]:
    editable = (
        "name", "company", "website", "source_url", "source_name", "public_contact", "city",
        "industry", "signals", "score", "score_reason", "status", "outreach", "follow_up_at", "notes",
    )
    sets: list[str] = []
    args: list[Any] = []
    for key in editable:
        if key not in fields:
            continue
        value = fields[key]
        if key == "name":
            value = str(value or "").strip()
            if not value:
                raise DbError("Tên lead không được để trống.")
        elif key == "score":
            value = _score(value)
        elif key == "follow_up_at":
            value = posts._db_dt(posts._input_dt(value))
        elif key == "status":
            value = str(value or "").strip()
            if value not in STATUSES:
                raise DbError("Trạng thái lead không hợp lệ.")
        else:
            value = str(value or "").strip() or None
        sets.append(f"{key}=%s")
        args.append(value)
    if "website" in fields:
        sets.append("domain=%s")
        args.append(domain_of(str(fields.get("website") or "")))
    if not sets:
        return get_lead(lead_id) or {}
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            cur.execute("UPDATE vvc_leads SET " + ", ".join(sets) + " WHERE id=%s", (*args, int(lead_id)))
        conn.commit()
    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()
    return get_lead(lead_id) or {}


def set_status(lead_id: int, status: str) -> dict[str, Any]:
    if status not in STATUSES:
        raise DbError("Trạng thái lead không hợp lệ.")
    return update_lead(lead_id, {"status": status})


def delete_lead(lead_id: int) -> dict[str, Any]:
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM vvc_leads WHERE id = %s", (int(lead_id),))
        conn.commit()
    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()
    return {"ok": True, "deleted": int(lead_id)}


def stats() -> dict[str, Any]:
    conn = posts._connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT status, COUNT(*) AS n FROM vvc_leads GROUP BY status")
            counts = {key: 0 for key in STATUSES}
            for row in cur.fetchall():
                counts[str(row["status"])] = int(row["n"])
            counts["all"] = sum(counts.values())
            cur.execute("SELECT COUNT(*) AS n FROM vvc_leads WHERE follow_up_at IS NOT NULL AND follow_up_at <= %s", (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),))
            due = int(cur.fetchone()["n"])
        return {"counts": counts, "follow_up_due": due}
    except Exception as exc:  # noqa: BLE001
        raise DbError(posts._explain(exc)) from None
    finally:
        conn.close()


def export_csv(leads: list[dict[str, Any]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["id", "name", "company", "website", "source_url", "public_contact", "city", "industry",
                     "score", "score_reason", "status", "outreach", "follow_up_at", "signals", "notes"])
    for lead in leads:
        writer.writerow([lead.get(key, "") or "" for key in
                         ("id", "name", "company", "website", "source_url", "public_contact", "city", "industry",
                          "score", "score_reason", "status", "outreach", "follow_up_at", "signals", "notes")])
    return out.getvalue()