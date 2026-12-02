import { useEffect, useRef, useState } from "react";
import logoUrl from "./assets/logo.png";

interface Post {
  id: number;
  batch_id?: number | null;
  skill?: string | null;
  seq?: number | null;
  topic: string;
  tone?: string | null;
  content?: string;
  outline?: string | null;
  research?: string | null;
  hashtags?: string | null;
  sources?: string | null;
  image_prompt?: string | null;
  scheduled_at?: string | null;
  status: string;
  image_status: string;
  image_path?: string | null;
  image_error?: string | null;
  meta_post_id?: string | null;
  meta_error?: string | null;
  created_at?: string;
  updated_at?: string;
  preview?: string;
}

interface MediaItem {
  path: string;
  size: number;
  modified: string;
}

interface Form {
  topic: string;
  tone: string;
  content: string;
  outline: string;
  research: string;
  hashtags: string;
  sources: string;
  image_prompt: string;
  scheduled_at: string;
}

interface Brand {
  name: string;
  audience: string;
  tone: string;
  signature: string;
  cta: string;
  dos: string;
  donts: string;
  hashtags: string;
}

const EMPTY_BRAND: Brand = {
  name: "", audience: "", tone: "", signature: "", cta: "", dos: "", donts: "", hashtags: "",
};

type Mode = "view" | "edit" | null;

const STATUS_LABEL: Record<string, string> = {
  draft: "Chưa duyệt",
  approved: "Đã duyệt",
  scheduled: "Đã gửi Meta",
  published: "Đã đăng",
  failed: "Lỗi gửi",
  rejected: "Từ chối",
};

const IMAGE_LABEL: Record<string, string> = {
  none: "Chưa có ảnh",
  queued: "Đang chờ tạo ảnh",
  generating: "Đang tạo ảnh",
  done: "Đã có ảnh",
  failed: "Tạo ảnh lỗi",
};

const LOCKED = new Set(["scheduled", "published"]);
const FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "Tất cả" },
  { key: "draft", label: "Chưa duyệt" },
  { key: "approved", label: "Đã duyệt" },
  { key: "scheduled", label: "Đã gửi Meta" },
  { key: "published", label: "Đã đăng" },
  { key: "failed", label: "Lỗi gửi" },
  { key: "rejected", label: "Từ chối" },
];

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { ...options, headers: { ...headers, ...(options.headers as Record<string, string> | undefined) } });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message = data && (data.message || data.detail) ? data.message || data.detail : `Lỗi ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

function imageUrl(path: string): string {
  return "/media/" + path.split("/").map(encodeURIComponent).join("/");
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function toForm(post: Post): Form {
  return {
    topic: post.topic || "",
    tone: post.tone || "",
    content: post.content || "",
    outline: post.outline || "",
    research: post.research || "",
    hashtags: post.hashtags || "",
    sources: post.sources || "",
    image_prompt: post.image_prompt || "",
    scheduled_at: (post.scheduled_at || "").replace(" ", "T").slice(0, 16),
  };
}

export default function PostsApp() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [pageName, setPageName] = useState("Fanpage");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Post | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [library, setLibrary] = useState<MediaItem[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [generatingId, setGeneratingId] = useState<number | null>(null);
  const [brand, setBrand] = useState<Brand>(EMPTY_BRAND);
  const [brandOpen, setBrandOpen] = useState(false);
  const [brandForm, setBrandForm] = useState<Brand>(EMPTY_BRAND);
  const [brandBusy, setBrandBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const pollRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    document.title = "Bài viết — Trợ Lý Vvc";
    document.documentElement.classList.add("posts-mode");
    document.body.classList.add("posts-mode");
    void refresh();
    const onFocus = () => void refresh(true);
    const live = window.setInterval(() => void refresh(true), 15000);
    window.addEventListener("focus", onFocus);
    return () => {
      document.documentElement.classList.remove("posts-mode");
      document.body.classList.remove("posts-mode");
      window.removeEventListener("focus", onFocus);
      window.clearInterval(live);
      window.clearTimeout(pollRef.current);
    };
  }, []);

  async function refresh(silent = false) {
    try {
      if (!silent) setLoading(true);
      const [status, list, brandData] = await Promise.all([
        api<{ counts: Record<string, number>; page_name: string }>("/posts/status"),
        api<{ posts: Post[] }>("/posts?limit=300"),
        api<{ brand: Brand }>("/posts/brand").catch(() => ({ brand: EMPTY_BRAND })),
      ]);
      setCounts(status.counts || {});
      setPageName(status.page_name || "Fanpage");
      setPosts(list.posts || []);
      setBrand({ ...EMPTY_BRAND, ...(brandData.brand || {}) });
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  const openPost = async (post: Post, nextMode: Exclude<Mode, null>) => {
    try {
      setError("");
      const data = await api<{ post: Post }>(`/posts/${post.id}`);
      setSelected(data.post);
      setMode(nextMode);
      if (nextMode === "edit") setForm(toForm(data.post));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const closeModal = () => {
    setMode(null);
    setSelected(null);
    setForm(null);
    setLibraryOpen(false);
    window.clearTimeout(pollRef.current);
    setGeneratingId(null);
  };

  const save = async () => {
    if (!selected || !form) return;
    try {
      setError("");
      const data = await api<{ post: Post }>(`/posts/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify(form),
      });
      setSelected(data.post);
      setMode("view");
      setMessage("Đã lưu bài.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async (post: Post) => {
    if (!window.confirm(`Xóa bài "${post.topic}"? Thao tác này không hủy bài đã gửi trên Facebook.`)) return;
    try {
      setError("");
      await api(`/posts/${post.id}`, { method: "DELETE" });
      setMessage("Đã xóa bài.");
      closeModal();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const sendMeta = async (post: Post) => {
    if (!window.confirm("Gửi bài này lên Meta theo giờ hẹn? Meta sẽ tự đăng đúng giờ.")) return;
    try {
      setError("");
      const data = await api<{ ok: boolean; message?: string }>("/meta/send", {
        method: "POST",
        body: JSON.stringify({ post_id: post.id }),
      });
      setMessage(data.message || "Đã gửi lên Meta.");
      await refresh();
      const fresh = await api<{ post: Post }>(`/posts/${post.id}`);
      setSelected(fresh.post);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const pollImage = (postId: number, tries = 0) => {
    window.clearTimeout(pollRef.current);
    pollRef.current = window.setTimeout(async () => {
      try {
        const data = await api<{ post: Post }>(`/posts/${postId}`);
        setSelected((prev) => (prev && prev.id === postId ? data.post : prev));
        setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...data.post } : p)));
        if (data.post.image_status === "done" || data.post.image_status === "failed") {
          setGeneratingId(null);
          if (data.post.image_status === "failed") {
            setError(data.post.image_error || "Tạo ảnh thất bại.");
          } else {
            setMessage("Đã tạo ảnh xong.");
          }
          return;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      if (tries < 90) pollImage(postId, tries + 1);
      else {
        setGeneratingId(null);
        setError("Tạo ảnh lâu quá thời gian chờ. Hãy làm mới để kiểm tra lại.");
      }
    }, 2000);
  };

  const generateImage = async (post: Post) => {
    if (!window.confirm("Tạo ảnh cho bài này? Mỗi ảnh có thể tính phí theo nhà cung cấp.")) return;
    try {
      setError("");
      const data = await api<{ ok: boolean; queued?: number; message?: string }>("/images/generate", {
        method: "POST",
        body: JSON.stringify({ post_ids: [post.id], only_missing: false }),
      });
      if (!data.queued) {
        setMessage(data.message || "Không có ảnh nào được xếp hàng.");
        return;
      }
      setMessage("Đã gửi yêu cầu tạo ảnh. Đang chờ kết quả…");
      setGeneratingId(post.id);
      pollImage(post.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const openLibrary = async () => {
    try {
      setError("");
      const data = await api<{ images: MediaItem[] }>("/library");
      setLibrary(data.images || []);
      setLibraryOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const useImage = async (path: string) => {
    if (!selected) return;
    try {
      setError("");
      const data = await api<{ post: Post }>(`/posts/${selected.id}/image`, {
        method: "POST",
        body: JSON.stringify({ path }),
      });
      setSelected(data.post);
      setLibraryOpen(false);
      setMessage("Đã gán ảnh cho bài.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const uploadImage = async (file: File | undefined) => {
    if (!file || !selected) return;
    try {
      setError("");
      const base64 = await readBase64(file);
      const data = await api<{ path: string }>("/library/upload", {
        method: "POST",
        body: JSON.stringify({ name: file.name, mime: file.type, base64 }),
      });
      await useImage(data.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const approvePost = async (post: Post, status: "approved" | "rejected" | "draft") => {
    if (statusBusy === post.id) return;
    setStatusBusy(post.id);
    setError("");
    try {
      const data = await api<{ post: Post }>(`/posts/${post.id}/status`, {
        method: "POST",
        body: JSON.stringify({ status }),
      });
      setSelected((prev) => (prev && prev.id === post.id ? data.post : prev));
      setMessage(
        status === "approved" ? "Đã duyệt bài. Giờ có thể gửi Meta theo lịch."
          : status === "rejected" ? "Đã từ chối bài."
            : "Đã chuyển bài về nháp.",
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStatusBusy(null);
    }
  };

  const openBrand = () => {
    setBrandForm({ ...brand });
    setBrandOpen(true);
  };

  const saveBrand = async () => {
    if (brandBusy) return;
    setBrandBusy(true);
    setError("");
    try {
      const data = await api<{ brand: Brand }>("/posts/brand", {
        method: "PUT",
        body: JSON.stringify(brandForm),
      });
      setBrand({ ...EMPTY_BRAND, ...(data.brand || {}) });
      setBrandOpen(false);
      setMessage("Đã lưu hồ sơ thương hiệu.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBrandBusy(false);
    }
  };

  const importPosts = async () => {
    if (importBusy || !importText.trim()) return;
    setImportBusy(true);
    setError("");
    try {
      const data = await api<{ count: number; created?: number; updated?: number; skipped?: number; warnings?: string[] }>("/posts/import", {
        method: "POST",
        body: JSON.stringify({ text: importText, skill: "manual", source_name: "manual" }),
      });
      setImportOpen(false);
      setImportText("");
      setMessage(`Đã nhập ${data.count} bài (tạo ${data.created || 0}, cập nhật ${data.updated || 0}).`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportBusy(false);
    }
  };

  const filtered = posts.filter((post) => {
    if (filter !== "all" && post.status !== filter) return false;
    if (search.trim()) {
      const needle = search.trim().toLowerCase();
      return `${post.topic} ${post.preview || ""}`.toLowerCase().includes(needle);
    }
    return true;
  });

  return (
    <div className="posts-app">
      <div className="posts-wrap">
        <header className="posts-head">
          <div className="posts-brand">
            <span className="logo">
              <img src={logoUrl} alt="" draggable={false} />
            </span>
            <div>
              <h1>Bài viết</h1>
              <small>{pageName}</small>
            </div>
          </div>
          <div className="posts-actions">
            <button type="button" className="btn" onClick={openBrand}>Giọng thương hiệu</button>
            <button type="button" className="btn" onClick={() => setImportOpen(true)}>Nhập bài</button>
            <button type="button" className="btn" onClick={() => void refresh()}>
              Làm mới
            </button>
          </div>
        </header>

        <div className="posts-stats">
          {FILTERS.map((item) => (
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
        </div>

        <div className="posts-toolbar">
          <input
            className="search"
            type="search"
            placeholder="Tìm theo chủ đề hoặc nội dung…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="count">{filtered.length} bài</span>
        </div>

        {error && <div className="posts-banner error">{error}</div>}
        {message && <div className="posts-banner ok">{message}</div>}

        <div className="posts-list">
          {loading && <div className="posts-empty">Đang tải bài viết…</div>}
          {!loading && !filtered.length && (
            <div className="posts-empty">
              <strong>Chưa có bài viết</strong>
              <p>Bài do trợ lý soạn và lưu sẽ hiện ở đây.</p>
            </div>
          )}
          {filtered.map((post) => (
            <article className="post-card" key={post.id}>
              <div className="post-thumb">
                {post.image_status === "done" && post.image_path ? (
                  <img src={imageUrl(post.image_path)} alt="" />
                ) : (
                  <span>🖼</span>
                )}
              </div>
              <div className="post-main">
                <div className="post-title-row">
                  <h2>{post.topic}</h2>
                  <span className={`badge status-${post.status}`}>{STATUS_LABEL[post.status] || post.status}</span>
                </div>
                <p className="post-preview">{post.preview || ""}</p>
                <div className="post-meta">
                  <span>{post.scheduled_at || "Chưa chọn giờ đăng"}</span>
                  <span className={`img-state ${post.image_status}`}>{IMAGE_LABEL[post.image_status] || post.image_status}</span>
                  {post.meta_post_id && <span>Meta #{post.meta_post_id}</span>}
                </div>
                <div className="post-actions">
                  <button type="button" onClick={() => void openPost(post, "view")}>Xem</button>
                  <button type="button" onClick={() => void openPost(post, "edit")} disabled={LOCKED.has(post.status)}>Sửa</button>
                  {post.status !== "approved" && post.status !== "scheduled" && post.status !== "published" && (
                    <button type="button" disabled={statusBusy === post.id} onClick={() => void approvePost(post, "approved")}>
                      {statusBusy === post.id ? "Đang duyệt…" : "Duyệt"}
                    </button>
                  )}
                  <button type="button" onClick={() => void generateImage(post)} disabled={!post.image_prompt || LOCKED.has(post.status) || generatingId === post.id}>
                    {generatingId === post.id ? "Đang tạo ảnh…" : "Tạo ảnh"}
                  </button>
                  <button type="button" className="danger" onClick={() => void remove(post)}>Xóa</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      {selected && mode && (
        <div className="posts-backdrop" onMouseDown={closeModal}>
          <section className="posts-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>{mode === "edit" ? `Sửa bài #${selected.id}` : "Xem bài"}</h2>
                <small>{selected.scheduled_at || "Chưa chọn giờ đăng"}</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={closeModal}>×</button>
            </header>

            {mode === "view" && (
              <div className="modal-body">
                <div className="fb-preview">
                  <div className="fb-head">
                    <span className="fb-avatar">{pageName.slice(0, 1).toUpperCase()}</span>
                    <div>
                      <strong>{pageName}</strong>
                      <small>{selected.scheduled_at || "Chưa chọn giờ đăng"} · {STATUS_LABEL[selected.status] || selected.status}</small>
                    </div>
                  </div>
                  {selected.outline && (
                    <details className="fb-notes">
                      <summary>Dàn ý</summary>
                      <pre>{selected.outline}</pre>
                    </details>
                  )}
                  <div className="fb-content">{selected.content}</div>
                  {selected.hashtags && <div className="fb-tags">{selected.hashtags}</div>}
                  {selected.research && (
                    <details className="fb-notes">
                      <summary>Ghi chú nghiên cứu</summary>
                      <pre>{selected.research}</pre>
                    </details>
                  )}
                  {selected.sources && <div className="fb-sources">Nguồn: {selected.sources}</div>}
                  {selected.image_status === "done" && selected.image_path && (
                    <img className="fb-image" src={imageUrl(selected.image_path)} alt="" />
                  )}
                  {selected.image_error && <div className="posts-banner error">{selected.image_error}</div>}
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn" onClick={() => { setMode("edit"); if (selected) setForm(toForm(selected)); }} disabled={LOCKED.has(selected.status)}>Sửa</button>
                  {selected.status !== "approved" && !LOCKED.has(selected.status) && (
                    <button type="button" className="btn primary" disabled={statusBusy === selected.id} onClick={() => void approvePost(selected, "approved")}>
                      {statusBusy === selected.id ? "Đang duyệt…" : "Duyệt bài"}
                    </button>
                  )}
                  {selected.status === "approved" && (
                    <button type="button" className="btn" disabled={statusBusy === selected.id} onClick={() => void approvePost(selected, "draft")}>
                      Bỏ duyệt
                    </button>
                  )}
                  {selected.status !== "rejected" && !LOCKED.has(selected.status) && (
                    <button type="button" className="btn" disabled={statusBusy === selected.id} onClick={() => void approvePost(selected, "rejected")}>
                      Từ chối
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => void sendMeta(selected)}
                    disabled={LOCKED.has(selected.status) || selected.status !== "approved"}
                    title={selected.status !== "approved" ? "Hãy duyệt bài trước khi gửi Meta" : "Gửi bài theo giờ hẹn"}
                  >
                    Gửi lên Meta
                  </button>
                  <button type="button" className="btn danger" onClick={() => void remove(selected)}>Xóa</button>
                </div>
              </div>
            )}

            {mode === "edit" && form && (
              <div className="modal-body">
                <div className="edit-grid">
                  <label>
                    <span>Chủ đề</span>
                    <input value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
                  </label>
                  <label>
                    <span>Giọng văn</span>
                    <input value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })} />
                  </label>
                  <label className="full">
                    <span>Nội dung bài viết</span>
                    <textarea rows={7} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
                  </label>
                  <label className="full">
                    <span>Dàn ý</span>
                    <textarea rows={3} value={form.outline} onChange={(e) => setForm({ ...form, outline: e.target.value })} />
                  </label>
                  <label className="full">
                    <span>Ghi chú nghiên cứu</span>
                    <textarea rows={3} value={form.research} onChange={(e) => setForm({ ...form, research: e.target.value })} />
                  </label>
                  <label>
                    <span>Hashtag</span>
                    <input value={form.hashtags} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} />
                  </label>
                  <label>
                    <span>Giờ đăng</span>
                    <input type="datetime-local" value={form.scheduled_at} onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })} />
                  </label>
                  <label className="full">
                    <span>Nguồn tham khảo</span>
                    <input value={form.sources} onChange={(e) => setForm({ ...form, sources: e.target.value })} />
                  </label>
                  <label className="full">
                    <span>Prompt ảnh (tiếng Anh)</span>
                    <textarea rows={2} value={form.image_prompt} onChange={(e) => setForm({ ...form, image_prompt: e.target.value })} />
                  </label>
                </div>

                <div className="edit-image">
                  <div className="edit-image-preview">
                    {selected.image_status === "done" && selected.image_path ? (
                      <img src={imageUrl(selected.image_path)} alt="" />
                    ) : (
                      <span>Chưa có ảnh</span>
                    )}
                  </div>
                  <div className="edit-image-info">
                    <strong>{IMAGE_LABEL[selected.image_status] || selected.image_status}</strong>
                    <p className="muted-text">Ảnh minh họa nên do bạn chọn/tải lên. App không tự tạo ảnh khi viết bài; nút Tạo ảnh chỉ dùng khi bạn chủ động bấm.</p>
                    {selected.image_error && <p className="error-text">{selected.image_error}</p>}
                    <div className="modal-actions">
                      <button type="button" className="btn" onClick={() => void generateImage(selected)} disabled={generatingId === selected.id}>
                        {generatingId === selected.id ? "Đang tạo ảnh…" : "Tạo ảnh"}
                      </button>
                      <button type="button" className="btn" onClick={() => void openLibrary()}>Chọn từ thư viện</button>
                      <button type="button" className="btn" onClick={() => uploadRef.current?.click()}>Tải ảnh lên</button>
                      <input
                        ref={uploadRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        hidden
                        onChange={(e) => { void uploadImage(e.target.files?.[0]); e.target.value = ""; }}
                      />
                    </div>
                  </div>
                </div>

                <div className="modal-actions end">
                  <button type="button" className="btn primary" onClick={() => void save()}>Lưu</button>
                  <button type="button" className="btn danger" onClick={() => void remove(selected)}>Xóa bài</button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {libraryOpen && selected && (
        <div className="posts-backdrop" onMouseDown={() => setLibraryOpen(false)}>
          <section className="posts-modal library-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>Thư viện ảnh</h2>
                <small>Chọn ảnh cho bài #{selected.id}</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={() => setLibraryOpen(false)}>×</button>
            </header>
            <div className="modal-body">
              <div className="library-grid">
                {library.map((item) => (
                  <button type="button" className="library-item" key={item.path} onClick={() => void useImage(item.path)} title={item.path}>
                    <img src={imageUrl(item.path)} alt="" />
                    <span>{item.path.split("/").pop()}</span>
                  </button>
                ))}
                {!library.length && <div className="posts-empty">Chưa có ảnh trong thư viện.</div>}
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => uploadRef.current?.click()}>Tải ảnh mới lên</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {brandOpen && (
        <div className="posts-backdrop" onMouseDown={() => setBrandOpen(false)}>
          <section className="posts-modal brand-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>Giọng thương hiệu</h2>
                <small>Hồ sơ này được đưa vào ngữ cảnh khi trợ lý viết nội dung fanpage</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={() => setBrandOpen(false)}>×</button>
            </header>
            <div className="modal-body">
              <div className="edit-grid">
                <label>
                  <span>Tên thương hiệu / fanpage</span>
                  <input value={brandForm.name} onChange={(e) => setBrandForm({ ...brandForm, name: e.target.value })} />
                </label>
                <label>
                  <span>Khách hàng mục tiêu</span>
                  <input value={brandForm.audience} onChange={(e) => setBrandForm({ ...brandForm, audience: e.target.value })} />
                </label>
                <label className="full">
                  <span>Giọng văn bắt buộc</span>
                  <textarea rows={3} value={brandForm.tone} onChange={(e) => setBrandForm({ ...brandForm, tone: e.target.value })} />
                </label>
                <label className="full">
                  <span>Chữ ký / đặc điểm nhận diện</span>
                  <textarea rows={2} value={brandForm.signature} onChange={(e) => setBrandForm({ ...brandForm, signature: e.target.value })} />
                </label>
                <label className="full">
                  <span>CTA ưu tiên</span>
                  <textarea rows={2} value={brandForm.cta} onChange={(e) => setBrandForm({ ...brandForm, cta: e.target.value })} />
                </label>
                <label className="full">
                  <span>Nên làm</span>
                  <textarea rows={3} value={brandForm.dos} onChange={(e) => setBrandForm({ ...brandForm, dos: e.target.value })} />
                </label>
                <label className="full">
                  <span>Không được làm</span>
                  <textarea rows={3} value={brandForm.donts} onChange={(e) => setBrandForm({ ...brandForm, donts: e.target.value })} />
                </label>
                <label className="full">
                  <span>Hashtag mặc định</span>
                  <input value={brandForm.hashtags} onChange={(e) => setBrandForm({ ...brandForm, hashtags: e.target.value })} />
                </label>
              </div>
              <p className="muted-text">App không tự đăng Meta và không tự tạo ảnh. Bài do trợ lý viết sẽ được lưu nháp để bạn duyệt.</p>
              <div className="modal-actions end">
                <button type="button" className="btn primary" disabled={brandBusy} onClick={() => void saveBrand()}>
                  {brandBusy ? "Đang lưu…" : "Lưu hồ sơ"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {importOpen && (
        <div className="posts-backdrop" onMouseDown={() => setImportOpen(false)}>
          <section className="posts-modal import-modal" onMouseDown={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h2>Nhập bài viết</h2>
                <small>Dán văn bản theo mẫu “### Bài 1 — YYYY-MM-DD HH:MM” và các nhãn Chủ đề/Nội dung/Hashtag/Lịch đăng</small>
              </div>
              <button type="button" className="close" aria-label="Đóng" onClick={() => setImportOpen(false)}>×</button>
            </header>
            <div className="modal-body">
              <textarea
                className="import-text"
                rows={14}
                value={importText}
                placeholder={`### Bài 1 — 2026-12-01 09:00
**Chủ đề:** ...
**Giọng văn:** ...
**Dàn ý:** ...
**Nội dung bài viết:** ...
**Hashtag:** ...
**Nguồn tham khảo:** ...
**Lịch đăng:** 2026-12-01 09:00`}
                onChange={(e) => setImportText(e.target.value)}
              />
              <div className="modal-actions end">
                <button type="button" className="btn primary" disabled={importBusy || !importText.trim()} onClick={() => void importPosts()}>
                  {importBusy ? "Đang lưu…" : "Lưu nháp"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}