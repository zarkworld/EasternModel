//! 全局快捷唤起浮窗（Quick Ask）与系统级划词助手（Selection Assistant）。
//!
//! 桌面端专属模块（`#[cfg(desktop)]`）：
//! - 通过 `tauri-plugin-global-shortcut` 注册两个用户可自定义的全局热键；
//! - 独立维护轻巧置顶悬浮窗口 `quick-ask`（关闭时隐藏保活，再次呼出秒级响应）；
//! - 划词热键支持应用黑名单防误触，利用系统剪贴板与 `enigo` 捕获选中文本并直送悬浮窗。

use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// 悬浮窗窗口标签（需与 `src/lib/host-window.ts` 中的 `QUICK_ASK_WINDOW_LABEL` 一致）。
pub const QUICK_ASK_LABEL: &str = "quick-ask";
/// 悬浮窗唤起事件名。
pub const QUICK_ASK_OPEN_EVENT: &str = "quick-assist://open";
/// 从悬浮窗把问答转入主窗口继续对话的事件名。
pub const QUICK_ASK_HANDOFF_EVENT: &str = "quick-assist://handoff";

const QUICK_ASK_WIDTH: f64 = 640.0;
const QUICK_ASK_HEIGHT: f64 = 480.0;

/// Computer Use 模块保留的紧急热键，不允许被快捷助手占用。
const RESERVED_SHORTCUTS: [&str; 2] = ["ctrl+alt+escape", "ctrl+alt+space"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAssistConfig {
    pub quick_ask_enabled: bool,
    pub quick_ask_shortcut: String,
    pub selection_enabled: bool,
    pub selection_shortcut: String,
    #[serde(default)]
    pub screenshot_enabled: bool,
    #[serde(default)]
    pub screenshot_shortcut: String,
    #[serde(default)]
    pub blocked_apps: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAssistApplyResult {
    pub quick_ask_registered: bool,
    pub selection_registered: bool,
    pub screenshot_registered: bool,
    pub warnings: Vec<String>,
}

#[derive(Default)]
struct RegisteredState {
    quick_ask: Option<String>,
    selection: Option<String>,
    screenshot: Option<String>,
    blocked_apps: Vec<String>,
}

fn shared_state() -> &'static Mutex<RegisteredState> {
    static STATE: OnceLock<Mutex<RegisteredState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(RegisteredState::default()))
}

/// 规范化快捷键字符串（去空格、小写）。
pub fn normalize_shortcut(raw: &str) -> String {
    raw.split('+')
        .map(|part| part.trim().to_ascii_lowercase())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("+")
}

/// 校验快捷键是否合法且不与 Computer Use 保留热键冲突。
pub fn validate_shortcut(raw: &str) -> Result<String, String> {
    let norm = normalize_shortcut(raw);
    if norm.is_empty() {
        return Err("快捷键不能为空。".into());
    }
    if !norm.contains('+') {
        return Err("全局快捷键必须包含修饰键（如 Alt+Space 或 Alt+Q）。".into());
    }
    if RESERVED_SHORTCUTS.contains(&norm.as_str()) {
        return Err(format!("{} 为桌面代理紧急停止/暂停保留快捷键，请换用其他组合。", raw));
    }
    Ok(norm)
}

/// 判断前台进程名是否命中黑名单（不区分大小写，自动忽略 `.exe` 后缀差异）。
pub fn is_app_blocked(foreground_exe: Option<&str>, blocked: &[String]) -> bool {
    let Some(fg) = foreground_exe else {
        return false;
    };
    let fg_norm = fg
        .trim()
        .to_ascii_lowercase()
        .trim_end_matches(".exe")
        .to_string();
    if fg_norm.is_empty() {
        return false;
    }
    blocked.iter().any(|entry| {
        let e = entry
            .trim()
            .to_ascii_lowercase()
            .trim_end_matches(".exe")
            .to_string();
        !e.is_empty() && e == fg_norm
    })
}

/// Windows 下获取当前前台窗口的可执行文件名（如 `chrome.exe`）。
#[cfg(target_os = "windows")]
fn foreground_app_name() -> Option<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return None;
        }
        let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len) != 0;
        CloseHandle(handle);
        if !ok || len == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        std::path::Path::new(&full)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
    }
}

#[cfg(not(target_os = "windows"))]
fn foreground_app_name() -> Option<String> {
    None
}

/// 模拟复制快捷键（Windows/Linux: Ctrl+C，macOS: Cmd+C）以获取其他应用中的划词选中文本。
fn trigger_system_copy() {
    use enigo::{Direction, Enigo, Key, Keyboard, Settings};

    let settings = Settings {
        open_prompt_to_get_permissions: false,
        release_keys_when_dropped: true,
        ..Settings::default()
    };
    let Ok(mut enigo) = Enigo::new(&settings) else {
        return;
    };

    // 先释放可能尚处于按住状态的 Alt/Shift 修饰键，防止产生 Ctrl+Alt+C
    let _ = enigo.key(Key::Alt, Direction::Release);
    let _ = enigo.key(Key::Shift, Direction::Release);
    std::thread::sleep(Duration::from_millis(35));

    #[cfg(target_os = "macos")]
    let modifier = Key::Meta;
    #[cfg(not(target_os = "macos"))]
    let modifier = Key::Control;

    let _ = enigo.key(modifier, Direction::Press);
    let _ = enigo.key(Key::Unicode('c'), Direction::Click);
    let _ = enigo.key(modifier, Direction::Release);
}

fn ensure_quick_ask_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(QUICK_ASK_LABEL) {
        return Ok(existing);
    }

    let mut builder = WebviewWindowBuilder::new(app, QUICK_ASK_LABEL, WebviewUrl::App("index.html".into()))
        .title("EasternModel Quick Ask")
        .inner_size(QUICK_ASK_WIDTH, QUICK_ASK_HEIGHT)
        .resizable(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .center();

    #[cfg(target_os = "macos")]
    {
        builder = builder.decorations(true).hidden_title(true);
    }
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.decorations(false);
    }

    let win = builder.build().map_err(|e| format!("创建快捷浮窗失败: {}", e))?;

    // 点击关闭时改为隐藏保活，避免重复冷启动 WebView
    let win_for_close = win.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_for_close.hide();
        }
    });

    Ok(win)
}

fn show_quick_ask(
    app: &AppHandle,
    mode: &str,
    text: String,
    image_base64: Option<String>,
) -> Result<(), String> {
    let win = ensure_quick_ask_window(app)?;
    let _ = win.center();
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
    let _ = win.emit(
        QUICK_ASK_OPEN_EVENT,
        json!({
            "mode": mode,
            "text": text,
            "imageBase64": image_base64,
        }),
    );
    Ok(())
}

/// 抓取当前主显示器画面并缩放至最长边 ≤ 1920px，编码为 PNG Base64 字符串。
#[cfg(any(target_os = "windows", target_os = "macos"))]
fn capture_primary_screen_png_base64() -> Result<String, String> {
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use image::{DynamicImage, ImageFormat};
    use std::io::Cursor;

    let monitors = xcap::Monitor::all().map_err(|e| format!("枚举显示器失败: {}", e))?;
    let monitor = monitors
        .iter()
        .find(|m| m.is_primary().unwrap_or(false))
        .or_else(|| monitors.first())
        .ok_or_else(|| "未检测到可用显示器。".to_string())?;

    let rgba = monitor
        .capture_image()
        .map_err(|e| format!("抓取屏幕画面失败: {}", e))?;
    let mut dyn_img = DynamicImage::ImageRgba8(rgba);
    if dyn_img.width() > 1920 || dyn_img.height() > 1920 {
        dyn_img = dyn_img.resize(1920, 1920, image::imageops::FilterType::Triangle);
    }

    let mut png_buf = Cursor::new(Vec::new());
    dyn_img
        .write_to(&mut png_buf, ImageFormat::Png)
        .map_err(|e| format!("编码截图 PNG 失败: {}", e))?;
    Ok(B64.encode(png_buf.into_inner()))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn capture_primary_screen_png_base64() -> Result<String, String> {
    Err("快捷截屏问答当前支持 Windows 与 macOS 桌面端。".into())
}

fn toggle_quick_ask(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
        if win.is_visible().unwrap_or(false) && win.is_focused().unwrap_or(false) {
            let _ = win.hide();
            return;
        }
    }
    let _ = show_quick_ask(app, "ask", String::new(), None);
}

fn handle_selection_hotkey(app: AppHandle) {
    let blocked = shared_state()
        .lock()
        .map(|s| s.blocked_apps.clone())
        .unwrap_or_default();

    tauri::async_runtime::spawn(async move {
        let fg = tokio::task::spawn_blocking(foreground_app_name)
            .await
            .ok()
            .flatten();
        if is_app_blocked(fg.as_deref(), &blocked) {
            return;
        }

        let _ = tokio::task::spawn_blocking(trigger_system_copy).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        let selected = crate::commands::clipboard::read_clipboard_text(app.clone())
            .await
            .ok()
            .flatten()
            .unwrap_or_default()
            .trim()
            .to_string();

        let _ = show_quick_ask(&app, "selection", selected, None);
    });
}

fn handle_screenshot_hotkey(app: AppHandle) {
    let blocked = shared_state()
        .lock()
        .map(|s| s.blocked_apps.clone())
        .unwrap_or_default();

    tauri::async_runtime::spawn(async move {
        let fg = tokio::task::spawn_blocking(foreground_app_name)
            .await
            .ok()
            .flatten();
        if is_app_blocked(fg.as_deref(), &blocked) {
            return;
        }

        if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
            let _ = win.hide();
        }
        tokio::time::sleep(Duration::from_millis(120)).await;

        let captured = tokio::task::spawn_blocking(capture_primary_screen_png_base64)
            .await
            .ok()
            .and_then(Result::ok);

        let _ = show_quick_ask(&app, "screenshot", String::new(), captured);
    });
}

/// 应用快捷浮窗与划词助手全局热键配置（先注销旧热键再注册新热键）。
#[tauri::command]
pub fn quick_assist_configure(
    app: AppHandle,
    config: QuickAssistConfig,
) -> Result<QuickAssistApplyResult, String> {
    let mut warnings: Vec<String> = Vec::new();
    let mut state = shared_state()
        .lock()
        .unwrap_or_else(|p| p.into_inner());

    // 1. 注销旧快捷键
    if let Some(old) = state.quick_ask.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    if let Some(old) = state.selection.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    if let Some(old) = state.screenshot.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    state.blocked_apps = config.blocked_apps;

    let mut quick_ask_ok = false;
    let mut selection_ok = false;
    let mut screenshot_ok = false;

    // 2. 注册全局快捷浮窗热键
    if config.quick_ask_enabled {
        match validate_shortcut(&config.quick_ask_shortcut) {
            Ok(norm) => {
                let app_handle = app.clone();
                match app.global_shortcut().on_shortcut(norm.as_str(), move |_app, _s, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_quick_ask(&app_handle);
                    }
                }) {
                    Ok(_) => {
                        state.quick_ask = Some(norm);
                        quick_ask_ok = true;
                    }
                    Err(e) => warnings.push(format!("快捷浮窗热键 {} 注册失败: {}", config.quick_ask_shortcut, e)),
                }
            }
            Err(e) => warnings.push(e),
        }
    }

    // 3. 注册全局划词助手热键
    if config.selection_enabled {
        match validate_shortcut(&config.selection_shortcut) {
            Ok(norm) => {
                if state.quick_ask.as_deref() == Some(norm.as_str()) {
                    warnings.push("划词助手快捷键与快捷浮窗重复，请设置不同组合。".into());
                } else {
                    let app_handle = app.clone();
                    match app.global_shortcut().on_shortcut(norm.as_str(), move |_app, _s, event| {
                        if event.state == ShortcutState::Pressed {
                            handle_selection_hotkey(app_handle.clone());
                        }
                    }) {
                        Ok(_) => {
                            state.selection = Some(norm);
                            selection_ok = true;
                        }
                        Err(e) => warnings.push(format!("划词助手热键 {} 注册失败: {}", config.selection_shortcut, e)),
                    }
                }
            }
            Err(e) => warnings.push(e),
        }
    }

    // 4. 注册全局快捷截屏识图热键
    if config.screenshot_enabled {
        let raw_sc = if config.screenshot_shortcut.trim().is_empty() {
            "Alt+S"
        } else {
            config.screenshot_shortcut.as_str()
        };
        match validate_shortcut(raw_sc) {
            Ok(norm) => {
                if state.quick_ask.as_deref() == Some(norm.as_str())
                    || state.selection.as_deref() == Some(norm.as_str())
                {
                    warnings.push("截屏问答快捷键与其他快捷热键重复，请设置不同组合。".into());
                } else {
                    let app_handle = app.clone();
                    match app.global_shortcut().on_shortcut(norm.as_str(), move |_app, _s, event| {
                        if event.state == ShortcutState::Pressed {
                            handle_screenshot_hotkey(app_handle.clone());
                        }
                    }) {
                        Ok(_) => {
                            state.screenshot = Some(norm);
                            screenshot_ok = true;
                        }
                        Err(e) => warnings.push(format!("截屏问答热键 {} 注册失败: {}", raw_sc, e)),
                    }
                }
            }
            Err(e) => warnings.push(e),
        }
    }

    Ok(QuickAssistApplyResult {
        quick_ask_registered: quick_ask_ok,
        selection_registered: selection_ok,
        screenshot_registered: screenshot_ok,
        warnings,
    })
}

/// 手动打开或预览快捷浮窗。
#[tauri::command]
pub fn quick_assist_open(app: AppHandle, mode: Option<String>, text: Option<String>) -> Result<(), String> {
    let m = mode.unwrap_or_else(|| "ask".into());
    show_quick_ask(&app, &m, text.unwrap_or_default(), None)
}

/// 隐藏快捷浮窗后抓取主屏画面并返回 PNG Base64，随后恢复显示浮窗。
#[tauri::command]
pub async fn quick_assist_capture_screen(app: AppHandle) -> Result<String, String> {
    let was_visible = app
        .get_webview_window(QUICK_ASK_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if was_visible {
        if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
            let _ = win.hide();
        }
        tokio::time::sleep(Duration::from_millis(160)).await;
    }

    let result = tokio::task::spawn_blocking(capture_primary_screen_png_base64)
        .await
        .map_err(|e| format!("截屏任务异常: {}", e))?;

    if was_visible {
        if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
    result
}

/// 截屏并直接唤起快捷浮窗进入框选识图问答模式。
#[tauri::command]
pub async fn quick_assist_open_screenshot(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
        let _ = win.hide();
    }
    tokio::time::sleep(Duration::from_millis(150)).await;
    let img = tokio::task::spawn_blocking(capture_primary_screen_png_base64)
        .await
        .map_err(|e| format!("截屏任务异常: {}", e))??;
    show_quick_ask(&app, "screenshot", String::new(), Some(img))
}

/// 隐藏快捷浮窗。
#[tauri::command]
pub fn quick_assist_hide(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
        let _ = win.hide();
    }
    Ok(())
}

/// 将悬浮窗中的当前问答交接给主窗口并聚焦主窗口继续对话。
#[tauri::command]
pub fn quick_assist_handoff_to_main(
    app: AppHandle,
    prompt: String,
    answer: String,
    model: Option<String>,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(QUICK_ASK_LABEL) {
        let _ = win.hide();
    }
    crate::onboarding_window::bring_to_front(&app);
    if let Some(main) = app.get_webview_window(crate::onboarding_window::MAIN) {
        let _ = main.emit(
            QUICK_ASK_HANDOFF_EVENT,
            json!({
                "prompt": prompt,
                "answer": answer,
                "model": model,
            }),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_normalizes_shortcuts() {
        assert_eq!(validate_shortcut(" Alt + Space ").unwrap(), "alt+space");
        assert_eq!(validate_shortcut("Ctrl+Shift+Q").unwrap(), "ctrl+shift+q");
        assert!(validate_shortcut("Space").is_err());
        assert!(validate_shortcut("Ctrl+Alt+Escape").is_err());
        assert!(validate_shortcut("ctrl+alt+space").is_err());
    }

    #[test]
    fn matches_blocked_apps_case_insensitively() {
        let list = vec!["CS2.exe".into(), "photoshop".into()];
        assert!(is_app_blocked(Some("cs2.exe"), &list));
        assert!(is_app_blocked(Some("Photoshop.exe"), &list));
        assert!(!is_app_blocked(Some("chrome.exe"), &list));
        assert!(!is_app_blocked(None, &list));
    }
}
