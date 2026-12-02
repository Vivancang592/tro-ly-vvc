import { useEffect, useMemo, useRef, useState } from "react";
import {
  ensureSidecar,
  getModels,
  getSkills,
  getSkillRun,
  isHealthy,
  rollbackSkillRun,
  stopSkillRun,
  resolveToolApproval,
  localImageUrl,
  stopDesktop,
  stopGuide,
  stopSidecar,
  streamChat,
  speakTts,
  uploadVideo,
  undoFileChange,
  type Attachment,
  type ChatMessage,
  type FileChange,
  type ModelInfo,
  type SidecarInfo,
  type SkillInfo,
  type SkillRunView,
  type StreamEvent,
  type TtsSpeakOptions,
} from "../lib/bridge";
import {
  toSavedMessages,
  type SavedMessage,
} from "../lib/history";
import type { RuntimeOptions } from "../lib/prefs";
import { copyText, touchSidecar } from "../lib/window";
import Markdown from "./Markdown";
import logoUrl from "../assets/logo.png";

const MAX_IMAGE_MB = 5;
const MAX_VIDEO_MB = 200;


const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const SKILL_STATE_LABEL: Record<string, string> = {
  running: "Đang chạy",
  needs_user: "Cần bạn xử lý",
  failed: "Lỗi",
  stopped: "Đã dừng",
  done: "Hoàn thành",
  rolled_back: "Đã hoàn tác",
};

const SKILL_STEP_ICON: Record<string, string> = {
  done: "✓",
  running: "●",
  skipped: "↷",
  failed: "✕",
  stopped: "■",
  pending: "○",
};

interface ChatProps {
  sessionId: string;
  initialMessages: SavedMessage[];
  loadToken: number;
  options: RuntimeOptions;
  onPersistMessages: (sessionId: string, messages: SavedMessage[]) => void;
  onOpenFile?: (path: string) => void;
  onFileChange?: (path: string) => void;
  onForkSession?: (summary: string) => void;
}

interface ApprovalView {
  id: string;
  tool: string;
  path: string;
  reason: string;
  summary: string;
  preview: string;
}

const TOOL_LABEL: Record<string, string> = {
  read_file: "Đọc tệp",
  list_dir: "Xem thư mục",
  write_file: "Ghi tệp",
  edit_file: "Sửa tệp",
  move: "Di chuyển",
  delete: "Xóa tệp",
  security_scan: "Quét bảo mật",
  security_fix: "Sửa bảo mật",
  security_undo: "Hoàn tác bảo mật",
  desktop_click: "Bấm chuột",
  desktop_type: "Gõ văn bản",
  desktop_key: "Gửi phím",
  desktop_scroll: "Cuộn chuột",
  desktop_window: "Điều khiển cửa sổ",
  desktop_verify: "Kiểm chứng màn hình",
  desktop_open_url: "Mở trình duyệt",
  desktop_send: "Bấm nút gửi",
  skill_confirm: "Xác nhận bước skill",
  guide_locate: "Định vị hướng dẫn",
  guide_step: "Hiện bước hướng dẫn",
  guide_overlay: "Khoanh vùng hướng dẫn",
  guide_wait_click: "Chờ người dùng bấm vùng",
  guide_verify: "Kiểm chứng hướng dẫn",
  guide_clear: "Ẩn hướng dẫn",
  browser_snapshot: "Chụp trang trình duyệt",
  browser_act: "Thao tác trình duyệt",
  browser_navigate: "Mở trang trình duyệt",
  browser_highlight: "Khoanh vùng trình duyệt",
  browser_verify: "Kiểm chứng trình duyệt",
  vision_analyze: "Phân tích ảnh",
  ocr_image: "OCR ảnh",
  screen_region_capture: "Chụp vùng màn hình",
  attachment_ingest: "Đưa ảnh vào chat",
  web_extract: "Đọc nội dung trang",
};

function toolLabel(name: string): string {
  return TOOL_LABEL[name] || name;
}

function diffLines(preview: string): Array<{ text: string; kind: string }> {
  return preview.split("\n").map((text) => {
    if (text.startsWith("@@")) return { text, kind: "hunk" };
    if (text.startsWith("+++") || text.startsWith("---")) return { text, kind: "meta" };
    if (text.startsWith("+")) return { text, kind: "add" };
    if (text.startsWith("-")) return { text, kind: "del" };
    return { text, kind: "ctx" };
  });
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function interruptedText(text: string): boolean {
  return /(quá thời gian chờ|không phản hồi kịp|mất kết nối|failed to fetch|networkerror|network error|socket|timed out|timeout|econn|502|503|504|dừng đột ngột)/i.test(text);
}

function savedToChatMessages(saved: SavedMessage[]): ChatMessage[] {
  let turn = 0;
  return saved.map((message) => {
    if (message.role === "user") turn += 1;
    const messageTurn = message.turn ?? Math.max(1, turn);
    return {
      role: message.role,
      content: message.content,
      attachments: message.attachments?.map((attachment) => ({
        name: attachment.name,
        kind: "omitted" as const,
      })),
      model: message.model,
      createdAt: message.createdAt,
      id: message.id ?? `${message.role === "user" ? "Q" : "A"}${messageTurn}`,
      turn: messageTurn,
      thinking: message.thinking,
      thinkingMs: message.thinkingMs,
    };
  });
}

function shortMessageId(): string {
  try { return crypto.randomUUID().replace(/-/g, "").slice(0, 8); } catch { return Math.random().toString(36).slice(2, 10); }
}

function ThinkingBlock({ text, live, ms, startedAt }: { text: string; live: boolean; ms?: number; startedAt?: number }) {
  const [open, setOpen] = useState(true);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    setOpen(true);
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [live]);
  useEffect(() => {
    if (!live && text) setOpen(false);
  }, [live, text]);
  const elapsed = live
    ? Math.max(0, Math.floor((now - (startedAt || now)) / 1000))
    : Math.max(0, Math.round((ms || 0) / 1000));
  const label = live ? `Đang suy nghĩ · ${elapsed}s` : `Suy nghĩ${elapsed ? ` · ${elapsed}s` : ""}`;
  return (
    <div className={`think-box${open ? " open" : ""}${live ? " live" : ""}`}>
      <button
        type="button"
        className="think-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="think-mark" aria-hidden="true">✳</span>
        <span className="think-label">{label}</span>
        <svg className="think-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div className="think-body">
        <div className="think-body-inner">
          {text || "Model đang xử lý — phần suy nghĩ sẽ hiện ở đây nếu model trả về."}
        </div>
      </div>
    </div>
  );
}

function messageTime(timestamp: number): string {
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

function cleanAssistantContent(text: string): string {
  return text
    .replace(/```(?:tool|tool_call|function_call)[\s\S]*?```/gi, "")
    .replace(/<(?:tool|tool_call|function_call)[^>]*>[\s\S]*?<\/(?:tool|tool_call|function_call)>/gi, "")
    .replace(/^(?:\s*(?:-{3,}|\*{3,}|_{3,})\s*\n?)+/, "")
    .replace(/(?:\n?\s*(?:-{3,}|\*{3,}|_{3,})\s*)+$/, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export default function Chat({
  sessionId,
  initialMessages,
  loadToken,
  options,
  onPersistMessages,
  onOpenFile,
  onFileChange,
  onForkSession,
}: ChatProps) {
  const [info, setInfo] = useState<SidecarInfo | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsWarningDismissed, setModelsWarningDismissed] = useState(false);
  const [modelErrors, setModelErrors] = useState<Record<string, string>>({});
  const [model, setModel] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [skillOpen, setSkillOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillIndex, setSkillIndex] = useState(0);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragClearTimer = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [desktopActive, setDesktopActive] = useState(false);
  const [continuePrompt, setContinuePrompt] = useState("");
  const [dismissedInterrupt, setDismissedInterrupt] = useState("");
  const [contextStats, setContextStats] = useState<{ used: number; limit: number; window: number; percent: number; dropped: number } | null>(null);
  const [guide, setGuide] = useState<{ title: string; instruction: string; step: number; total: number } | null>(null);
  const [status, setStatus] = useState("Đang khởi động Bridge…");
  const [error, setError] = useState<string | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [speakingKey, setSpeakingKey] = useState<number | null>(null);
  const speechRun = useRef(0);
  const speechTimer = useRef<number | undefined>(undefined);
  const speechAbort = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioStopRef = useRef<(() => void) | null>(null);
  const [copiedKey, setCopiedKey] = useState<number | null>(null);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [approval, setApproval] = useState<ApprovalView | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [lastChange, setLastChange] = useState<FileChange | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [skillRun, setSkillRun] = useState<SkillRunView | null>(null);
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const ctrlRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const editRef = useRef<HTMLTextAreaElement | null>(null);
  const modelRef = useRef<HTMLDivElement | null>(null);
  const modelSearchRef = useRef<HTMLInputElement | null>(null);
  const loadedToken = useRef<number | null>(null);
  const persistRef = useRef(onPersistMessages);

  useEffect(() => {
    persistRef.current = onPersistMessages;
  }, [onPersistMessages]);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        setError(null);
        setStatus("Đang khởi động Bridge…");
        const inf = await ensureSidecar();
        if (disposed) return;
        setInfo(inf);
        let list: Awaited<ReturnType<typeof getModels>> | null = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            list = await getModels(inf);
            break;
          } catch (err) {
            if (disposed) return;
            if (attempt === 3) throw err;
            setStatus(`Bridge chậm phản hồi, đang tự kết nối lại (${attempt + 2}/4)…`);
            await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
          }
        }
        if (!list || disposed) return;
        setModels(list.models);
        setModelErrors(list.errors);
        let stored = "";
        try {
          stored = localStorage.getItem("vvc-model") || "";
        } catch {
          // bỏ qua
        }
        const preferred =
          list.models.find((m) => m.id === stored) ??
          list.models.find((m) => (m.group ?? "cloud") !== "local") ??
          list.models[0];
        setModel(preferred?.id ?? "");
        if (preferred) {
          try {
            localStorage.setItem("vvc-model", preferred.id);
          } catch {
            // bỏ qua
          }
        }
        setError(null);
        setStatus("");
      } catch (err) {
        if (!disposed) {
          setStatus("Bridge chưa sẵn sàng");
          setError(errText(err));
        }
      }
    })();

    return () => {
      disposed = true;
      ctrlRef.current?.abort();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    const onModelsChanged = () => {
      if (!info) return;
      setStatus("Đang cập nhật danh sách model…");
      void getModels(info)
        .then((list) => {
          setModels(list.models);
          setModelErrors(list.errors);
          setModel((prev) =>
            list.models.some((item) => item.id === prev) ? prev : (pickModel(list.models)?.id ?? ""),
          );
          setStatus("");
        })
        .catch((err) => {
          setStatus("");
          setError(errText(err));
        });
    };
    window.addEventListener("vvc-models-changed", onModelsChanged);
    return () => window.removeEventListener("vvc-models-changed", onModelsChanged);
  }, [info]);

  useEffect(() => {
    if (!info) return;
    void getSkills(info).then(setSkills).catch(() => {});
    const onSkillsChanged = () => {
      void getSkills(info).then(setSkills).catch(() => {});
    };
    window.addEventListener("vvc-skills-changed", onSkillsChanged);
    return () => window.removeEventListener("vvc-skills-changed", onSkillsChanged);
  }, [info]);

  useEffect(() => {
    let alive = true;
    setSkillRun(null);
    if (!info) return;
    void getSkillRun(info, sessionId)
      .then((run) => {
        if (alive) setSkillRun(run);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [info, sessionId]);

  useEffect(() => {
    const onPrefill = (event: Event) => {
      const text = (event as CustomEvent<{ text?: string }>).detail?.text;
      if (typeof text !== "string" || !text.trim()) return;
      setInput(text);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    };
    window.addEventListener("vvc-prefill", onPrefill);
    return () => window.removeEventListener("vvc-prefill", onPrefill);
  }, []);

  useEffect(() => {
    if (!skillOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest(".composer-box")) setSkillOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [skillOpen]);

  useEffect(() => {
    if (!stickToBottom.current) return;
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  useEffect(() => {
    if (loadedToken.current === loadToken) return;
    loadedToken.current = loadToken;
    ctrlRef.current?.abort();
    setBusy(false);
    stickToBottom.current = true;
    setMessages(savedToChatMessages(initialMessages));
    setInput("");
    setAttachments([]);
    setEditIndex(null);
    setEditText("");
    setApproval(null);
    setApprovalBusy(false);
    setDesktopActive(false);
    setGuide(null);
    setLastChange(null);
    setUndoBusy(false);
    setError(null);
    setStatus(info ? "" : "Chưa kết nối");
    setModelOpen(false);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeakingKey(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [loadToken]);

  useEffect(() => {
    if (loadedToken.current === null) return;
    const timer = window.setTimeout(() => {
      persistRef.current(sessionId, toSavedMessages(messages));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [messages, sessionId]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const apply = () => {
      if (!el.value) {
        el.style.height = "38px";
        return;
      }
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
    };
    apply();
    // Lần đầu mở panel, bề rộng có thể chưa ổn định khiến placeholder xuống dòng
    // và scrollHeight bị đo sai; đo lại sau khi layout xong.
    const frame = window.requestAnimationFrame(apply);
    const timer = window.setTimeout(apply, 160);
    window.addEventListener("resize", apply);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("resize", apply);
    };
  }, [input]);

  useEffect(() => {
    const el = editRef.current;
    if (!el) return;
    const apply = () => {
      if (!el.value) {
        el.style.height = "40px";
        return;
      }
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    };
    apply();
    const frame = window.requestAnimationFrame(apply);
    return () => window.cancelAnimationFrame(frame);
  }, [editIndex, editText]);

  useEffect(() => {
    if (!busy) return;
    void touchSidecar();
    const timer = window.setInterval(() => {
      void touchSidecar();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    if (!modelOpen) return;
    const onDocDown = (event: MouseEvent) => {
      if (!modelRef.current?.contains(event.target as Node)) setModelOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModelOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    window.setTimeout(() => modelSearchRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [modelOpen]);

  const filteredGroups = useMemo(() => {
    const query = modelQuery.trim().toLowerCase();
    const map = new Map<string, ModelInfo[]>();
    for (const m of models) {
      const haystack = `${m.label} ${m.id} ${m.provider_label ?? ""} ${m.provider ?? ""}`.toLowerCase();
      if (query && !haystack.includes(query)) continue;
      const key = m.provider_label || m.provider || "Khác";
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, "vi"));
  }, [models, modelQuery]);

  const plainForSpeech = (text: string) => {
    let value = text;
    // Bỏ khối mã, giữ một câu ngắn để có nhịp nghỉ.
    value = value.replace(/```[\s\S]*?```/g, "\nĐoạn mã.\n");
    // Mã trong dòng: giữ nếu là chữ/số đơn giản, còn ký hiệu thì đọc là "mã".
    value = value.replace(/`([^`\n]+)`/g, (_match, code: string) => {
      const clean = String(code).trim();
      return /^[\p{L}\p{N}\s._-]+$/u.test(clean) ? clean : "mã";
    });
    // Ảnh lấy chữ thay thế, liên kết lấy phần chữ.
    value = value.replace(/!\[([^\]]*)\]\([^)]+\)/g, (_match, alt: string) => String(alt || "").trim() || "hình ảnh");
    value = value.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    value = value.replace(/<[^>]+>/g, " ");
    value = value.replace(/https?:\/\/[^\s)]+/gi, " ");
    value = value.replace(/\bwww\.\S+/gi, " ");
    value = value.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, " ");
    value = value.replace(/:[a-z][a-z0-9_+-]*:/gi, " ");
    // Bảng markdown: bỏ dòng phân cách, đổi hàng thành câu.
    value = value.replace(/^[ \t]*\|?[ \t:|-]+\|?[ \t]*$/gm, "");
    value = value.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_match, row: string) =>
      String(row).split("|").map((cell) => cell.trim()).filter(Boolean).join(", "));
    // Tiêu đề, trích dẫn, gạch đầu dòng, số thứ tự, đường kẻ.
    value = value.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "");
    value = value.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
    value = value.replace(/^[ \t]{0,3}>[ \t]?/gm, "");
    value = value.replace(/^[ \t]*[-*+][ \t]+/gm, "");
    value = value.replace(/^[ \t]*\d+[.)][ \t]+/gm, "");
    // Ký hiệu markdown và ký tự máy sẽ đọc thành tên ký tự.
    value = value.replace(/[*_~`]+/g, "");
    value = value.replace(/\s+[-–—]+\s+/g, ", ");
    value = value.replace(/(?:\.{2,}|…)/g, ", ");
    value = value.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2190}-\u{21FF}\u{2000}-\u{206F}\u{FE0F}\u{200D}\u{20E3}]/gu, " ");
    value = value.replace(/\u00A0/g, " ");
    value = value.replace(/[|<>{}()\[\]\\^~`#=+&@]/g, " ");
    value = value.replace(/([!?])\1+/g, "$1");
    value = value.replace(/["“”„«»]/g, "");
    value = value.replace(/[ \t]+/g, " ");
    value = value.replace(/ *\n */g, "\n");
    value = value.split("\n").map((line) => line.replace(/^[\s,;:.!?–—-]+/, "").trimEnd()).join("\n");
    value = value.replace(/\n{3,}/g, "\n\n");
    return value.trim();
  };

  const splitSpeechPart = (text: string, max = 320): string[] => {
    const parts: string[] = [];
    let rest = text.trim();
    while (rest.length > max) {
      let cut = -1;
      for (const separator of [". ", "! ", "? ", "; ", ", ", " "]) {
        const index = rest.lastIndexOf(separator, max);
        if (index > max * 0.45) {
          cut = index + separator.length;
          break;
        }
      }
      if (cut < 0) cut = max;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  };

  const speechChunks = (text: string): Array<{ text: string; pause: number }> => {
    const chunks: Array<{ text: string; pause: number }> = [];
    const paragraphs = text.split(/\n{2,}/).map((item) => item.trim()).filter(Boolean);
    for (const paragraph of paragraphs) {
      const lines = paragraph.split(/\n+/).map((item) => item.trim()).filter(Boolean);
      lines.forEach((line, lineIndex) => {
        const parts = splitSpeechPart(line);
        parts.forEach((part, partIndex) => {
          let clean = part.trim().replace(/[,;:]+$/, "").trim();
          if (!clean) return;
          if (!/[.!?…]$/.test(clean)) clean += ".";
          const lastPart = partIndex === parts.length - 1;
          const lastLine = lineIndex === lines.length - 1;
          chunks.push({ text: clean, pause: lastPart ? (lastLine ? 320 : 180) : 90 });
        });
      });
    }
    return chunks;
  };

  const azureSegments = (text: string, max = 3500): string[] => {
    const segments: string[] = [];
    const paragraphs = text.split(/\n{2,}/).map((item) => item.replace(/\n+/g, " ").trim()).filter(Boolean);
    let current = "";
    for (const paragraph of paragraphs) {
      for (const part of splitSpeechPart(paragraph, Math.max(200, max - 200))) {
        const clean = part.trim();
        if (!clean) continue;
        if (current && current.length + clean.length + 1 > max) {
          segments.push(current);
          current = "";
        }
        current = current ? `${current} ${clean}` : clean;
      }
    }
    if (current) segments.push(current);
    return segments;
  };

  const stopSpeaking = () => {
    speechRun.current += 1;
    if (speechTimer.current) {
      window.clearTimeout(speechTimer.current);
      speechTimer.current = undefined;
    }
    speechAbort.current?.abort();
    speechAbort.current = null;
    audioStopRef.current?.();
    audioStopRef.current = null;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = "";
      } catch {
        // bỏ qua
      }
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeakingKey(null);
  };

  const speakWindows = (clean: string, key: number) => {
    if (!clean || !("speechSynthesis" in window)) return;
    const chunks = speechChunks(clean);
    if (!chunks.length) return;
    const synth = window.speechSynthesis;
    let preferred = "";
    try {
      preferred = localStorage.getItem("vvc-voice") || "";
    } catch {
      // bỏ qua
    }
    const voices = synth.getVoices();
    const voice = voices.find((item) => item.voiceURI === preferred)
      || voices.find((item) => /^vi/i.test(item.lang));
    const run = speechRun.current;
    let index = 0;
    setSpeakingKey(key);

    const speakNext = () => {
      if (run !== speechRun.current) return;
      if (index >= chunks.length) {
        setSpeakingKey((current) => (current === key ? null : current));
        return;
      }
      const chunk = chunks[index++];
      const utterance = new SpeechSynthesisUtterance(chunk.text);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      } else {
        utterance.lang = "vi-VN";
      }
      utterance.rate = 1;
      utterance.pitch = 1;
      utterance.volume = 1;
      utterance.onend = () => {
        if (run !== speechRun.current) return;
        if (index >= chunks.length) {
          setSpeakingKey((current) => (current === key ? null : current));
          return;
        }
        speechTimer.current = window.setTimeout(speakNext, chunk.pause);
      };
      utterance.onerror = () => {
        if (run !== speechRun.current) return;
        setSpeakingKey((current) => (current === key ? null : current));
      };
      try {
        synth.speak(utterance);
      } catch {
        setSpeakingKey((current) => (current === key ? null : current));
      }
    };

    speechTimer.current = window.setTimeout(speakNext, 60);
  };

  const speakKey = async (clean: string, key: number, options: TtsSpeakOptions) => {
    const run = speechRun.current;
    setSpeakingKey(key);
    let sidecar = info;
    if (!sidecar) {
      try {
        sidecar = await ensureSidecar();
        setInfo(sidecar);
      } catch (err) {
        if (run !== speechRun.current) return;
        setError(`Không kết nối được Bridge để đọc bằng giọng từ key: ${err instanceof Error ? err.message : String(err)}. Dùng giọng trên máy.`);
        speakWindows(clean, key);
        return;
      }
    }
    const segments = azureSegments(clean, options.provider === "qianwen" ? 1000 : 3500);
    if (!segments.length) {
      setSpeakingKey((current) => (current === key ? null : current));
      return;
    }
    for (const segment of segments) {
      if (run !== speechRun.current) return;
      const controller = new AbortController();
      speechAbort.current = controller;
      let blob: Blob;
      try {
        blob = await speakTts(sidecar, segment, options, controller.signal);
      } catch (err) {
        if (run !== speechRun.current) return;
        speechAbort.current = null;
        setError(`Không đọc được bằng giọng từ key: ${err instanceof Error ? err.message : String(err)}. Dùng giọng trên máy.`);
        speakWindows(clean, key);
        return;
      }
      speechAbort.current = null;
      if (run !== speechRun.current) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      try {
        await new Promise<void>((resolve, reject) => {
          audioStopRef.current = resolve;
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error("Không phát được audio TTS."));
          void audio.play().catch(reject);
        });
      } catch (err) {
        audioStopRef.current = null;
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
        if (audioRef.current === audio) audioRef.current = null;
        if (run !== speechRun.current) return;
        setError(`Không phát được audio TTS: ${err instanceof Error ? err.message : String(err)}. Dùng giọng trên máy.`);
        speakWindows(clean, key);
        return;
      }
      audioStopRef.current = null;
      if (audioUrlRef.current === url) {
        URL.revokeObjectURL(url);
        audioUrlRef.current = null;
      }
      if (audioRef.current === audio) audioRef.current = null;
      if (run !== speechRun.current) return;
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 120);
      });
    }
    if (run === speechRun.current) {
      setSpeakingKey((current) => (current === key ? null : current));
    }
  };

  const speak = (text: string, key: number) => {
    if (!text.trim()) return;
    stopSpeaking();
    const clean = plainForSpeech(text);
    if (!clean) return;
    let preferred = "";
    try {
      preferred = localStorage.getItem("vvc-voice") || "";
    } catch {
      // bỏ qua
    }
    if (preferred.startsWith("azure:")) {
      let region = "";
      try {
        region = localStorage.getItem("vvc-azure-region") || "";
      } catch {
        // bỏ qua
      }
      if (!region.trim()) {
        setError("Chưa nhập region Azure; dùng giọng trên máy.");
        speakWindows(clean, key);
        return;
      }
      void speakKey(clean, key, {
        provider: "azure",
        voice: preferred.slice("azure:".length),
        region: region.trim(),
      });
      return;
    }
    if (preferred.includes("|")) {
      const comma = preferred.indexOf(":");
      const pipe = preferred.indexOf("|");
      if (comma > 0 && pipe > comma + 1) {
        const provider = preferred.slice(0, comma);
        const model = preferred.slice(comma + 1, pipe);
        const voice = preferred.slice(pipe + 1);
        if (provider && model && voice) {
          void speakKey(clean, key, { provider, model, voice });
          return;
        }
      }
    }
    speakWindows(clean, key);
  };

  const copyMessage = async (index: number, text: string) => {
    try {
      await copyText(text);
      setCopiedKey(index);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === index ? null : current));
      }, 1400);
    } catch {
      setError("Không sao chép được nội dung.");
    }
  };

  const startEdit = (index: number) => {
    const message = messages[index];
    if (!message || message.role !== "user") return;
    setEditIndex(index);
    setEditText(message.content);
  };

  const cancelEdit = () => {
    setEditIndex(null);
    setEditText("");
  };

  const saveEdit = () => {
    if (editIndex === null) return;
    const text = editText.trim();
    if (!text) return;
    setMessages((prev) =>
      prev.map((message, index) =>
        index === editIndex ? { ...message, content: text } : message,
      ),
    );
    setEditIndex(null);
    setEditText("");
  };

  const modelErrorsText = Object.entries(modelErrors)
    .slice(0, 2)
    .map(([provider, message]) => `${provider}: ${message}`)
    .join(" · ");

  useEffect(() => {
    setModelsWarningDismissed(false);
  }, [modelErrorsText]);

  const pickModel = (list: ModelInfo[]) =>
    list.find((m) => (m.group ?? "cloud") !== "local") ?? list[0];

  const isVisionModel = (item?: ModelInfo) => item?.vision === true;

  const retryConnection = async () => {
    ctrlRef.current?.abort();
    setBusy(false);
    setError(null);
    setStatus("Đang khởi động lại Bridge…");
    try {
      await stopSidecar();
      setInfo(null);
      const inf = await ensureSidecar();
      setInfo(inf);
      const list = await getModels(inf);
      setModels(list.models);
      setModelErrors(list.errors);
      if (!list.models.some((m) => m.id === model)) setModel(pickModel(list.models)?.id ?? "");
      setStatus("");
    } catch (err) {
      setStatus("");
      setError(errText(err));
    }
  };

  const reloadModels = async () => {
    if (busy) return;
    setError(null);
    try {
      let inf = info;
      if (!inf || !(await isHealthy(inf))) {
        setStatus("Đang khởi động Bridge…");
        inf = await ensureSidecar();
        setInfo(inf);
      }
      const list = await getModels(inf);
      setModels(list.models);
      setModelErrors(list.errors);
      if (!list.models.some((m) => m.id === model)) setModel(pickModel(list.models)?.id ?? "");
      setStatus("");
    } catch (err) {
      setStatus("");
      setError(errText(err));
    }
  };

  const summarizeToNew = async () => {
    if (!onForkSession || busy || summarizing || !info || !model || !messages.length) return;
    setSummarizing(true);
    setError(null);
    setStatus("Đang tóm tắt ngữ cảnh để mở phiên mới…");
    try {
      const payload: ChatMessage[] = [
        ...messages.slice(-40),
        {
          role: "user",
          content:
            "Hãy tóm tắt ngắn gọn nhưng đủ ngữ cảnh của cuộc trò chuyện trên để chuyển sang một phiên mới: mục tiêu, dữ kiện quan trọng, quyết định đã chốt, việc đang làm và việc tiếp theo. Chỉ trả về bản tóm tắt, không chào hỏi, không dùng công cụ.",
        },
      ];
      const summary = await streamChat(info, model, payload, {
        sessionId,
        webSearch: false,
      });
      const clean = summary.trim();
      if (!clean) throw new Error("Model không trả về bản tóm tắt.");
      onForkSession(clean.slice(0, 8000));
      setStatus("");
    } catch (err) {
      setStatus("");
      setError(errText(err));
    } finally {
      setSummarizing(false);
    }
  };

  const stopDesktopNow = async () => {
    ctrlRef.current?.abort();
    if (!info) return;
    try {
      await stopDesktop(info);
      const run = await stopSkillRun(info, sessionId);
      if (run) setSkillRun(run);
      setStatus("Đã gửi yêu cầu dừng khẩn cấp…");
    } catch (err) {
      setError(errText(err));
    }
  };

  const stopGuideNow = async () => {
    setGuide(null);
    if (!info) return;
    try {
      await stopGuide(info);
    } catch (err) {
      setError(errText(err));
    }
  };

  const stop = () => {
    ctrlRef.current?.abort();
    setApproval(null);
    stopSpeaking();
    if (info) {
      void stopSkillRun(info, sessionId)
        .then((run) => {
          if (run) setSkillRun(run);
        })
        .catch(() => {});
    }
  };

  const undoLastChange = async () => {
    if (!lastChange || !info || undoBusy) return;
    setUndoBusy(true);
    try {
      await undoFileChange(info, lastChange.id);
      setLastChange(null);
      setStatus("Đã hoàn tác thay đổi tệp.");
    } catch (err) {
      setError(errText(err));
    } finally {
      setUndoBusy(false);
    }
  };

  const rollbackCurrentRun = async () => {
    if (!info || !skillRun || rollbackBusy) return;
    setRollbackBusy(true);
    setError(null);
    try {
      const res = await rollbackSkillRun(info, sessionId);
      if (res.snapshot) setSkillRun(res.snapshot);
      if (res.errors.length) {
        setError(`Hoàn tác một phần: ${res.errors.join(" · ").slice(0, 300)}`);
      } else {
        setStatus(`Đã hoàn tác ${res.undone} thay đổi của skill.`);
      }
      window.dispatchEvent(new Event("vvc-files-changed"));
    } catch (err) {
      setError(errText(err));
    } finally {
      setRollbackBusy(false);
    }
  };

  const respondApproval = async (allow: boolean) => {
    if (!approval || !info || approvalBusy) return;
    setApprovalBusy(true);
    try {
      await resolveToolApproval(info, approval.id, allow ? "allow_once" : "deny");
      setApproval(null);
      setStatus(allow ? "Đã cho phép thao tác." : "Đã từ chối yêu cầu.");
    } catch (err) {
      setError(errText(err));
    } finally {
      setApprovalBusy(false);
    }
  };

  const clearDragActive = () => {
    if (dragClearTimer.current) window.clearTimeout(dragClearTimer.current);
    dragClearTimer.current = null;
    setDragActive(false);
  };

  const keepDragActive = () => {
    setDragActive(true);
    if (dragClearTimer.current) window.clearTimeout(dragClearTimer.current);
    dragClearTimer.current = window.setTimeout(() => setDragActive(false), 1500);
  };

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files) return;
    setError(null);
    let currentCount = attachments.length;
    for (const file of Array.from(files)) {
      const videoFile = /^video\//i.test(file.type) || /\.(mp4|mov|mkv|avi|webm|m4v|wmv|flv|mpeg|mpg|ts)$/i.test(file.name);
      if (videoFile) {
        if (file.size > MAX_VIDEO_MB * 1024 * 1024) {
          setError(`Video "${file.name}" lớn hơn ${MAX_VIDEO_MB} MB. Hãy cắt bớt trước khi gửi.`);
          continue;
        }
        if (attachments.some((a) => a.name === file.name && a.size === file.size)) continue;
        if (currentCount >= 4) {
          setError("Mỗi lượt gửi tối đa 4 tệp/liên kết.");
          break;
        }
        try {
          const inf = info ?? (await ensureSidecar());
          if (!info) setInfo(inf);
          const base64 = await readBase64(file);
          const uploaded = await uploadVideo(inf, file.name, file.type || "video/mp4", base64);
          currentCount += 1;
          setAttachments((prev) => [
            ...prev,
            { name: uploaded.name || file.name, kind: "path", text: uploaded.path, size: file.size },
          ]);
        } catch (err) {
          setError(`Không gửi được video "${file.name}": ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }
      if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
        setError(`Chỉ nhận ảnh PNG/JPEG/WebP/GIF hoặc video: ${file.name}`);
        continue;
      }
      if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
        setError(`Ảnh "${file.name}" lớn hơn ${MAX_IMAGE_MB} MB.`);
        continue;
      }
      if (attachments.some((a) => a.name === file.name && a.size === file.size)) continue;
      if (currentCount >= 4) {
        setError("Mỗi lượt gửi tối đa 4 tệp/liên kết.");
        break;
      }
      try {
        const base64 = await readBase64(file);
        currentCount += 1;
        setAttachments((prev) => [
          ...prev,
          {
            name: file.name,
            mime: file.type,
            kind: "image",
            size: file.size,
            base64,
          },
        ]);
      } catch {
        setError(`Không đọc được ảnh "${file.name}".`);
      }
    }
  };

  const addLocalPath = (raw: string) => {
    let path = String(raw || "").trim().replace(/^["']|["']$/g, "");
    if (!path || /[\r\n]/.test(path)) return false;
    if (/^file:\/\//i.test(path)) {
      try {
        path = decodeURIComponent(new URL(path).pathname);
        if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1);
        path = path.replace(/\//g, "\\");
      } catch {
        return false;
      }
    }
    if (!/^[A-Za-z]:[\\/]/.test(path) && !/^\\\\/.test(path)) return false;
    if (attachments.some((a) => a.kind === "path" && a.text === path)) {
      setError(null);
      return true;
    }
    if (attachments.length >= 4) {
      setError("Mỗi lượt gửi tối đa 4 tệp/liên kết.");
      return true;
    }
    const name = path.split(/[\\/]/).filter(Boolean).pop() || path;
    setError(null);
    setAttachments((prev) => [...prev, { name, kind: "path", text: path }]);
    return true;
  };

  const addLink = (raw: string) => {
    const url = String(raw || "").trim().split(/\s+/).find((part) => /^https?:\/\//i.test(part));
    if (!url) return false;
    if (attachments.some((a) => (a.kind === "text" && a.text === url) || (a.kind === "image_url" && a.url === url))) {
      setError(null);
      return true;
    }
    if (attachments.length >= 4) {
      setError("Mỗi lượt gửi tối đa 4 tệp/liên kết.");
      return true;
    }
    const isImageUrl = /\.(png|jpe?g|webp|gif)(\?|#|$)/i.test(url);
    setError(null);
    setAttachments((prev) => [
      ...prev,
      isImageUrl
        ? { name: url, kind: "image_url", url }
        : { name: url, kind: "text", text: url },
    ]);
    return true;
  };

  useEffect(() => {
    const clearDrag = () => clearDragActive();
    const onDocumentLeave = (event: DragEvent) => {
      if (!event.relatedTarget) clearDrag();
    };
    window.addEventListener("dragend", clearDrag);
    window.addEventListener("blur", clearDrag);
    document.addEventListener("dragleave", onDocumentLeave);
    return () => {
      window.removeEventListener("dragend", clearDrag);
      window.removeEventListener("blur", clearDrag);
      document.removeEventListener("dragleave", onDocumentLeave);
      if (dragClearTimer.current) window.clearTimeout(dragClearTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canAcceptDrag = (types: readonly string[]) =>
    types.includes("Files") || types.includes("text/uri-list") || types.includes("text/plain");

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    clearDragActive();
    if (!canAcceptDrag(Array.from(event.dataTransfer.types))) return;
    const files = event.dataTransfer.files;
    if (files && files.length) {
      void addFiles(files);
      return;
    }
    const dropped =
      event.dataTransfer.getData("application/x-vvc-path") ||
      event.dataTransfer.getData("text/plain") ||
      "";
    if (addLocalPath(dropped)) return;
    const html = event.dataTransfer.getData("text/html");
    const htmlSrc = /<img[^>]+src=["'](https?:\/\/[^"']+)/i.exec(html)?.[1] || "";
    const uri = event.dataTransfer.getData("text/uri-list") || dropped || htmlSrc;
    if (!addLink(uri)) setError("Chỉ nhận ảnh, liên kết http/https hoặc đường dẫn tệp/thư mục khi kéo vào ô nhập.");
  };

  const send = async (override?: string, resend = false) => {
    const text = (override ?? input).trim();
    const files = resend ? [] : attachments;
    if ((!text && !files.length) || busy) return;
    setError(null);
    setContinuePrompt("");
    setModelOpen(false);
    setSkillOpen(false);
    stopSpeaking();

    let inf = info;
    let chosen = model;
    try {
      if (!inf || !(await isHealthy(inf))) {
        setStatus("Đang khởi động Bridge…");
        inf = await ensureSidecar();
        setInfo(inf);
      }
      let answerLabel = models.find((m) => m.id === chosen)?.label || chosen;
      if (!models.length) {
        const list = await getModels(inf);
        setModels(list.models);
        setModelErrors(list.errors);
        const preferred = pickModel(list.models);
        chosen = preferred?.id ?? "";
        answerLabel = list.models.find((m) => m.id === chosen)?.label || chosen;
        setModel(chosen);
      }
      if (!chosen) throw new Error("Chưa có model để trả lời. Kiểm tra khóa API hoặc Ollama.");

      const linkUrls = files.filter((a) => a.kind === "text" && a.text).map((a) => a.text as string);
      const pathUrls = files.filter((a) => a.kind === "path" && a.text).map((a) => a.text as string);
      const fallback = linkUrls.length
        ? `Hãy đọc liên kết: ${linkUrls.join(" ")}`
        : pathUrls.length
          ? `Hãy xử lý tệp/thư mục tôi vừa kéo vào: ${pathUrls.join(" ")}`
          : "(Đã đính kèm nội dung)";
      const linkNote = linkUrls.map((url) => `Liên kết cần đọc: ${url}`).join(String.fromCharCode(10));
      const turn = messages.filter((message) => message.role === "user").length + 1;
      const userMsg: ChatMessage = {
        role: "user",
        content: [text, linkNote].filter(Boolean).join(String.fromCharCode(10)) || fallback,
        attachments: files.length ? files : undefined,
        createdAt: Date.now(),
        id: shortMessageId(),
        turn,
      };
      const assistantIndex = messages.length + 1;
      const payload = [...messages, userMsg];
      const thinkingStart = Date.now();
      let firstContentAt = 0;
      setMessages([...payload, {
        role: "assistant",
        content: "",
        model: answerLabel,
        id: shortMessageId(),
        turn,
        thinking: "",
        thinkingMs: 0,
        createdAt: Date.now(),
      }]);
      if (!resend) {
        setInput("");
        setAttachments([]);
        setEditIndex(null);
        setEditText("");
      }
      stickToBottom.current = true;
      setBusy(true);
      setStatus("");

      const ctrl = new AbortController();
      ctrlRef.current = ctrl;
      const updateAssistant = (content: string) => {
        if (content && !firstContentAt) firstContentAt = Date.now();
        setMessages((prev) =>
          prev.map((m, i) => (i === assistantIndex ? { ...m, content } : m)),
        );
      };

      const finalText = await streamChat(inf, chosen, payload, {
        signal: ctrl.signal,
        webSearch: options.webSearch,
        browserControl: options.browserControl,
        guideOnly: options.guideOnly,
        sessionId,
        onText: updateAssistant,
        onEvent: (ev: StreamEvent) => {
          if (ev.type === "status" && ev.text) {
            setStatus(ev.kind === "fail" ? `Lỗi: ${ev.text}` : ev.text);
            if (ev.kind === "fail" && interruptedText(ev.text)) {
              setContinuePrompt((current) => current || "Kết nối bị gián đoạn. Bấm Tiếp tục để làm tiếp.");
            }
          }
          if (ev.type === "context") {
            setContextStats({
              used: Number(ev.used || 0),
              limit: Number(ev.limit || 0),
              window: Number(ev.window || 0),
              percent: Number(ev.percent || 0),
              dropped: Number(ev.dropped || 0),
            });
          }
          if (ev.type === "skill_run") {
            setSkillRun(ev.run ?? null);
            if (ev.run?.message) {
              setStatus(ev.run.skill ? `Skill /${ev.run.skill} · ${ev.run.message}` : ev.run.message);
            }
          }
          if (ev.type === "approval_request" && ev.id) {
            const args = (ev.arguments || {}) as Record<string, unknown>;
            setApproval({
              id: ev.id,
              tool: ev.tool || "Công cụ",
              path: typeof args.path === "string"
                ? args.path
                : typeof args.source === "string"
                  ? args.source
                  : "",
              reason: ev.reason || "Cần bạn cho phép thao tác này.",
              summary: ev.summary || "",
              preview: ev.preview || "",
            });
            setStatus("Đang chờ bạn phê duyệt thao tác…");
          }
          if (ev.type === "approval_result") {
            setApproval(null);
          }
          if (ev.type === "desktop_action") {
            setDesktopActive(!!ev.active);
          }
          if (ev.type === "thinking" && ev.text) {
            setMessages((prev) =>
              prev.map((m, i) =>
                i === assistantIndex
                  ? { ...m, thinking: (String(m.thinking || "") + ev.text).slice(0, 20000) }
                  : m,
              ),
            );
          }
          if (ev.type === "continue_request") {
            setContinuePrompt((current) => current || ev.text || "Bạn có muốn tôi tiếp tục không?");
          }
          if (ev.type === "tool_image" && ev.path && inf) {
            const src = localImageUrl(inf, ev.path);
            setMessages((prev) =>
              prev.map((message, index) =>
                index === assistantIndex
                  ? {
                      ...message,
                      attachments: [
                        ...(message.attachments || []),
                        {
                          name: ev.name || "Ảnh chụp màn hình",
                          kind: "image" as const,
                          mime: "image/png",
                          url: src,
                        },
                      ],
                    }
                  : message,
              ),
            );
          }
          if (ev.type === "guide_update") {
            if (ev.active === false) setGuide(null);
            else if (ev.instruction) {
              setGuide({
                title: ev.title || "Hướng dẫn",
                instruction: ev.instruction,
                step: Number(ev.step || 1),
                total: Number(ev.total || 1),
              });
            }
          }
          if (ev.type === "file_view" && ev.path) {
            onOpenFile?.(ev.path);
          }
          if (ev.type === "file_change" && ev.id) {
            setLastChange({
              id: ev.id,
              ts: new Date().toISOString(),
              tool: ev.tool || "",
              action: ev.action || "",
              path: ev.path || "",
              dest: ev.dest || "",
              backup: "",
              before_hash: "",
              after_hash: "",
              summary: ev.summary || "",
              undone: 0,
              undone_at: "",
            });
            if (ev.path) onFileChange?.(ev.path);
          }
        },
      });
      setMessages((prev) =>
        prev.map((m, i) =>
          i === assistantIndex
            ? {
                ...m,
                content: finalText,
                createdAt: Date.now(),
                thinkingMs: m.thinking
                  ? Math.max(0, (firstContentAt || Date.now()) - thinkingStart)
                  : 0,
              }
            : m,
        ),
      );
      setMessages((prev) => {
        // Giữ ảnh của lượt người dùng gần nhất để các câu hỏi tiếp theo ("ảnh này") vẫn dùng được.
        let keepImageIndex = -1;
        for (let i = prev.length - 1; i >= 0; i -= 1) {
          const hasImage = prev[i].attachments?.some(
            (a) => a.kind === "image" || a.kind === "image_url",
          );
          if (prev[i].role === "user" && hasImage) {
            keepImageIndex = i;
            break;
          }
        }
        return prev.map((m, i) =>
          i === prev.length - 1
            ? m
            : {
                ...m,
                attachments: m.attachments?.map((a) =>
                  i === keepImageIndex && (a.kind === "image" || a.kind === "image_url")
                    ? a
                    : { name: a.name, kind: "omitted" as const },
                ),
              },
        );
      });
      setStatus("");
      if (options.autoRead && finalText.trim()) speak(finalText, assistantIndex);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatus("Đã dừng.");
      } else {
        const text = errText(err);
        setError(text);
        if (interruptedText(text)) {
          setContinuePrompt("Kết nối bị gián đoạn. Bấm Tiếp tục để làm tiếp.");
        }
        setMessages((prev) => {
          const copy = [...prev];
          const last = copy[copy.length - 1];
          if (last?.role === "assistant" && !last.content) {
            copy[copy.length - 1] = {
              ...last,
              content: "(Không nhận được trả lời)",
              createdAt: Date.now(),
            };
          }
          return copy;
        });
      }
    } finally {
      setBusy(false);
      setApproval(null);
      setApprovalBusy(false);
      setDesktopActive(false);
      ctrlRef.current = null;
    }
  };

  const skillMatches = useMemo(
    () => skills.filter((item) => item.name.includes(skillQuery)),
    [skills, skillQuery],
  );

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("vvc-chat-busy", { detail: { busy } }));
  }, [busy]);

  useEffect(() => {
    setContextStats(null);
  }, [sessionId]);

  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const interruptSignature = lastAssistant
    ? `${lastAssistant.id || ""}|${String(lastAssistant.content || "").length}|${String(lastAssistant.content || "").slice(-120)}`
    : "";
  const interruptedLast =
    !busy &&
    !!lastAssistant &&
    interruptedText(String(lastAssistant.content || "")) &&
    interruptSignature !== dismissedInterrupt;

  const updateInput = (value: string) => {
    setInput(value);
    const hit = /^\/([a-z0-9_-]*)$/i.exec(value);
    setSkillOpen(!!hit);
    if (hit) {
      setSkillQuery(hit[1].toLowerCase());
      setSkillIndex(0);
    }
  };

  const chooseSkill = (name: string) => {
    setInput(`/${name} `);
    setSkillOpen(false);
    setSkillIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (skillOpen && skillMatches.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSkillIndex((index) => (index + 1) % skillMatches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSkillIndex((index) => (index - 1 + skillMatches.length) % skillMatches.length);
        return;
      }
      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
        e.preventDefault();
        chooseSkill(skillMatches[skillIndex]?.name ?? skillMatches[0].name);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSkillOpen(false);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const dotTitle = status || (info ? `Bridge cổng ${info.port}` : "Chưa kết nối");
  const selectedModel = models.find((m) => m.id === model);
  const modelLabel = selectedModel?.label || (models.length ? "Chọn model" : "Chưa có model");
  const chooseModel = (id: string) => {
    setModel(id);
    try {
      localStorage.setItem("vvc-model", id);
    } catch {
      // chỉ giữ trong phiên này
    }
    setModelOpen(false);
    setModelQuery("");
  };

  return (
    <div className="chat">
      {error && (
        <div className="chat-error">
          <span>{error}</span>
          <button type="button" className="chat-retry" onClick={() => void retryConnection()}>
            Tải lại
          </button>
          <button
            type="button"
            className="chat-notice-close"
            title="Đóng thông báo"
            aria-label="Đóng thông báo"
            onClick={() => setError(null)}
          >
            ×
          </button>
        </div>
      )}
      {!error && !models.length && modelErrorsText && !modelsWarningDismissed && (
        <div className="chat-warn">
          <span>
            Chưa có model dùng được · {modelErrorsText}
            <button type="button" className="link" onClick={() => void reloadModels()}>
              Thử lại
            </button>
          </span>
          <button
            type="button"
            className="chat-notice-close"
            title="Đóng thông báo"
            aria-label="Đóng thông báo"
            onClick={() => setModelsWarningDismissed(true)}
          >
            ×
          </button>
        </div>
      )}

      <div
        className="messages"
        ref={messagesRef}
        onScroll={() => {
          const el = messagesRef.current;
          if (!el) return;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {!messages.length && (
          <div className="chat-empty">
            <div className="chat-empty-logo">
              <img src={logoUrl} alt="Trợ Lý Vvc" draggable={false} />
            </div>
            <div className="chat-empty-title">Trợ Lý Vvc</div>
            <p className="chat-empty-greeting">Xin chào! Tôi có thể giúp gì cho bạn hôm nay?</p>
          </div>
        )}
        {messages.map((m, i) => {
          const shown = m.role === "assistant" ? cleanAssistantContent(m.content) : m.content;
          return (
          <div className={`msg ${m.role}`} key={i}>
            {!!m.attachments?.length && (
              <div className="msg-files">
                {m.attachments.map((a, j) => {
                  const src =
                    a.url ||
                    (a.kind === "image" && a.base64
                      ? `data:${a.mime || "image/png"};base64,${a.base64}`
                      : "");
                  return src ? (
                    <a key={j} className="msg-image" href={src} target="_blank" rel="noopener noreferrer">
                      <img src={src} alt={a.name} />
                    </a>
                  ) : a.kind === "text" ? (
                    <span key={j}>🔗 {a.name}</span>
                  ) : a.kind === "path" ? (
                    <span key={j} title={a.text}>📁 {a.name}</span>
                  ) : (
                    <span key={j}>🖼 {a.name}</span>
                  );
                })}
              </div>
            )}
            {m.role === "assistant" ? (
              <>
                {(!!m.thinking || (busy && i === messages.length - 1 && !m.content)) && (
                  <ThinkingBlock
                    text={m.thinking || ""}
                    live={busy && i === messages.length - 1}
                    ms={m.thinkingMs}
                    startedAt={m.createdAt}
                  />
                )}
                {!!shown && <Markdown text={shown} />}
                {busy && i === messages.length - 1 && (
                  <span className="typing-indicator" aria-label="Đang trả lời">
                    <span />
                    <span />
                    <span />
                  </span>
                )}
                {!!shown && !(busy && i === messages.length - 1) && (
                  <div className="msg-meta">
                    <span className="msg-info">
                      {!!m.id && <span className="msg-id" title={`ID câu trả lời: ${m.id}`}>#{m.id}</span>}
                      {!!m.model && <span className="msg-model" title={m.model}>{m.model}</span>}
                      {!!m.createdAt && <span className="msg-time">{messageTime(m.createdAt)}</span>}
                    </span>
                    <button
                      type="button"
                      className="msg-action"
                      title={copiedKey === i ? "Đã sao chép" : "Sao chép câu trả lời"}
                      aria-label={copiedKey === i ? "Đã sao chép" : "Sao chép câu trả lời"}
                      onClick={() => void copyMessage(i, shown)}
                    >
                      {copiedKey === i ? (
                        <svg {...iconProps} aria-hidden="true">
                          <path d="m5 12 4 4L19 6" />
                        </svg>
                      ) : (
                        <svg {...iconProps} aria-hidden="true">
                          <rect x="9" y="9" width="11" height="11" rx="2" />
                          <path d="M5 15V5a2 2 0 0 1 2-2h10" />
                        </svg>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`msg-action ${speakingKey === i ? "speaking" : ""}`}
                      title={speakingKey === i ? "Dừng đọc" : "Đọc câu trả lời"}
                      aria-label={speakingKey === i ? "Dừng đọc" : "Đọc câu trả lời"}
                      onClick={() => (speakingKey === i ? stopSpeaking() : speak(shown, i))}
                    >
                      {speakingKey === i ? (
                        <>
                          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <rect x="6" y="6" width="12" height="12" rx="2" />
                          </svg>
                          <span className="speech-dot" aria-hidden="true" />
                        </>
                      ) : (
                        <svg {...iconProps} aria-hidden="true">
                          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
                          <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
                        </svg>
                      )}
                    </button>
                  </div>
                )}
              </>
            ) : editIndex === i ? (
              <>
                <textarea
                  ref={editRef}
                  className="msg-edit-input"
                  rows={1}
                  value={editText}
                  autoFocus
                  onChange={(e) => setEditText(e.target.value)}
                />
                <div className="msg-edit-actions">
                  <button type="button" onClick={cancelEdit}>
                    Hủy
                  </button>
                  <button type="button" className="primary" disabled={!editText.trim()} onClick={saveEdit}>
                    Lưu
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="msg-text">{m.content}</div>
                <div className="msg-meta">
                  <span className="msg-info">
                    {!!m.id && (
                      <span className="msg-id" title={`ID câu hỏi: ${m.id}`}>
                        {m.turn ? `Câu ${m.turn} · ` : ""}#{m.id}
                      </span>
                    )}
                    {!!m.createdAt && <span className="msg-time">{messageTime(m.createdAt)}</span>}
                  </span>
                  <button
                    type="button"
                    className="msg-action"
                    title={copiedKey === i ? "Đã sao chép" : "Sao chép câu hỏi"}
                    aria-label={copiedKey === i ? "Đã sao chép" : "Sao chép câu hỏi"}
                    onClick={() => void copyMessage(i, m.content)}
                  >
                    {copiedKey === i ? (
                      <svg {...iconProps} aria-hidden="true">
                        <path d="m5 12 4 4L19 6" />
                      </svg>
                    ) : (
                      <svg {...iconProps} aria-hidden="true">
                        <rect x="9" y="9" width="11" height="11" rx="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    )}
                  </button>
                  <button
                    type="button"
                    className="msg-action"
                    title="Sửa trực tiếp câu hỏi này"
                    aria-label="Sửa câu hỏi"
                    onClick={() => startEdit(i)}
                  >
                    <svg {...iconProps} aria-hidden="true">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="msg-action"
                    title="Gửi lại câu hỏi này trong phiên hiện tại"
                    aria-label="Gửi lại câu hỏi"
                    disabled={busy}
                    onClick={() => void send(m.content, true)}
                  >
                    <svg {...iconProps} aria-hidden="true">
                      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                      <path d="M21 3v5h-5" />
                    </svg>
                  </button>
                </div>
              </>
            )}
          </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="composer-wrap">
        {approval && (
          <div className="approval-card" role="alertdialog" aria-label="Yêu cầu phê duyệt thao tác tệp">
            <div className="approval-head">
              <strong>{toolLabel(approval.tool)}</strong>
              <span>Chờ bạn cho phép</span>
            </div>
            {approval.summary && <div className="approval-summary">{approval.summary}</div>}
            {!!approval.path && <div className="approval-path">{approval.path}</div>}
            <p>{approval.reason}</p>
            {!!approval.preview && (
              <div className="approval-diff" role="region" aria-label="Xem trước thay đổi">
                {diffLines(approval.preview).map((line, index) => (
                  <span className={`diff-${line.kind}`} key={index}>
                    {line.text || " "}
                  </span>
                ))}
              </div>
            )}
            <div className="approval-actions">
              <button type="button" disabled={approvalBusy} onClick={() => void respondApproval(false)}>
                Từ chối
              </button>
              <button
                type="button"
                className="primary"
                disabled={approvalBusy || !info}
                onClick={() => void respondApproval(true)}
              >
                {approvalBusy
                  ? "Đang gửi…"
                  : ["write_file", "edit_file", "move", "delete"].includes(approval.tool)
                    ? "Đồng ý và thực hiện"
                    : "Cho phép một lần"}
              </button>
            </div>
          </div>
        )}
        {lastChange && (
          <div className="change-bar">
            <span title={lastChange.path}>
              Đã thay đổi: {lastChange.summary || lastChange.path}
            </span>
            <button type="button" disabled={undoBusy || !info} onClick={() => void undoLastChange()}>
              {undoBusy ? "Đang hoàn tác…" : "Hoàn tác"}
            </button>
            <button
              type="button"
              className="chat-notice-close"
              title="Đóng thông báo"
              aria-label="Đóng thông báo"
              onClick={() => setLastChange(null)}
            >
              ×
            </button>
          </div>
        )}
        {(continuePrompt || interruptedLast) && (
          <div className="continue-card">
            <p>{continuePrompt || "Lần trả lời trước bị gián đoạn. Bấm Tiếp tục để làm tiếp."}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDismissedInterrupt(interruptSignature);
                setContinuePrompt("");
                void send("Tiếp tục");
              }}
            >
              Tiếp tục
            </button>
            <button
              type="button"
              className="chat-notice-close"
              title="Đóng thông báo"
              aria-label="Đóng thông báo"
              onClick={() => {
                setDismissedInterrupt(interruptSignature);
                setContinuePrompt("");
              }}
            >
              ×
            </button>
          </div>
        )}
        {guide && (
          <div className="guide-bar">
            <div className="guide-bar-text">
              <strong>Bước {guide.step}/{guide.total} — {guide.title}</strong>
              <p>{guide.instruction}</p>
            </div>
            <button type="button" onClick={() => void stopGuideNow()}>
              Dừng hướng dẫn
            </button>
          </div>
        )}
        {desktopActive && (
          <div className="desktop-stop-bar">
            <span>Trợ lý đang tự thao tác trên thiết bị…</span>
            <button type="button" onClick={() => void stopDesktopNow()}>
              Dừng khẩn cấp
            </button>
          </div>
        )}
        {skillRun && (
          <div className={`skill-run-panel state-${skillRun.state}`} aria-live="polite">
            <div className="skill-run-head">
              <span className="skill-run-title">/{skillRun.skill}</span>
              <span className="skill-run-count">
                Bước {Math.min(skillRun.current + 1, skillRun.total)}/{skillRun.total}
              </span>
              <span className={`skill-run-state state-${skillRun.state}`}>
                {SKILL_STATE_LABEL[skillRun.state] || skillRun.state}
              </span>
              <span className="skill-run-actions">
                {(skillRun.state === "running" || skillRun.state === "needs_user") && (
                  <button type="button" className="skill-run-stop" onClick={stop}>Dừng</button>
                )}
                {skillRun.canRollback && skillRun.state !== "running" && (
                  <button
                    type="button"
                    disabled={rollbackBusy}
                    onClick={() => void rollbackCurrentRun()}
                  >
                    {rollbackBusy ? "Đang hoàn tác…" : "Hoàn tác"}
                  </button>
                )}
                <button
                  type="button"
                  className="skill-run-close"
                  title="Ẩn báo cáo skill"
                  aria-label="Ẩn báo cáo skill"
                  onClick={() => setSkillRun(null)}
                >×</button>
              </span>
            </div>
            <div className="skill-run-steps">
              {skillRun.steps.map((step, index) => (
                <span
                  key={step.id}
                  className={`skill-run-step ${step.status}`}
                  title={`${index + 1}. ${step.title}${step.error ? " — " + step.error : ""}`}
                >
                  <b>{SKILL_STEP_ICON[step.status] || "○"}</b>
                  <span>{step.title}</span>
                </span>
              ))}
            </div>
            {skillRun.message && <div className="skill-run-message">{skillRun.message}</div>}
          </div>
        )}
        {status && <div className="chat-status-line">{status}</div>}
        {!!attachments.length && (
          <div className="attach-row">
            {attachments.map((a, i) => (
              <span className="file-chip" key={`${a.name}-${i}`}>
                {a.kind === "image" && a.base64 ? (
                  <img
                    className="attach-thumb"
                    src={`data:${a.mime || "image/png"};base64,${a.base64}`}
                    alt={a.name}
                  />
                ) : a.kind === "image_url" ? (
                  <span className="name">🖼 {a.name}</span>
                ) : a.kind === "text" ? (
                  <span className="name">🔗 {a.name}</span>
                ) : a.kind === "path" ? (
                  <span className="name" title={a.text}>📁 {a.name}</span>
                ) : (
                  <span className="name">🖼 {a.name}</span>
                )}
                <button
                  type="button"
                  aria-label={`Bỏ ${a.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((_, k) => k !== i))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <div
          className={`composer-box ${busy ? "busy" : ""} ${dragActive ? "drop-active" : ""}`}
          onDragEnter={(event) => {
            if (canAcceptDrag(Array.from(event.dataTransfer.types))) {
              event.preventDefault();
              keepDragActive();
            }
          }}
          onDragOver={(event) => {
            if (canAcceptDrag(Array.from(event.dataTransfer.types))) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              keepDragActive();
            }
          }}
          onDragLeave={(event) => {
            const next = event.relatedTarget as Node | null;
            if (!next || !event.currentTarget.contains(next)) clearDragActive();
          }}
          onDrop={handleDrop}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          {dragActive && (
            <div className="composer-dropzone" aria-hidden="true">
              <strong>Thả tệp hoặc đường dẫn vào ô nhập</strong>
              <span>Ảnh/video, liên kết, tệp/thư mục · tối đa 4 mục</span>
            </div>
          )}
          {skillOpen && (
            <div className="skill-suggest" role="listbox" aria-label="Gợi ý skill">
              {skillMatches.length ? (
                skillMatches.map((item, index) => (
                  <button
                    key={item.name}
                    type="button"
                    role="option"
                    aria-selected={index === skillIndex}
                    className={`skill-suggest-item ${index === skillIndex ? "active" : ""}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseSkill(item.name)}
                  >
                    <span className="skill-suggest-name">/{item.name}</span>
                    <span className="skill-suggest-desc">{item.description || "Skill"}</span>
                    <span className="skill-suggest-ver">v{item.version}</span>
                  </button>
                ))
              ) : (
                <div className="skill-suggest-empty">Không có skill phù hợp.</div>
              )}
              <div className="skill-suggest-hint">Enter để chọn · thêm --dry-run để xem trước</div>
            </div>
          )}
          <div className="composer-input-row">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            placeholder="Nhập tin nhắn…"
            aria-label="Nhập tin nhắn"
            onChange={(e) => updateInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.items)
                .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
                .map((item) => item.getAsFile())
                .filter((file): file is File => !!file);
              if (files.length) {
                event.preventDefault();
                void addFiles(files);
              }
            }}
            disabled={busy}
          />
          </div>
          <div className="composer-tools-row">
          <button
            type="button"
            className="icon-btn attach-btn"
            title="Đính kèm ảnh hoặc video"
            aria-label="Đính kèm ảnh hoặc video"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            <svg {...iconProps}>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-btn summary-btn"
            title="Tóm tắt ngữ cảnh và mở phiên mới (tiết kiệm token)"
            aria-label="Tóm tắt ngữ cảnh và mở phiên mới"
            disabled={busy || summarizing || !messages.length || !onForkSession}
            onClick={() => void summarizeToNew()}
          >
            <svg {...iconProps}>
              <path d="M4 7h11M12 4l3 3-3 3" />
              <path d="M20 17H9M12 14l-3 3 3 3" />
            </svg>
          </button>
          {contextStats && contextStats.limit > 0 && (
            <span
              className={`context-ring${contextStats.percent >= 90 ? " danger" : contextStats.percent >= 75 ? " warn" : ""}`}
              tabIndex={0}
              aria-label={`Ngữ cảnh ${contextStats.percent}%`}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle className="context-ring-track" cx="12" cy="12" r="9.5" />
                <circle
                  className="context-ring-fill"
                  cx="12"
                  cy="12"
                  r="9.5"
                  strokeDasharray="59.69"
                  strokeDashoffset={59.69 * (1 - Math.min(100, contextStats.percent) / 100)}
                />
              </svg>
              <span className="context-ring-text">{contextStats.percent}</span>
              <span className="context-ring-tip" role="tooltip">
                Ngữ cảnh model {contextStats.window.toLocaleString("vi-VN")} token · dùng ~
                {contextStats.used.toLocaleString("vi-VN")} / {contextStats.limit.toLocaleString("vi-VN")} khả dụng
                {contextStats.dropped > 0 ? ` · đã nén ${contextStats.dropped} mục` : ""}
              </span>
            </span>
          )}
          <div className="chat-model" ref={modelRef}>
            <button
              type="button"
              className="model-combo-btn"
              disabled={busy || !models.length}
              aria-haspopup="listbox"
              aria-expanded={modelOpen}
              aria-label="Chọn model"
              title={dotTitle}
              onClick={() => {
                setModelQuery("");
                setModelOpen((open) => !open);
              }}
            >
              <span className={`dot ${info && !error ? "ok" : error ? "off" : "wait"}`} />
              <span className="model-combo-label">{modelLabel}</span>
              <svg className="chev" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {modelOpen && (
              <div className="model-pop" role="listbox" aria-label="Danh sách model">
                <div className="combo-search">
                  <svg {...iconProps} aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    ref={modelSearchRef}
                    type="search"
                    value={modelQuery}
                    placeholder="Tìm nhanh model…"
                    aria-label="Tìm nhanh model"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setModelQuery(e.target.value)}
                  />
                </div>
                <div className="model-list">
                  {filteredGroups.length ? (
                    filteredGroups.map(([label, items]) => (
                      <div key={label}>
                        <div className="model-group-head">
                          {label}
                          <span>{items.length}</span>
                        </div>
                        {items.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            role="option"
                            aria-selected={m.id === model}
                            className={`model-opt ${m.id === model ? "active" : ""}`}
                            onClick={() => chooseModel(m.id)}
                          >
                            <span className="model-opt-label">{m.label}</span>
                            {isVisionModel(m) && (
                              <span className="model-vision" title="Nhận ảnh đầu vào (theo metadata nhà cung cấp)">ảnh</span>
                            )}
                          </button>
                        ))}
                      </div>
                    ))
                  ) : (
                    <div className="model-empty">Không tìm thấy model phù hợp</div>
                  )}
                </div>
                <div className="model-note">
                  Nhãn “ảnh” = metadata nhà cung cấp xác nhận nhận ảnh đầu vào. Model không có nhãn vẫn được gửi thử;
                  nếu nhà cung cấp báo không nhận ảnh, app sẽ hiển thị đúng lý do.
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            className={`send ${busy ? "stop" : ""}`}
            title={busy ? "Dừng" : "Gửi (Enter)"}
            aria-label={busy ? "Dừng" : "Gửi"}
            onClick={() => (busy ? stop() : void send())}
          >
            {busy ? (
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            ) : (
              <svg {...iconProps} aria-hidden="true">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            )}
          </button>
          </div>
        </div>
      </div>
    </div>
  );
}