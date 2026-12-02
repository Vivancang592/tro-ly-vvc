import { useEffect, useMemo, useState } from "react";
import {
  deleteMediaItem,
  ensureSidecar,
  getMediaLibrary,
  localImageUrl,
  type MediaItem,
  type SidecarInfo,
} from "../lib/bridge";

type Filter = "all" | "generated" | "uploaded";

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function LibraryModal({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<SidecarInfo | null>(null);
  const [mediaDir, setMediaDir] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState("");
  const [preview, setPreview] = useState<MediaItem | null>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const inf = await ensureSidecar();
      setInfo(inf);
      const data = await getMediaLibrary(inf);
      setMediaDir(data.media_dir);
      setItems(data.images);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = useMemo(() => {
    if (filter === "generated") return items.filter((item) => item.generated);
    if (filter === "uploaded") return items.filter((item) => !item.generated);
    return items;
  }, [items, filter]);

  const remove = async (item: MediaItem) => {
    if (!info) return;
    setError("");
    try {
      await deleteMediaItem(info, item.path);
      setItems((prev) => prev.filter((row) => row.path !== item.path));
      if (preview?.path === item.path) setPreview(null);
      setPendingDelete("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const imageFor = (item: MediaItem) => (info ? localImageUrl(info, item.abs_path) : "");

  return (
    <div className="media-backdrop" role="dialog" aria-modal="true" aria-label="Thư viện ảnh" onMouseDown={onClose}>
      <section className="media-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header className="media-head">
          <div>
            <h2>Thư viện ảnh</h2>
            <p className="hint">
              Ảnh do AI tạo và ảnh tải lên. Thư mục: <code>{mediaDir || "đang tải…"}</code>
            </p>
          </div>
          <div className="media-head-actions">
            <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
              Làm mới
            </button>
            <button type="button" className="media-close" aria-label="Đóng" title="Đóng" onClick={onClose}>
              ×
            </button>
          </div>
        </header>

        <div className="media-filters" role="tablist" aria-label="Lọc ảnh">
          {([
            ["all", `Tất cả (${items.length})`],
            ["generated", `AI tạo (${items.filter((item) => item.generated).length})`],
            ["uploaded", `Tải lên (${items.filter((item) => !item.generated).length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`media-filter ${filter === key ? "active" : ""}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {error && <div className="notice error media-notice">{error}</div>}

        <div className="media-body">
          {loading ? (
            <p className="hint media-empty">Đang tải thư viện…</p>
          ) : visible.length ? (
            <div className="media-grid">
              {visible.map((item) => (
                <article className="media-card" key={item.path}>
                  <button
                    type="button"
                    className="media-thumb"
                    title={item.path}
                    onClick={() => setPreview(item)}
                  >
                    <img src={imageFor(item)} alt={item.name} loading="lazy" />
                  </button>
                  <div className="media-meta">
                    <span className={`media-badge ${item.generated ? "ai" : ""}`}>
                      {item.generated ? "AI tạo" : "Tải lên"}
                    </span>
                    <span className="media-date">{item.modified}</span>
                  </div>
                  <div className="media-name" title={item.path}>{item.name}</div>
                  <div className="media-foot">
                    <span>{sizeLabel(item.size)}</span>
                    {pendingDelete === item.path ? (
                      <span className="media-confirm">
                        <button type="button" className="btn danger" onClick={() => void remove(item)}>Xóa</button>
                        <button type="button" className="btn" onClick={() => setPendingDelete("")}>Hủy</button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="media-delete"
                        title="Xóa ảnh"
                        aria-label={`Xóa ${item.name}`}
                        onClick={() => setPendingDelete(item.path)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
                          <path d="M10 11v6M14 11v6" />
                        </svg>
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="hint media-empty">
              {filter === "generated"
                ? "Chưa có ảnh nào do AI tạo."
                : filter === "uploaded"
                  ? "Chưa có ảnh tải lên."
                  : "Thư viện đang trống."}
            </p>
          )}
        </div>
      </section>

      {preview && (
        <div className="media-preview" role="dialog" aria-modal="true" aria-label="Xem ảnh" onMouseDown={(event) => { event.stopPropagation(); setPreview(null); }}>
          <div className="media-preview-box" onMouseDown={(event) => event.stopPropagation()}>
            <img src={imageFor(preview)} alt={preview.name} />
            <div className="media-preview-meta">
              <strong>{preview.name}</strong>
              <span>{preview.path} · {sizeLabel(preview.size)}</span>
              <button type="button" className="btn" onClick={() => setPreview(null)}>Đóng</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
