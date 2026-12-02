import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { check as checkForUpdate } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import "./router.css";
import {
  clearAudit,
  clearFileChanges,
  ensureSidecar,
  getAudit,
  getFileChanges,
  getModels,
  getImageOptions,
  getImageModels,
  getSkills,
  importSkillText,
  deleteSkill,
  listTtsVoices,
  openSpeechSettings,
  speakTts,
  selectImageModel,
  getProviderVisibility,
  setProviderVisibility,
  getToolPolicy,
  getRouterBenchmark,
  getToolRegistry,
  setToolPolicy as saveToolPolicy,
  stopSidecar,
  undoFileChange,
  type AuditEntry,
  type FileChange,
  type ModelInfo,
  type ImageProviderOption,
  type ProviderVisibility,
  type SkillInfo,
  type SkillImportResult,
  type ToolPolicy,
  type RouterBenchmark,
  type RouterRegistry,
  type RouterTool,
  type TtsVoice,
} from "./lib/bridge";
import type { RuntimeOptions } from "./lib/prefs";
import { APP_VERSION, EXTENSION_VERSION } from "./version";
import NetworkPanel from "./components/NetworkPanel";
import {
  copyText,
  deleteSecret,
  getAppInfo,
  getSecretStatus,
  getSettings,
  pickFolder,
  setBackgroundMode,
  setSecret,
  setShortcut,
  backupAppState,
  listAppBackups,
  restoreAppState,
  type AppInfo,
  type AppSettings,
  type BackupInfo,
  type SecretStatus,
} from "./lib/window";

export type Tab = "general" | "keys" | "skills" | "permissions" | "router" | "network" | "update";

const TAB_LABEL: Record<Tab, string> = {
  general: "Chung",
  keys: "Khóa API",
  skills: "Skill",
  permissions: "Quyền",
  router: "Định tuyến",
  network: "Mạng & VPN",
  update: "Cập nhật",
};

const KEY_URLS: Record<string, string> = {
  OPENAI_API_KEY: "https://platform.openai.com/api-keys",
  ANTHROPIC_API_KEY: "https://console.anthropic.com/settings/keys",
  GEMINI_API_KEY: "https://aistudio.google.com/app/apikey",
  OPENROUTER_API_KEY: "https://openrouter.ai/keys",
  GROQ_API_KEY: "https://console.groq.com/keys",
  KIRA_API_KEY: "https://kiraai.vn/",
  QIANWEN_API_KEY: "https://platform.qianwenai.com/pricing/api",
  MISTRAL_API_KEY: "https://console.mistral.ai/api-keys",
  DEEPSEEK_API_KEY: "https://platform.deepseek.com/api_keys",
  XAI_API_KEY: "https://console.x.ai/",
  TOGETHER_API_KEY: "https://api.together.xyz/settings/api-keys",
  AZURE_SPEECH_KEY: "https://portal.azure.com/",
  TAVILY_API_KEY: "https://app.tavily.com/home",
  BRAVE_API_KEY: "https://api.search.brave.com/app/keys",
  SERPER_API_KEY: "https://serper.dev/dashboard",
  SEARXNG_URL: "https://searx.space/",
  META_PAGE_ID: "https://business.facebook.com/settings/pages",
  META_PAGE_ACCESS_TOKEN: "https://developers.facebook.com/tools/explorer/",
  META_APP_SECRET: "https://developers.facebook.com/apps/",
};

const SECRET_HINTS: Record<string, string> = {
  AZURE_SPEECH_KEY: "Tạo Azure AI Speech resource, chọn region (mặc định app dùng southeastasia), dán key vào đây. Giọng Azure sẽ được kiểm tra khi mở ô chọn giọng.",
  SEARXNG_URL: "Địa chỉ máy chủ SearXNG của bạn, ví dụ https://searx.example.com — đây là URL, không phải API key. Có thể để trống nếu dùng Tavily, Brave hoặc Serper.",
  META_PAGE_ID: "ID số của fanpage (không phải tên hiển thị).",
  META_PAGE_ACCESS_TOKEN: "Page Access Token có quyền pages_manage_posts.",
  META_APP_SECRET: "Chỉ cần khi ứng dụng Meta bật “Require App Secret”.",
};

function Hint({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxWidth: number } | null>(null);

  const show = () => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const margin = 8;
    const width = Math.min(260, window.innerWidth - margin * 2);
    let left = rect.left - 2;
    if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;
    left = Math.max(margin, left);
    const estimate = 140;
    let top = rect.bottom + 6;
    if (top + estimate > window.innerHeight - margin) top = rect.top - estimate - 6;
    top = Math.max(margin, top);
    setPos({ top, left, maxWidth: width });
  };

  const hide = () => setPos(null);

  return (
    <span
      ref={ref}
      className="hint-tip"
      tabIndex={0}
      role="note"
      onMouseEnter={show}
      onFocus={show}
      onMouseLeave={hide}
      onBlur={hide}
    >
      <span aria-hidden="true">?</span>
      {pos && (
        <span
          className="hint-tip-body"
          role="tooltip"
          style={{
            position: "fixed",
            top: pos.top,
            left: pos.left,
            right: "auto",
            bottom: "auto",
            maxWidth: pos.maxWidth,
            opacity: 1,
            visibility: "visible",
            transform: "none",
            zIndex: 200,
          }}
        >
          {children}
        </span>
      )}
    </span>
  );
}

interface VoiceChoice {
  id: string;
  name: string;
  fullName?: string;
  lang: string;
  source: "system" | "key";
  badge?: string;
  gender?: string;
}

function shortSystemVoiceName(name: string): string {
  const original = name.trim();
  let value = original
    .replace(/\s+-\s+[^-()]+\([^)]*\)\s*$/i, "")
    .replace(/\s+\([^)]*\)\s*$/i, "")
    .replace(/\s+-\s+[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)?\s*$/i, "")
    .trim();
  return value || original;
}

// Giữ kết quả dò TTS giữa các lần mở Cài đặt trong cùng phiên app.
// Không tự dò lại; chỉ dò khi người dùng bấm Tải lại.
let ttsVoiceCache: TtsVoice[] = [];

function parsePreviewVoice(id: string): {
  provider: string;
  model?: string;
  voice: string;
  region?: string;
} | null {
  if (id.startsWith("azure:")) {
    let region = "southeastasia";
    try {
      region = localStorage.getItem("vvc-azure-region") || region;
    } catch {
      // bỏ qua
    }
    return { provider: "azure", voice: id.slice("azure:".length), region };
  }
  const colon = id.indexOf(":");
  const pipe = id.indexOf("|");
  if (colon > 0 && pipe > colon + 1) {
    return {
      provider: id.slice(0, colon),
      model: id.slice(colon + 1, pipe),
      voice: id.slice(pipe + 1),
    };
  }
  return null;
}

function VoicePicker({
  value,
  voices,
  onChoose,
  onRefresh,
  onOpenSettings,
  onOpenKeys,
  keyBusy,
  onError,
}: {
  value: string;
  voices: VoiceChoice[];
  onChoose: (id: string) => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onOpenKeys: () => void;
  keyBusy: boolean;
  onError?: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [popPos, setPopPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const previewRun = useRef(0);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const stopPreview = () => {
    previewRun.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = "";
      } catch {
        // bỏ qua
      }
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setPreviewing(null);
  };

  const togglePreview = async (voice: VoiceChoice) => {
    if (previewing === voice.id) {
      stopPreview();
      return;
    }
    stopPreview();
    const run = previewRun.current;
    setPreviewing(voice.id);
    const sample = "Xin chào, đây là giọng đọc thử.";
    if (voice.source === "system") {
      if (!("speechSynthesis" in window)) {
        setPreviewing(null);
        onError?.("Thiết bị không hỗ trợ đọc bằng giọng hệ thống.");
        return;
      }
      const synth = window.speechSynthesis;
      const found = synth.getVoices().find((item) => item.voiceURI === voice.id);
      if (!found) {
        setPreviewing(null);
        onError?.("Không tìm thấy giọng này trên máy.");
        return;
      }
      const utterance = new SpeechSynthesisUtterance(sample);
      utterance.voice = found;
      utterance.lang = found.lang;
      utterance.rate = 1;
      utterance.onend = () => {
        if (previewRun.current === run) setPreviewing(null);
      };
      utterance.onerror = () => {
        if (previewRun.current === run) setPreviewing(null);
      };
      synth.speak(utterance);
      return;
    }

    const parsed = parsePreviewVoice(voice.id);
    if (!parsed) {
      setPreviewing(null);
      onError?.("Không xác định được giọng từ key.");
      return;
    }
    try {
      const sidecar = await ensureSidecar();
      if (previewRun.current !== run) return;
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const blob = await speakTts(sidecar, sample, parsed, controller.signal);
      previewAbortRef.current = null;
      if (previewRun.current !== run) return;
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => {
        if (previewRun.current !== run) return;
        if (previewUrlRef.current === url) {
          URL.revokeObjectURL(url);
          previewUrlRef.current = null;
        }
        if (previewAudioRef.current === audio) previewAudioRef.current = null;
        setPreviewing(null);
      };
      audio.onerror = () => {
        if (previewRun.current !== run) return;
        stopPreview();
        onError?.("Không phát được audio thử giọng.");
      };
      await audio.play();
    } catch (err) {
      if (previewRun.current !== run) return;
      previewAbortRef.current = null;
      stopPreview();
      onError?.(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!open) stopPreview();
  }, [open]);

  useEffect(() => () => stopPreview(), []);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setPopPos(null);
      return;
    }
    const place = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 8;
      const width = Math.min(320, window.innerWidth - margin * 2);
      const maxHeight = Math.min(430, window.innerHeight - margin * 2);
      let left = rect.right - width;
      left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
      let top = rect.bottom + 6;
      if (top + maxHeight > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - maxHeight - 6);
      }
      setPopPos({ top, left, width, maxHeight });
    };
    place();
    const onDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.clearTimeout(timer);
    };
  }, [open]);

  const current = voices.find((voice) => voice.id === value);
  const label = current
    ? `${current.name} · ${current.lang}`
    : value.includes("|") || value.startsWith("azure:")
      ? `${value.split("|")[0].replace(/^[^:]+:/, "")} · giọng từ key (không khả dụng)`
      : "Tự động (hệ thống)";
  const needle = query.trim().toLowerCase();
  const filtered = voices.filter(
    (voice) => !needle || `${voice.name} ${voice.lang}`.toLowerCase().includes(needle),
  );

  return (
    <div className="voice-picker" ref={wrapRef}>
      <button
        type="button"
        className={`voice-btn ${open ? "open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((state) => !state)}
      >
        <span className="voice-btn-label">{label}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && popPos && (
        <div
          className="voice-pop"
          role="dialog"
          aria-label="Chọn giọng đọc"
          style={{
            position: "fixed",
            top: popPos.top,
            left: popPos.left,
            right: "auto",
            bottom: "auto",
            width: popPos.width,
            maxHeight: popPos.maxHeight,
            overflow: "auto",
            zIndex: 150,
          }}
        >
          <div className="voice-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref={inputRef}
              value={query}
              placeholder="Tìm giọng đọc…"
              aria-label="Tìm giọng đọc"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="voice-list" role="listbox" aria-label="Danh sách giọng đọc">
            <button
              type="button"
              role="option"
              aria-selected={value === ""}
              className={`voice-opt ${value === "" ? "active" : ""}`}
              onClick={() => {
                onChoose("");
                setOpen(false);
              }}
            >
              <span className={`voice-check-box ${value === "" ? "checked" : ""}`} aria-hidden="true">
                {value === "" ? "✓" : ""}
              </span>
              <span className="voice-name">Tự động (hệ thống)</span>
            </button>
            {filtered.map((voice) => (
              <div className={`voice-opt-row ${voice.id === value ? "active" : ""}`} key={voice.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={voice.id === value}
                  className={`voice-opt ${voice.id === value ? "active" : ""}`}
                  title={voice.fullName || voice.name}
                  onClick={() => {
                    onChoose(voice.id);
                    setOpen(false);
                  }}
                >
                  <span className={`voice-check-box ${voice.id === value ? "checked" : ""}`} aria-hidden="true">
                    {voice.id === value ? "✓" : ""}
                  </span>
                  <span className="voice-name">{voice.name}</span>
                  {voice.source === "key" && <span className="voice-source">{voice.badge || "Key"}</span>}
                  <span className="voice-lang">{voice.lang}</span>
                </button>
                <button
                  type="button"
                  className={`voice-preview ${previewing === voice.id ? "playing" : ""}`}
                  title={previewing === voice.id ? "Dừng nghe thử" : "Nghe thử giọng"}
                  aria-label={previewing === voice.id ? "Dừng nghe thử" : `Nghe thử ${voice.name}`}
                  aria-pressed={previewing === voice.id}
                  onClick={() => void togglePreview(voice)}
                >
                  {previewing === voice.id ? (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="7" y="7" width="10" height="10" rx="2" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
                      <path d="M16.5 9.5a4 4 0 0 1 0 5" />
                      <path d="M19 7a7.5 7.5 0 0 1 0 10" />
                    </svg>
                  )}
                </button>
              </div>
            ))}
            {!filtered.length && <p className="voice-empty">Không tìm thấy giọng phù hợp.</p>}
            {keyBusy && <p className="voice-empty">Đang kiểm tra giọng từ khóa…</p>}
          </div>
          <div className="voice-footer">
            <p className="voice-footer-tip">
              Giọng từ key chỉ hiện sau khi đọc thử thành công. Giọng “đa ngữ” (Qianwen/OpenAI…) có thể đọc
              tiếng Việt với giọng lai — nghe thử trước khi chọn. Giọng trên máy luôn có sẵn; cài thêm trong
              Cài đặt Windows → Thời gian &amp; ngôn ngữ → Giọng nói.
            </p>
            <div className="voice-footer-actions">
              <button type="button" onClick={onRefresh}>Tải lại</button>
              <button type="button" onClick={onOpenKeys}>Khóa API</button>
              <button type="button" onClick={onOpenSettings}>Giọng Windows</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function formatAuditTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function ProviderEye({
  row,
  busy,
  onToggle,
}: {
  row?: ProviderVisibility;
  busy: boolean;
  onToggle: (row: ProviderVisibility) => void;
}) {
  if (!row?.configured) return null;
  return (
    <button
      type="button"
      className={`secret-eye ${row.hidden ? "hidden" : ""}`}
      title={row.hidden ? `Hiện ${row.label}` : `Ẩn ${row.label} khỏi ô chọn model và tạo ảnh`}
      aria-label={row.hidden ? `Hiện ${row.label}` : `Ẩn ${row.label}`}
      aria-pressed={row.hidden}
      disabled={busy}
      onClick={() => onToggle(row)}
    >
      {row.hidden ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 3l18 18" />
          <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
          <path d="M9.9 5.2A10.9 10.9 0 0 1 12 5c5 0 9 4 10 7a12.8 12.8 0 0 1-2.1 3.4M6.2 6.2A13 13 0 0 0 2 12c1 3 5 7 10 7 1.4 0 2.7-.3 3.9-.8" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12c1-3 5-7 10-7s9 4 10 7c-1 3-5 7-10 7S3 15 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )}
    </button>
  );
}

interface SettingsAppProps {
  options: RuntimeOptions;
  onChange: (patch: Partial<RuntimeOptions>) => void;
  onBack: () => void;
  onOpenExternal: (url: string) => Promise<void>;
  onOpenSkill?: (name: string) => void;
  initialTab?: Tab;
}

export default function SettingsApp({ options, onChange, onBack, onOpenExternal, onOpenSkill, initialTab }: SettingsAppProps) {
  const [settings, setSettings] = useState<AppSettings>({
    background_mode: false,
    shortcut: "shift+v",
  });
  const [secrets, setSecrets] = useState<SecretStatus[]>([]);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab ?? "general");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ port: number; models: ModelInfo[]; errors: Record<string, string> } | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState(() => {
    try {
      return localStorage.getItem("vvc-voice") || "";
    } catch {
      return "";
    }
  });
  const azureRegion = (() => {
    try {
      return localStorage.getItem("vvc-azure-region") || "southeastasia";
    } catch {
      return "southeastasia";
    }
  })();
  const [ttsVoices, setTtsVoices] = useState<TtsVoice[]>(ttsVoiceCache);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [toolPolicy, setToolPolicyState] = useState<ToolPolicy | null>(null);
  const [workspace, setWorkspace] = useState("");
  const [policyBusy, setPolicyBusy] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditConfirm, setAuditConfirm] = useState(false);
  const [changesConfirm, setChangesConfirm] = useState(false);
  const [copiedVar, setCopiedVar] = useState("");
  const [imageProviders, setImageProviders] = useState<ImageProviderOption[]>([]);
  const [imageProvider, setImageProvider] = useState("");
  const [imageModel, setImageModel] = useState("");
  const [imageMessage, setImageMessage] = useState("");
  const [providerRows, setProviderRows] = useState<ProviderVisibility[]>([]);
  const [visibilityBusy, setVisibilityBusy] = useState("");
  const [imageModelOptions, setImageModelOptions] = useState<string[]>([]);
  const [imageModelHint, setImageModelHint] = useState("");
  const [skillList, setSkillList] = useState<SkillInfo[]>([]);
  const [skillName, setSkillName] = useState("");
  const [skillText, setSkillText] = useState("");
  const [skillPreview, setSkillPreview] = useState<SkillImportResult | null>(null);
  const [skillMessage, setSkillMessage] = useState("");
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillPendingDelete, setSkillPendingDelete] = useState("");
  const skillFileRef = useRef<HTMLInputElement | null>(null);
  const [changes, setChanges] = useState<FileChange[]>([]);
  const [changeBusy, setChangeBusy] = useState(false);
  const [routerBench, setRouterBench] = useState<RouterBenchmark | null>(null);
  const [routerRegistry, setRouterRegistry] = useState<RouterRegistry | null>(null);
  const [routerBusy, setRouterBusy] = useState(false);
  const [routerDomain, setRouterDomain] = useState("all");
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{ version: string; body?: string } | null>(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);

  useEffect(() => {
    document.title = "Cài đặt — Trợ Lý Vvc";
    void (async () => {
      try {
        const [saved, secretList, appInfo] = await Promise.all([getSettings(), getSecretStatus(), getAppInfo()]);
        setSettings(saved);
        setSecrets(secretList);
        setInfo(appInfo);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      document.title = "Trợ Lý Vvc";
    };
  }, []);

  const groups = useMemo(() => {
    const map = new Map<string, SecretStatus[]>();
    for (const item of secrets) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [secrets]);

  const sortedVoices = useMemo(
    () =>
      [...voices].sort((a, b) => {
        const aVi = a.lang.toLowerCase().startsWith("vi") ? 0 : 1;
        const bVi = b.lang.toLowerCase().startsWith("vi") ? 0 : 1;
        if (aVi !== bVi) return aVi - bVi;
        return a.name.localeCompare(b.name, "vi");
      }),
    [voices],
  );

  const voiceChoices = useMemo<VoiceChoice[]>(() => {
    const system: VoiceChoice[] = sortedVoices.map((voice) => ({
      id: voice.voiceURI,
      name: shortSystemVoiceName(voice.name),
      fullName: voice.name,
      lang: voice.lang,
      source: "system",
    }));
    const keyVoices: VoiceChoice[] = ttsVoices.map((voice) => ({
      id: voice.id,
      name: voice.name,
      lang: voice.lang,
      source: "key",
      badge: voice.providerLabel || (voice.provider === "azure" ? "Azure" : voice.provider),
      gender: voice.gender,
    }));
    return [...keyVoices, ...system];
  }, [sortedVoices, ttsVoices]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const loadVoices = () => setVoices(window.speechSynthesis.getVoices());
    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
  }, []);

  const refreshSecrets = async () => {
    setSecrets(await getSecretStatus());
  };

  const loadImageModels = async (provider: string) => {
    setImageModelOptions([]);
    setImageModelHint("");
    if (!provider) return;
    try {
      const sidecar = await ensureSidecar();
      const data = await getImageModels(sidecar, provider);
      setImageModelOptions(data.models);
      setImageModelHint(data.error);
    } catch (err) {
      setImageModelHint(err instanceof Error ? err.message : String(err));
    }
  };

  const refreshImageOptions = async () => {
    setImageMessage("");
    try {
      const sidecar = await ensureSidecar();
      const data = await getImageOptions(sidecar);
      setImageProviders(data.providers);
      const selected = data.selected.provider || "";
      const available = data.providers.some((item) => item.provider === selected);
      if (selected && available) {
        setImageProvider(selected);
        setImageModel(data.selected.model || "");
        void loadImageModels(selected);
      } else {
        setImageProvider("");
        setImageModel("");
        void loadImageModels("");
        if (selected) {
          setImageMessage("Nhà cung cấp đang chọn đã bị ẩn hoặc không còn khóa; hãy chọn nhà cung cấp khác.");
        } else if (!data.providers.length) {
          setImageMessage("Chưa có nhà cung cấp tạo ảnh nào đã có khóa và đang hiện.");
        }
      }
    } catch (err) {
      setImageMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const visibilityFor = (keyEnv: string) =>
    providerRows.find((row) => row.key_env === keyEnv);

  const refreshProviderVisibility = async () => {
    try {
      const sidecar = await ensureSidecar();
      setProviderRows(await getProviderVisibility(sidecar));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const refreshSkills = async () => {
    setSkillBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      setSkillList(await getSkills(sidecar));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSkillBusy(false);
    }
  };

  const removeSkill = async (name: string) => {
    setSkillBusy(true);
    setSkillMessage("");
    setError("");
    try {
      const sidecar = await ensureSidecar();
      await deleteSkill(sidecar, name);
      setSkillPendingDelete("");
      setSkillMessage(`Đã xóa skill /${name} khỏi danh sách.`);
      setSkillList(await getSkills(sidecar));
      window.dispatchEvent(new Event("vvc-skills-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSkillBusy(false);
    }
  };

  const loadSkillFile = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text();
      setSkillText(text);
      setSkillPreview(null);
      const stem = file.name.replace(/\.md$/i, "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
      if (stem && stem !== "skill") setSkillName(stem);
      const metaName = /^\s*name:\s*(.+)$/im.exec(text)?.[1]?.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
      if (metaName) setSkillName(metaName);
      setSkillMessage(`Đã nạp ${file.name}. Kiểm tra tên skill rồi bấm Lưu.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const previewSkill = async () => {
    setSkillBusy(true);
    setSkillMessage("");
    setSkillPreview(null);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const data = await importSkillText(sidecar, skillName.trim(), skillText, true);
      setSkillPreview(data);
      setSkillMessage("Xem trước hợp lệ; chưa ghi vào thư mục skill.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSkillBusy(false);
    }
  };

  const saveSkill = async () => {
    setSkillBusy(true);
    setSkillMessage("");
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const data = await importSkillText(sidecar, skillName.trim(), skillText, false);
      setSkillPreview(data);
      setSkillMessage(`Đã lưu skill /${data.name} v${data.version}.`);
      setSkillList(await getSkills(sidecar));
      window.dispatchEvent(new Event("vvc-skills-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSkillBusy(false);
    }
  };

  const toggleProviderVisibility = async (row: ProviderVisibility) => {
    setVisibilityBusy(row.provider);
    setError("");
    setMessage("");
    try {
      const sidecar = await ensureSidecar();
      const rows = await setProviderVisibility(sidecar, row.provider, !row.hidden);
      setProviderRows(rows);
      resetTtsCache();
      setMessage(
        !row.hidden
          ? `Đã ẩn model của ${row.label} khỏi ô chọn model (khóa vẫn giữ).`
          : `Đã hiện lại model của ${row.label}.`,
      );
      window.dispatchEvent(new Event("vvc-models-changed"));
      await refreshImageOptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVisibilityBusy("");
    }
  };

  const saveImageModel = async () => {
    setBusy(true);
    setImageMessage("");
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const data = await selectImageModel(sidecar, imageProvider, imageModel);
      setImageProviders(data.providers);
      setImageProvider(data.selected.provider || "");
      setImageModel(data.selected.model || "");
      setImageMessage(
        data.selected.provider
          ? `Đã lưu model tạo ảnh: ${data.selected.provider} · ${data.selected.model || ""}`
          : "Đã bỏ chọn model tạo ảnh.",
      );
    } catch (err) {
      setImageMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const chooseVoice = (uri: string) => {
    setVoiceURI(uri);
    try {
      localStorage.setItem("vvc-voice", uri);
    } catch {
      setError("Không lưu được lựa chọn giọng đọc.");
    }
  };

  const resetTtsCache = () => {
    ttsVoiceCache = [];
    setTtsVoices([]);
  };

  const loadTtsVoices = async () => {
    if (ttsBusy) return;
    setTtsBusy(true);
    try {
      const sidecar = await ensureSidecar();
      const data = await listTtsVoices(sidecar, "keys", azureRegion.trim());
      ttsVoiceCache = data.voices;
      setTtsVoices(data.voices);
      const note = data.message || (data.voices.length ? "" : "Không tìm thấy model TTS đọc được từ các key đã cấu hình.");
      if (data.voices.length) setMessage(`Đã kiểm tra ${data.voices.length} giọng/model TTS đọc được.`);
      else setError(note);
    } catch (err) {
      const note = err instanceof Error ? err.message : String(err);
      ttsVoiceCache = [];
      setTtsVoices([]);
      setError(note);
    } finally {
      setTtsBusy(false);
    }
  };

  const refreshVoices = () => {
    if ("speechSynthesis" in window) setVoices(window.speechSynthesis.getVoices());
    void loadTtsVoices();
  };

  const openSpeech = async () => {
    try {
      await openSpeechSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 3000);
    return () => window.clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    if (!imageMessage) return;
    const timer = window.setTimeout(() => setImageMessage(""), 4000);
    return () => window.clearTimeout(timer);
  }, [imageMessage]);

  useEffect(() => {
    if (!skillMessage) return;
    const timer = window.setTimeout(() => setSkillMessage(""), 4000);
    return () => window.clearTimeout(timer);
  }, [skillMessage]);

  useEffect(() => {
    if (tab === "keys") {
      void refreshSecrets();
      void refreshImageOptions();
      void refreshProviderVisibility();
    }
  }, [tab]);

  const loadRouter = async () => {
    setRouterBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const [bench, registry] = await Promise.all([
        getRouterBenchmark(sidecar),
        getToolRegistry(sidecar),
      ]);
      setRouterBench(bench);
      setRouterRegistry(registry);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRouterBusy(false);
    }
  };

  const loadTools = async () => {
    setAuditConfirm(false);
    setChangesConfirm(false);
    setPolicyBusy(true);
    setAuditBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const [policy, entries, changeList] = await Promise.all([
        getToolPolicy(sidecar),
        getAudit(sidecar),
        getFileChanges(sidecar),
      ]);
      setToolPolicyState(policy);
      setWorkspace(policy.workspace);
      setAudit(entries);
      setChanges(changeList);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPolicyBusy(false);
      setAuditBusy(false);
    }
  };

  useEffect(() => {
    if (tab === "skills") void refreshSkills();
    if (tab === "permissions") void loadTools();
    if (tab === "router") void loadRouter();
    if (tab === "update") void refreshBackups();
  }, [tab]);

  const refreshBackups = async () => {
    setBackupBusy(true);
    try {
      setBackups(await listAppBackups());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const checkUpdates = async () => {
    setUpdateBusy(true);
    setError("");
    setUpdateStatus("Đang kiểm tra bản cập nhật…");
    try {
      const update = await checkForUpdate();
      if (!update) {
        setUpdateInfo(null);
        setUpdateStatus("Bạn đang dùng phiên bản mới nhất.");
        return;
      }
      setUpdateInfo({ version: update.version, body: update.body });
      setUpdateStatus(`Có bản cập nhật ${update.version}.`);
    } catch (err) {
      setUpdateInfo(null);
      setUpdateStatus(`Không kiểm tra được cập nhật: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUpdateBusy(false);
    }
  };

  const installUpdate = async () => {
    if (!updateInfo) return;
    if (!window.confirm(`Cập nhật lên ${updateInfo.version}? Dữ liệu sẽ được sao lưu trước khi cài.`)) return;
    setUpdateBusy(true);
    setError("");
    try {
      setUpdateStatus("Đang dừng Bridge để sao lưu dữ liệu…");
      await stopSidecar();
      const backup = await backupAppState();
      setBackups(await listAppBackups());
      setUpdateStatus(`Đã sao lưu ${backup.name} (${backup.files} tệp). Đang tải bản cập nhật…`);
      const update = await checkForUpdate();
      if (!update) throw new Error("Bản cập nhật vừa biến mất. Hãy kiểm tra lại.");
      await update.downloadAndInstall();
      setUpdateStatus("Đã cài. Đang khởi động lại ứng dụng…");
      await relaunch();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setUpdateStatus("Cập nhật chưa hoàn tất. Dữ liệu đã được sao lưu nếu bước sao lưu đã chạy.");
    } finally {
      setUpdateBusy(false);
    }
  };

  const restoreBackup = async (name: string) => {
    if (!window.confirm(`Khôi phục ${name}? App sẽ dừng Bridge và cần khởi động lại sau khi khôi phục.`)) return;
    setBackupBusy(true);
    setError("");
    try {
      const message = await restoreAppState(name);
      setMessage(message);
      setUpdateStatus(message);
      setBackups(await listAppBackups());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const createBackup = async () => {
    setBackupBusy(true);
    setError("");
    try {
      await stopSidecar();
      const backup = await backupAppState();
      setBackups(await listAppBackups());
      setMessage(`Đã sao lưu ${backup.name} (${backup.files} tệp).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const saveWorkspace = async (value: string = workspace) => {
    setPolicyBusy(true);
    setError("");
    setMessage("");
    try {
      const sidecar = await ensureSidecar();
      const policy = await saveToolPolicy(sidecar, value.trim());
      setToolPolicyState(policy);
      setWorkspace(policy.workspace);
      setAudit(await getAudit(sidecar));
      setMessage(
        policy.device_wide
          ? "Đã chuyển sang chế độ toàn máy: đọc/ghi thư mục ngoài workspace đều cần phê duyệt; vùng nhạy cảm vẫn bị chặn."
          : `Đã đặt workspace: ${policy.workspace}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPolicyBusy(false);
    }
  };

  const chooseWorkspace = async () => {
    setError("");
    try {
      const folder = await pickFolder();
      if (!folder) return;
      setWorkspace(folder);
      await saveWorkspace(folder);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const useDefaultWorkspace = async () => {
    if (!toolPolicy) return;
    await saveWorkspace(toolPolicy.default_workspace);
  };

  const refreshAudit = async () => {
    setAuditConfirm(false);
    setAuditBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      setAudit(await getAudit(sidecar));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuditBusy(false);
    }
  };

  const refreshChanges = async () => {
    setChangeBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      setChanges(await getFileChanges(sidecar));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChangeBusy(false);
    }
  };

  const undoChange = async (changeId: string) => {
    setChangeBusy(true);
    setError("");
    setMessage("");
    try {
      const sidecar = await ensureSidecar();
      const change = await undoFileChange(sidecar, changeId);
      setChanges(await getFileChanges(sidecar));
      setAudit(await getAudit(sidecar));
      setMessage(`Đã hoàn tác: ${change.summary || change.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChangeBusy(false);
    }
  };

  const clearAuditLog = async () => {
    if (!auditConfirm) {
      setAuditConfirm(true);
      setMessage("Bấm “Xác nhận xóa” lần nữa để xóa toàn bộ nhật ký.");
      return;
    }
    setAuditConfirm(false);
    setAuditBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const removed = await clearAudit(sidecar);
      setAudit([]);
      setMessage(`Đã xóa ${removed} mục nhật ký.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuditBusy(false);
    }
  };

  const clearChangesLog = async () => {
    if (!changesConfirm) {
      setChangesConfirm(true);
      setMessage("Bấm “Xác nhận xóa” lần nữa để xóa lịch sử thay đổi tệp và các bản sao lưu.");
      return;
    }
    setChangesConfirm(false);
    setChangeBusy(true);
    setError("");
    try {
      const sidecar = await ensureSidecar();
      const removed = await clearFileChanges(sidecar);
      setChanges([]);
      setMessage(`Đã xóa ${removed} mục lịch sử thay đổi tệp. Tệp hiện tại được giữ nguyên.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChangeBusy(false);
    }
  };

  const saveKey = async (name: string, value: string) => {
    if (!value.trim()) {
      setError("Hãy nhập giá trị trước khi lưu.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await setSecret(name, value);
      await stopSidecar();
      await refreshSecrets();
      resetTtsCache();
      setDrafts((prev) => ({ ...prev, [name]: "" }));
      setMessage("Đã lưu khóa (mã hóa bằng Windows DPAPI). Bridge đã dừng; mở chat hoặc bấm Kiểm tra kết nối để áp dụng.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async (name: string) => {
    if (!window.confirm(`Xóa khóa đã lưu ${name}?`)) return;
    setBusy(true);
    setError("");
    try {
      await deleteSecret(name);
      await stopSidecar();
      await refreshSecrets();
      resetTtsCache();
      setMessage("Đã xóa khóa đã lưu.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleBackground = async () => {
    setBusy(true);
    setError("");
    try {
      const saved = await setBackgroundMode(!settings.background_mode);
      setSettings(saved);
      setMessage(saved.background_mode ? "Đã bật chạy nền (tray + Shift+V)." : "Đã tắt chạy nền: đóng cửa sổ sẽ thoát hoàn toàn.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveShortcut = async (value: string) => {
    const saved = await setShortcut(value);
    setSettings(saved);
    setError("");
    setMessage(`Đã đặt phím tắt ${formatShortcut(saved.shortcut)}.`);
  };

  const testConnection = async () => {
    setTesting(true);
    setError("");
    setTestResult(null);
    try {
      await stopSidecar();
      const sidecar = await ensureSidecar();
      const list = await getModels(sidecar);
      setTestResult({ port: sidecar.port, models: list.models, errors: list.errors });
      setMessage(
        list.models.length
          ? `Bridge sẵn sàng tại cổng ${sidecar.port} với ${list.models.length} model.`
          : `Bridge đã chạy tại cổng ${sidecar.port} nhưng chưa có model. Kiểm tra khóa hoặc Ollama.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const stopBridge = async () => {
    await stopSidecar();
    setTestResult(null);
    setMessage("Đã dừng Bridge.");
  };

  const configKeys = (item: SecretStatus) => !/(_KEY|_TOKEN|_SECRET)$/.test(item.name);

  const copyVariable = async (name: string) => {
    try {
      await copyText(name);
      setCopiedVar(name);
      window.setTimeout(() => setCopiedVar((current) => (current === name ? "" : current)), 1400);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="settings-app">
      <div className="settings-wrap">
        <div className="settings-page-head">
          <h1>Cài đặt</h1>
          <button type="button" className="settings-back" title="Quay lại chat" aria-label="Quay lại chat" onClick={onBack}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
        </div>
        <nav className="settings-tabs" aria-label="Mục cài đặt">
          {(Object.keys(TAB_LABEL) as Tab[]).map((item) => (
            <button
              key={item}
              type="button"
              className={tab === item ? "active" : ""}
              onClick={() => { setTab(item); setError(""); setMessage(""); }}
            >
              {TAB_LABEL[item]}
            </button>
          ))}
        </nav>

        {(error || message) && (
          <div className="settings-toasts">
            {error && (
              <div className="posts-banner error" role="alert">
                <span>{error}</span>
                <button type="button" className="posts-banner-close" aria-label="Đóng thông báo" title="Đóng" onClick={() => setError("")}>
                  ×
                </button>
              </div>
            )}
            {message && (
              <div className="posts-banner ok" role="status">
                <span>{message}</span>
                <button type="button" className="posts-banner-close" aria-label="Đóng thông báo" title="Đóng" onClick={() => setMessage("")}>
                  ×
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "general" && (
          <section className="settings-section">
            <h2>Chạy nền, phím tắt và chế độ làm việc</h2>
            <div className="settings-row-grid">
              <div className="settings-row">
                <div>
                  <strong>
                    Chạy nền
                    <Hint>Bật: đóng cửa sổ sẽ ẩn vào khay. Tắt: đóng là thoát hoàn toàn.</Hint>
                  </strong>
                </div>
                <label className="switch-row">
                  <input type="checkbox" checked={settings.background_mode} disabled={busy} onChange={() => void toggleBackground()} />
                </label>
              </div>

              <div className="settings-row">
                <div>
                  <strong>
                    Phím tắt ẩn/hiện
                    <Hint>Bấm Đổi rồi nhấn tổ hợp mới (Ctrl/Alt/Shift + phím). Chỉ dùng khi bật chạy nền.</Hint>
                  </strong>
                </div>
                <ShortcutRecorder value={settings.shortcut} onSave={saveShortcut} />
              </div>
              <div className="settings-row">
                <div>
                  <strong>
                    Tra cứu web
                    <Hint>Cho model tìm và đọc trang khi cần thông tin mới.</Hint>
                  </strong>
                </div>
                <label className="switch-row">
                  <input type="checkbox" checked={options.webSearch} onChange={() => onChange({ webSearch: !options.webSearch })} />
                </label>
              </div>
              <div className="settings-row">
                <div>
                  <strong>
                    Tự thao tác trên máy và trình duyệt
                    <Hint>
                      Cho phép trợ lý tự bấm, nhập, chuyển cửa sổ trên máy và thao tác trên trang khi bạn yêu cầu.
                      Khi tắt, trợ lý chỉ quan sát/hướng dẫn.
                    </Hint>
                  </strong>
                </div>
                <label className="switch-row">
                  <input type="checkbox" checked={options.browserControl} onChange={() => onChange({ browserControl: !options.browserControl })} />
                </label>
              </div>
              <div className="settings-row">
                <div>
                  <strong>
                    Chỉ hướng dẫn
                    <Hint>Chỉ khoanh vùng và hướng dẫn bạn tự bấm; không tự thao tác. Được ưu tiên nếu cả hai chế độ cùng bật.</Hint>
                  </strong>
                </div>
                <label className="switch-row">
                  <input type="checkbox" checked={options.guideOnly} onChange={() => onChange({ guideOnly: !options.guideOnly })} />
                </label>
              </div>
              <div className="settings-row">
                <div>
                  <strong>
                    Tự động đọc câu trả lời
                    <Hint>Đọc to câu trả lời sau khi model trả lời xong.</Hint>
                  </strong>
                </div>
                <label className="switch-row">
                  <input type="checkbox" checked={options.autoRead} onChange={() => onChange({ autoRead: !options.autoRead })} />
                </label>
              </div>
              <div className="settings-row voice-row">
                <div>
                  <strong>
                    Giọng đọc
                    <Hint>Dùng cho nút loa dưới câu trả lời và chế độ tự động đọc. Giọng đọc lấy từ Windows và từ các key model đang có (Azure, OpenAI, Groq…). Bấm Tải lại trong ô chọn giọng để kiểm tra; giọng từ key chỉ hiện sau khi đọc thử thành công, không có thì dùng giọng trên máy.</Hint>
                  </strong>
                </div>
                <VoicePicker
                  value={voiceURI}
                  voices={voiceChoices}
                  onChoose={chooseVoice}
                  onRefresh={refreshVoices}
                  onOpenSettings={() => void openSpeech()}
                  onOpenKeys={() => setTab("keys")}
                  keyBusy={ttsBusy}
                  onError={(message) => setError(message)}
                />
              </div>
            </div>

            <h2>Bridge và model</h2>
            <div className="settings-row">
              <div>
                <strong>
                  Kết nối Bridge
                  <Hint>Bridge tự chạy khi mở chat và tự dừng khi đóng/rảnh. Có thể kiểm tra hoặc dừng tại đây.</Hint>
                </strong>
              </div>
              <div className="settings-actions">
                <button type="button" className="btn" disabled={testing} onClick={() => void testConnection()}>
                  {testing ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
                </button>
                <button type="button" className="btn" onClick={() => void stopBridge()}>Dừng Bridge</button>
              </div>
            </div>
            <TestResult data={testResult} />

            <h2>Dữ liệu</h2>
            <PathList info={info} />
            <p className="hint">
              Dữ liệu bài viết dùng SQLite duy nhất, tự tạo và sao lưu trong thư mục dữ liệu của app.
            </p>
            <p className="hint">
              Trợ Lý Vvc Desktop · phiên bản {info?.version || APP_VERSION} · {info?.identifier || "com.trolyvvc.desktop"}
              <br />Extension {EXTENSION_VERSION} · © 2026 Vi Văn Cáng. All rights reserved.
            </p>
          </section>
        )}

        {tab === "network" && (
          <section className="settings-section settings-grid">
            <h2>Mạng &amp; VPN2S</h2>
            <p className="settings-lead">
              Kiểm tra IP, DNS, adapter VPN và Wi-Fi; hướng dẫn cài VPN2S.
            </p>
            <NetworkPanel onOpenExternal={onOpenExternal} />
          </section>
        )}

        {tab === "update" && (
          <section className="settings-section settings-grid">
            <h2>Cập nhật ứng dụng</h2>
            <p className="settings-lead">
              Chỉ kiểm tra khi bạn bấm nút; app không tự tải ngầm. Trước khi cài bản mới, app dừng Bridge và
              sao lưu SQLite, cấu hình cùng khóa API đã mã hóa vào thư mục dữ liệu cục bộ.
            </p>
            <div className="settings-row">
              <div>
                <strong>Phiên bản hiện tại</strong>
                <p className="hint">
                  {info?.version || APP_VERSION} · {info?.identifier || "com.trolyvvc.desktop"}
                </p>
              </div>
              <div className="settings-actions">
                <button type="button" className="btn" disabled={updateBusy} onClick={() => void checkUpdates()}>
                  {updateBusy ? "Đang xử lý…" : "Kiểm tra cập nhật"}
                </button>
              </div>
            </div>
            {updateStatus && <p className="hint" role="status">{updateStatus}</p>}
            {updateInfo && (
              <div className="settings-row">
                <div>
                  <strong>Có bản {updateInfo.version}</strong>
                  {updateInfo.body && <pre className="update-notes">{updateInfo.body}</pre>}
                </div>
                <div className="settings-actions">
                  <button type="button" className="btn primary" disabled={updateBusy} onClick={() => void installUpdate()}>
                    Sao lưu và cập nhật
                  </button>
                </div>
              </div>
            )}

            <h2>Sao lưu và khôi phục</h2>
            <div className="settings-row">
              <div>
                <strong>Bản sao lưu cục bộ</strong>
                <p className="hint">
                  Gồm SQLite bài viết/audit/bảo mật, tools.json, settings.json và secrets.dat. Không gồm ảnh/video trong thư mục media.
                </p>
              </div>
              <div className="settings-actions">
                <button type="button" className="btn" disabled={backupBusy} onClick={() => void refreshBackups()}>
                  Làm mới
                </button>
                <button type="button" className="btn" disabled={backupBusy} onClick={() => void createBackup()}>
                  Sao lưu ngay
                </button>
              </div>
            </div>
            {backups.length === 0 ? (
              <p className="hint">{backupBusy ? "Đang đọc bản sao lưu…" : "Chưa có bản sao lưu nào."}</p>
            ) : (
              <div className="router-table-wrap">
                <table className="router-table">
                  <thead>
                    <tr><th>Bản sao lưu</th><th>Thời điểm</th><th>Tệp</th><th></th></tr>
                  </thead>
                  <tbody>
                    {backups.map((backup) => (
                      <tr key={backup.name}>
                        <td><code>{backup.name}</code></td>
                        <td>{new Date(backup.created * 1000).toLocaleString("vi-VN")}</td>
                        <td>{backup.files}</td>
                        <td>
                          <button type="button" className="btn" disabled={backupBusy} onClick={() => void restoreBackup(backup.name)}>
                            Khôi phục
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === "permissions" && (
          <section className="settings-section settings-grid">
            <h2>Workspace và quyền đọc</h2>
            <p className="settings-lead">
              Có workspace: đọc trong workspace tự động, ngoài workspace xin phép. Không đặt workspace: chế độ
              toàn máy — đọc/ghi mọi thư mục không nhạy cảm đều cần phê duyệt. Windows, Program Files, .ssh,
              .aws, hồ sơ trình duyệt và tệp khóa luôn bị chặn; mọi thao tác đều ghi nhật ký.
            </p>
            <div className="settings-row workspace-row">
              <div>
                <strong>Workspace hiện tại</strong>
                <p className="hint">
                  {toolPolicy?.device_wide
                    ? "Chế độ toàn máy — không giới hạn workspace; mỗi lần đọc/ghi cần phê duyệt."
                    : toolPolicy?.workspace || "Chưa cấu hình."}
                </p>
                <span className={`policy-status ${toolPolicy?.device_wide ? "warn" : toolPolicy?.enabled ? "ok" : "off"}`}>
                  {toolPolicy?.device_wide ? "Toàn máy · cần duyệt" : toolPolicy?.enabled ? "Đang bật" : "Đang tắt"}
                </span>
              </div>
              <div className="workspace-control">
                <button
                  type="button"
                  className="path-picker"
                  disabled={policyBusy}
                  title="Bấm để chọn thư mục workspace"
                  onClick={() => void chooseWorkspace()}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 7h6l2 2h10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                  </svg>
                  <span className="path-picker-value">{workspace || "Chọn thư mục workspace…"}</span>
                  <span className="path-picker-action">Chọn…</span>
                </button>
                <div className="settings-actions">
                  <button type="button" className="btn" disabled={policyBusy} onClick={() => void loadTools()}>
                    {policyBusy ? "Đang tải…" : "Làm mới"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={policyBusy || !toolPolicy}
                    onClick={() => void useDefaultWorkspace()}
                  >
                    Dùng mặc định
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    disabled={policyBusy || !toolPolicy || toolPolicy.device_wide}
                    title="Bỏ workspace và chuyển sang chế độ toàn máy có phê duyệt"
                    onClick={() => void saveWorkspace("")}
                  >
                    Toàn máy
                  </button>
                </div>
              </div>
            </div>
            {toolPolicy && (
              <p className="hint">
                Thư mục mặc định: <code>{toolPolicy.default_workspace}</code> · Hết thời gian phê duyệt:{" "}
                {Math.round(toolPolicy.approval_timeout)} giây.
              </p>
            )}
            <p className="hint">
              Bấm đường dẫn để chọn thư mục; chọn xong lưu ngay. Nút <strong>Toàn máy</strong> bỏ giới hạn
              workspace — mọi thao tác ngoài workspace vẫn cần phê duyệt.
            </p>

            <div className="settings-head">
              <h2>Nhật ký hoạt động</h2>
              <div className="settings-actions audit-actions">
                <button type="button" className="btn" disabled={auditBusy} onClick={() => void refreshAudit()}>
                  {auditBusy ? "Đang tải…" : "Làm mới"}
                </button>
                <button
                  type="button"
                  className={`btn danger ${auditConfirm ? "confirm" : ""}`}
                  disabled={auditBusy || !audit.length}
                  onClick={() => void clearAuditLog()}
                >
                  {auditConfirm ? "Xác nhận xóa" : "Xóa nhật ký"}
                </button>
                {auditConfirm && (
                  <button type="button" className="btn" onClick={() => setAuditConfirm(false)}>
                    Hủy
                  </button>
                )}
              </div>
            </div>
            {audit.length ? (
              <div className="audit-list">
                {audit.map((entry) => (
                  <div className="audit-row" key={entry.id}>
                    <div className="audit-head">
                      <span>{formatAuditTime(entry.ts)}</span>
                      <strong>{entry.tool} · {entry.action}</strong>
                      <span className={`audit-decision ${entry.allowed ? "ok" : "deny"}`}>
                        {entry.decision || (entry.allowed ? "allowed" : "denied")}
                      </span>
                    </div>
                    {!!entry.path && <code>{entry.path}</code>}
                    {!!entry.detail && <p>{entry.detail}</p>}
                    {!!entry.result_summary && <small>{entry.result_summary}</small>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="hint">Chưa có thao tác nào được ghi.</p>
            )}

            <p className="hint">
              Danh sách tự ghi lại các lần trợ lý ghi/sửa/xóa tệp; bản gốc được sao lưu để bấm Hoàn tác. Xóa lịch sử chỉ xóa bản ghi và bản sao lưu, không thay đổi nội dung tệp hiện tại.
            </p>
            <div className="settings-head">
              <h2>Thay đổi tệp gần đây</h2>
              <div className="settings-actions audit-actions">
                <button type="button" className="btn" disabled={changeBusy} onClick={() => void refreshChanges()}>
                  {changeBusy ? "Đang tải…" : "Làm mới"}
                </button>
                <button
                  type="button"
                  className={`btn danger ${changesConfirm ? "confirm" : ""}`}
                  disabled={changeBusy || !changes.length}
                  onClick={() => void clearChangesLog()}
                >
                  {changesConfirm ? "Xác nhận xóa" : "Xóa lịch sử"}
                </button>
                {changesConfirm && (
                  <button type="button" className="btn" onClick={() => setChangesConfirm(false)}>
                    Hủy
                  </button>
                )}
              </div>
            </div>
            {changes.length ? (
              <div className="file-change-list">
                {changes.map((change) => (
                  <div className="file-change-row" key={change.id}>
                    <div className="file-change-head">
                      <strong>{change.summary || change.path}</strong>
                      <span className={`audit-decision ${change.undone ? "deny" : "ok"}`}>
                        {change.undone ? "đã hoàn tác" : change.action}
                      </span>
                    </div>
                    <code>
                      {change.path}
                      {change.dest ? ` → ${change.dest}` : ""}
                    </code>
                    <div className="file-change-foot">
                      <span>{formatAuditTime(change.ts)}</span>
                      {!change.undone && (
                        <button
                          type="button"
                          className="change-undo"
                          disabled={changeBusy}
                          onClick={() => void undoChange(change.id)}
                        >
                          Hoàn tác
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="hint">Chưa có thay đổi tệp nào. Bản sao lưu được giữ cho 50 thay đổi gần nhất.</p>
            )}
          </section>
        )}

        {tab === "router" && (
          <section className="settings-section">
            <h2>Bộ định tuyến & benchmark</h2>
            <p className="hint">
              Router phân loại yêu cầu theo miền, gợi ý tool pack/fallback và ghi log quyết định.
              Model vẫn do bạn chọn trong chat; app không tự đổi model.
            </p>
            <div className="router-toolbar">
              {routerBench?.measured_at
                ? <span className="router-time">Đo lúc {routerBench.measured_at.slice(0, 19)}</span>
                : <span />}
              <div className="router-controls">
                <select value={routerDomain} onChange={(e) => setRouterDomain(e.target.value)} aria-label="Lọc miền">
                  <option value="all">Tất cả miền</option>
                  {(routerRegistry?.domains || []).filter((item) => item.key !== "general").map((item) => (
                    <option key={item.key} value={item.key}>{item.label}</option>
                  ))}
                </select>
                <button type="button" className="btn primary" disabled={routerBusy} onClick={() => void loadRouter()}>
                  {routerBusy ? "Đang đo…" : "Chạy benchmark"}
                </button>
              </div>
            </div>
            {routerBusy && !routerBench && <div className="settings-hint">Đang đo khả dụng công cụ…</div>}
            {routerBench && (
              <div className="router-grid">
                {routerBench.domains.map((item) => (
                  <div className={`router-card ${item.available ? "ok" : "warn"}`} key={item.domain}>
                    <div className="router-card-head">
                      <strong>{item.label}</strong>
                      <span className={`router-dot ${item.available ? "ok" : "warn"}`} />
                    </div>
                    <div className="router-card-metrics">
                      <span>{item.tools} tool</span>
                      <span>{item.fallback} fallback</span>
                      <span>{item.latency_ms.toFixed(1)} ms</span>
                    </div>
                    <p>{item.note}</p>
                  </div>
                ))}
              </div>
            )}
            {routerRegistry && (
              <details className="router-tools">
                <summary>Tool registry ({routerRegistry.tools.filter((tool) => routerDomain === "all" || tool.domain === routerDomain).length} tool)</summary>
                <div className="router-table-wrap">
                  <table className="router-table">
                    <thead>
                      <tr><th>Công cụ</th><th>Miền</th><th>Rủi ro</th><th>Khả dụng</th><th>Fallback</th></tr>
                    </thead>
                    <tbody>
                      {routerRegistry.tools
                        .filter((tool: RouterTool) => routerDomain === "all" || tool.domain === routerDomain)
                        .map((tool) => (
                          <tr key={tool.name}>
                            <td><code>{tool.name}</code><small>{tool.label}</small></td>
                            <td>{tool.domain_label}</td>
                            <td>{tool.read_only ? "chỉ đọc" : tool.risk}</td>
                            <td className={tool.available ? "router-yes" : "router-no"}>{tool.available ? "sẵn sàng" : "thiếu điều kiện"}</td>
                            <td>{tool.fallback.length ? tool.fallback.join(", ") : "—"}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </section>
        )}

        {tab === "keys" && (
          <section className="settings-section">
            <h2>Khóa API và cấu hình</h2>
            <p className="hint">
              Khóa được mã hóa bằng Windows DPAPI và chỉ truyền cho Bridge khi khởi động. Giá trị đã lưu không hiển thị lại.
            </p>
            <p className="hint">
              Danh sách nhà cung cấp model lấy theo <code>providers.py</code> của Bridge, gồm cả KiraAI. Ollama tự nhận diện
              khi chạy cục bộ; LM Studio dùng khi có biến môi trường <code>LMSTUDIO_URL</code>, không cần nhập trong app.
            </p>
            <p className="hint">
              Nút <strong>Xóa</strong> chỉ xóa khóa đã lưu trong app. Khóa đang lấy từ biến môi trường Windows phải xóa
              trong Windows; app chỉ hiển thị trạng thái.
            </p>
            {groups.map(([group, items]) => (
              <div className="secret-group" key={group}>
                <h3>{group}</h3>
                {items
                  .filter((item) => SECRET_HINTS[item.name])
                  .map((item) => (
                    <p className="secret-group-hint" key={`hint-${item.name}`}>
                      <strong>{item.label}:</strong> {SECRET_HINTS[item.name]}
                    </p>
                  ))}
                <div className="secret-rows">
                {items.map((item) => (
                  <div className="secret-row" key={item.name}>
                    <div className="secret-head">
                      <strong>{item.label}</strong>
                      <span className={`secret-status ${item.source || "none"}`}>
                        {item.source === "stored" ? "Đã lưu (mã hóa)" : item.source === "env" ? "Từ biến môi trường" : "Chưa đặt"}
                      </span>
                      <div className="secret-head-actions">
                        <button
                        type="button"
                        className={`secret-copy ${copiedVar === item.name ? "copied" : ""}`}
                        title={`Sao chép biến ${item.name}`}
                        aria-label={`Sao chép biến ${item.name}`}
                        onClick={() => void copyVariable(item.name)}
                      >
                        {copiedVar === item.name ? (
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
                                              {KEY_URLS[item.name] && (
                        <button
                          type="button"
                          className="secret-link"
                          title="Mở trang hướng dẫn / lấy API key"
                          aria-label="Mở trang hướng dẫn / lấy API key"
                          onClick={() => {
                            setError("");
                            void onOpenExternal(KEY_URLS[item.name]).catch((err) =>
                              setError(err instanceof Error ? err.message : String(err)),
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
                      <ProviderEye
                        row={visibilityFor(item.name)}
                        busy={visibilityBusy === visibilityFor(item.name)?.provider}
                        onToggle={(row) => void toggleProviderVisibility(row)}
                      />
                      </div>
                    </div>
                    <div className="secret-actions">
                      <input
                        type={configKeys(item) ? "text" : "password"}
                        placeholder={
                          item.name === "SEARXNG_URL"
                            ? item.configured ? "Đã đặt — nhập URL mới để thay" : "https://searx.example.com"
                            : item.configured ? "Đã đặt — nhập để thay" : "Chưa đặt — dán giá trị…"
                        }
                        value={drafts[item.name] || ""}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [item.name]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy || !(drafts[item.name] || "").trim()}
                        onClick={() => void saveKey(item.name, drafts[item.name] || "")}
                      >
                        Lưu
                      </button>
                      {item.source === "stored" && (
                        <button
                          type="button"
                          className="btn danger"
                          title="Xóa khóa đã lưu trong app (không xóa biến môi trường)"
                          disabled={busy}
                          onClick={() => void removeKey(item.name)}
                        >
                          Xóa
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                </div>
              </div>
            ))}
            <div className="secret-group">
              <h3>Model tạo ảnh</h3>
              <p className="hint">
                Chọn nhà cung cấp/model dùng khi bạn yêu cầu tạo ảnh. Không có mặc định; nếu chưa chọn,
                trợ lý sẽ báo bạn chọn thay vì tự dùng nhà cung cấp khác.
              </p>
              <div className="secret-row">
                <div className="secret-actions">
                  <select
                    value={imageProvider}
                    disabled={busy}
                    aria-label="Nhà cung cấp tạo ảnh"
                    onChange={(e) => {
                      const provider = e.target.value;
                      setImageProvider(provider);
                      const item = imageProviders.find((p) => p.provider === provider);
                      setImageModel(item?.default_model || "");
                      setImageMessage("");
                      void loadImageModels(provider);
                    }}
                  >
                    <option value="">— Chưa chọn —</option>
                    {imageProviders.map((item) => (
                      <option key={item.provider} value={item.provider} disabled={!item.configured}>
                        {item.label}{item.configured ? "" : " (chưa có khóa)"}
                      </option>
                    ))}
                  </select>
                  <input
                    value={imageModel}
                    disabled={!imageProvider || busy}
                    list="vvc-image-model-list"
                    placeholder={imageProvider ? "Tên model ảnh" : "Chọn nhà cung cấp trước"}
                    aria-label="Model tạo ảnh"
                    onChange={(e) => {
                      setImageModel(e.target.value);
                      setImageMessage("");
                    }}
                  />
                  <datalist id="vvc-image-model-list">
                    {imageModelOptions.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy}
                    onClick={() => void saveImageModel()}
                  >
                    Lưu
                  </button>
                </div>
                {imageMessage && (
                  <div className="settings-inline-notice">
                    <span>{imageMessage}</span>
                    <button
                      type="button"
                      title="Đóng thông báo"
                      aria-label="Đóng thông báo"
                      onClick={() => setImageMessage("")}
                    >
                      ×
                    </button>
                  </div>
                )}
                {imageProvider && (
                  <p className="hint">
                    {imageModelOptions.length
                      ? `Model ảnh provider công bố: ${imageModelOptions.slice(0, 8).join(", ")}${
                          imageModelOptions.length > 8 ? ` … (+${imageModelOptions.length - 8})` : ""
                        }`
                      : imageModelHint || "Provider không trả về danh sách model ảnh; nhập model bạn biết."}
                  </p>
                )}
                {imageProvider && imageModel && imageModelOptions.length > 0 &&
                  !imageModelOptions.includes(imageModel.trim()) && (
                    <p className="hint warn">
                      Model “{imageModel}” không có trong danh sách provider công bố; có thể gọi không được.
                    </p>
                  )}
              </div>
            </div>
            <p className="hint">
              Sau khi lưu/xóa khóa, Bridge đã được dừng để lần mở chat sau dùng cấu hình mới. Bấm Kiểm tra kết nối để khởi động lại ngay.
            </p>
          </section>
        )}

        {tab === "skills" && (
          <section className="settings-section">
            <div className="settings-head">
              <h2>Skill v2</h2>
              <div className="settings-actions">
                <button type="button" className="btn" disabled={skillBusy} onClick={() => void refreshSkills()}>
                  {skillBusy ? "Đang tải…" : "Làm mới"}
                </button>
              </div>
            </div>
            <p className="hint">
              Mỗi skill có version, playbook, allowlist công cụ và dry-run. Gọi trong chat bằng <code>/tên-skill</code>;
              thêm <code>--dry-run</code> để xem trước mà không thực thi.
            </p>

            <div className="skill-list">
              {skillList.map((item) => (
                <article className="skill-card" key={item.name}>
                  <div className="skill-card-head">
                    <strong>/{item.name}</strong>
                    <span className="skill-version">v{item.version}</span>
                  </div>
                  <p className="skill-desc">{item.description}</p>
                  <div className="skill-tags">
                    <span>{item.allow_all ? "không giới hạn" : `${item.tools.length} công cụ`}</span>
                    {item.web && <span>web</span>}
                    {item.permissions.map((permission) => <span key={permission}>{permission}</span>)}
                  </div>
                  <div className="skill-actions">
                    <button type="button" className="btn" onClick={() => onOpenSkill?.(item.name)}>Sửa</button>
                    {skillPendingDelete === item.name ? (
                      <span className="skill-confirm">
                        <button
                          type="button"
                          className="btn danger"
                          disabled={skillBusy}
                          onClick={() => void removeSkill(item.name)}
                        >
                          Xóa
                        </button>
                        <button type="button" className="btn" onClick={() => setSkillPendingDelete("")}>Hủy</button>
                      </span>
                    ) : (
                      <button type="button" className="btn danger" onClick={() => setSkillPendingDelete(item.name)}>Xóa</button>
                    )}
                  </div>
                </article>
              ))}
              {!skillList.length && <p className="hint">Chưa có skill nào.</p>}
            </div>

            <div className="secret-group">
              <h3>Nhập / cập nhật skill</h3>
              <p className="hint">
                Chọn file SKILL.md của bạn hoặc dán nội dung có frontmatter (`description`, `version`, `tools`…).
                Kiểm tra trước bằng dry-run; lưu sẽ tự lưu bản cũ để khôi phục.
              </p>
              <input
                ref={skillFileRef}
                type="file"
                accept=".md,.markdown,text/markdown"
                hidden
                onChange={(e) => {
                  void loadSkillFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div className="secret-actions">
                <input
                  value={skillName}
                  placeholder="tên-skill"
                  aria-label="Tên skill"
                  onChange={(e) => setSkillName(e.target.value)}
                />
              </div>
              <textarea
                className="skill-import"
                value={skillText}
                placeholder="Dán nội dung SKILL.md có frontmatter (description, version, tools)…"
                aria-label="Nội dung SKILL.md"
                onChange={(e) => setSkillText(e.target.value)}
              />
              <div className="settings-actions">
                <button type="button" className="btn" disabled={skillBusy} onClick={() => skillFileRef.current?.click()}>
                  Chọn file .md
                </button>
                <button type="button" className="btn" disabled={skillBusy || !skillName.trim() || !skillText.trim()} onClick={() => void previewSkill()}>
                  Xem trước (dry-run)
                </button>
                <button type="button" className="btn primary" disabled={skillBusy || !skillName.trim() || !skillText.trim()} onClick={() => void saveSkill()}>
                  Lưu skill
                </button>
              </div>
              {skillPreview && (
                <div className="skill-preview">
                  <strong>{skillPreview.name} v{skillPreview.version}</strong>
                  <span>{skillPreview.tools.length ? skillPreview.tools.join(", ") : "không giới hạn"}</span>
                  {skillPreview.warnings?.map((warning) => <em key={warning}>{warning}</em>)}
                </div>
              )}
              {skillMessage && (
                <div className="settings-inline-notice">
                  <span>{skillMessage}</span>
                  <button
                    type="button"
                    title="Đóng thông báo"
                    aria-label="Đóng thông báo"
                    onClick={() => setSkillMessage("")}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        </div>
    </div>
  );
}

function TestResult({ data }: { data: { port: number; models: ModelInfo[]; errors: Record<string, string> } | null }) {
  if (!data) return null;
  const errorRows = Object.entries(data.errors);
  return (
    <div className="test-result">
      <div className="ok-line">Bridge cổng {data.port} · {data.models.length} model khả dụng</div>
      {!!errorRows.length && (
        <ul>
          {errorRows.map(([provider, message]) => (
            <li key={provider}><strong>{provider}:</strong> {message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PathList({ info }: { info: AppInfo | null }) {
  if (!info) return <p className="hint">Đang tải đường dẫn…</p>;
  return (
    <div className="path-list">
      <div><span>Cấu hình</span><code>{info.config_dir}</code></div>
      <div><span>Dữ liệu</span><code>{info.data_dir}</code></div>
      <div><span>SQLite</span><code>{info.db_path}</code></div>
      <div><span>Ảnh</span><code>{info.media_dir}</code></div>
      <div><span>Log Bridge</span><code>{info.sidecar_log}</code></div>
    </div>
  );
}

const SHORTCUT_KEYS: Record<string, string> = {
  Space: "space",
  Enter: "enter",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  Insert: "insert",
};

const SHORTCUT_LABELS: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  super: "Win",
  space: "Space",
  enter: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  insert: "Insert",
};

function formatShortcut(value: string): string {
  return value
    .split("+")
    .map((part) => {
      const key = part.trim().toLowerCase();
      if (!key) return "";
      if (SHORTCUT_LABELS[key]) return SHORTCUT_LABELS[key];
      if (key.length === 1) return key.toUpperCase();
      return key.charAt(0).toUpperCase() + key.slice(1);
    })
    .filter(Boolean)
    .join(" + ");
}

function acceleratorFromEvent(event: KeyboardEvent): string | null {
  const modifiers: string[] = [];
  if (event.ctrlKey) modifiers.push("ctrl");
  if (event.altKey) modifiers.push("alt");
  if (event.shiftKey) modifiers.push("shift");
  if (event.metaKey) modifiers.push("super");
  if (!modifiers.length) return null;

  const code = event.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3).toLowerCase();
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code.toLowerCase();
  else key = SHORTCUT_KEYS[code] ?? null;
  if (!key) return null;
  return [...modifiers, key].join("+");
}

function ShortcutRecorder({ value, onSave }: { value: string; onSave: (value: string) => Promise<void> }) {
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!recording) return;
    const handler = (event: KeyboardEvent) => {
      if (event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        setError("");
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setError("Cần ít nhất một phím Ctrl/Alt/Shift và một phím khác.");
        return;
      }
      setRecording(false);
      setSaving(true);
      setError("");
      void onSave(accelerator)
        .catch((err) => setError(err instanceof Error ? err.message : String(err)))
        .finally(() => setSaving(false));
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [recording, onSave]);

  return (
    <div className="shortcut-control">
      <span className={`shortcut-value ${recording ? "recording" : ""}`}>
        {recording ? "Nhấn tổ hợp phím…" : formatShortcut(value)}
      </span>
      {!recording && (
        <button
          type="button"
          className="shortcut-btn"
          disabled={saving}
          onClick={() => {
            setError("");
            setRecording(true);
          }}
        >
          {saving ? "Đang lưu…" : "Đổi phím tắt"}
        </button>
      )}
      {recording && !error && <span className="shortcut-hint">Nhấn Esc để hủy</span>}
      {error && <span className="shortcut-error">{error}</span>}
    </div>
  );
}
