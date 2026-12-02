import { useEffect, useMemo, useRef, useState } from "react";
import type { WorkspacePreviewKind } from "../lib/bridge";
import { copyText } from "../lib/window";
import { detectLanguageInfo, formatCode } from "../lib/codeUtils";
import Markdown from "./Markdown";
import CodeEditor from "./CodeEditor";

export interface FilePaneData {
  id: string;
  path: string;
  fullPath?: string;
  workspace: string;
  name: string;
  kind: WorkspacePreviewKind;
  mime: string;
  size: number;
  content: string;
  sourceContent?: string;
  url: string;
  width: number;
}

interface FilePaneProps {
  pane: FilePaneData;
  onResize: (id: string, width: number) => void;
  onSave?: (path: string, content: string) => Promise<void>;
  onOpenLocal: (path: string, workspace: string) => Promise<void>;
}

function sizeText(size: number): string {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function withContentPadding(html: string): string {
  const style =
    "<style id='vvc-preview-padding'>html,body{box-sizing:border-box;max-width:100%}" +
    "body{padding-left:20px!important;padding-right:20px!important}</style>";
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${style}</head>`);
  return `<!doctype html><html><head><meta charset='utf-8'>${style}</head><body>${html}</body></html>`;
}

const SOURCE_FIRST = new Set(
  "js jsx ts tsx mjs cjs py pyw json jsonc html htm css scss sass less sql sh bash zsh ps1 bat cmd java cs c h cpp cc cxx php go rs toml ini cfg yaml yml vue svelte xml svg".split(" "),
);

export default function FilePane({ pane, onResize, onSave, onOpenLocal }: FilePaneProps) {
  const suffix = pane.name.toLowerCase().split(".").pop() || "";
  const sourceText = pane.sourceContent ?? pane.content;
  const detection = useMemo(() => detectLanguageInfo(pane.name, sourceText), [pane.name, sourceText]);
  const detected = pane.kind === "text" || pane.kind === "html" ? detection.language : "";
  const startInSource =
    pane.path.startsWith("skill:") ||
    SOURCE_FIRST.has(suffix) ||
    (pane.kind === "text" && detected !== "text" && detected !== "markdown");
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [externalError, setExternalError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [mode, setMode] = useState<"preview" | "source">(() => (startInSource ? "source" : "preview"));
  const [draft, setDraft] = useState(sourceText);
  const [saving, setSaving] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [formatBackup, setFormatBackup] = useState("");
  const [formatMessage, setFormatMessage] = useState("");
  const [externalChange, setExternalChange] = useState<string | null>(null);
  const loadedSourceRef = useRef(sourceText);
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const paneRef = useRef<HTMLElement | null>(null);

  const canCopy = pane.kind === "text" || pane.kind === "html" || pane.kind === "other";
  const hasSource = pane.kind === "text" || pane.kind === "html";
  const isMarkdown = detection.language === "markdown";
  const editable =
    pane.kind === "text" ||
    (pane.kind === "html" && (
      pane.mime.startsWith("text/") ||
      ["html", "htm", "doc", "xls", "ppt"].includes(suffix) ||
      (pane.sourceContent !== undefined && ["csv", "tsv"].includes(suffix))
    ));
  const dirty = draft !== sourceText;

  useEffect(() => {
    setDraft(sourceText);
    loadedSourceRef.current = sourceText;
    setExternalChange(null);
    setMode(startInSource ? "source" : "preview");
    setSaveError("");
    setExternalError("");
    setCursor({ line: 1, column: 1 });
    setFormatBackup("");
    setFormatMessage("");
  // Chỉ đổi chế độ khi mở tệp khác; không reset bản nháp khi nội dung cập nhật.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.path]);

  useEffect(() => {
    const next = pane.sourceContent ?? pane.content;
    if (next === loadedSourceRef.current) return;
    const previous = loadedSourceRef.current;
    loadedSourceRef.current = next;
    if (draft === next) {
      setExternalChange(null);
      return;
    }
    if (draft === previous) {
      setDraft(next);
      setExternalChange(null);
      return;
    }
    setExternalChange(next);
  }, [pane.content, pane.sourceContent, draft]);

  useEffect(() => {
    if (!formatMessage) return;
    const timer = window.setTimeout(() => setFormatMessage(""), 4000);
    return () => window.clearTimeout(timer);
  }, [formatMessage]);

  const copy = async () => {
    try {
      await copyText(mode === "source" ? draft : (pane.sourceContent ?? pane.content));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Không làm hỏng tab nếu clipboard bị chặn.
    }
  };

  const save = async () => {
    if (!onSave || saving || !editable || !dirty) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSave(pane.path, draft);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const beautify = () => {
    const result = formatCode(draft, detection.language);
    if (result.error && result.text === draft) {
      setFormatMessage(result.error);
      return;
    }
    setFormatBackup(draft);
    setDraft(result.text);
    setFormatMessage(result.error || "Đã làm đẹp mã nguồn.");
  };

  const undoFormat = () => {
    if (!formatBackup) return;
    setDraft(formatBackup);
    setFormatBackup("");
    setFormatMessage("Đã hoàn tác định dạng.");
  };

  return (
    <section ref={paneRef} className="file-pane" style={{ width: `${pane.width}px` }}>
      <div
        className="file-pane-split"
        role="separator"
        aria-orientation="vertical"
        title="Kéo để đổi chiều rộng tab"
        onPointerDown={(event) => {
          event.preventDefault();
          const handle = event.currentTarget;
          const pointerId = event.pointerId;
          try { handle.setPointerCapture(pointerId); } catch { /* trình duyệt cũ */ }
          const stack = handle.closest(".file-stack") as HTMLElement | null;
          const rendered = stack?.getBoundingClientRect().width ?? paneRef.current?.getBoundingClientRect().width ?? pane.width;
          const area = (stack?.parentElement?.getBoundingClientRect().width ?? window.innerWidth);
          const maxWidth = Math.max(250, area - 250);
          dragRef.current = { x: event.clientX, width: rendered };
          let finalWidth = rendered;
          // Kiểu Hermes: kéo chỉ đổi style trực tiếp, không setState từng frame.
          const finish = () => {
            dragRef.current = null;
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", finish);
            window.removeEventListener("pointercancel", finish);
            window.removeEventListener("blur", finish);
            try { handle.releasePointerCapture(pointerId); } catch { /* đã nhả */ }
            onResize(pane.id, Math.round(finalWidth));
          };
          const move = (pointer: PointerEvent) => {
            if ((pointer.buttons & 1) === 0) { finish(); return; }
            const drag = dragRef.current;
            if (!drag) return;
            finalWidth = Math.max(250, Math.min(maxWidth, drag.width + (drag.x - pointer.clientX)));
            if (stack) stack.style.width = `${Math.round(finalWidth)}px`;
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", finish);
          window.addEventListener("pointercancel", finish);
          window.addEventListener("blur", finish);
        }}
      />
      <header className="file-pane-head">
        <span className="file-pane-name" title={pane.path}>
          {pane.name}
        </span>
        <span className="file-pane-size">{sizeText(pane.size)}</span>
        {hasSource && mode === "source" && (
          <span className="file-pane-cursor">Dòng {cursor.line}, cột {cursor.column}</span>
        )}
        <div className="file-pane-actions">
          {hasSource && (
            <button
              type="button"
              className={`file-icon-button${mode === "source" ? " active" : ""}`}
              title={mode === "source" ? "Đóng mã gốc" : "Mở mã gốc"}
              aria-label={mode === "source" ? "Đóng mã gốc" : "Mở mã gốc"}
              aria-pressed={mode === "source"}
              onClick={() => setMode(mode === "source" ? "preview" : "source")}
            >
              {mode === "source" ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                  <path d="m4 4 16 16" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          )}
          {hasSource && mode === "source" && editable && (
            <>
              <button
                type="button"
                className="file-icon-button"
                title="Làm đẹp mã nguồn (Ctrl+Shift+F)"
                aria-label="Làm đẹp mã nguồn"
                onClick={beautify}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m12 3 1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8Z" />
                  <path d="m19 14 .8 1.9 1.9.8-1.9.8L19 20l-.8-2.5-1.9-.8 1.9-.8Z" />
                </svg>
              </button>
              {formatBackup && (
                <button
                  type="button"
                  className="file-icon-button"
                  title="Hoàn tác định dạng"
                  aria-label="Hoàn tác định dạng"
                  onClick={undoFormat}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 14 4 9l5-5" />
                    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
                  </svg>
                </button>
              )}
            </>
          )}
          {hasSource && editable && (
            <button
              type="button"
              className={`file-icon-button primary${saving ? " saving" : ""}`}
              disabled={!dirty || saving}
              onClick={() => void save()}
              title={saving ? "Đang lưu…" : "Lưu thay đổi"}
              aria-label={saving ? "Đang lưu" : "Lưu thay đổi"}
            >
              {saving ? (
                <svg className="spin" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-6.2-8.56" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 3h11l3 3v15H5Z" />
                  <path d="M8 3v6h7V3" />
                  <path d="M8 21v-7h8v7" />
                </svg>
              )}
            </button>
          )}
          {!pane.path.startsWith("skill:") && (
            <button
              type="button"
              title="Mở bằng ứng dụng mặc định"
              aria-label={`Mở ${pane.name} bằng ứng dụng mặc định`}
              onClick={() => {
                setExternalError("");
                void onOpenLocal(pane.path, pane.workspace).catch((err) =>
                  setExternalError(err instanceof Error ? err.message : String(err)),
                );
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 4h6v6" />
                <path d="M20 4 10 14" />
                <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              </svg>
            </button>
          )}
          {canCopy && (
            <button type="button" title={copied ? "Đã sao chép" : "Sao chép nội dung"} onClick={() => void copy()}>
              {copied ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m5 12 4 4L19 6" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="9" width="11" height="11" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              )}
            </button>
          )}
        </div>
      </header>
      {externalChange !== null && (
        <div className="file-pane-external">
          <span>Tệp đã thay đổi trên đĩa. Bản đang sửa chưa được ghi.</span>
          <button
            type="button"
            className="file-pane-external-load"
            onClick={() => {
              setDraft(externalChange);
              loadedSourceRef.current = externalChange;
              setExternalChange(null);
              setFormatBackup("");
              setFormatMessage("Đã tải bản mới từ đĩa.");
            }}
          >
            Tải bản mới
          </button>
          <button
            type="button"
            className="notice-close"
            title="Giữ bản đang sửa"
            aria-label="Giữ bản đang sửa"
            onClick={() => setExternalChange(null)}
          >
            ×
          </button>
        </div>
      )}
      {formatMessage && (
        <div className="file-pane-format-message">
          <span>{formatMessage}</span>
          <button
            type="button"
            className="file-pane-notice-close"
            title="Đóng thông báo"
            aria-label="Đóng thông báo"
            onClick={() => setFormatMessage("")}
          >
            ×
          </button>
        </div>
      )}
      {externalError && (
        <div className="file-pane-error">
          <span>{externalError}</span>
          <button
            type="button"
            className="file-pane-notice-close"
            title="Đóng thông báo"
            aria-label="Đóng thông báo"
            onClick={() => setExternalError("")}
          >
            ×
          </button>
        </div>
      )}
      {saveError && (
        <div className="file-pane-error">
          <span>{saveError}</span>
          <button
            type="button"
            className="file-pane-notice-close"
            title="Đóng thông báo"
            aria-label="Đóng thông báo"
            onClick={() => setSaveError("")}
          >
            ×
          </button>
        </div>
      )}
      <div className={`file-pane-body kind-${pane.kind} ${mode === "source" ? "show-source" : ""}`}>
        {mode === "source" && hasSource ? (
          <CodeEditor
            value={draft}
            onChange={setDraft}
            fileName={pane.name}
            readOnly={!editable}
            onCursorChange={setCursor}
            onBeautify={beautify}
          />
        ) : pane.kind === "text" ? (
          isMarkdown ? (
            <div className="file-pane-markdown">
              <Markdown text={pane.content} />
            </div>
          ) : (
            <div className="file-pane-text">
              {pane.content
                .split(new RegExp(String.fromCharCode(10, 10) + "+"))
                .filter((paragraph) => paragraph.trim())
                .map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
            </div>
          )
        ) : pane.kind === "html" ? (
          <iframe
            className="file-pane-html"
            title={pane.name}
            sandbox=""
            srcDoc={withContentPadding(pane.content || "<p>Không có nội dung xem trước.</p>")}
          />
        ) : pane.kind === "image" ? (
          <button type="button" className="file-pane-image" title="Nhấp để phóng to" onClick={() => setZoom(true)}>
            <img src={pane.url} alt={pane.name} />
          </button>
        ) : pane.kind === "video" ? (
          <div className="file-pane-media">
            <video src={pane.url} controls preload="metadata" />
          </div>
        ) : pane.kind === "audio" ? (
          <div className="file-pane-media audio">
            <audio src={pane.url} controls preload="metadata" />
          </div>
        ) : pane.kind === "pdf" ? (
          <iframe className="file-pane-pdf" title={pane.name} src={pane.url} />
        ) : (
          <div className="file-pane-other">
            <strong>{pane.name}</strong>
            <p>{pane.content || "Chưa có trình xem trước cho định dạng này."}</p>
            <span>{sizeText(pane.size)}</span>
          </div>
        )}
      </div>
      {zoom && pane.kind === "image" && (
        <div className="file-pane-lightbox" role="dialog" aria-label={`Xem ảnh ${pane.name}`} onClick={() => setZoom(false)}>
          <button type="button" aria-label="Đóng ảnh phóng to" onClick={() => setZoom(false)}>
            ×
          </button>
          <img src={pane.url} alt={pane.name} onClick={(event) => event.stopPropagation()} />
        </div>
      )}
    </section>
  );
}