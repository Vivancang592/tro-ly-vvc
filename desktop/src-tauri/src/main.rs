#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    process::{Child, Command, Stdio},
    str::FromStr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use uuid::Uuid;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const DEFAULT_SHORTCUT: &str = "shift+v";
const TRAY_ID: &str = "tro-ly-vvc-tray";
const SIDECAR_IDLE_SECONDS: u64 = 300;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn default_shortcut() -> String {
    DEFAULT_SHORTCUT.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Settings {
    #[serde(default)]
    background_mode: bool,
    #[serde(default = "default_shortcut")]
    shortcut: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            background_mode: false,
            shortcut: default_shortcut(),
        }
    }
}

const PROVIDER_KEY_URLS: &[&str] = &[
    "https://platform.openai.com/api-keys",
    "https://console.anthropic.com/settings/keys",
    "https://aistudio.google.com/app/apikey",
    "https://openrouter.ai/keys",
    "https://console.groq.com/keys",
    "https://kiraai.vn/",
    "https://platform.qianwenai.com/pricing/api",
    "https://console.mistral.ai/api-keys",
    "https://platform.deepseek.com/api_keys",
    "https://console.x.ai/",
    "https://api.together.xyz/settings/api-keys",
    "https://portal.azure.com/",
    "https://app.tavily.com/home",
    "https://api.search.brave.com/app/keys",
    "https://serper.dev/dashboard",
    "https://searx.space/",
    "https://business.facebook.com/settings/pages",
    "https://developers.facebook.com/tools/explorer/",
    "https://developers.facebook.com/apps/",
];

const SECRET_DEFS: &[(&str, &str, &str)] = &[
    ("OPENAI_API_KEY", "OpenAI", "Nhà cung cấp model"),
    ("ANTHROPIC_API_KEY", "Anthropic", "Nhà cung cấp model"),
    ("GEMINI_API_KEY", "Google Gemini", "Nhà cung cấp model"),
    ("OPENROUTER_API_KEY", "OpenRouter", "Nhà cung cấp model"),
    ("GROQ_API_KEY", "Groq", "Nhà cung cấp model"),
    ("KIRA_API_KEY", "KiraAI", "Nhà cung cấp model"),
    ("QIANWEN_API_KEY", "Qianwen", "Nhà cung cấp model"),
    ("MISTRAL_API_KEY", "Mistral AI", "Nhà cung cấp model"),
    ("DEEPSEEK_API_KEY", "DeepSeek", "Nhà cung cấp model"),
    ("XAI_API_KEY", "xAI", "Nhà cung cấp model"),
    ("TOGETHER_API_KEY", "Together AI", "Nhà cung cấp model"),
    ("AZURE_SPEECH_KEY", "Azure Speech key", "Giọng đọc"),
    ("TAVILY_API_KEY", "Tavily", "Tra cứu web"),
    ("BRAVE_API_KEY", "Brave Search", "Tra cứu web"),
    ("SERPER_API_KEY", "Serper", "Tra cứu web"),
    ("SEARXNG_URL", "SearXNG URL", "Tra cứu web"),
    ("FB_PAGE_NAME", "Tên fanpage", "Bài viết"),
    ("META_PAGE_ID", "ID fanpage", "Bài viết"),
    ("META_PAGE_ACCESS_TOKEN", "Page Access Token", "Bài viết"),
    ("META_APP_SECRET", "Meta App Secret", "Bài viết"),
];

#[derive(Debug, Clone, Serialize)]
struct SecretStatus {
    name: String,
    label: String,
    group: String,
    configured: bool,
    source: String,
}

#[derive(Debug, Clone, Serialize)]
struct AppInfo {
    version: String,
    identifier: String,
    config_dir: String,
    data_dir: String,
    db_path: String,
    media_dir: String,
    sidecar_log: String,
    platform: String,
}

#[derive(Debug, Clone, Serialize)]
struct BackupInfo {
    name: String,
    path: String,
    created: u64,
    files: usize,
}

struct AppState {
    settings: Mutex<Settings>,
    tray: Mutex<Option<TrayIcon>>,
    sidecar: Mutex<SidecarState>,
    workspace_rect: Mutex<Option<(i32, i32, i32, i32)>>,
    sidebar_rect: Mutex<Option<(i32, i32, i32, i32)>>,
    orb_drag: Mutex<Option<((i32, i32), (i32, i32))>>,
    fullscreen: Mutex<bool>,
    auto_acting: AtomicBool,
}

struct SidecarState {
    child: Option<Child>,
    job: Option<isize>,
    port: Option<u16>,
    token: Option<String>,
    last_activity: Instant,
    generation: u64,
}

impl Default for SidecarState {
    fn default() -> Self {
        Self {
            child: None,
            job: None,
            port: None,
            token: None,
            last_activity: Instant::now(),
            generation: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct SidecarInfo {
    port: u16,
    token: String,
    pid: u32,
    log_path: String,
}

#[derive(Debug, Clone, Serialize)]
struct SidecarStatus {
    running: bool,
    port: Option<u16>,
}

fn parse_shortcut(value: &str) -> Result<Shortcut, String> {
    Shortcut::from_str(value).map_err(|e| format!("Phím tắt không hợp lệ: {e}"))
}

fn shortcut_for(app: &AppHandle) -> Result<Shortcut, String> {
    let value = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.shortcut.clone())
        .unwrap_or_else(|_| DEFAULT_SHORTCUT.to_string());
    parse_shortcut(&value)
}

fn settings_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("settings.json")
}

fn load_settings(app: &AppHandle) -> Settings {
    let mut settings: Settings = fs::read_to_string(settings_path(app))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    // Cấu hình cũ để mặc định Ctrl+Alt+Shift+Space: chuyển sang Shift+V.
    if settings.shortcut.trim().is_empty() || settings.shortcut == "ctrl+alt+shift+space" {
        settings.shortcut = DEFAULT_SHORTCUT.to_string();
        let _ = save_settings(app, &settings);
    }
    settings
}

fn save_settings(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = settings_path(app);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

fn secrets_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Không lấy được thư mục cấu hình: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục cấu hình: {e}"))?;
    Ok(dir.join("secrets.dat"))
}

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    unsafe {
        let input = CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB::default();
        CryptProtectData(
            &input,
            PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| format!("DPAPI mã hóa thất bại: {e}"))?;
        if output.pbData.is_null() || output.cbData == 0 {
            return Ok(Vec::new());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Ok(result)
    }
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    unsafe {
        let input = CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB::default();
        CryptUnprotectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| format!("DPAPI giải mã thất bại: {e}"))?;
        if output.pbData.is_null() || output.cbData == 0 {
            return Ok(Vec::new());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Ok(result)
    }
}

#[cfg(not(windows))]
fn dpapi_protect(_data: &[u8]) -> Result<Vec<u8>, String> {
    Err("Chưa hỗ trợ lưu khóa an toàn trên hệ điều hành này".into())
}

#[cfg(not(windows))]
fn dpapi_unprotect(_data: &[u8]) -> Result<Vec<u8>, String> {
    Err("Chưa hỗ trợ đọc khóa an toàn trên hệ điều hành này".into())
}

fn secret_allowed(name: &str) -> bool {
    SECRET_DEFS.iter().any(|(key, _, _)| *key == name)
}

fn load_secrets(app: &AppHandle) -> HashMap<String, String> {
    let Ok(path) = secrets_path(app) else {
        return HashMap::new();
    };
    if !path.is_file() {
        return HashMap::new();
    }
    let Ok(raw) = fs::read(&path) else {
        return HashMap::new();
    };
    let Ok(plain) = dpapi_unprotect(&raw) else {
        return HashMap::new();
    };
    let Ok(mut map) = serde_json::from_slice::<HashMap<String, String>>(&plain) else {
        return HashMap::new();
    };
    map.retain(|name, value| secret_allowed(name) && !value.trim().is_empty());
    map
}

fn save_secrets(app: &AppHandle, map: &HashMap<String, String>) -> Result<(), String> {
    let plain = serde_json::to_vec(map).map_err(|e| format!("Không tạo được dữ liệu khóa: {e}"))?;
    let encrypted = dpapi_protect(&plain)?;
    let path = secrets_path(app)?;
    let tmp = path.with_extension("dat.tmp");
    fs::write(&tmp, encrypted).map_err(|e| format!("Không ghi được file khóa: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Không lưu được file khóa: {e}"))?;
    Ok(())
}

#[cfg(windows)]
fn registry_environment() -> HashMap<String, String> {
    let mut out = HashMap::new();
    for hive in [
        r"HKCU\Environment",
        r"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
    ] {
        let Ok(output) = Command::new("reg")
            .args(["query", hive])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            continue;
        };
        if !output.status.success() {
            continue;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines() {
            let line = line.trim();
            let mut left = line.splitn(2, char::is_whitespace);
            let name = left.next().unwrap_or("").trim();
            let rest = left.next().unwrap_or("").trim_start();
            if name.is_empty() {
                continue;
            }
            let mut right = rest.splitn(2, char::is_whitespace);
            let kind = right.next().unwrap_or("");
            if kind != "REG_SZ" && kind != "REG_EXPAND_SZ" {
                continue;
            }
            let value = right.next().unwrap_or("").trim_start();
            if !value.is_empty() {
                out.insert(name.to_string(), value.to_string());
            }
        }
    }
    out
}

#[cfg(not(windows))]
fn registry_environment() -> HashMap<String, String> {
    HashMap::new()
}

fn environment_snapshot() -> HashMap<String, String> {
    // Cờ test: không đọc key nhà cung cấp từ registry/môi trường.
    if std::env::var("VVC_DISABLE_ENV_SECRETS").ok().as_deref() == Some("1") {
        return HashMap::new();
    }
    let mut map = registry_environment();
    for (name, value) in std::env::vars() {
        map.insert(name, value);
    }
    map
}

fn secret_status_impl(app: &AppHandle) -> Vec<SecretStatus> {
    let stored = load_secrets(app);
    let envs = environment_snapshot();
    SECRET_DEFS
        .iter()
        .map(|(name, label, group)| {
            let stored_value = stored.get(*name).map(|v| v.trim()).filter(|v| !v.is_empty());
            let env_value = envs.get(*name).map(|v| v.trim()).filter(|v| !v.is_empty());
            let (configured, source) = if stored_value.is_some() {
                (true, "stored".to_string())
            } else if env_value.is_some() {
                (true, "env".to_string())
            } else {
                (false, String::new())
            };
            SecretStatus {
                name: (*name).to_string(),
                label: (*label).to_string(),
                group: (*group).to_string(),
                configured,
                source,
            }
        })
        .collect()
}

fn set_secret_impl(app: &AppHandle, name: &str, value: &str) -> Result<(), String> {
    let name = name.trim();
    if !secret_allowed(name) {
        return Err("Tên khóa không được hỗ trợ.".into());
    }
    let value = value.trim();
    let mut map = load_secrets(app);
    if value.is_empty() {
        map.remove(name);
    } else {
        map.insert(name.to_string(), value.to_string());
    }
    save_secrets(app, &map)
}

fn delete_secret_impl(app: &AppHandle, name: &str) -> Result<(), String> {
    let name = name.trim();
    if !secret_allowed(name) {
        return Err("Tên khóa không được hỗ trợ.".into());
    }
    let mut map = load_secrets(app);
    map.remove(name);
    save_secrets(app, &map)
}

fn default_data_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("FB_DATA_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom.trim());
        }
    }
    #[cfg(windows)]
    {
        if let Ok(base) = std::env::var("LOCALAPPDATA") {
            if !base.trim().is_empty() {
                return PathBuf::from(base.trim()).join("TroLyVvc");
            }
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".trolyvvc")
}

fn app_info_impl(app: &AppHandle) -> AppInfo {
    let data_dir = default_data_dir();
    let db_path = std::env::var("FB_DB_PATH")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| data_dir.join("data").join("vvc.sqlite3"));
    let media_dir = std::env::var("FB_MEDIA_DIR")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| data_dir.join("media"));
    AppInfo {
        version: app.package_info().version.to_string(),
        identifier: app.config().identifier.clone(),
        config_dir: app
            .path()
            .app_config_dir()
            .map(|path| path.display().to_string())
            .unwrap_or_default(),
        data_dir: data_dir.display().to_string(),
        db_path: db_path.display().to_string(),
        media_dir: media_dir.display().to_string(),
        sidecar_log: sidecar_log_path(app)
            .map(|path| path.display().to_string())
            .unwrap_or_default(),
        platform: std::env::consts::OS.to_string(),
    }
}

fn backup_root() -> PathBuf {
    default_data_dir().join("backups")
}

fn copy_file_if_exists(source: &PathBuf, target: &PathBuf) -> bool {
    if !source.is_file() {
        return false;
    }
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::copy(source, target).is_ok()
}

fn backup_files_for_app(app: &AppHandle) -> Vec<(PathBuf, String)> {
    let data = default_data_dir();
    let db = std::env::var("FB_DB_PATH")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| data.join("data").join("vvc.sqlite3"));
    let mut files = vec![
        (db.clone(), "data/vvc.sqlite3".to_string()),
        (data.join("data").join("audit.sqlite3"), "data/audit.sqlite3".to_string()),
        (data.join("data").join("security.sqlite3"), "data/security.sqlite3".to_string()),
        (data.join("tools.json"), "data/tools.json".to_string()),
    ];
    for suffix in ["-wal", "-shm"] {
        let mut source = db.clone().into_os_string();
        source.push(suffix);
        files.push((PathBuf::from(source), format!("data/vvc.sqlite3{suffix}")));
    }
    if let Ok(config) = app.path().app_config_dir() {
        files.push((config.join("settings.json"), "config/settings.json".to_string()));
        files.push((config.join("secrets.dat"), "config/secrets.dat".to_string()));
    }
    files
}

fn backup_app_state_impl(app: &AppHandle) -> Result<BackupInfo, String> {
    stop_sidecar_internal(app);
    let root = backup_root();
    fs::create_dir_all(&root).map_err(|e| format!("Không tạo được thư mục sao lưu: {e}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("Đồng hồ hệ thống không hợp lệ: {e}"))?
        .as_secs();
    let mut name = format!("backup-{stamp}");
    let mut folder = root.join(&name);
    let mut suffix = 1;
    while folder.exists() {
        name = format!("backup-{stamp}-{suffix}");
        folder = root.join(&name);
        suffix += 1;
    }
    fs::create_dir_all(&folder).map_err(|e| format!("Không tạo được bản sao lưu: {e}"))?;
    let mut count = 0;
    for (source, rel) in backup_files_for_app(app) {
        if copy_file_if_exists(&source, &folder.join(rel)) {
            count += 1;
        }
    }
    Ok(BackupInfo {
        name,
        path: folder.display().to_string(),
        created: stamp,
        files: count,
    })
}

fn backup_folder(name: &str) -> Result<PathBuf, String> {
    if !name.starts_with("backup-")
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        return Err("Tên bản sao lưu không hợp lệ.".into());
    }
    let folder = backup_root().join(name);
    if !folder.is_dir() {
        return Err("Không tìm thấy bản sao lưu.".into());
    }
    Ok(folder)
}

fn restore_app_state_impl(app: &AppHandle, name: &str) -> Result<String, String> {
    let folder = backup_folder(name)?;
    stop_sidecar_internal(app);
    let data = default_data_dir();
    let db = std::env::var("FB_DB_PATH")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| data.join("data").join("vvc.sqlite3"));
    // Bản sao lưu phải có DB chính; các tệp khác tùy chọn.
    let db_backup = folder.join("data").join("vvc.sqlite3");
    if !db_backup.is_file() {
        return Err("Bản sao lưu thiếu vvc.sqlite3.".into());
    }
    for suffix in ["-wal", "-shm"] {
        let mut target = db.clone().into_os_string();
        target.push(suffix);
        let _ = fs::remove_file(PathBuf::from(target));
    }
    for (target, rel) in [
        (db.clone(), "data/vvc.sqlite3"),
        (data.join("data").join("audit.sqlite3"), "data/audit.sqlite3"),
        (data.join("data").join("security.sqlite3"), "data/security.sqlite3"),
        (data.join("tools.json"), "data/tools.json"),
    ] {
        let source = folder.join(rel);
        if source.is_file() {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("Không tạo được thư mục khôi phục: {e}"))?;
            }
            fs::copy(&source, &target).map_err(|e| format!("Không khôi phục được {}: {e}", rel))?;
        }
    }
    // WAL/SHM đi kèm DB chính nếu bản sao lưu được chụp khi sidecar chưa checkpoint.
    for suffix in ["-wal", "-shm"] {
        let source = folder.join("data").join(format!("vvc.sqlite3{suffix}"));
        if source.is_file() {
            let mut target = db.clone().into_os_string();
            target.push(suffix);
            fs::copy(&source, PathBuf::from(target))
                .map_err(|e| format!("Không khôi phục được vvc.sqlite3{suffix}: {e}"))?;
        }
    }
    if let Ok(config) = app.path().app_config_dir() {
        for rel in ["settings.json", "secrets.dat"] {
            let source = folder.join("config").join(rel);
            if source.is_file() {
                fs::create_dir_all(&config).map_err(|e| format!("Không tạo được thư mục cấu hình: {e}"))?;
                fs::copy(&source, config.join(rel))
                    .map_err(|e| format!("Không khôi phục được {rel}: {e}"))?;
            }
        }
    }
    Ok(format!("Đã khôi phục bản sao lưu {name}. Hãy khởi động lại ứng dụng để áp dụng."))
}

fn list_backups_impl() -> Vec<BackupInfo> {
    let root = backup_root();
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut rows = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if !name.starts_with("backup-") {
            continue;
        }
        let created = entry
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs())
            .unwrap_or(0);
        let mut files = 0;
        let mut stack = vec![path.clone()];
        while let Some(folder) = stack.pop() {
            let Ok(items) = fs::read_dir(folder) else {
                continue;
            };
            for item in items.flatten() {
                let item_path = item.path();
                if item_path.is_dir() {
                    stack.push(item_path);
                } else if item_path.is_file() {
                    files += 1;
                }
            }
        }
        rows.push(BackupInfo {
            name: name.to_string(),
            path: path.display().to_string(),
            created,
            files,
        });
    }
    rows.sort_by(|a, b| b.created.cmp(&a.created));
    rows
}

#[tauri::command]
fn backup_app_state(app: AppHandle) -> Result<BackupInfo, String> {
    backup_app_state_impl(&app)
}

#[tauri::command]
fn restore_app_state(app: AppHandle, name: String) -> Result<String, String> {
    restore_app_state_impl(&app, &name)
}

#[tauri::command]
fn list_app_backups() -> Vec<BackupInfo> {
    list_backups_impl()
}

fn show_bubble(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("bubble") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_bubble(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("bubble") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_bubble(app);
        }
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
    let show = MenuItemBuilder::with_id("show", "Mở Trợ Lý Vvc").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Thoát").build(app)?;
    let menu = MenuBuilder::new(app).item(&show).item(&quit).build()?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_bubble(app),
            "quit" => {
                stop_sidecar_internal(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_bubble(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)
}

fn enable_background(app: &AppHandle) -> Result<(), String> {
    let sc = shortcut_for(app)?;
    let state = app.state::<AppState>();
    {
        let mut tray = state.tray.lock().map_err(|_| "Không khóa được tray".to_string())?;
        if tray.is_none() {
            *tray = Some(build_tray(app).map_err(|e| e.to_string())?);
        } else if let Some(icon) = tray.as_ref() {
            let _ = icon.set_visible(true);
        }
    }
    let _ = app.global_shortcut().unregister(sc);
    app.global_shortcut()
        .register(sc)
        .map_err(|e| format!("Không đăng ký được phím tắt: {e}"))?;
    Ok(())
}

fn disable_background(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    if let Ok(tray) = state.tray.lock() {
        if let Some(icon) = tray.as_ref() {
            let _ = icon.set_visible(false);
        }
    }
    if let Ok(sc) = shortcut_for(app) {
        let _ = app.global_shortcut().unregister(sc);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
struct Geometry {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

#[cfg(windows)]
fn is_descendant_process(pid: u32, ancestor: u32) -> bool {
    use std::collections::HashMap;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    if pid == 0 {
        return false;
    }
    if pid == ancestor {
        return true;
    }
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return false;
    };
    let mut parents: HashMap<u32, u32> = HashMap::new();
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    unsafe {
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
                entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
    }
    let mut current = pid;
    for _ in 0..8 {
        match parents.get(&current) {
            Some(&parent) if parent != 0 && parent != current => {
                if parent == ancestor {
                    return true;
                }
                current = parent;
            }
            _ => break,
        }
    }
    false
}

#[cfg(windows)]
fn start_external_watch(app: AppHandle) {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    let own_pid = std::process::id();
    std::thread::spawn(move || {
        let mut last_foreground = 0isize;
        loop {
            std::thread::sleep(Duration::from_millis(320));
            let foreground = unsafe { GetForegroundWindow() };
            let handle = foreground.0 as isize;
            if handle == 0 || handle == last_foreground {
                continue;
            }
            last_foreground = handle;
            let mut pid = 0u32;
            unsafe {
                GetWindowThreadProcessId(foreground, Some(&mut pid));
            }
            if pid == 0 || pid == own_pid {
                continue;
            }
            // Hộp thoại chọn tệp của WebView2 chạy trong tiến trình con
            // (msedgewebview2.exe) của chính app: không coi là cửa sổ bên ngoài.
            if is_descendant_process(pid, own_pid) {
                continue;
            }
            let state = app.state::<AppState>();
            let fullscreen = state.fullscreen.lock().map(|value| *value).unwrap_or(false);
            if let Some(window) = app.get_webview_window("bubble") {
                if fullscreen {
                    // Toàn màn hình là cửa sổ Windows bình thường: không nổi trên
                    // ứng dụng khác và không tự thu về bong bóng.
                    let _ = window.set_always_on_top(false);
                } else {
                    // Popup/bong bóng luôn nổi trên ứng dụng khác.
                    let _ = window.set_always_on_top(true);
                }
            }
        }
    });
}

#[cfg(windows)]
fn windows_geometry(window: &tauri::Window, mode: &str, state: &AppState) -> Result<Geometry, String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOSIZE,
    };

    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).map_err(|e| e.to_string())?;

        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Err("Không lấy được vùng làm việc của màn hình".into());
        }

        let work = info.rcWork;
        let dpi = GetDpiForWindow(hwnd);
        let scale = if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 };
        let orb = (88.0 * scale).round() as i32;
        let margin = (18.0 * scale).round() as i32;
        let max_w = (work.right - work.left - margin * 2).max(orb);
        let max_h = (work.bottom - work.top - margin * 2).max(orb);
        let panel_w = ((450.0 * scale).round() as i32).min(max_w);
        let panel_h = ((720.0 * scale).round() as i32).min(max_h);
        let settings_w = panel_w;
        let settings_h = panel_h;

        let current_w = rect.right - rect.left;
        let current_h = rect.bottom - rect.top;

        if matches!(mode, "init" | "panel" | "orb" | "settings" | "max" | "restore_max") {
            if let Ok(mut saved) = state.workspace_rect.lock() {
                *saved = None;
            }
            if let Ok(mut saved) = state.sidebar_rect.lock() {
                *saved = None;
            }
        }

        if mode == "max" {
            {
                let mut saved = state
                    .workspace_rect
                    .lock()
                    .map_err(|_| "Không lưu được vị trí cửa sổ".to_string())?;
                if saved.is_none() {
                    *saved = Some((rect.left, rect.top, current_w, current_h));
                }
            }
            let width = work.right - work.left;
            let height = work.bottom - work.top;
            SetWindowPos(
                hwnd,
                Some(HWND_NOTOPMOST),
                work.left,
                work.top,
                width,
                height,
                SWP_NOACTIVATE,
            )
            .map_err(|e| e.to_string())?;
            return Ok(Geometry {
                x: work.left,
                y: work.top,
                width,
                height,
            });
        }

        let mut mode = mode;
        if mode == "restore_max" {
            let saved = state
                .workspace_rect
                .lock()
                .ok()
                .and_then(|mut guard| guard.take());
            if let Some((sx, sy, sw, sh)) = saved {
                let width = sw.clamp(orb, work.right - work.left);
                let height = sh.clamp(orb, work.bottom - work.top);
                let x = sx.clamp(work.left, (work.right - width).max(work.left));
                let y = sy.clamp(work.top, (work.bottom - height).max(work.top));
                SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, width, height, SWP_NOACTIVATE)
                    .map_err(|e| e.to_string())?;
                return Ok(Geometry {
                    x,
                    y,
                    width,
                    height,
                });
            }
            mode = "panel";
        }

        let (width, height) = if mode == "panel" {
            (panel_w, panel_h)
        } else if mode == "settings" {
            (settings_w, settings_h)
        } else if mode == "snap" {
            (current_w, current_h)
        } else {
            (orb, orb)
        };

        let center_x = rect.left + current_w / 2;
        let center_y = rect.top + current_h / 2;
        let work_center_x = work.left + (work.right - work.left) / 2;
        let work_center_y = work.top + (work.bottom - work.top) / 2;
        let anchor_left = center_x < work_center_x;
        let anchor_top = center_y < work_center_y;

        let mut x = if anchor_left { rect.left } else { rect.right - width };
        let mut y = if anchor_top { rect.top } else { rect.bottom - height };
        if mode == "init" {
            x = work.right - width - margin;
            y = work.bottom - height - margin;
        } else if mode == "settings" {
            x = work.left + (work.right - work.left - width) / 2;
            y = work.top + (work.bottom - work.top - height) / 2;
        }

        x = x.clamp(work.left, (work.right - width).max(work.left));
        y = y.clamp(work.top, (work.bottom - height).max(work.top));

        let flags = if mode == "snap" {
            SWP_NOSIZE | SWP_NOACTIVATE
        } else {
            SWP_NOACTIVATE
        };
        let insert_after = HWND_TOPMOST;
        SetWindowPos(hwnd, Some(insert_after), x, y, width, height, flags)
            .map_err(|e| e.to_string())?;

        Ok(Geometry { x, y, width, height })
    }
}

#[tauri::command]
fn set_auto_acting(state: tauri::State<AppState>, active: bool) {
    state.auto_acting.store(active, Ordering::SeqCst);
}

#[tauri::command]
fn bubble_geometry(
    window: tauri::Window,
    mode: String,
    state: tauri::State<AppState>,
) -> Result<Geometry, String> {
    if let Ok(mut flag) = state.fullscreen.lock() {
        if mode == "max" {
            *flag = true;
        } else if matches!(mode.as_str(), "init" | "panel" | "settings" | "orb" | "restore_max") {
            *flag = false;
        }
    }
    // Toàn màn hình hiện trong taskbar/Alt-Tab như cửa sổ thường;
    // popup và bong bóng ẩn khỏi taskbar.
    let _ = window.set_skip_taskbar(mode != "max");
    let _ = window.set_always_on_top(mode != "max");
    #[cfg(windows)]
    {
        windows_geometry(&window, &mode, state.inner())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, mode, state);
        Err("Chưa hỗ trợ đặt vị trí cửa sổ trên hệ điều hành này".into())
    }
}

#[cfg(windows)]
fn windows_sidebar(
    window: &tauri::Window,
    open: bool,
    extra: i32,
    state: &AppState,
) -> Result<(), String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE,
    };

    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).map_err(|e| e.to_string())?;
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Err("Không lấy được vùng làm việc của màn hình".into());
        }
        let work = info.rcWork;
        let work_w = (work.right - work.left).max(120);
        let work_h = (work.bottom - work.top).max(120);
        let mut saved = state
            .sidebar_rect
            .lock()
            .map_err(|_| "Không lưu được vị trí thanh menu".to_string())?;

        if open {
            if saved.is_none() {
                *saved = Some((
                    rect.left,
                    rect.top,
                    rect.right - rect.left,
                    rect.bottom - rect.top,
                ));
            }
            let (sx, sy, sw, sh) = (*saved).unwrap_or((
                rect.left,
                rect.top,
                rect.right - rect.left,
                rect.bottom - rect.top,
            ));
            let add = extra.clamp(120, 900);
            let width = (sw + add).min(work_w);
            let height = sh.min(work_h);
            let x = (sx + sw - width).clamp(work.left, (work.right - width).max(work.left));
            let y = sy.clamp(work.top, (work.bottom - height).max(work.top));
            SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, width, height, SWP_NOACTIVATE)
                .map_err(|e| e.to_string())?;
        } else if let Some((sx, sy, sw, sh)) = saved.take() {
            let width = sw.min(work_w);
            let height = sh.min(work_h);
            let x = sx.clamp(work.left, (work.right - width).max(work.left));
            let y = sy.clamp(work.top, (work.bottom - height).max(work.top));
            SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, width, height, SWP_NOACTIVATE)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn set_sidebar(
    window: tauri::Window,
    open: bool,
    extra: i32,
    state: tauri::State<AppState>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        windows_sidebar(&window, open, extra, state.inner())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, open, extra, state);
        Err("Chưa hỗ trợ thanh menu trên hệ điều hành này".into())
    }
}

#[tauri::command]
fn begin_window_drag(window: tauri::Window, state: State<AppState>) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{POINT, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect};
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        unsafe {
            let mut rect = RECT::default();
            GetWindowRect(hwnd, &mut rect).map_err(|e| e.to_string())?;
            let mut cursor = POINT::default();
            GetCursorPos(&mut cursor).map_err(|e| e.to_string())?;
            let mut drag = state
                .orb_drag
                .lock()
                .map_err(|_| "Không bắt đầu được kéo bong bóng".to_string())?;
            *drag = Some(((rect.left, rect.top), (cursor.x, cursor.y)));
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, state);
    }
    Ok(())
}

#[tauri::command]
fn drag_window(window: tauri::Window, state: State<AppState>) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOSIZE,
        };
        let start = {
            let drag = state
                .orb_drag
                .lock()
                .map_err(|_| "Không kéo được bong bóng".to_string())?;
            *drag
        };
        let Some(((win_x, win_y), (start_x, start_y))) = start else {
            return Ok(());
        };
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        unsafe {
            let mut cursor = POINT::default();
            GetCursorPos(&mut cursor).map_err(|e| e.to_string())?;
            let x = win_x + cursor.x - start_x;
            let y = win_y + cursor.y - start_y;
            SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                x,
                y,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE,
            )
            .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, state);
    }
    Ok(())
}

#[tauri::command]
fn end_window_drag(state: State<AppState>) {
    if let Ok(mut drag) = state.orb_drag.lock() {
        *drag = None;
    }
}

fn bridge_dir() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("VVC_BRIDGE_DIR") {
        let path = PathBuf::from(custom);
        if path.join("server.py").is_file() {
            return Ok(path);
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("../ai-assistant-bridge"));
        candidates.push(cwd.join("ai-assistant-bridge"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("../../../../ai-assistant-bridge"));
            candidates.push(dir.join("ai-assistant-bridge"));
        }
    }
    for candidate in candidates {
        if candidate.join("server.py").is_file() {
            return Ok(candidate.canonicalize().unwrap_or(candidate));
        }
    }
    Err("Không tìm thấy ai-assistant-bridge/server.py. Hãy đặt biến VVC_BRIDGE_DIR hoặc chạy app từ thư mục dự án.".into())
}

fn resource_path(app: &AppHandle, rel: &str) -> Option<PathBuf> {
    let path = app.path().resource_dir().ok()?.join(rel);
    if path.is_file() { Some(path) } else { None }
}

fn bundled_sidecar(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("VVC_BRIDGE_EXE") {
        let path = PathBuf::from(custom);
        if path.is_file() {
            return Some(path);
        }
    }
    for rel in [
        "bridge/bridge-sidecar.exe",
        "bridge-sidecar/bridge-sidecar.exe",
        "bridge-sidecar.exe",
    ] {
        if let Some(path) = resource_path(app, rel) {
            return Some(path);
        }
    }
    None
}

fn resource_ui_dir(app: &AppHandle) -> Option<PathBuf> {
    let index = resource_path(app, "ui/index.html")?;
    index.parent().map(PathBuf::from)
}

fn resource_ffmpeg(app: &AppHandle) -> Option<PathBuf> {
    for rel in [
        "ffmpeg/ffmpeg.exe",
        "bridge/_internal/tools/ffmpeg/bin/ffmpeg.exe",
        "bridge/tools/ffmpeg/bin/ffmpeg.exe",
    ] {
        if let Some(path) = resource_path(app, rel) {
            return Some(path);
        }
    }
    None
}

fn free_port() -> Result<u16, String> {
    for preferred in [8787u16, 0u16] {
        if let Ok(listener) = std::net::TcpListener::bind(("127.0.0.1", preferred)) {
            let port = listener
                .local_addr()
                .map_err(|e| format!("Không lấy được cổng sidecar: {e}"))?
                .port();
            drop(listener);
            return Ok(port);
        }
    }
    Err("Không tìm được cổng trống cho sidecar".into())
}

fn sidecar_log_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Không lấy được thư mục cấu hình: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục cấu hình: {e}"))?;
    Ok(dir.join("sidecar.log"))
}

#[cfg(windows)]
fn create_job(child: &Child) -> Option<isize> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    unsafe {
        let job = CreateJobObjectW(None, None).ok()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&info) as u32,
        )
        .is_err()
        {
            let _ = CloseHandle(job);
            return None;
        }
        let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, child.id()).ok()?;
        let assigned = AssignProcessToJobObject(job, process).is_ok();
        let _ = CloseHandle(process);
        if !assigned {
            let _ = CloseHandle(job);
            return None;
        }
        Some(job.0 as isize)
    }
}

#[cfg(not(windows))]
fn create_job(_child: &Child) -> Option<isize> {
    None
}

#[cfg(windows)]
fn terminate_job(job: isize) {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::TerminateJobObject;
    unsafe {
        let _ = TerminateJobObject(HANDLE(job as *mut core::ffi::c_void), 0);
    }
}

#[cfg(not(windows))]
fn terminate_job(_job: isize) {}

#[cfg(windows)]
fn close_job(job: isize) {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    unsafe {
        let _ = CloseHandle(HANDLE(job as *mut core::ffi::c_void));
    }
}

#[cfg(not(windows))]
fn close_job(_job: isize) {}

fn stop_sidecar_internal(app: &AppHandle) {
    let (child, job) = {
        let state = app.state::<AppState>();
        let mut inner = match state.sidecar.lock() {
            Ok(inner) => inner,
            Err(_) => return,
        };
        let child = inner.child.take();
        let job = inner.job.take();
        inner.port = None;
        inner.token = None;
        (child, job)
    };

    if let Some(job) = job {
        terminate_job(job);
    }
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(job) = job {
        close_job(job);
    }
}

fn ensure_sidecar_impl(app: &AppHandle) -> Result<SidecarInfo, String> {
    {
        let state = app.state::<AppState>();
        let mut inner = state
            .sidecar
            .lock()
            .map_err(|_| "Không khóa được sidecar".to_string())?;

        let reusable = match inner.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        };
        if reusable {
            if let (Some(port), Some(token)) = (inner.port, inner.token.clone()) {
                let pid = inner.child.as_ref().map(|child| child.id()).unwrap_or(0);
                inner.last_activity = Instant::now();
                let log_path = sidecar_log_path(app)
                    .map(|p| p.display().to_string())
                    .unwrap_or_default();
                return Ok(SidecarInfo {
                    port,
                    token,
                    pid,
                    log_path,
                });
            }
        }

        if let Some(mut child) = inner.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(job) = inner.job.take() {
            close_job(job);
        }
        inner.port = None;
        inner.token = None;

        let bundled_exe = bundled_sidecar(app);
        let source_dir = if bundled_exe.is_none() { Some(bridge_dir()?) } else { None };
        let port = free_port()?;
        let token = Uuid::new_v4().simple().to_string();
        let log_path = sidecar_log_path(app)?;
        let log = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .map_err(|e| format!("Không mở được log sidecar {}: {e}", log_path.display()))?;
        let log_err = log
            .try_clone()
            .map_err(|e| format!("Không tạo được log sidecar: {e}"))?;

        let mut command = if let Some(exe) = bundled_exe.as_ref() {
            let workdir = exe
                .parent()
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."));
            let mut command = Command::new(exe);
            command.current_dir(workdir);
            command
        } else {
            let dir = source_dir.as_ref().expect("source_dir đã được kiểm tra");
            let python = std::env::var("VVC_PYTHON").unwrap_or_else(|_| "python".to_string());
            let mut command = Command::new(python);
            command.arg("-u").arg("server.py").current_dir(dir);
            command
        };
        command
            .env("BRIDGE_HOST", "127.0.0.1")
            .env("VVC_APP_VERSION", app.package_info().version.to_string())
            .env("BRIDGE_PORT", port.to_string())
            .env("VVC_DESKTOP_TOKEN", &token)
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .stdout(Stdio::from(log))
            .stderr(Stdio::from(log_err));
        if let Some(ui) = resource_ui_dir(app) {
            command.env("VVC_UI_DIR", ui);
        }
        if let Some(ffmpeg) = resource_ffmpeg(app) {
            command.env("VVC_FFMPEG_PATH", ffmpeg);
        }
        // Khóa đã lưu trong app (DPAPI) được truyền cho sidecar, ưu tiên hơn biến môi trường.
        let stored = load_secrets(app);
        for (name, value) in &stored {
            if !value.trim().is_empty() {
                command.env(name, value);
            }
        }
        // Biến môi trường có thể được đặt bằng setx sau khi app đã mở: đọc thêm từ registry.
        let envs = environment_snapshot();
        for (name, _, _) in SECRET_DEFS.iter() {
            if stored.contains_key(*name) {
                continue;
            }
            if let Some(value) = envs.get(*name).map(|v| v.trim()).filter(|v| !v.is_empty()) {
                command.env(*name, value);
            }
        }
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW);

        let child = command.spawn().map_err(|e| {
            if let Some(exe) = bundled_exe.as_ref() {
                format!("Không chạy được sidecar đóng gói ({}). Lỗi: {e}", exe.display())
            } else {
                let dir = source_dir
                    .as_ref()
                    .map(|path| path.display().to_string())
                    .unwrap_or_default();
                format!(
                    "Không chạy được Python. Kiểm tra Python và thư mục {}. Lỗi: {e}",
                    dir
                )
            }
        })?;
        let pid = child.id();
        let job = create_job(&child);
        inner.generation = inner.generation.wrapping_add(1);
        let generation = inner.generation;
        inner.child = Some(child);
        inner.job = job;
        inner.port = Some(port);
        inner.token = Some(token.clone());
        inner.last_activity = Instant::now();

        let app_idle = app.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(15));
            let state = app_idle.state::<AppState>();
            let stop = {
                match state.sidecar.lock() {
                    Ok(inner) => {
                        if inner.generation != generation || inner.child.is_none() {
                            return;
                        }
                        inner.last_activity.elapsed() > Duration::from_secs(SIDECAR_IDLE_SECONDS)
                    }
                    Err(_) => return,
                }
            };
            if stop {
                stop_sidecar_internal(&app_idle);
                return;
            }
        });

        return Ok(SidecarInfo {
            port,
            token,
            pid,
            log_path: log_path.display().to_string(),
        });
    }
}

#[tauri::command]
fn ensure_sidecar(app: AppHandle) -> Result<SidecarInfo, String> {
    ensure_sidecar_impl(&app)
}

#[tauri::command]
fn stop_sidecar(app: AppHandle) {
    stop_sidecar_internal(&app);
}

#[tauri::command]
fn touch_sidecar(state: State<AppState>) {
    if let Ok(mut inner) = state.sidecar.lock() {
        if inner.child.is_some() {
            inner.last_activity = Instant::now();
        }
    }
}

#[tauri::command]
fn sidecar_status(state: State<AppState>) -> SidecarStatus {
    match state.sidecar.lock() {
        Ok(inner) => SidecarStatus {
            running: inner.child.is_some(),
            port: inner.port,
        },
        Err(_) => SidecarStatus {
            running: false,
            port: None,
        },
    }
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state
        .settings
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn set_background_mode(app: AppHandle, enabled: bool) -> Result<Settings, String> {
    if enabled {
        if let Err(err) = enable_background(&app) {
            let _ = disable_background(&app);
            return Err(err);
        }
    } else {
        disable_background(&app)?;
    }

    let next = {
        let state = app.state::<AppState>();
        let mut current = state
            .settings
            .lock()
            .map_err(|_| "Không khóa được cài đặt".to_string())?;
        current.background_mode = enabled;
        current.clone()
    };
    save_settings(&app, &next)?;
    Ok(next)
}

fn normalize_shortcut(value: &str) -> String {
    value
        .trim()
        .to_ascii_lowercase()
        .split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("+")
}

#[tauri::command]
fn set_shortcut(app: AppHandle, shortcut: String) -> Result<Settings, String> {
    let value = normalize_shortcut(&shortcut);
    let parts: Vec<&str> = value.split('+').collect();
    let modifiers = ["ctrl", "alt", "shift", "super", "meta", "cmd", "command"];
    if !parts.iter().any(|part| modifiers.contains(part)) {
        return Err("Phím tắt cần có ít nhất một phím Ctrl, Alt hoặc Shift.".into());
    }
    if !parts.iter().any(|part| !modifiers.contains(part)) {
        return Err("Phím tắt cần có thêm một phím khác, ví dụ Space hoặc V.".into());
    }
    parse_shortcut(&value)?;

    let (old_value, background_mode) = {
        let state = app.state::<AppState>();
        let current = state
            .settings
            .lock()
            .map_err(|_| "Không khóa được cài đặt".to_string())?;
        (current.shortcut.clone(), current.background_mode)
    };

    if background_mode && value != old_value {
        if let Ok(old_sc) = parse_shortcut(&old_value) {
            let _ = app.global_shortcut().unregister(old_sc);
        }
        if let Err(err) = app.global_shortcut().register(parse_shortcut(&value)?) {
            if let Ok(old_sc) = parse_shortcut(&old_value) {
                let _ = app.global_shortcut().register(old_sc);
            }
            return Err(format!("Không đăng ký được phím tắt: {err}"));
        }
    }

    let next = {
        let state = app.state::<AppState>();
        let mut current = state
            .settings
            .lock()
            .map_err(|_| "Không khóa được cài đặt".to_string())?;
        current.shortcut = value;
        current.clone()
    };
    save_settings(&app, &next)?;
    Ok(next)
}

#[tauri::command]
fn get_secret_status(app: AppHandle) -> Vec<SecretStatus> {
    secret_status_impl(&app)
}

#[tauri::command]
fn set_secret(app: AppHandle, name: String, value: String) -> Result<(), String> {
    set_secret_impl(&app, &name, &value)
}

#[tauri::command]
fn delete_secret(app: AppHandle, name: String) -> Result<(), String> {
    delete_secret_impl(&app, &name)
}

#[tauri::command]
fn get_app_info(app: AppHandle) -> AppInfo {
    app_info_impl(&app)
}


#[tauri::command]
fn file_stamp(path: String) -> Result<Option<u64>, String> {
    let meta = match std::fs::metadata(&path) {
        Ok(meta) => meta,
        Err(_) => return Ok(None),
    };
    let modified = meta.modified().map_err(|e| e.to_string())?;
    let ms = modified
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis() as u64;
    Ok(Some(ms ^ meta.len().rotate_left(1)))
}


#[tauri::command]
fn open_speech_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:speech"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Không mở được cài đặt giọng nói: {e}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    Err("Chỉ hỗ trợ Windows.".into())
}


#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let target = url.trim();
    let local = target.starts_with("http://127.0.0.1:") || target.starts_with("http://localhost:");
    let public_allowed = ["https://vpn2s.linksub24h.com", "https://linksub24h.com"]
        .iter()
        .any(|base| {
            target == *base
                || target.starts_with(&format!("{base}/"))
                || target.starts_with(&format!("{base}?"))
        });
    if !local && !public_allowed && !PROVIDER_KEY_URLS.contains(&target) {
        return Err("Chỉ mở Bridge cục bộ, trang VPN2S hoặc trang lấy API key của nhà cung cấp.".into());
    }
    #[cfg(windows)]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", target])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Không mở được trình duyệt: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Không mở được trình duyệt: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Không mở được trình duyệt: {e}"))?;
        return Ok(());
    }
    #[cfg(not(any(windows, unix)))]
    {
        Err("Chưa hỗ trợ mở trình duyệt trên hệ điều hành này".into())
    }
}

#[tauri::command]
fn open_local_path(path: String, workspace: String) -> Result<(), String> {
    let rel = path.trim();
    let ws = workspace.trim();
    if rel.is_empty() || ws.is_empty() {
        return Err("Thiếu đường dẫn tệp hoặc workspace.".into());
    }
    let ws_full = std::fs::canonicalize(ws).map_err(|e| format!("Workspace không hợp lệ: {e}"))?;
    let candidate = std::path::Path::new(ws).join(rel);
    let full = std::fs::canonicalize(&candidate).map_err(|e| format!("Không tìm thấy tệp: {e}"))?;
    if !full.starts_with(&ws_full) || !full.is_file() {
        return Err("Chỉ mở được tệp nằm trong workspace.".into());
    }
    let ext = full
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    const BLOCKED: &[&str] = &[
        "exe", "bat", "cmd", "com", "msi", "scr", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh",
        "lnk", "reg", "hta", "cpl",
    ];
    if BLOCKED.contains(&ext.as_str()) {
        return Err("Không mở trực tiếp tệp thực thi hoặc script vì lý do an toàn.".into());
    }
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(&full)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Không mở được tệp: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&full)
            .spawn()
            .map_err(|e| format!("Không mở được tệp: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&full)
            .spawn()
            .map_err(|e| format!("Không mở được tệp: {e}"))?;
        return Ok(());
    }
    #[cfg(not(any(windows, unix)))]
    {
        Err("Chưa hỗ trợ mở tệp trên hệ điều hành này".into())
    }
}

#[cfg(windows)]
fn pick_folder_native() -> Result<Option<String>, String> {
    use windows::core::HSTRING;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };

    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let uninit = hr.is_ok();
        let result = (|| -> Result<Option<String>, String> {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)
                    .map_err(|e| format!("Không tạo được hộp chọn thư mục: {e}"))?;
            let options = dialog
                .GetOptions()
                .map_err(|e| format!("Không đọc được tùy chọn hộp thoại: {e}"))?;
            dialog
                .SetOptions(options | FOS_PICKFOLDERS)
                .map_err(|e| format!("Không đặt được chế độ chọn thư mục: {e}"))?;
            let title = HSTRING::from("Chọn thư mục workspace");
            let _ = dialog.SetTitle(&title);
            if let Err(error) = dialog.Show(None) {
                if error.code().0 == 0x800704C7u32 as i32 {
                    return Ok(None);
                }
                return Err(format!("Không mở được hộp chọn thư mục: {error}"));
            }
            let item = dialog
                .GetResult()
                .map_err(|e| format!("Không lấy được thư mục đã chọn: {e}"))?;
            let path = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|e| format!("Không lấy được đường dẫn thư mục: {e}"))?;
            let value = path
                .to_string()
                .map_err(|e| format!("Đường dẫn không hợp lệ: {e}"))?;
            CoTaskMemFree(Some(path.0 as *const core::ffi::c_void));
            Ok(Some(value))
        })();
        if uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(windows))]
fn pick_folder_native() -> Result<Option<String>, String> {
    Err("Chưa hỗ trợ chọn thư mục trên hệ điều hành này.".into())
}

#[tauri::command]
async fn pick_folder() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(pick_folder_native)
        .await
        .map_err(|e| format!("Không chạy được hộp chọn thư mục: {e}"))?
}

#[cfg(windows)]
fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
    };

    unsafe {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let handle = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2)
            .map_err(|e| format!("Không cấp phát được bộ nhớ clipboard: {e}"))?;
        let ptr = GlobalLock(handle);
        if ptr.is_null() {
            return Err("Không khóa được bộ nhớ clipboard.".into());
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr as *mut u16, wide.len());
        let _ = GlobalUnlock(handle);

        OpenClipboard(None).map_err(|e| format!("Không mở được clipboard: {e}"))?;
        let copied = (|| -> Result<(), String> {
            EmptyClipboard().map_err(|e| format!("Không xóa được clipboard: {e}"))?;
            SetClipboardData(13, Some(HANDLE(handle.0)))
                .map_err(|e| format!("Không đặt được nội dung clipboard: {e}"))?;
            Ok(())
        })();
        let _ = CloseClipboard();
        copied
    }
}

#[tauri::command]
fn copy_text(text: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        copy_text_to_clipboard(&text)
    }
    #[cfg(not(windows))]
    {
        let _ = text;
        Err("Chưa hỗ trợ sao chép trên hệ điều hành này.".into())
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    stop_sidecar_internal(&app);
    app.exit(0);
}

#[cfg(windows)]
fn acquire_single_instance() -> Option<windows::Win32::Foundation::HANDLE> {
    use windows::core::w;
    use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::CreateMutexW;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    unsafe {
        let handle = match CreateMutexW(None, true, w!(r"Local\TroLyVvcDesktop-SingleInstance")) {
            Ok(value) => value,
            Err(_) => return Some(windows::Win32::Foundation::HANDLE::default()),
        };
        if GetLastError() == ERROR_ALREADY_EXISTS {
            if let Ok(window) = FindWindowW(w!("Tauri Window"), w!("Tro Ly Vvc")) {
                let _ = ShowWindow(window, SW_RESTORE);
                let _ = SetForegroundWindow(window);
            }
            return None;
        }
        Some(handle)
    }
}

fn main() {
    #[cfg(windows)]
    let _single_instance = match acquire_single_instance() {
        Some(handle) => handle,
        None => return,
    };

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_bubble(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let settings = load_settings(&app.handle());
            app.manage(AppState {
                settings: Mutex::new(settings.clone()),
                tray: Mutex::new(None),
                sidecar: Mutex::new(SidecarState::default()),
                workspace_rect: Mutex::new(None),
                sidebar_rect: Mutex::new(None),
                orb_drag: Mutex::new(None),
                fullscreen: Mutex::new(false),
                auto_acting: AtomicBool::new(false),
            });
            #[cfg(windows)]
            start_external_watch(app.handle().clone());
            if settings.background_mode {
                if let Err(err) = enable_background(&app.handle()) {
                    eprintln!("Không bật được chế độ chạy nền: {err}");
                    let snapshot = {
                        let state = app.state::<AppState>();
                        let result = match state.settings.lock() {
                            Ok(mut current) => {
                                current.background_mode = false;
                                Some(current.clone())
                            }
                            Err(_) => None,
                        };
                        result
                    };
                    if let Some(settings_now) = snapshot {
                        let _ = save_settings(&app.handle(), &settings_now);
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            set_background_mode,
            quit_app,
            bubble_geometry,
            set_sidebar,
            begin_window_drag,
            drag_window,
            end_window_drag,
            ensure_sidecar,
            stop_sidecar,
            touch_sidecar,
            sidecar_status,
            open_external_url,
            open_speech_settings,
            open_local_path,
            file_stamp,
            set_auto_acting,
            pick_folder,
            set_shortcut,
            copy_text,
            get_secret_status,
            set_secret,
            delete_secret,
            get_app_info,
            backup_app_state,
            restore_app_state,
            list_app_backups
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "bubble" {
                    return;
                }
                let app = window.app_handle();
                let background = app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .map(|s| s.background_mode)
                    .unwrap_or(false);
                if background {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    stop_sidecar_internal(app);
                    app.exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Không chạy được ứng dụng Trợ Lý Vvc");
}