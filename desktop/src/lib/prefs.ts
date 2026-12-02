export interface RuntimeOptions {
  webSearch: boolean;
  browserControl: boolean;
  guideOnly: boolean;
  autoRead: boolean;
}

export const DEFAULT_OPTIONS: RuntimeOptions = {
  webSearch: true,
  browserControl: false,
  guideOnly: false,
  autoRead: false,
};

const KEY = "vvc-options";

export function loadOptions(): RuntimeOptions {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_OPTIONS };
    const saved = JSON.parse(raw) as Partial<RuntimeOptions>;
    return { ...DEFAULT_OPTIONS, ...saved };
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

export function saveOptions(options: RuntimeOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(options));
  } catch {
    // WebView không cho lưu: giữ trong phiên hiện tại
  }
}