export interface SavedAttachment {
  name: string;
  kind: string;
}

export interface SavedMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: SavedAttachment[];
  model?: string;
  createdAt?: number;
  id?: string;
  turn?: number;
  thinking?: string;
  thinkingMs?: number;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: SavedMessage[];
}

const SESSIONS_KEY = "vvc-chat-sessions";
const ACTIVE_KEY = "vvc-active-session";
const MAX_SESSIONS = 20;

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function createSession(): ChatSession {
  const now = Date.now();
  return {
    id: newId(),
    title: "Hội thoại mới",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is ChatSession => {
        return (
          item &&
          typeof item.id === "string" &&
          typeof item.title === "string" &&
          Array.isArray(item.messages)
        );
      })
      .slice(0, MAX_SESSIONS);
  } catch {
    return [];
  }
}

export function saveSessions(sessions: ChatSession[]): void {
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
  } catch {
    // lịch sử quá lớn hoặc WebView không cho lưu: bỏ qua
  }
}

export function loadActiveSessionId(): string {
  try {
    return localStorage.getItem(ACTIVE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveActiveSessionId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // bỏ qua
  }
}

export function titleForMessages(messages: SavedMessage[]): string {
  const first = messages.find((message) => message.role === "user" && message.content.trim());
  if (!first) return "Cuộc trò chuyện mới";
  const text = first.content.replace(/\s+/g, " ").trim();
  return text.length > 52 ? `${text.slice(0, 52)}…` : text;
}

export function toSavedMessages(
  messages: Array<{
    role: "user" | "assistant";
    content: string;
    attachments?: Array<{ name: string; kind: string }>;
    model?: string;
    createdAt?: number;
    id?: string;
    turn?: number;
    thinking?: string;
    thinkingMs?: number;
  }>,
): SavedMessage[] {
  return messages.slice(-120).map((message) => ({
    role: message.role,
    content: message.content,
    attachments: message.attachments?.map((attachment) => ({
      name: attachment.name,
      kind: "omitted",
    })),
    model: message.model,
    createdAt: message.createdAt,
    id: message.id,
    turn: message.turn,
    thinking: message.thinking,
    thinkingMs: message.thinkingMs,
  }));
}