import { useEffect, useRef, useState } from "react";
import {
  deleteWorkspaceFile,
  ensureSidecar,
  getWorkspaceTree,
  type SidecarInfo,
  type WorkspaceEntry,
} from "../lib/bridge";
import { pickFolder } from "../lib/window";

interface WorkspacePanelProps {
  onOpenFile: (path: string) => void;
  width: number;
  onResize: (width: number) => void;
  overlay?: boolean;
}

function sizeText(size: number): string {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function FileIcon({ type, open }: { type: "file" | "dir"; open?: boolean }) {
  if (type === "dir") {
    return (
      <svg className="workspace-file-icon dir" viewBox="0 0 24 24" aria-hidden="true">
        {open ? <path d="M3 7h6l2 2h10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /> : <path d="M3 6h7l2 2h9v10H3Z" />}
      </svg>
    );
  }
  return (
    <svg className="workspace-file-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

function absolutePath(path: string, workspace: string): string {
  if (/^[A-Za-z]:[\\/]/.test(path) || /^\\\\/.test(path)) return path;
  const root = String(workspace || "").replace(/[\\/]+$/, "");
  if (!root) return path;
  return `${root}\\${path.replace(/\//g, "\\")}`;
}

function dragPath(event: React.DragEvent, path: string) {
  event.dataTransfer.setData("text/plain", path);
  event.dataTransfer.setData("application/x-vvc-path", path);
  event.dataTransfer.effectAllowed = "copy";
}

interface TreeRowsProps {
  entries: WorkspaceEntry[];
  workspace: string;
  depth: number;
  expanded: Record<string, boolean>;
  children: Record<string, WorkspaceEntry[]>;
  loading: Record<string, boolean>;
  onToggle: (entry: WorkspaceEntry) => void;
  onOpenFile: (path: string) => void;
  onDelete: (entry: WorkspaceEntry) => void;
}

function TreeRows({ entries, workspace, depth, expanded, children, loading, onToggle, onOpenFile, onDelete }: TreeRowsProps) {
  return (
    <>
      {entries.map((entry) => {
        const open = !!expanded[entry.path];
        return (
          <div key={entry.path}>
            {entry.type === "dir" ? (
              <button
                type="button"
                className={`workspace-file-row dir ${open ? "open" : ""}`}
                style={{ paddingLeft: `${10 + depth * 14}px` }}
                title={`${entry.path} — kéo vào ô chat để gửi đường dẫn`}
                draggable
                onDragStart={(event) => dragPath(event, absolutePath(entry.path, workspace))}
                onClick={() => onToggle(entry)}
              >
                <span className={`workspace-caret ${open ? "open" : ""}`}>›</span>
                <FileIcon type="dir" open={open} />
                <span className="workspace-file-name">{entry.name}</span>
              </button>
            ) : (
              <div className="workspace-file-line">
                <button
                  type="button"
                  className="workspace-file-row file"
                  style={{ paddingLeft: `${22 + depth * 14}px` }}
                  title={`Mở ${entry.path} — kéo vào ô chat để gửi đường dẫn`}
                  draggable
                  onDragStart={(event) => dragPath(event, absolutePath(entry.path, workspace))}
                  onClick={() => onOpenFile(entry.path)}
                >
                  <FileIcon type="file" />
                  <span className="workspace-file-name">{entry.name}</span>
                  {!!entry.size && <span className="workspace-file-size">{sizeText(entry.size)}</span>}
                </button>
                <button
                  type="button"
                  className="workspace-file-delete"
                  title={`Xóa ${entry.name}`}
                  aria-label={`Xóa ${entry.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onDelete(entry);
                  }}
                >
                  ×
                </button>
              </div>
            )}
            {entry.type === "dir" && open && (
              <div>
                {loading[entry.path] ? (
                  <div className="workspace-file-loading" style={{ paddingLeft: `${30 + depth * 14}px` }}>
                    Đang tải…
                  </div>
                ) : (
                  <TreeRows
                    entries={children[entry.path] || []}
                    workspace={workspace}
                    depth={depth + 1}
                    expanded={expanded}
                    children={children}
                    loading={loading}
                    onToggle={onToggle}
                    onOpenFile={onOpenFile}
                    onDelete={onDelete}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export default function WorkspacePanel({ onOpenFile, width, onResize, overlay = false }: WorkspacePanelProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const [info, setInfo] = useState<SidecarInfo | null>(null);
  const [workspace, setWorkspace] = useState("");
  const [currentPath, setCurrentPath] = useState("");
  const [pendingDelete, setPendingDelete] = useState<WorkspaceEntry | null>(null);
  const [tree, setTree] = useState<WorkspaceEntry[]>([]);
  const [children, setChildren] = useState<Record<string, WorkspaceEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const loadRoot = async (sidecar?: SidecarInfo, path = "") => {
    setBusy(true);
    setError("");
    try {
      const inf = sidecar ?? (await ensureSidecar());
      setInfo(inf);
      const data = await getWorkspaceTree(inf, path);
      setWorkspace(data.workspace);
      setCurrentPath(data.path);
      setTree(data.entries);
      setChildren({});
      setExpanded({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const chooseFolder = async () => {
    try {
      const folder = await pickFolder();
      if (folder) await loadRoot(info ?? undefined, folder);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const goUp = async () => {
    if (!currentPath) return;
    const trimmed = currentPath.replace(/[\\/]+$/, "");
    if (/^[A-Za-z]:$/.test(trimmed)) {
      await loadRoot(info ?? undefined, "");
      return;
    }
    const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    let parent = idx > 0 ? trimmed.slice(0, idx) : "";
    if (/^[A-Za-z]:$/.test(parent)) parent = parent + "\\";
    await loadRoot(info ?? undefined, parent);
  };

  const refreshTree = async () => {
    if (!info) return;
    try {
      const data = await getWorkspaceTree(info, currentPath);
      setWorkspace(data.workspace);
      setTree(data.entries);
      const openDirs = Object.keys(expanded).filter((key) => expanded[key]);
      for (const dir of openDirs) {
        try {
          const child = await getWorkspaceTree(info, dir);
          setChildren((prev) => ({ ...prev, [dir]: child.entries }));
        } catch {
          // thư mục có thể đã bị đổi tên/xóa; lần làm mới sau sẽ dọn
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const removeFile = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    setError("");
    try {
      const inf = info ?? (await ensureSidecar());
      await deleteWorkspaceFile(inf, pendingDelete.path);
      const removedPath = pendingDelete.path;
      setPendingDelete(null);
      window.dispatchEvent(new CustomEvent("vvc-file-deleted", { detail: { path: removedPath } }));
      await refreshTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let timer: number | undefined;
    const onFilesChanged = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshTree(), 280);
    };
    window.addEventListener("vvc-files-changed", onFilesChanged);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("vvc-files-changed", onFilesChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, currentPath, expanded]);

  useEffect(() => {
    void loadRoot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleDir = async (entry: WorkspaceEntry) => {
    const open = !!expanded[entry.path];
    setExpanded((prev) => ({ ...prev, [entry.path]: !open }));
    if (open || children[entry.path]) return;
    setLoadingDirs((prev) => ({ ...prev, [entry.path]: true }));
    try {
      const inf = info ?? (await ensureSidecar());
      const data = await getWorkspaceTree(inf, entry.path);
      setChildren((prev) => ({ ...prev, [entry.path]: data.entries }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDirs((prev) => ({ ...prev, [entry.path]: false }));
    }
  };

  return (
    <aside ref={panelRef} className={`workspace-panel${overlay ? " overlay" : ""}`} style={{ width: `${width}px` }}>
      <div
        className="column-split workspace-split"
        role="separator"
        aria-orientation="vertical"
        title="Kéo để đổi chiều rộng cột workspace"
        onPointerDown={(event) => {
          event.preventDefault();
          const handle = event.currentTarget;
          const pointerId = event.pointerId;
          try { handle.setPointerCapture(pointerId); } catch { /* trình duyệt cũ */ }
          const startX = event.clientX;
          const startWidth = width;
          let finalWidth = startWidth;
          const finish = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", finish);
            window.removeEventListener("pointercancel", finish);
            window.removeEventListener("blur", finish);
            try { handle.releasePointerCapture(pointerId); } catch { /* đã nhả */ }
            onResize(Math.round(finalWidth));
          };
          const move = (pointer: PointerEvent) => {
            if ((pointer.buttons & 1) === 0) { finish(); return; }
            finalWidth = Math.max(180, Math.min(360, startWidth - (pointer.clientX - startX)));
            if (panelRef.current) panelRef.current.style.width = `${Math.round(finalWidth)}px`;
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", finish);
          window.addEventListener("pointercancel", finish);
          window.addEventListener("blur", finish);
        }}
      />
      <div className="workspace-panel-head">
        <span>WORKSPACE</span>
        <div>
          {!workspace && (
            <button
              type="button"
              className="workspace-pick-folder"
              title="Chọn thư mục tùy ý"
              aria-label="Chọn thư mục tùy ý"
              onClick={() => void chooseFolder()}
            >
              + Thư mục
            </button>
          )}
          {!workspace && currentPath && (
            <button type="button" title="Lên thư mục cha" aria-label="Lên thư mục cha" onClick={() => void goUp()}>
              ↑
            </button>
          )}
          <button type="button" title="Làm mới" aria-label="Làm mới workspace" onClick={() => void loadRoot(info ?? undefined, currentPath)}>
            ↻
          </button>
        </div>
      </div>
      {(workspace || currentPath) && (
        <div className="workspace-panel-path" title={currentPath || workspace}>
          {workspace || currentPath}
        </div>
      )}
      <div className="workspace-panel-body">
        {pendingDelete && (
          <div className="workspace-delete-confirm">
            <span>Xóa “{pendingDelete.name}”?</span>
            <div>
              <button type="button" className="danger" disabled={busy} onClick={() => void removeFile()}>Xóa</button>
              <button type="button" onClick={() => setPendingDelete(null)}>Hủy</button>
            </div>
          </div>
        )}
        {error && <div className="workspace-panel-error">{error}</div>}
        {busy ? (
          <div className="workspace-panel-hint">Đang tải workspace…</div>
        ) : tree.length ? (
          <TreeRows
            entries={tree}
            workspace={workspace}
            depth={0}
            expanded={expanded}
            children={children}
            loading={loadingDirs}
            onToggle={(entry) => void toggleDir(entry)}
            onOpenFile={onOpenFile}
            onDelete={(entry) => setPendingDelete(entry)}
          />
        ) : (
          <div className="workspace-panel-hint">
            {!workspace && !currentPath ? (
              <>
                Chưa có thư mục được chọn.
                <br />
                Bấm “+ Thư mục” để chọn.
              </>
            ) : workspace ? (
              "Thư mục workspace trống."
            ) : (
              "Thư mục trống."
            )}
          </div>
        )}
      </div>
    </aside>
  );
}