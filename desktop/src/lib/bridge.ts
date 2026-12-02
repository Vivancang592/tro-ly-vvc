import { invoke } from "@tauri-apps/api/core";

export interface SidecarInfo {
  port: number;
  token: string;
  pid: number;
  log_path: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  provider?: string;
  provider_label?: string;
  group?: "local" | "cloud";
  vision?: boolean | null;
}

export interface ModelList {
  models: ModelInfo[];
  errors: Record<string, string>;
}

export interface ImageProviderOption {
  provider: string;
  label: string;
  configured: boolean;
  default_model: string;
  selected: boolean;
  selected_model: string;
}

export interface ImageOptions {
  providers: ImageProviderOption[];
  selected: { provider?: string; model?: string };
}

export interface MediaItem {
  path: string;
  name: string;
  abs_path: string;
  generated: boolean;
  size: number;
  modified: string;
}

export interface MediaLibrary {
  media_dir: string;
  images: MediaItem[];
}

export interface ProviderVisibility {
  provider: string;
  label: string;
  key_env: string;
  configured: boolean;
  hidden: boolean;
}

export interface SkillInfo {
  name: string;
  description: string;
  version: string;
  tools: string[];
  allow_all: boolean;
  permissions: string[];
  web: boolean;
  dry_run: boolean;
}

export interface SkillVersion {
  archive: string;
  version: string;
  current: string;
}

export interface SkillDetail extends SkillInfo {
  text: string;
  versions: SkillVersion[];
}

export interface SkillRunStep {
  id: string;
  title: string;
  type: "tool" | "model" | "confirm" | string;
  tools: string[];
  optional: boolean;
  confirm: boolean;
  status: "pending" | "running" | "done" | "skipped" | "failed" | "stopped" | string;
  calls: number;
  minTools: number;
  detail: string;
  error: string;
}

export interface SkillRunView {
  runId: string;
  sessionId: string;
  skill: string;
  version: string;
  state: "running" | "needs_user" | "failed" | "stopped" | "done" | "rolled_back" | string;
  current: number;
  total: number;
  stepTitle: string;
  stepType: string;
  message: string;
  changes: number;
  canRollback: boolean;
  steps: SkillRunStep[];
  startedAt: string;
}

export interface SkillRunRollbackResult {
  ok: boolean;
  undone: number;
  errors: string[];
  snapshot: SkillRunView | null;
}

export interface SkillImportResult {
  ok: boolean;
  name: string;
  version: string;
  description: string;
  tools: string[];
  allow_all: boolean;
  permissions: string[];
  web: boolean;
  dry_run: boolean;
  preview: boolean;
  warnings: string[];
  text?: string;
  body?: string;
  message?: string;
}

export interface Attachment {
  name: string;
  mime?: string;
  kind: "image" | "image_url" | "text" | "path" | "binary" | "omitted" | "image_error";
  base64?: string;
  text?: string;
  url?: string;
  size?: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[];
  model?: string;
  createdAt?: number;
  id?: string;
  turn?: number;
  thinking?: string;
  thinkingMs?: number;
}

export interface StreamEvent {
  type?: string;
  text?: string;
  kind?: string;
  id?: string;
  tool?: string;
  arguments?: Record<string, unknown>;
  reason?: string;
  allowed?: boolean;
  decision?: string;
  summary?: string;
  preview?: string;
  action?: string;
  path?: string;
  dest?: string;
  content?: string;
  name?: string;
  active?: boolean;
  instruction?: string;
  title?: string;
  step?: number;
  total?: number;
  found?: boolean;
  ok?: boolean;
  detail?: string;
  caption?: string;
  run?: SkillRunView;
  window?: number;
  used?: number;
  limit?: number;
  percent?: number;
  dropped?: number;
  summarized?: boolean;
}

export interface FileChange {
  id: string;
  ts: string;
  tool: string;
  action: string;
  path: string;
  dest: string;
  backup: string;
  before_hash: string;
  after_hash: string;
  summary: string;
  undone: number;
  undone_at: string;
}

export interface WorkspaceEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size: number;
}

export interface WorkspaceFile {
  workspace: string;
  path: string;
  name: string;
  content: string;
  size: number;
}

export type WorkspacePreviewKind = "text" | "html" | "image" | "video" | "audio" | "pdf" | "other";

export interface WorkspacePreview {
  workspace: string;
  path: string;
  fullPath?: string;
  name: string;
  mime: string;
  size: number;
  kind: WorkspacePreviewKind;
  content?: string;
  sourceContent?: string;
}

export interface WorkspaceTree {
  workspace: string;
  path: string;
  entries: WorkspaceEntry[];
}

export interface ToolPolicy {
  workspace: string;
  default_workspace: string;
  exists: boolean;
  enabled: boolean;
  device_wide?: boolean;
  approval_timeout: number;
  tools: Array<{
    name: string;
    label: string;
    description: string;
    risk: string;
    read_only: boolean;
  }>;
}

export interface RouterBenchmarkDomain {
  domain: string;
  label: string;
  available: boolean;
  tools: number;
  fallback: number;
  latency_ms: number;
  note: string;
}

export interface RouterBenchmark {
  ok: boolean;
  measured_at: string;
  domains: RouterBenchmarkDomain[];
}

export interface RouterTool {
  name: string;
  label: string;
  domain: string;
  domain_label: string;
  risk: string;
  read_only: boolean;
  available: boolean;
  fallback: string[];
}

export interface RouterRegistry {
  domains: Array<{ key: string; label: string; tools: number }>;
  tools: RouterTool[];
}

export interface AuditEntry {
  id: number;
  ts: string;
  session_id: string;
  tool: string;
  action: string;
  path: string;
  decision: string;
  allowed: number;
  detail: string;
  result_summary: string;
}

const base = (info: SidecarInfo) => `http://127.0.0.1:${info.port}`;
const authHeaders = (info: SidecarInfo) => ({
  "Content-Type": "application/json",
  "X-VVC-Token": info.token,
});

async function waitHealthy(info: SidecarInfo, tries = 32): Promise<void> {
  let last = "";
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${base(info)}/health`, {
        headers: { "X-VVC-Token": info.token },
        signal: AbortSignal.timeout(1200),
      });
      if (res.ok) return;
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `Bridge không phản hồi sau khi khởi động (${last || "không rõ lỗi"}). Xem log: ${info.log_path}`,
  );
}

export async function ensureSidecar(): Promise<SidecarInfo> {
  const info = await invoke<SidecarInfo>("ensure_sidecar");
  await waitHealthy(info);
  return info;
}

export async function fileStamp(path: string): Promise<number | null> {
  try {
    return await invoke<number | null>("file_stamp", { path });
  } catch {
    return null;
  }
}

export interface TtsVoice {
  id: string;
  name: string;
  shortName?: string;
  lang: string;
  gender?: string;
  provider: string;
  providerLabel?: string;
  model?: string;
  voice?: string;
}

export interface TtsSpeakOptions {
  provider: string;
  model?: string;
  voice: string;
  region?: string;
}

export async function listTtsVoices(
  info: SidecarInfo,
  provider: string,
  region: string,
): Promise<{ voices: TtsVoice[]; message: string }> {
  const res = await fetch(`${base(info)}/tts/voices`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ provider, region }),
    signal: AbortSignal.timeout(120000),
  });
  const raw = await res.text().catch(() => "");
  let data: { voices?: TtsVoice[]; message?: string } = {};
  try {
    data = raw ? (JSON.parse(raw) as typeof data) : {};
  } catch {
    // giữ nguyên raw để báo lỗi bên dưới
  }
  if (!res.ok) {
    throw new Error(data.message || raw || `Không lấy được giọng TTS (${res.status}).`);
  }
  return {
    voices: Array.isArray(data.voices) ? data.voices : [],
    message: typeof data.message === "string" ? data.message : "",
  };
}

export async function speakTts(
  info: SidecarInfo,
  text: string,
  options: TtsSpeakOptions,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(`${base(info)}/tts/speak`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({
      provider: options.provider,
      model: options.model || "",
      text,
      voice: options.voice,
      region: options.region || "",
    }),
    signal: signal ?? AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let message = raw;
    try {
      const data = JSON.parse(raw) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // giữ raw
    }
    throw new Error(message || `Không đọc được bằng giọng từ key (${res.status}).`);
  }
  return await res.blob();
}

export async function isHealthy(info: SidecarInfo): Promise<boolean> {
  try {
    const res = await fetch(`${base(info)}/health`, {
      headers: { "X-VVC-Token": info.token },
      signal: AbortSignal.timeout(1200),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function stopSidecar(): Promise<void> {
  try {
    await invoke("stop_sidecar");
  } catch {
    // app đang thoát: bỏ qua
  }
}

export async function getModels(info: SidecarInfo): Promise<ModelList> {
  const res = await fetch(`${base(info)}/models`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(40000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Bridge trả về lỗi ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await res.json()) as Partial<ModelList>;
  return { models: data.models ?? [], errors: data.errors ?? {} };
}

export async function getImageOptions(info: SidecarInfo): Promise<ImageOptions> {
  const res = await fetch(`${base(info)}/images/options`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Bridge trả về lỗi ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await res.json()) as { providers?: ImageProviderOption[]; selected?: { provider?: string; model?: string } };
  return { providers: data.providers ?? [], selected: data.selected ?? {} };
}

export async function selectImageModel(
  info: SidecarInfo,
  provider: string,
  model: string,
): Promise<ImageOptions> {
  const res = await fetch(`${base(info)}/images/select`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ provider, model }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let message = raw;
    try {
      const parsed = JSON.parse(raw) as { message?: string; detail?: string };
      message = String(parsed.message || parsed.detail || raw);
    } catch {
      // giữ nguyên
    }
    throw new Error(message.slice(0, 400) || `Bridge trả về lỗi ${res.status}`);
  }
  const data = (await res.json()) as { providers?: ImageProviderOption[]; selected?: { provider?: string; model?: string } };
  return { providers: data.providers ?? [], selected: data.selected ?? {} };
}

export async function getImageModels(
  info: SidecarInfo,
  provider: string,
): Promise<{ models: string[]; error: string }> {
  const res = await fetch(`${base(info)}/images/models?provider=${encodeURIComponent(provider)}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Bridge trả về lỗi ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await res.json()) as { models?: string[]; error?: string };
  return { models: data.models ?? [], error: data.error ?? "" };
}

export async function getSkills(info: SidecarInfo): Promise<SkillInfo[]> {
  const res = await fetch(`${base(info)}/skills`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Bridge trả về lỗi ${res.status}`);
  const data = (await res.json()) as { skills?: SkillInfo[] };
  return data.skills ?? [];
}

export async function getSkillDetail(info: SidecarInfo, name: string): Promise<SkillDetail> {
  const res = await fetch(`${base(info)}/skills/${encodeURIComponent(name)}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Bridge trả về lỗi ${res.status}: ${detail.slice(0, 250)}`);
  }
  return (await res.json()) as SkillDetail;
}

export async function importSkillText(
  info: SidecarInfo,
  name: string,
  text: string,
  dryRun: boolean,
): Promise<SkillImportResult> {
  const res = await fetch(`${base(info)}/skills/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ name, text, dry_run: dryRun }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text().catch(() => "");
  let data: SkillImportResult;
  try {
    data = JSON.parse(raw) as SkillImportResult;
  } catch {
    data = { ok: false, name, version: "", description: "", tools: [], allow_all: false, permissions: [], web: false, dry_run: false, preview: dryRun, warnings: [], message: raw };
  }
  if (!res.ok || !data.ok) throw new Error(data.message || `Lỗi ${res.status}`);
  return data;
}

export async function deleteSkill(info: SidecarInfo, name: string): Promise<void> {
  const res = await fetch(`${base(info)}/skills/${encodeURIComponent(name)}`, {
    method: "DELETE",
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let message = raw;
    try {
      const data = JSON.parse(raw) as { message?: string; detail?: string };
      message = String(data.message || data.detail || raw);
    } catch {
      // giữ nguyên
    }
    throw new Error(message.slice(0, 400) || `Lỗi ${res.status}`);
  }
}

export async function getSkillRun(info: SidecarInfo, sessionId: string): Promise<SkillRunView | null> {
  const res = await fetch(`${base(info)}/skill/run?session_id=${encodeURIComponent(sessionId)}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { run?: SkillRunView | null };
  return data.run ?? null;
}

export async function stopSkillRun(info: SidecarInfo, sessionId: string): Promise<SkillRunView | null> {
  const res = await fetch(`${base(info)}/skill/run/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ session_id: sessionId }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { run?: SkillRunView | null };
  return data.run ?? null;
}

export async function rollbackSkillRun(
  info: SidecarInfo,
  sessionId: string,
  step = 0,
): Promise<SkillRunRollbackResult> {
  const res = await fetch(`${base(info)}/skill/run/rollback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ session_id: sessionId, step }),
    signal: AbortSignal.timeout(30000),
  });
  const raw = await res.text().catch(() => "");
  let data: SkillRunRollbackResult = { ok: false, undone: 0, errors: [raw], snapshot: null };
  try {
    data = JSON.parse(raw) as SkillRunRollbackResult;
  } catch {
    // giữ lỗi dạng chữ
  }
  if (!res.ok && !data.errors.length) data.errors = [`Lỗi ${res.status}`];
  return data;
}

export async function rollbackSkill(
  info: SidecarInfo,
  name: string,
  archive: string,
): Promise<SkillImportResult> {
  const res = await fetch(`${base(info)}/skills/${encodeURIComponent(name)}/rollback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ archive }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text().catch(() => "");
  let data: SkillImportResult;
  try {
    data = JSON.parse(raw) as SkillImportResult;
  } catch {
    data = { ok: false, name, version: "", description: "", tools: [], allow_all: false, permissions: [], web: false, dry_run: false, preview: false, warnings: [], message: raw };
  }
  if (!res.ok || !data.ok) throw new Error(data.message || `Lỗi ${res.status}`);
  return data;
}

export async function getProviderVisibility(info: SidecarInfo): Promise<ProviderVisibility[]> {
  const res = await fetch(`${base(info)}/providers/visibility`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Bridge trả về lỗi ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await res.json()) as { providers?: ProviderVisibility[] };
  return data.providers ?? [];
}

export async function setProviderVisibility(
  info: SidecarInfo,
  provider: string,
  hidden: boolean,
): Promise<ProviderVisibility[]> {
  const res = await fetch(`${base(info)}/providers/visibility`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ provider, hidden }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text().catch(() => "");
  let data: { providers?: ProviderVisibility[]; message?: string; detail?: string } = {};
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    // giữ nguyên
  }
  if (!res.ok) throw new Error(String(data.message || data.detail || raw || `Lỗi ${res.status}`).slice(0, 400));
  return data.providers ?? [];
}

export async function uploadVideo(
  info: SidecarInfo,
  name: string,
  mime: string,
  base64: string,
): Promise<{ path: string; name: string }> {
  const res = await fetch(`${base(info)}/video/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ name, mime, base64 }),
    signal: AbortSignal.timeout(120000),
  });
  const raw = await res.text().catch(() => "");
  let data: { ok?: boolean; message?: string; path?: string; name?: string } = {};
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    // giữ nguyên lỗi
  }
  if (!res.ok || !data.ok) throw new Error(String(data.message || raw || `Lỗi ${res.status}`).slice(0, 400));
  return { path: String(data.path || ""), name: String(data.name || name) };
}

export async function getMediaLibrary(info: SidecarInfo): Promise<MediaLibrary> {
  const res = await fetch(`${base(info)}/library`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Bridge trả về lỗi ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = (await res.json()) as { media_dir?: string; images?: MediaItem[] };
  return { media_dir: data.media_dir ?? "", images: data.images ?? [] };
}

export async function deleteMediaItem(info: SidecarInfo, path: string): Promise<string> {
  const res = await fetch(`${base(info)}/library/delete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ path }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text().catch(() => "");
  let data: { message?: string; detail?: string } = {};
  try {
    data = JSON.parse(raw) as { message?: string; detail?: string };
  } catch {
    // giữ nguyên
  }
  if (!res.ok) throw new Error(String(data.message || data.detail || raw || `Lỗi ${res.status}`).slice(0, 400));
  return String(data.message || "Đã xóa ảnh.");
}

export function parseStream(raw: string): { text: string; events: StreamEvent[] } {
  const events: StreamEvent[] = [];
  const text = raw
    .replace(/\x1e([^\n]*)(\n|$)/g, (_, json: string, nl: string) => {
      if (nl) {
        try {
          events.push(JSON.parse(json) as StreamEvent);
        } catch {
          // dòng chưa trọn hoặc hỏng: bỏ qua
        }
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n");
  return { text, events };
}

export async function streamChat(
  info: SidecarInfo,
  model: string,
  messages: ChatMessage[],
  {
    signal,
    onText,
    onEvent,
    webSearch = false,
    browserControl = false,
    guideOnly = false,
    sessionId = "",
  }: {
    signal?: AbortSignal;
    onText?: (text: string) => void;
    onEvent?: (event: StreamEvent) => void;
    webSearch?: boolean;
    browserControl?: boolean;
    guideOnly?: boolean;
    sessionId?: string;
  } = {},
): Promise<string> {
  // Không gửi phần suy nghĩ/ID nội bộ vào ngữ cảnh model; chỉ gửi nội dung hội thoại.
  const wireMessages = messages.map((message) => ({
    role: message.role,
    content: message.content,
    attachments: message.attachments,
    model: message.model,
  }));
  const res = await fetch(`${base(info)}/chat`, {
    method: "POST",
    headers: authHeaders(info),
    body: JSON.stringify({
      model,
      messages: wireMessages,
      options: { events: true, webSearch, browserControl, guideOnly, sessionId },
    }),
    signal,
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let detail = raw;
    try {
      const data = JSON.parse(raw) as { detail?: string; message?: string };
      detail = String(data.detail || data.message || raw);
    } catch {
      // Giữ nguyên nội dung lỗi dạng chữ.
    }
    throw new Error(detail.slice(0, 600) || `Bridge trả về lỗi ${res.status}`);
  }
  if (!res.body) throw new Error("Bridge không trả về luồng dữ liệu.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let seen = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    const parsed = parseStream(raw);
    text = parsed.text;
    for (; seen < parsed.events.length; seen += 1) onEvent?.(parsed.events[seen]);
    onText?.(text);
  }
  return text;
}

async function errorDetail(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const data = JSON.parse(raw) as { detail?: string; message?: string };
    return String(data.detail || data.message || raw || `HTTP ${res.status}`).slice(0, 500);
  } catch {
    return (raw || `HTTP ${res.status}`).slice(0, 500);
  }
}

export async function getWorkspaceFile(info: SidecarInfo, path: string): Promise<WorkspaceFile> {
  const res = await fetch(`${base(info)}/workspace/file?path=${encodeURIComponent(path)}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as WorkspaceFile;
}

export async function getWorkspacePreview(info: SidecarInfo, path: string): Promise<WorkspacePreview> {
  const res = await fetch(`${base(info)}/workspace/preview?path=${encodeURIComponent(path)}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as WorkspacePreview;
}

export async function saveWorkspaceFile(
  info: SidecarInfo,
  path: string,
  content: string,
): Promise<WorkspacePreview> {
  const res = await fetch(`${base(info)}/workspace/save`, {
    method: "POST",
    headers: authHeaders(info),
    body: JSON.stringify({ path, content }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as WorkspacePreview;
}

export function localImageUrl(info: SidecarInfo, path: string): string {
  return `${base(info)}/vision/image?path=${encodeURIComponent(path)}&t=${encodeURIComponent(info.token)}`;
}

export function desktopShotUrl(info: SidecarInfo, path: string): string {
  return `${base(info)}/desktop/shot?path=${encodeURIComponent(path)}&t=${encodeURIComponent(info.token)}`;
}

export function workspaceRawUrl(info: SidecarInfo, path: string): string {
  return `${base(info)}/workspace/raw?path=${encodeURIComponent(path)}&t=${encodeURIComponent(info.token)}&v=${Date.now()}`;
}

export async function openLocalPath(path: string, workspace: string): Promise<void> {
  await invoke("open_local_path", { path, workspace });
}

export async function openSpeechSettings(): Promise<void> {
  await invoke("open_speech_settings");
}

export async function getWorkspaceTree(info: SidecarInfo, path = ""): Promise<WorkspaceTree> {
  const res = await fetch(`${base(info)}/workspace/tree?path=${encodeURIComponent(path)}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as WorkspaceTree;
}

export async function deleteWorkspaceFile(info: SidecarInfo, path: string): Promise<string> {
  const res = await fetch(`${base(info)}/workspace/delete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-VVC-Token": info.token },
    body: JSON.stringify({ path }),
    signal: AbortSignal.timeout(20000),
  });
  const raw = await res.text().catch(() => "");
  let data: { ok?: boolean; message?: string; detail?: string } = {};
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    // giữ nguyên
  }
  if (!res.ok || !data.ok) throw new Error(String(data.message || data.detail || raw || `Lỗi ${res.status}`).slice(0, 400));
  return String(data.message || "Đã xóa tệp.");
}

export async function getToolPolicy(info: SidecarInfo): Promise<ToolPolicy> {
  const res = await fetch(`${base(info)}/tools/policy`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as ToolPolicy;
}

export async function setToolPolicy(info: SidecarInfo, workspace: string): Promise<ToolPolicy> {
  const res = await fetch(`${base(info)}/tools/policy`, {
    method: "POST",
    headers: authHeaders(info),
    body: JSON.stringify({ workspace }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as ToolPolicy;
}

export async function getRouterBenchmark(info: SidecarInfo): Promise<RouterBenchmark> {
  const res = await fetch(`${base(info)}/router/benchmark`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as RouterBenchmark;
}

export async function getToolRegistry(info: SidecarInfo): Promise<RouterRegistry> {
  const res = await fetch(`${base(info)}/tools/registry`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  return (await res.json()) as RouterRegistry;
}

export async function getAudit(info: SidecarInfo, limit = 100): Promise<AuditEntry[]> {
  const res = await fetch(`${base(info)}/audit?limit=${encodeURIComponent(String(limit))}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  const data = (await res.json()) as { entries?: AuditEntry[] };
  return data.entries ?? [];
}

export async function clearAudit(info: SidecarInfo): Promise<number> {
  const res = await fetch(`${base(info)}/audit`, {
    method: "DELETE",
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  const data = (await res.json()) as { removed?: number };
  return data.removed ?? 0;
}

export async function stopGuide(info: SidecarInfo): Promise<void> {
  const res = await fetch(`${base(info)}/guide/clear`, {
    method: "POST",
    headers: authHeaders(info),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
}

export async function stopDesktop(info: SidecarInfo): Promise<void> {
  const res = await fetch(`${base(info)}/desktop/stop`, {
    method: "POST",
    headers: authHeaders(info),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
}

export async function resolveToolApproval(
  info: SidecarInfo,
  approvalId: string,
  decision: "allow_once" | "deny",
): Promise<void> {
  const res = await fetch(`${base(info)}/tools/approvals/${encodeURIComponent(approvalId)}`, {
    method: "POST",
    headers: authHeaders(info),
    body: JSON.stringify({ decision }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
}

export async function getFileChanges(info: SidecarInfo, limit = 20): Promise<FileChange[]> {
  const res = await fetch(`${base(info)}/edits?limit=${encodeURIComponent(String(limit))}`, {
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  const data = (await res.json()) as { changes?: FileChange[] };
  return data.changes ?? [];
}

export async function clearFileChanges(info: SidecarInfo): Promise<number> {
  const res = await fetch(`${base(info)}/edits`, {
    method: "DELETE",
    headers: { "X-VVC-Token": info.token },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  const data = (await res.json()) as { removed?: number };
  return data.removed ?? 0;
}

export async function undoFileChange(info: SidecarInfo, changeId: string): Promise<FileChange> {
  const res = await fetch(`${base(info)}/edits/${encodeURIComponent(changeId)}/undo`, {
    method: "POST",
    headers: authHeaders(info),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(await errorDetail(res));
  const data = (await res.json()) as { change?: FileChange };
  if (!data.change) throw new Error("Bridge không trả về thay đổi đã hoàn tác.");
  return data.change;
}

