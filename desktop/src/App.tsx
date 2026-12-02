import { useEffect, useRef, useState } from "react";
import Chat from "./components/Chat";
import logoUrl from "./assets/logo.png";
import WorkspacePanel from "./components/WorkspacePanel";
import FilePane, { type FilePaneData } from "./components/FilePane";
import SettingsApp from "./SettingsApp";
import LibraryModal from "./components/LibraryModal";
import {
  ensureSidecar,
  stopSidecar,
  fileStamp,
  getSkillDetail,
  importSkillText,
  getWorkspacePreview,
  openLocalPath,
  saveWorkspaceFile,
  workspaceRawUrl,
  type WorkspacePreview,
} from "./lib/bridge";
import {
  createSession,
  loadActiveSessionId,
  loadSessions,
  saveActiveSessionId,
  saveSessions,
  titleForMessages,
  type ChatSession,
  type SavedMessage,
} from "./lib/history";
import { loadOptions, saveOptions, type RuntimeOptions } from "./lib/prefs";
import {
  beginOrbDrag,
  collapseWindow,
  endOrbDrag,
  expandWindow,
  isTauri,
  maximizeWorkspace,
  moveOrbDrag,
  openExternal,
  positionInitial,
  quitApp,
  restoreWorkspace,
  startDrag,
  startResize,
  type ResizeDirection,
} from "./lib/window";

const native = isTauri();

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const RESIZE_HANDLES: Array<{ cls: string; dir: ResizeDirection }> = [
  { cls: "n", dir: "North" },
  { cls: "ne", dir: "NorthEast" },
  { cls: "e", dir: "East" },
  { cls: "se", dir: "SouthEast" },
  { cls: "s", dir: "South" },
  { cls: "sw", dir: "SouthWest" },
  { cls: "w", dir: "West" },
  { cls: "nw", dir: "NorthWest" },
];

interface HistoryState {
  sessions: ChatSession[];
  activeId: string;
}

function bootstrapHistory(): HistoryState {
  let sessions = loadSessions();
  if (!sessions.length) {
    const session = createSession();
    sessions = [session];
    saveSessions(sessions);
    saveActiveSessionId(session.id);
    return { sessions, activeId: session.id };
  }
  sessions = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  let activeId = loadActiveSessionId();
  if (!sessions.some((session) => session.id === activeId)) {
    activeId = sessions[0].id;
  }
  saveActiveSessionId(activeId);
  return { sessions, activeId };
}

function historyTime(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const time = date.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  const day = date.toLocaleDateString(
    "vi-VN",
    date.getFullYear() === now.getFullYear()
      ? { day: "2-digit", month: "2-digit" }
      : { day: "2-digit", month: "2-digit", year: "numeric" },
  );
  return `${day} ${time}`;
}

export default function App() {
  const [expanded, setExpanded] = useState(false);
  const [chatReady, setChatReady] = useState(false);
  const [settingsView, setSettingsView] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"general" | "network">("general");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [workspace, setWorkspace] = useState(false);
  const [workspacePanelOpen, setWorkspacePanelOpen] = useState(false);
  const [filePanes, setFilePanes] = useState<FilePaneData[]>([]);
  const filePanesRef = useRef<FilePaneData[]>(filePanes);
  filePanesRef.current = filePanes;
  const fileStamps = useRef<Map<string, number | null>>(new Map());
  const refreshTimers = useRef<Map<string, number>>(new Map());
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [fileViewWidth, setFileViewWidth] = useState(520);
  const [openChatIds, setOpenChatIds] = useState<string[]>([]);
  const paneAreaRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryState>(bootstrapHistory);
  const [historyToken, setHistoryToken] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatDone, setChatDone] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const hintTimer = useRef<number | undefined>(undefined);
  const wasChatBusy = useRef(false);
  const [menuWidth, setMenuWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem("vvc.menuWidth"));
    return Number.isFinite(saved) && saved >= 150 ? Math.min(360, saved) : 232;
  });
  const [workspaceWidth, setWorkspaceWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem("vvc.workspaceWidth"));
    return Number.isFinite(saved) && saved >= 180 ? Math.min(360, saved) : 232;
  });
  const [paneAreaWidth, setPaneAreaWidth] = useState(0);
    const [options, setOptions] = useState<RuntimeOptions>(loadOptions);
  const orbDrag = useRef<{ x: number; y: number; moved: boolean; frame?: number } | null>(null);

  const activeSession =
    history.sessions.find((session) => session.id === history.activeId) ?? history.sessions[0];

  useEffect(() => {
    if (!history.activeId) return;
    setOpenChatIds((prev) => (prev.includes(history.activeId) ? prev : [...prev, history.activeId]));
  }, [history.activeId]);

  useEffect(() => {
    if (!native) return;
    let alive = true;
    void (async () => {
      try {
        await positionInitial();
        setExpanded(true);
        setChatReady(true);
        await expandWindow();
      } catch (err) {
        if (alive) setError(String(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Giữ Bridge chạy khi app đang mở để extension trình duyệt luôn kết nối được.
  useEffect(() => {
    if (!native) return;
    const keepBridge = () => {
      void ensureSidecar().catch(() => {});
    };
    keepBridge();
    const timer = window.setInterval(keepBridge, 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let timer = 0;
    const onBusy = (event: Event) => {
      const busy = !!(event as CustomEvent<{ busy?: boolean }>).detail?.busy;
      if (busy) {
        wasChatBusy.current = true;
        setChatBusy(true);
        setChatDone(false);
        window.clearTimeout(timer);
        return;
      }
      setChatBusy(false);
      if (wasChatBusy.current) {
        wasChatBusy.current = false;
        setChatDone(true);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setChatDone(false), 2600);
      }
    };
    window.addEventListener("vvc-chat-busy", onBusy);
    return () => {
      window.removeEventListener("vvc-chat-busy", onBusy);
      window.clearTimeout(timer);
    };
  }, []);

  const flashHint = (text: string) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 3600);
  };

  const blockWhileBusy = (): boolean => {
    if (!chatBusy) return false;
    flashHint("Hội thoại này chưa kết thúc. Đợi model trả lời xong hoặc bấm Dừng trước khi mở hội thoại khác.");
    return true;
  };

  useEffect(() => {
    return () => window.clearTimeout(hintTimer.current);
  }, []);

  useEffect(() => {
    saveSessions(history.sessions);
    saveActiveSessionId(history.activeId);
  }, [history]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (settingsView) {
        setSettingsView(false);
        return;
      }
      void quitApp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsView]);

  const persistMessages = (sessionId: string, messages: SavedMessage[]) => {
    setHistory((prev) => {
      const existing = prev.sessions.find((session) => session.id === sessionId);
      if (!existing) return prev;
      const updated: ChatSession = {
        ...existing,
        messages,
        title: titleForMessages(messages),
        updatedAt: Date.now(),
      };
      const sessions = prev.sessions
        .map((session) => (session.id === sessionId ? updated : session))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 20);
      return { ...prev, sessions };
    });
  };

  const onDragStart = (e: React.PointerEvent) => {
    if (workspace) return;
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, label, a, select, textarea, .side-drawer")) {
      return;
    }
    void startDrag().catch((err) => setError(String(err)));
  };

  const onOrbPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    orbDrag.current = { x: e.screenX, y: e.screenY, moved: false };
    void beginOrbDrag().catch((err) => setError(String(err)));
  };

  const onOrbPointerMove = (e: React.PointerEvent) => {
    const drag = orbDrag.current;
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(e.screenX - drag.x, e.screenY - drag.y) <= 4) return;
      drag.moved = true;
    }
    if (drag.frame) return;
    drag.frame = requestAnimationFrame(() => {
      if (!orbDrag.current) return;
      orbDrag.current.frame = undefined;
      void moveOrbDrag().catch((err) => setError(String(err)));
    });
  };

  const onOrbPointerUp = () => {
    const drag = orbDrag.current;
    orbDrag.current = null;
    if (drag?.frame) cancelAnimationFrame(drag.frame);
    void endOrbDrag().catch((err) => setError(String(err)));
    if (!drag?.moved) void expand();
  };

  const onOrbPointerCancel = () => {
    const drag = orbDrag.current;
    orbDrag.current = null;
    if (drag?.frame) cancelAnimationFrame(drag.frame);
    void endOrbDrag().catch(() => {});
  };

  const onOrbKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void expand();
    }
  };

  const changeOptions = (patch: Partial<RuntimeOptions>) => {
    setOptions((prev) => {
      const next = { ...prev, ...patch };
      saveOptions(next);
      return next;
    });
  };

  const toggleDrawer = () => {
    setDrawerOpen((open) => !open);
  };

  const expand = async () => {
    setChatReady(true);
    setExpanded(true);
    setDrawerOpen(false);
    try {
      await expandWindow();
    } catch (err) {
      setError(String(err));
    }
  };

  const openSettings = (tab: "general" | "network" = "general") => {
    setExpanded(true);
    setWorkspacePanelOpen(false);
    if (!workspace) setDrawerOpen(false);
    setSettingsTab(tab);
    setSettingsView(true);
  };

  const backToChat = () => {
    setSettingsView(false);
    setChatReady(true);
    if (workspace) setWorkspacePanelOpen(true);
  };

  const openFilePane = (preview: WorkspacePreview, url: string, activate = true) => {
    const paneData = {
      id: preview.path,
      path: preview.path,
      fullPath: preview.fullPath,
      workspace: preview.workspace,
      name: preview.name,
      kind: preview.kind,
      mime: preview.mime,
      size: preview.size,
      content: preview.content || "",
      sourceContent: preview.sourceContent,
      url,
    };
    setFilePanes((prev) => {
      const existing = prev.find((pane) => pane.path === preview.path);
      if (existing) {
        return prev.map((pane) => (pane.path === preview.path ? { ...pane, ...paneData } : pane));
      }
      return [...prev, { ...paneData, width: 520 }];
    });
    if (activate) {
      setActiveFilePath(preview.path);
      if (!workspace) void toggleWorkspace();
    }
  };

  const refreshFilePane = async (pathOrFull: string) => {
    window.dispatchEvent(new Event("vvc-files-changed"));
    const pane = filePanesRef.current.find(
      (item) => item.fullPath === pathOrFull || item.path === pathOrFull,
    );
    if (!pane) return;
    try {
      const inf = await ensureSidecar();
      const preview = await getWorkspacePreview(inf, pane.path);
      const url = ["image", "video", "audio", "pdf"].includes(preview.kind) ? workspaceRawUrl(inf, preview.path) : "";
      openFilePane(preview, url, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const scheduleFileRefresh = (path: string) => {
    const existing = refreshTimers.current.get(path);
    if (existing) window.clearTimeout(existing);
    refreshTimers.current.set(
      path,
      window.setTimeout(() => {
        refreshTimers.current.delete(path);
        void refreshFilePane(path);
      }, 180),
    );
  };

  const saveFilePane = async (path: string, content: string) => {
    const inf = await ensureSidecar();
    if (path.startsWith("skill:")) {
      const name = path.slice(6);
      if (!name) throw new Error("Thiếu tên skill.");
      await importSkillText(inf, name, content, false);
      window.dispatchEvent(new Event("vvc-skills-changed"));
      setFilePanes((prev) =>
        prev.map((pane) =>
          pane.path === path
            ? { ...pane, content, size: new TextEncoder().encode(content).length }
            : pane,
        ),
      );
      return;
    }
    const preview = await saveWorkspaceFile(inf, path, content);
    const url = ["image", "video", "audio", "pdf"].includes(preview.kind) ? workspaceRawUrl(inf, preview.path) : "";
    openFilePane(preview, url);
    window.dispatchEvent(new Event("vvc-files-changed"));
  };

  const openSkillFile = async (name: string) => {
    try {
      const inf = await ensureSidecar();
      const detail = await getSkillDetail(inf, name);
      const path = `skill:${name}`;
      const paneData = {
        id: path,
        path,
        workspace: "",
        name: `${name}/SKILL.md`,
        kind: "text" as const,
        mime: "text/markdown",
        size: new TextEncoder().encode(detail.text).length,
        content: detail.text,
        url: "",
      };
      setFilePanes((prev) => {
        if (prev.some((pane) => pane.path === path)) {
          return prev.map((pane) => (pane.path === path ? { ...pane, ...paneData } : pane));
        }
        return [...prev, { ...paneData, width: 520 }];
      });
      setActiveFilePath(path);
      setSettingsView(false);
      setExpanded(true);
      if (!workspace) await toggleWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const openWorkspaceFile = async (path: string) => {
    try {
      const inf = await ensureSidecar();
      const preview = await getWorkspacePreview(inf, path);
      const url = ["image", "video", "audio", "pdf"].includes(preview.kind) ? workspaceRawUrl(inf, preview.path) : "";
      openFilePane(preview, url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const closeFilePane = (id: string) => {
    const index = filePanes.findIndex((pane) => pane.id === id);
    const rest = filePanes.filter((pane) => pane.id !== id);
    setFilePanes(rest);
    if (activeFilePath === id) {
      setActiveFilePath(rest[Math.min(index, rest.length - 1)]?.id ?? null);
    }
  };

  useEffect(() => {
    const guard = (event: DragEvent) => {
      const types = Array.from(event.dataTransfer?.types || []);
      if (types.includes("Files") || types.includes("text/uri-list") || types.includes("text/plain")) {
        event.preventDefault();
      }
    };
    window.addEventListener("dragover", guard, true);
    window.addEventListener("drop", guard, true);
    return () => {
      window.removeEventListener("dragover", guard, true);
      window.removeEventListener("drop", guard, true);
    };
  }, []);

  useEffect(() => {
    const onDeleted = (event: Event) => {
      const path = (event as CustomEvent<{ path?: string }>).detail?.path;
      if (!path) return;
      setFilePanes((prev) => prev.filter((pane) => pane.path !== path));
      setActiveFilePath((current) => (current === path ? null : current));
    };
    window.addEventListener("vvc-file-deleted", onDeleted);
    return () => window.removeEventListener("vvc-file-deleted", onDeleted);
  }, []);

  const watchedKey = filePanes
    .map((pane) => pane.fullPath || "")
    .filter(Boolean)
    .sort()
    .join("\u0000");

  useEffect(() => {
    if (!watchedKey) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      if (!alive) return;
      const panes = filePanesRef.current.filter((pane) => pane.fullPath);
      const seen = new Set<string>();
      for (const pane of panes) {
        const fullPath = pane.fullPath!;
        seen.add(fullPath);
        const stamp = await fileStamp(fullPath);
        if (!alive) return;
        const previous = fileStamps.current.get(fullPath);
        fileStamps.current.set(fullPath, stamp);
        if (previous !== undefined && stamp !== null && previous !== stamp) {
          scheduleFileRefresh(pane.path);
        }
      }
      for (const key of Array.from(fileStamps.current.keys())) {
        if (!seen.has(key)) fileStamps.current.delete(key);
      }
      if (alive) timer = window.setTimeout(tick, 1500);
    };
    timer = window.setTimeout(tick, 700);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [watchedKey]);

  const resizeFilePane = (_id: string, width: number) => {
    // Chỉ kéo rộng trong vùng pane hiện tại; khi rộng quá chỗ chat, tab tệp
    // nổi lên trên chat (không nhảy sang cột/menu phía bên kia).
    const area = paneAreaRef.current?.clientWidth ?? paneAreaWidth;
    const max = Math.max(250, area - 250);
    setFileViewWidth(Math.max(250, Math.min(max, width)));
  };

  const activeFilePane =
    filePanes.find((pane) => pane.id === activeFilePath) ?? filePanes[filePanes.length - 1] ?? null;

  useEffect(() => {
    window.localStorage.setItem("vvc.menuWidth", String(menuWidth));
  }, [menuWidth]);

  useEffect(() => {
    window.localStorage.setItem("vvc.workspaceWidth", String(workspaceWidth));
  }, [workspaceWidth]);

  useEffect(() => {
    const el = paneAreaRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setPaneAreaWidth(Math.round(entries[0]?.contentRect.width ?? 0));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, workspace]);

  const toggleWorkspace = async () => {
    const next = !workspace;
    setWorkspace(next);
    try {
      if (next) {
        await maximizeWorkspace();
        if (!settingsView) {
          setDrawerOpen(true);
          setWorkspacePanelOpen(true);
        } else {
          setWorkspacePanelOpen(false);
        }
      } else {
        await restoreWorkspace();
        setWorkspacePanelOpen(false);
        setDrawerOpen(false);
      }
    } catch (err) {
      setWorkspace(!next);
      setError(String(err));
    }
  };

  const openExternalInPopup = async (url: string) => {
    await openExternal(url);
  };

  const openFileWithDefaultApp = async (path: string, workspacePath: string) => {
    if (!workspace) await collapse();
    await openLocalPath(path, workspacePath);
  };

  const newChat = () => {
    if (blockWhileBusy()) return;
    backToChat();
    const session = createSession();
    setHistory((prev) => ({
      sessions: [session, ...prev.sessions].slice(0, 20),
      activeId: session.id,
    }));
    setChatReady(true);
    setHistoryToken((value) => value + 1);
  };

  const selectSession = (sessionId: string) => {
    if (sessionId === history.activeId) {
      backToChat();
      return;
    }
    if (blockWhileBusy()) return;
    backToChat();
    setHistory((prev) => ({ ...prev, activeId: sessionId }));
    setChatReady(true);
    setHistoryToken((value) => value + 1);
  };

  const closeChatTab = (sessionId: string) => {
    if (openChatIds.length <= 1) return;
    if (sessionId === history.activeId && blockWhileBusy()) return;
    const index = openChatIds.indexOf(sessionId);
    const rest = openChatIds.filter((id) => id !== sessionId);
    setOpenChatIds(rest);
    if (history.activeId !== sessionId) return;
    const next = rest[Math.min(index, rest.length - 1)];
    if (next) {
      setHistory((prev) => ({ ...prev, activeId: next }));
      setChatReady(true);
      setHistoryToken((value) => value + 1);
    }
  };

  const forkSession = (summary: string) => {
    if (blockWhileBusy()) return;
    backToChat();
    const session = createSession();
    session.title = "Tóm tắt ngữ cảnh";
    session.messages = [
      {
        role: "assistant",
        content: `[Tóm tắt ngữ cảnh từ phiên trước]\n${summary}`,
        createdAt: Date.now(),
      },
    ];
    setHistory((prev) => ({
      sessions: [session, ...prev.sessions].slice(0, 20),
      activeId: session.id,
    }));
    setOpenChatIds((prev) => [...prev, session.id]);
    setChatReady(true);
    setHistoryToken((value) => value + 1);
  };

  const deleteSession = (sessionId: string) => {
    const wasActive = history.activeId === sessionId;
    if (wasActive && blockWhileBusy()) return;
    setOpenChatIds((prev) => prev.filter((id) => id !== sessionId));
    setHistory((prev) => {
      const sessions = prev.sessions.filter((session) => session.id !== sessionId);
      if (!sessions.length) {
        const session = createSession();
        return { sessions: [session], activeId: session.id };
      }
      return {
        sessions,
        activeId: wasActive ? sessions[0].id : prev.activeId,
      };
    });
    if (wasActive) {
      setChatReady(true);
      setHistoryToken((value) => value + 1);
    }
  };

  const openPosts = async () => {
    setError(null);
    try {
      const inf = await ensureSidecar();
      await openExternalInPopup(`http://127.0.0.1:${inf.port}/ui/?view=posts`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const openLeads = async () => {
    setError(null);
    try {
      const inf = await ensureSidecar();
      await openExternalInPopup(`http://127.0.0.1:${inf.port}/ui/?view=leads`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const collapse = async () => {
    setExpanded(false);
    setSettingsView(false);
    setWorkspace(false);
    setWorkspacePanelOpen(false);
    setDrawerOpen(false);
    try {
      await collapseWindow();
    } catch (err) {
      setError(String(err));
    }
  };

  const reloadBridge = async () => {
    setError(null);
    try {
      await stopSidecar();
    } catch {
      // app đang đóng
    }
    window.location.reload();
  };

  const quit = () => {
    void quitApp();
  };

  return (
    <main className="stage">
      {!expanded && (
        <div
          className={`orb${chatBusy ? " busy" : ""}${chatDone ? " done" : ""}`}
          role="button"
          tabIndex={0}
          aria-label="Mở Trợ Lý Vvc"
          title="Kéo để di chuyển · Bấm để mở"
          onPointerDown={onOrbPointerDown}
          onPointerMove={onOrbPointerMove}
          onPointerUp={onOrbPointerUp}
          onPointerCancel={onOrbPointerCancel}
          onKeyDown={onOrbKeyDown}
        >
          <span className="orb-core">
            <img src={logoUrl} alt="" draggable={false} />
          </span>
        </div>
      )}

      <section
        className={`panel ${settingsView ? "settings-panel" : ""} ${workspace ? "workspace" : ""} ${drawerOpen ? "with-menu" : ""} ${workspace && workspacePanelOpen ? "with-workspace" : ""} ${expanded ? "" : "is-hidden"}`}
        aria-label="Trợ Lý Vvc"
      >
        {drawerOpen && (
          <aside className="side-drawer" role="dialog" aria-label="Menu Trợ Lý Vvc" style={{ width: `${menuWidth}px` }}>
            <div className="drawer-head">
              <strong className="drawer-title">Menu</strong>
            </div>

            <div className="drawer-body">
              <div className="drawer-section">
                <span className="drawer-section-title">Trò chuyện</span>
                <button type="button" className="drawer-item drawer-primary" onClick={newChat}>
                  <svg {...iconProps}>
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  <span className="label">Hộp thoại mới</span>
                </button>
              </div>

              <div className="drawer-section">
                <span className="drawer-section-title">Lịch sử</span>
                <div className="history-list">
                  {history.sessions.every((session) => !session.messages.length) && (
                    <div className="history-empty">Không có cuộc trò chuyện nào.</div>
                  )}
                  {history.sessions.filter((session) => session.messages.length > 0).map((session) => (
                    <div
                      key={session.id}
                      className={`history-item ${session.id === history.activeId ? "active" : ""}`}
                    >
                      <button
                        type="button"
                        className="history-main"
                        title={session.title}
                        onClick={() => selectSession(session.id)}
                      >
                        <span className="history-title-row">
                          {session.id === history.activeId && chatBusy && (
                            <span
                              className="history-running"
                              title="Đang trả lời — hội thoại chưa kết thúc"
                              aria-label="Đang trả lời"
                            />
                          )}
                          <span className="history-title">{session.title}</span>
                        </span>
                        <span className="history-time">{historyTime(session.updatedAt)}</span>
                      </button>
                      <button
                        type="button"
                        className="history-delete"
                        title="Xóa phiên chat"
                        aria-label="Xóa phiên chat"
                        onClick={(event) => {
                          event.stopPropagation();
                          deleteSession(session.id);
                        }}
                      >
                        <svg {...iconProps}>
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="drawer-section">
                <span className="drawer-section-title">Khác</span>
                <button type="button" className="drawer-item" onClick={() => setLibraryOpen(true)}>
                  <svg {...iconProps}>
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <circle cx="9" cy="10" r="1.6" />
                    <path d="m21 15-4.5-4.5L7 20" />
                  </svg>
                  <span className="label">Thư viện ảnh</span>
                </button>
                <button type="button" className="drawer-item" onClick={() => void openPosts()}>
                  <svg {...iconProps}>
                    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
                    <path d="M14 3v5h5M9 13h6M9 17h6" />
                  </svg>
                  <span className="label">Quản lý bài viết</span>
                </button>
                <button type="button" className="drawer-item" onClick={() => void openLeads()}>
                  <svg {...iconProps}>
                    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                    <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                  </svg>
                  <span className="label">Khách hàng tiềm năng</span>
                </button>
                <button type="button" className="drawer-item" onClick={() => void openSettings("network")}>
                  <svg {...iconProps}>
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                  <span className="label">Mạng &amp; VPN2S</span>
                </button>
                <button type="button" className="drawer-item" onClick={() => void openSettings()}>
                  <svg {...iconProps}>
                    <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
                    <path d="M1 14h6M9 8h6M17 16h6" />
                  </svg>
                  <span className="label">Cài đặt</span>
                </button>
              </div>
            </div>

            <div className="drawer-foot">Chỉ chạy khi bạn mở app</div>
            <div
              className="column-split"
              role="separator"
              aria-orientation="vertical"
              title="Kéo để đổi chiều rộng menu"
              onPointerDown={(event) => {
                event.preventDefault();
                const handle = event.currentTarget;
                const pointerId = event.pointerId;
                try { handle.setPointerCapture(pointerId); } catch { /* trình duyệt cũ */ }
                const startX = event.clientX;
                const startWidth = menuWidth;
                const drawer = handle.closest(".side-drawer") as HTMLElement | null;
                let finalWidth = startWidth;
                const finish = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", finish);
                  window.removeEventListener("pointercancel", finish);
                  window.removeEventListener("blur", finish);
                  try { handle.releasePointerCapture(pointerId); } catch { /* đã nhả */ }
                  setMenuWidth(Math.round(finalWidth));
                };
                const move = (pointer: PointerEvent) => {
                  if ((pointer.buttons & 1) === 0) { finish(); return; }
                  finalWidth = Math.max(150, Math.min(360, startWidth + (pointer.clientX - startX)));
                  if (drawer) drawer.style.width = `${Math.round(finalWidth)}px`;
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", finish);
                window.addEventListener("pointercancel", finish);
                window.addEventListener("blur", finish);
              }}
            />
          </aside>
        )}

        <div className="panel-main">
          <header className="panel-head" onPointerDown={onDragStart}>
            <div className="head-left">
              <button
                type="button"
                title={drawerOpen ? "Đóng menu" : "Mở menu"}
                aria-label={drawerOpen ? "Đóng menu" : "Mở menu"}
                aria-haspopup="dialog"
                aria-expanded={drawerOpen}
                onClick={toggleDrawer}
              >
                <svg {...iconProps}>
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M9 4v16" />
                  <path d={drawerOpen ? "M17 9l-3 3 3 3" : "M14 9l3 3-3 3"} />
                </svg>
              </button>
            </div>
            <div className="head-actions">
              {workspace && (
                <button
                  type="button"
                  title={workspacePanelOpen ? "Ẩn cột workspace" : "Hiện cột workspace"}
                  aria-label={workspacePanelOpen ? "Ẩn cột workspace" : "Hiện cột workspace"}
                  onClick={() => setWorkspacePanelOpen((open) => !open)}
                >
                  <svg {...iconProps}>
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M15 4v16M9 9h3M9 13h3M9 17h3" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                title={workspace ? "Thu nhỏ cửa sổ" : "Mở rộng toàn màn hình"}
                aria-label={workspace ? "Thu nhỏ cửa sổ" : "Mở rộng toàn màn hình"}
                onClick={() => void toggleWorkspace()}
              >
                <svg {...iconProps}>
                  {workspace ? (
                    <path d="M9 3v4a2 2 0 0 1-2 2H3M15 3v4a2 2 0 0 0 2 2h4M9 21v-4a2 2 0 0 0-2-2H3M15 21v-4a2 2 0 0 1 2-2h4" />
                  ) : (
                    <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
                  )}
                </svg>
              </button>
              <button
                type="button"
                title="Ẩn xuống bong bóng (chat vẫn chạy)"
                aria-label="Ẩn xuống bong bóng"
                onClick={() => void collapse()}
              >
                <svg {...iconProps}>
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                title="Tải lại kết nối Bridge"
                aria-label="Tải lại kết nối Bridge"
                onClick={() => void reloadBridge()}
              >
                <svg {...iconProps}>
                  <path d="M20 11a8 8 0 1 0-2.4 5.7" />
                  <path d="M20 4v7h-7" />
                </svg>
              </button>
              <button type="button" className="danger" title="Thoát" aria-label="Thoát" onClick={quit}>
                <svg {...iconProps}>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
          </header>

          {hint && <div className="app-toast" role="status">{hint}</div>}
          {!native && <div className="notice panel-notice">Giao diện xem trước trong trình duyệt. Chat cần app Tauri.</div>}
          {error && (
            <div className="notice error panel-notice">
              <span>{error}</span>
              <button
                type="button"
                className="notice-close"
                aria-label="Đóng thông báo"
                title="Đóng"
                onClick={() => setError(null)}
              >
                ×
              </button>
            </div>
          )}

          <div
            ref={paneAreaRef}
            className={`pane-area ${workspace ? "is-fullscreen" : ""} ${settingsView ? "is-hidden" : ""}`}
          >
            <section className="chat-pane">
              <div className="chat-tabs" role="tablist" aria-label="Các phiên chat đang mở">
                {openChatIds.map((sessionId) => {
                  const session = history.sessions.find((item) => item.id === sessionId);
                  if (!session) return null;
                  return (
                    <div key={sessionId} className={`chat-tab ${sessionId === history.activeId ? "active" : ""}`}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={sessionId === history.activeId}
                        className={`chat-tab-name${sessionId === history.activeId && chatBusy ? " running" : ""}`}
                        title={session.title}
                        onClick={() => selectSession(sessionId)}
                      >
                        {sessionId === history.activeId && chatBusy && (
                          <span className="history-running" aria-label="Đang trả lời" />
                        )}
                        {session.title}
                      </button>
                      {openChatIds.length > 1 && (
                        <button
                          type="button"
                          className="chat-tab-close"
                          title="Đóng tab chat"
                          aria-label={`Đóng ${session.title}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            closeChatTab(sessionId);
                          }}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
                <button type="button" className="chat-tab-add" title="Cuộc trò chuyện mới" aria-label="Cuộc trò chuyện mới" onClick={newChat}>
                  +
                </button>
              </div>
              {chatReady && (
                <div className={`chat-host ${settingsView ? "is-hidden" : ""}`}>
                  <Chat
                    sessionId={history.activeId}
                    initialMessages={activeSession?.messages ?? []}
                    loadToken={historyToken}
                    options={options}
                    onPersistMessages={persistMessages}
                    onOpenFile={(path) => void openWorkspaceFile(path)}
                    onFileChange={scheduleFileRefresh}
                    onForkSession={forkSession}
                  />
                </div>
              )}
            </section>
            {workspace && activeFilePane && (
              <section className="file-stack" style={{ width: `${fileViewWidth}px` }}>
                <div className="file-tabs" role="tablist" aria-label="Các tệp đang mở">
                  {filePanes.map((pane) => (
                    <div key={pane.id} className={`file-tab ${pane.id === activeFilePane.id ? "active" : ""}`}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={pane.id === activeFilePane.id}
                        className="file-tab-name"
                        title={pane.path}
                        onClick={() => setActiveFilePath(pane.id)}
                      >
                        {pane.name}
                      </button>
                      <button
                        type="button"
                        className="file-tab-close"
                        title="Đóng tab"
                        aria-label={`Đóng ${pane.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          closeFilePane(pane.id);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <FilePane
                  pane={{ ...activeFilePane, width: fileViewWidth }}
                  onResize={resizeFilePane}
                  onSave={saveFilePane}
                  onOpenLocal={openFileWithDefaultApp}
                />
              </section>
            )}
          </div>
          {settingsView && <SettingsApp
            options={options}
            onChange={changeOptions}
            onBack={backToChat}
            onOpenExternal={openExternalInPopup}
            onOpenSkill={(name) => void openSkillFile(name)}
            initialTab={settingsTab}
          />}
        </div>
        {workspace && workspacePanelOpen && (
          <WorkspacePanel
            width={workspaceWidth}
            onResize={setWorkspaceWidth}
            onOpenFile={(path) => void openWorkspaceFile(path)}
          />
        )}
        {libraryOpen && <LibraryModal onClose={() => setLibraryOpen(false)} />}
      </section>

      {expanded && (
        <div className="resize-layer" aria-hidden="true">
          {RESIZE_HANDLES.map(({ cls, dir }) => (
            <div
              key={cls}
              className={`resize-handle ${cls}`}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void startResize(dir).catch((err) => setError(String(err)));
              }}
            />
          ))}
        </div>
      )}
    </main>
  );
}