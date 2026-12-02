import { useEffect, useRef, useState } from "react";
import "./leads.css";
import logoUrl from "./assets/logo.png";

interface Lead {
  id: number;
  name: string;
  company?: string | null;
  website?: string | null;
  domain?: string | null;
  source_url?: string | null;
  source_name?: string | null;
  public_contact?: string | null;
  city?: string | null;
  industry?: string | null;
  signals?: string | null;
  score?: number | null;
  score_reason?: string | null;
  status: string;
  outreach?: string | null;
  follow_up_at?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

interface LeadProfile {
  industry: string;
  company_size: string;
  location: string;
  problems: string;
  signals: string;
  exclusions: string;
  offer: string;
  tone: string;
}

interface LeadForm {
  name: string;
  company: string;
  website: string;
  source_url: string;
  source_name: string;
  public_contact: string;
  city: string;
  industry: string;
  signals: string;
  score: number;
  score_reason: string;
  status: string;
  outreach: string;
  follow_up_at: string;
  notes: string;
}

const EMPTY_PROFILE: LeadProfile = {
  industry: "", company_size: "", location: "", problems: "",
  signals: "", exclusions: "", offer: "", tone: "",
};

const STATUS_LABEL: Record<string, string> = {
  new: "Mới",
  qualified: "Đủ ICP",
  contacted: "Đã liên hệ",
  replied: "Đã phản hồi",
  won: "Chốt",
  lost: "Không phù hợp",
  unsubscribed: "Từ chối nhận",
};

const STATUS_OPTIONS = Object.entries(STATUS_LABEL);

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { ...options, headers: { ...headers, ...(options.headers as Record<string, string> | undefined) } });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data && (data.message || data.detail) ? data.message || data.detail : `Lỗi ${res.status}`);
  return data as T;
}

function toForm(lead: Lead): LeadForm {
  return {
    name: lead.name || "",
    company: lead.company || "",
    website: lead.website || "",
    source_url: lead.source_url || "",
    source_name: lead.source_name || "",
    public_contact: lead.public_contact || "",
    city: lead.city || "",
    industry: lead.industry || "",
    signals: lead.signals || "",
    score: Number(lead.score || 0),
    score_reason: lead.score_reason || "",
    status: lead.status || "new",
    outreach: lead.outreach || "",
    follow_up_at: (lead.follow_up_at || "").replace(" ", "T").slice(0, 16),
    notes: lead.notes || "",
  };
}

function isDue(value?: string | null): boolean {
  if (!value) return false;
  const date = new Date(value.replace(" ", "T"));
  return Number.isFinite(date.getTime()) && date.getTime() <= Date.now();
}

function sourceLabel(lead: Lead): string {
  try {
    if (lead.source_url) return new URL(lead.source_url).hostname.replace(/^www\./, "");
  } catch {
    // giữ nguyên
  }
  return lead.source_name || lead.source_url || "Chưa rõ nguồn";
}

export default function LeadsApp() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [due, setDue] = useState(0);
  const [profile, setProfile] = useState<LeadProfile>(EMPTY_PROFILE);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Lead | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | null>(null);
  const [form, setForm] = useState<LeadForm | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileForm, setProfileForm] = useState<LeadProfile>(EMPTY_PROFILE);
  const [profileBusy, setProfileBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const copyRef = useRef<string>("");

  useEffect(() => {
    document.title = "Khách hàng tiềm năng — Trợ Lý Vvc";
    document.documentElement.classList.add("leads-mode");
    document.body.classList.add("leads-mode");
    void refresh();
    const onFocus = () => void refresh(true);
    const live = window.setInterval(() => void refresh(true), 15000);
    window.addEventListener("focus", onFocus);
    return () => {
      document.documentElement.classList.remove("leads-mode");
      document.body.classList.remove("leads-mode");
      window.removeEventListener("focus", onFocus);
      window.clearInterval(live);
    };
  }, []);

  async function refresh(silent = false) {
    try {
      if (!silent) setLoading(true);
      const [status, list, profileData] = await Promise.all([
        api<{ counts: Record<string, number>; follow_up_due: number }>("/leads/status"),
        api<{ leads: Lead[] }>("/leads?limit=1000"),
        api<{ profile: LeadProfile }>("/leads/profile").catch(() => ({ profile: EMPTY_PROFILE })),
      ]);
      setCounts(status.counts || {});
      setDue(Number(status.follow_up_due || 0));
      setLeads(list.leads || []);
      setProfile({ ...EMPTY_PROFILE, ...(profileData.profile || {}) });
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  const openLead = async (lead: Lead, nextMode: "view" | "edit") => {
    try {
      setError("");
      const data = await api<{ lead: Lead }>(`/leads/${lead.id}`);
      setSelected(data.lead);
      setMode(nextMode);
      if (nextMode === "edit") setForm(toForm(data.lead));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const closeModal = () => {
    setMode(null);
    setSelected(null);
    setForm(null);
  };

  const saveLead = async () => {
    if (!selected || !form || busy) return;
    if (!form.source_url.trim() && !form.source_name.trim()) {
      setError("Mỗi lead cần có nguồn công khai (URL hoặc tên nguồn).");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await api<{ lead: Lead }>(`/leads/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ...form, score: Number(form.score) }),
      });
      setSelected(data.lead);
      setMode("view");
      setMessage("Đã lưu lead.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (status: string) => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const data = await api<{ lead: Lead }>(`/leads/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setSelected(data.lead);
      setMessage(`Trạng thái: ${STATUS_LABEL[status] || status}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeLead = async (lead: Lead) => {
    if (!window.confirm(`Xóa lead “${lead.name}”? Thao tác này không gửi gì lên mạng.`)) return;
    try {
      await api(`/leads/${lead.id}`, { method: "DELETE" });
      setMessage("Đã xóa lead.");
      closeModal();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyOutreach = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      copyRef.current = text;
      setMessage("Đã sao chép nháp outreach.");
    } catch {
      setError("Không sao chép được. Hãy bôi đen và sao chép thủ công.");
    }
  };

  const openProfile = () => {
    setProfileForm({ ...profile });
    setProfileOpen(true);
  };

  const saveProfile = async () => {
    if (profileBusy) return;
    setProfileBusy(true);
    setError("");
    try {
      const data = await api<{ profile: LeadProfile }>("/leads/profile", {
        method: "PUT",
        body: JSON.stringify(profileForm),
      });
      setProfile({ ...EMPTY_PROFILE, ...(data.profile || {}) });
      setProfileOpen(false);
      setMessage("Đã lưu hồ sơ ICP.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProfileBusy(false);
    }
  };

  const importLeads = async () => {
    if (importBusy || !importText.trim()) return;
    setImportBusy(true);
    setError("");
    try {
      const data = await api<{ count: number; created?: number; duplicates?: number; warnings?: string[] }>("/leads/import", {
        method: "POST",
        body: JSON.stringify({ text: importText, source_name: "manual" }),
      });
      setImportOpen(false);
      setImportText("");
      setMessage(`Đã nhập ${data.created || 0} lead mới; bỏ qua ${data.duplicates || 0} lead trùng.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportBusy(false);
    }
  };

  const exportCsv = () => {
    const link = document.createElement("a");
    link.href = "/leads/export.csv";
    link.download = "vvc-leads.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const filtered = leads.filter((lead) => {
    if (filter !== "all" && lead.status !== filter) return false;
    if (!search.trim()) return true;
    const needle = search.trim().toLowerCase();
    return `${lead.name} ${lead.company || ""} ${lead.website || ""} ${lead.city || ""} ${lead.industry || ""} ${lead.signals || ""}`
      .toLowerCase()
      .includes(needle);
  });

  return (
    <div className="leads-app">
      <div className="leads-wrap">
        <header className="leads-head">
          <div className="leads-brand">
            <span className="logo">
              <img src={logoUrl} alt="" draggable={false} />
            </span>
            <div>
              <h1>Khách hàng tiềm năng</h1>
              <small>Chỉ nguồn công khai · chỉ nháp outreach · không tự gửi</small>
            </div>
          </div>
          <div className="leads-actions">
            <button type="button" className="btn" onClick={openProfile}>Hồ sơ ICP</button>
            <button type="button" className="btn" onClick={() => setImportOpen(true)}>Nhập lead</button>
            <button type="button" className="btn" onClick={exportCsv}>Xuất CSV</button>
            <button type="button" className="btn" onClick={() => void refresh()}>Làm mới</button>
          </div>
        </header>

        <div className="leads-stats">
          {[{ key: "all", label: "Tất cả" }, ...STATUS_OPTIONS.map(([key, label]) => ({ key, label }))].map((item) => (
            <button
              key={item.key}
              type="button"
              className={`stat-chip ${filter === item.key ? "active" : ""}`}
              onClick={() => setFilter(item.key)}
            >
              <strong>{counts[item.key] ?? 0}</strong>
              <span>{item.label}</span>
            </button>
          ))}
          <span className={`leads-due ${due ? "has" : ""}`}>{due} lead đến hạn theo dõi</span>
        </div>

        <div className="leads-toolbar">
          <input
            className="search"
            type="search"
            placeholder="Tìm theo tên, công ty, website, khu vực, tín hiệu…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="count">{filtered.length} lead</span>
        </div>

        {error && <div className="leads-banner error">{error}</div>}
        {message && <div className="leads-banner ok">{message}</div>}

        <div className="leads-list">
          {loading && <div className="leads-empty">Đang tải danh sách lead…</div>}
          {!loading && !filtered.length && (
            <div className="leads-empty">
              <strong>Chưa có lead</strong>
              <p>Dùng skill /lead-gen trong chat hoặc nút Nhập lead để bắt đầu.</p>
            </div>
          )}
          {filtered.map((lead) => (
            <article className="lead-card" key={lead.id}>
              <div className={`lead-score ${lead.score && lead.score >= 70 ? "high" : lead.score && lead.score >= 40 ? "mid" : "low"}`}>
                <strong>{lead.score ?? 0}</strong>
                <small>điểm</small>
              </div>
              <div className="lead-main">
                <div className="lead-title-row">
                  <h2>{lead.name}</h2>
                  <span className={`badge lead-status-${lead.status}`}>{STATUS_LABEL[lead.status] || lead.status}</span>
                </div>
                <p className="lead-company">
                  {[lead.company, lead.city, lead.industry].filter(Boolean).join(" · ") || "Chưa có thông tin công ty"}
                </p>
                <p className="lead-signals">{lead.signals || lead.score_reason || "Chưa có tín hiệu"}</p>
                <div className="lead-meta">
                  <span title={lead.source_url || lead.source_name || ""}>Nguồn: {sourceLabel(lead)}</span>
                  {lead.follow_up_at && (
                    <span className={isDue(lead.follow_up_at) ? "due" : ""}>Theo dõi: {lead.follow_up_at}</span>
                  )}
                  {lead.website && <span>{lead.website}</span>}
                </div>
                <div className="lead-actions">
                  <button type="button" onClick={() => void openLead(lead, "view")}>Xem</button>
                  <button type="button" onClick={() => void openLead(lead, "edit")}>Sửa</button>
                  <button type="button" className="danger" onClick={() => void removeLead(lead)}>Xóa</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      {selected && mode && (
        <div className="leads-backdrop" onMouseDown={closeModal}>
          <section className="leads-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>{mode === "edit" ? `Sửa lead #${selected.id}` : selected.name}</h2>
                <small>{STATUS_LABEL[selected.status] || selected.status} · {selected.score ?? 0} điểm ICP</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={closeModal}>×</button>
            </header>

            {mode === "view" && (
              <div className="modal-body">
                <div className="lead-detail-grid">
                  <div><span>Công ty</span><strong>{selected.company || "—"}</strong></div>
                  <div><span>Khu vực</span><strong>{selected.city || "—"}</strong></div>
                  <div><span>Ngành</span><strong>{selected.industry || "—"}</strong></div>
                  <div><span>Liên hệ công khai</span><strong>{selected.public_contact || "—"}</strong></div>
                  <div><span>Website</span><strong>{selected.website || "—"}</strong></div>
                  <div><span>Theo dõi</span><strong className={isDue(selected.follow_up_at) ? "due" : ""}>{selected.follow_up_at || "—"}</strong></div>
                </div>
                <div className="lead-source">
                  Nguồn công khai:{" "}
                  {selected.source_url ? (
                    <a href={selected.source_url} target="_blank" rel="noreferrer">{selected.source_url}</a>
                  ) : (selected.source_name || "—")}
                </div>
                {selected.signals && <div className="lead-block"><h3>Tín hiệu</h3><p>{selected.signals}</p></div>}
                {selected.score_reason && <div className="lead-block"><h3>Lý do điểm</h3><p>{selected.score_reason}</p></div>}
                <div className="lead-block">
                  <h3>Nháp outreach (chưa gửi)</h3>
                  {selected.outreach ? (
                    <>
                      <pre className="lead-outreach">{selected.outreach}</pre>
                      <button type="button" className="btn" onClick={() => void copyOutreach(selected.outreach || "")}>Sao chép nháp</button>
                    </>
                  ) : <p className="muted-text">Chưa có nháp outreach.</p>}
                </div>
                {selected.notes && <div className="lead-block"><h3>Ghi chú</h3><p>{selected.notes}</p></div>}
                <div className="lead-status-actions">
                  <span>Đánh dấu thủ công:</span>
                  {STATUS_OPTIONS.filter(([key]) => key !== selected.status).map(([key, label]) => (
                    <button type="button" key={key} disabled={busy} onClick={() => void changeStatus(key)}>{label}</button>
                  ))}
                </div>
                <p className="muted-text">App không gửi email/tin nhắn. Bạn tự sao chép nháp và gửi qua kênh phù hợp.</p>
                <div className="modal-actions">
                  <button type="button" className="btn" onClick={() => { setMode("edit"); setForm(toForm(selected)); }}>Sửa</button>
                  <button type="button" className="btn danger" onClick={() => void removeLead(selected)}>Xóa</button>
                </div>
              </div>
            )}

            {mode === "edit" && form && (
              <div className="modal-body">
                <div className="edit-grid">
                  <label><span>Tên lead *</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                  <label><span>Công ty</span><input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></label>
                  <label><span>Website</span><input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} /></label>
                  <label><span>Nguồn công khai (URL)</span><input value={form.source_url} onChange={(e) => setForm({ ...form, source_url: e.target.value })} /></label>
                  <label><span>Tên nguồn</span><input value={form.source_name} onChange={(e) => setForm({ ...form, source_name: e.target.value })} /></label>
                  <label><span>Liên hệ công khai</span><input value={form.public_contact} onChange={(e) => setForm({ ...form, public_contact: e.target.value })} /></label>
                  <label><span>Khu vực</span><input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
                  <label><span>Ngành</span><input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} /></label>
                  <label><span>Điểm ICP (0–100)</span><input type="number" min={0} max={100} value={form.score} onChange={(e) => setForm({ ...form, score: Number(e.target.value) })} /></label>
                  <label><span>Trạng thái</span>
                    <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                      {STATUS_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>
                  <label><span>Theo dõi</span><input type="datetime-local" value={form.follow_up_at} onChange={(e) => setForm({ ...form, follow_up_at: e.target.value })} /></label>
                  <label className="full"><span>Lý do điểm</span><textarea rows={2} value={form.score_reason} onChange={(e) => setForm({ ...form, score_reason: e.target.value })} /></label>
                  <label className="full"><span>Tín hiệu</span><textarea rows={3} value={form.signals} onChange={(e) => setForm({ ...form, signals: e.target.value })} /></label>
                  <label className="full"><span>Nháp outreach (không tự gửi)</span><textarea rows={6} value={form.outreach} onChange={(e) => setForm({ ...form, outreach: e.target.value })} /></label>
                  <label className="full"><span>Ghi chú</span><textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
                </div>
                <div className="modal-actions end">
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void saveLead()}>{busy ? "Đang lưu…" : "Lưu"}</button>
                  <button type="button" className="btn danger" onClick={() => void removeLead(selected)}>Xóa lead</button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {profileOpen && (
        <div className="leads-backdrop" onMouseDown={() => setProfileOpen(false)}>
          <section className="leads-modal leads-profile-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>Hồ sơ ICP</h2>
                <small>Tiêu chí khách hàng tiềm năng được đưa vào ngữ cảnh khi trợ lý tìm lead</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={() => setProfileOpen(false)}>×</button>
            </header>
            <div className="modal-body">
              <div className="edit-grid">
                <label><span>Ngành</span><input value={profileForm.industry} onChange={(e) => setProfileForm({ ...profileForm, industry: e.target.value })} /></label>
                <label><span>Quy mô</span><input value={profileForm.company_size} onChange={(e) => setProfileForm({ ...profileForm, company_size: e.target.value })} /></label>
                <label><span>Khu vực</span><input value={profileForm.location} onChange={(e) => setProfileForm({ ...profileForm, location: e.target.value })} /></label>
                <label><span>Giọng outreach</span><input value={profileForm.tone} onChange={(e) => setProfileForm({ ...profileForm, tone: e.target.value })} /></label>
                <label className="full"><span>Vấn đề cần giải</span><textarea rows={3} value={profileForm.problems} onChange={(e) => setProfileForm({ ...profileForm, problems: e.target.value })} /></label>
                <label className="full"><span>Tín hiệu mua</span><textarea rows={3} value={profileForm.signals} onChange={(e) => setProfileForm({ ...profileForm, signals: e.target.value })} /></label>
                <label className="full"><span>Loại trừ</span><textarea rows={2} value={profileForm.exclusions} onChange={(e) => setProfileForm({ ...profileForm, exclusions: e.target.value })} /></label>
                <label className="full"><span>Ưu đãi / giá trị</span><textarea rows={3} value={profileForm.offer} onChange={(e) => setProfileForm({ ...profileForm, offer: e.target.value })} /></label>
              </div>
              <p className="muted-text">Chỉ dùng nguồn công khai; không lấy dữ liệu riêng tư; không tự gửi outreach.</p>
              <div className="modal-actions end">
                <button type="button" className="btn primary" disabled={profileBusy} onClick={() => void saveProfile()}>{profileBusy ? "Đang lưu…" : "Lưu hồ sơ"}</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {importOpen && (
        <div className="leads-backdrop" onMouseDown={() => setImportOpen(false)}>
          <section className="leads-modal leads-import-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>Nhập danh sách lead</h2>
                <small>Dán văn bản từ trợ lý hoặc tự soạn theo mẫu</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={() => setImportOpen(false)}>×</button>
            </header>
            <div className="modal-body">
              <textarea
                className="import-text"
                rows={14}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={`### Lead 1
**Tên:** Nguyễn Văn A
**Công ty:** Công ty ABC
**Website:** https://abc.vn
**Nguồn:** https://example.com/abc
**Liên hệ công khai:** hello@abc.vn
**Khu vực:** Hà Nội
**Ngành:** Phần mềm
**Tín hiệu:** Đang tuyển sales
**Điểm ICP:** 82
**Lý do điểm:** Đúng ngành, quy mô vừa
**Nháp outreach:** Chào anh A...
**Theo dõi:** 2026-12-10 09:00`}
              />
              <div className="modal-actions end">
                <button type="button" className="btn primary" disabled={importBusy || !importText.trim()} onClick={() => void importLeads()}>
                  {importBusy ? "Đang lưu…" : "Lưu danh sách"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}