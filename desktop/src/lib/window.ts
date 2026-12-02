import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

export interface AppSettings {
  background_mode: boolean;
  shortcut: string;
}

export interface SecretStatus {
  name: string;
  label: string;
  group: string;
  configured: boolean;
  source: string;
}

export interface AppInfo {
  version: string;
  identifier: string;
  config_dir: string;
  data_dir: string;
  db_path: string;
  media_dir: string;
  sidecar_log: string;
  platform: string;
}

let cachedWindow: ReturnType<typeof getCurrentWindow> | null = null;
let geometryGuardUntil = 0;
let moveTimer: number | undefined;

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function win() {
  if (!cachedWindow) cachedWindow = getCurrentWindow();
  return cachedWindow;
}

async function moveWindow(
  mode: "init" | "panel" | "orb" | "settings" | "snap" | "max" | "restore_max",
): Promise<void> {
  if (!isTauri()) return;
  geometryGuardUntil = Date.now() + 500;
  await invoke("bubble_geometry", { mode });
}

export async function positionInitial(): Promise<void> {
  await moveWindow("init");
}

export async function expandWindow(): Promise<void> {
  await moveWindow("panel");
}

export async function collapseWindow(): Promise<void> {
  await moveWindow("orb");
}

export async function settingsWindow(): Promise<void> {
  await moveWindow("settings");
}

export async function maximizeWorkspace(): Promise<void> {
  await moveWindow("max");
}

export async function restoreWorkspace(): Promise<void> {
  await moveWindow("restore_max");
}

export async function sidebarWindow(open: boolean): Promise<void> {
  if (!isTauri()) return;
  geometryGuardUntil = Date.now() + 700;
  const extra = Math.round(224 * (window.devicePixelRatio || 1));
  await invoke("set_sidebar", { open, extra });
}

export async function beginOrbDrag(): Promise<void> {
  if (!isTauri()) return;
  await invoke("begin_window_drag");
}

export async function moveOrbDrag(): Promise<void> {
  if (!isTauri()) return;
  await invoke("drag_window");
}

export async function endOrbDrag(): Promise<void> {
  if (!isTauri()) return;
  await invoke("end_window_drag");
}

export async function setAutoActing(active: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("set_auto_acting", { active });
  } catch {
    // app đang đóng
  }
}

export async function touchSidecar(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("touch_sidecar");
  } catch {
    // app đang thoát hoặc sidecar chưa chạy
  }
}

export async function watchWindow(): Promise<() => void> {
  if (!isTauri()) return () => {};
  const unlisten = await win().onMoved(() => {
    if (Date.now() < geometryGuardUntil) return;
    window.clearTimeout(moveTimer);
    moveTimer = window.setTimeout(() => { void moveWindow("snap"); }, 140);
  });
  return () => {
    window.clearTimeout(moveTimer);
    unlisten();
  };
}

export async function startDrag(): Promise<void> {
  if (!isTauri()) return;
  await win().startDragging();
}

export async function startResize(direction: ResizeDirection): Promise<void> {
  if (!isTauri()) return;
  await win().startResizeDragging(direction);
}

export async function copyText(text: string): Promise<void> {
  if (!isTauri()) {
    await navigator.clipboard.writeText(text);
    return;
  }
  await invoke("copy_text", { text });
}

export async function getSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("get_settings");
}

export async function setBackgroundMode(enabled: boolean): Promise<AppSettings> {
  return invoke<AppSettings>("set_background_mode", { enabled });
}

export async function setShortcut(shortcut: string): Promise<AppSettings> {
  return invoke<AppSettings>("set_shortcut", { shortcut });
}

export async function getSecretStatus(): Promise<SecretStatus[]> {
  return invoke<SecretStatus[]>("get_secret_status");
}

export async function setSecret(name: string, value: string): Promise<void> {
  await invoke("set_secret", { name, value });
}

export async function deleteSecret(name: string): Promise<void> {
  await invoke("delete_secret", { name });
}

export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("get_app_info");
}

export interface BackupInfo {
  name: string;
  path: string;
  created: number;
  files: number;
}

export async function backupAppState(): Promise<BackupInfo> {
  if (!isTauri()) throw new Error("Chỉ sao lưu được trong app desktop.");
  return invoke<BackupInfo>("backup_app_state");
}

export async function restoreAppState(name: string): Promise<string> {
  if (!isTauri()) throw new Error("Chỉ khôi phục được trong app desktop.");
  return invoke<string>("restore_app_state", { name });
}

export async function listAppBackups(): Promise<BackupInfo[]> {
  if (!isTauri()) return [];
  return invoke<BackupInfo[]>("list_app_backups");
}

export async function openExternal(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  await invoke("open_external_url", { url });
}

export async function pickFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string | null>("pick_folder");
}


export async function quitApp(): Promise<void> {
  if (!isTauri()) return;
  await invoke("quit_app");
}