//! Venice batch item 1+2 (3.5.7): mutable state lives outside the program
//! directory, and the app can say so about itself.
//!
//! The data directories already sit under the OS app-data roots
//! (`os_paths::data_dir`, `%APPDATA%\<display>` for store backups) — not in
//! the install folder — so an overwrite install or a moved program folder
//! does not take settings/chats with it. What was missing is the explicit
//! contract around that fact:
//!
//! * Portable mode is an explicit marker file next to the exe
//!   (`EasternModel.portable`), never a guess. With the marker, legacy data
//!   next to the exe is left exactly where it is.
//! * Without the marker, state files that an older/portable run left next
//!   to the exe are COPY-not-moved into the data directory once: copy,
//!   verify (size + hash + JSON parses), write a migration marker, keep
//!   the legacy copy for at least a version cycle. Existing files in the
//!   data directory are never overwritten.
//! * Any failure is a fallback, not a reset: the report says
//!   `failed-fallback`, the legacy files stay untouched, and the frontend
//!   surfaces the report instead of starting from an empty config.
//!
//! Item 2 rides on the same module: `startup_self_check` is the one-line
//! summary (version, OS/arch, data/log dirs, portable, WebView2 / VC++ /
//! Vulkan presence on Windows) that Settings → Troubleshoot shows and the
//! frontend writes to the log at boot. Crash/panic logging itself already
//! lives in `crash_report.rs` + the rolling file log; this only adds the
//! dependency facts a bug report needs.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// Explicit portable-mode marker next to the exe.
pub const PORTABLE_MARKER: &str = "EasternModel.portable";
/// Written into the data dir after a verified migration pass.
pub const MIGRATION_MARKER: &str = "migration-357.json";
/// State files a legacy/portable run may have left next to the exe.
pub const LEGACY_STATE_FILES: [&str; 3] =
    ["store_backup.json", "store_backup.prev.json", "config.json"];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MigrationReport {
    /// portable | already | no-legacy | migrated | failed-fallback
    pub status: String,
    pub portable: bool,
    pub copied: Vec<String>,
    pub skipped_existing: Vec<String>,
    pub errors: Vec<String>,
    pub data_dir: String,
}

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Copy one file and verify the copy: same size, same hash, and JSON state
/// files must still parse. On any mismatch the partial copy is removed so
/// a later start retries from the untouched legacy file.
fn copy_verified(src: &Path, dst: &Path) -> Result<(), String> {
    let bytes = std::fs::read(src).map_err(|e| format!("read {}: {e}", src.display()))?;
    if src.extension().is_some_and(|x| x == "json") {
        serde_json::from_slice::<serde_json::Value>(&bytes)
            .map_err(|e| format!("legacy {} does not parse as JSON: {e}", src.display()))?;
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("create {}: {e}", parent.display()))?;
    }
    std::fs::write(dst, &bytes).map_err(|e| format!("write {}: {e}", dst.display()))?;
    let back = std::fs::read(dst).map_err(|e| format!("read back {}: {e}", dst.display()))?;
    if back.len() != bytes.len() || fnv1a(&back) != fnv1a(&bytes) {
        let _ = std::fs::remove_file(dst);
        return Err(format!("verify failed for {}", dst.display()));
    }
    Ok(())
}

/// The migration pass, pure over two directories so tests can drive it.
/// Never deletes or overwrites anything; failure leaves legacy untouched.
pub fn migrate_legacy_state(exe_dir: &Path, data_dir: &Path) -> MigrationReport {
    let portable = exe_dir.join(PORTABLE_MARKER).is_file();
    let mut report = MigrationReport {
        status: String::new(),
        portable,
        copied: Vec::new(),
        skipped_existing: Vec::new(),
        errors: Vec::new(),
        data_dir: data_dir.display().to_string(),
    };
    if portable {
        report.status = "portable".into();
        return report;
    }
    if data_dir.join(MIGRATION_MARKER).is_file() {
        report.status = "already".into();
        return report;
    }
    let mut saw_legacy = false;
    for name in LEGACY_STATE_FILES {
        let src = exe_dir.join(name);
        if !src.is_file() {
            continue;
        }
        saw_legacy = true;
        let dst = data_dir.join(name);
        if dst.exists() {
            // The data dir wins; the legacy copy stays as the fallback.
            report.skipped_existing.push(name.into());
            continue;
        }
        match copy_verified(&src, &dst) {
            Ok(()) => report.copied.push(name.into()),
            Err(e) => report.errors.push(e),
        }
    }
    if !report.errors.is_empty() {
        // No marker: next start retries, legacy data is the fallback.
        report.status = "failed-fallback".into();
        return report;
    }
    report.status = if saw_legacy { "migrated" } else { "no-legacy" }.into();
    let marker = serde_json::json!({
        "version": crate::app_identity::APP_VERSION,
        "status": report.status,
        "copied": report.copied,
        "skippedExisting": report.skipped_existing,
    });
    if std::fs::create_dir_all(data_dir).is_ok() {
        let _ = std::fs::write(
            data_dir.join(MIGRATION_MARKER),
            serde_json::to_string_pretty(&marker).unwrap_or_default(),
        );
    }
    report
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_default()
}

/// Run the migration pass against the real exe/data dirs. Called by the
/// frontend once at boot; the report is logged and shown when it is not
/// the quiet `already`/`no-legacy` case.
#[tauri::command]
pub fn run_data_migration() -> MigrationReport {
    migrate_legacy_state(&exe_dir(), &crate::os_paths::data_dir())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfCheck {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub data_dir: String,
    pub log_dir: String,
    pub portable: bool,
    /// present | missing | n/a — Windows dependency facts for bug reports.
    pub webview2: String,
    pub vcpp_runtime: String,
    pub vulkan_loader: String,
    /// One line, for the boot log and copy-paste bug reports.
    pub summary: String,
}

fn windows_system32_has(file: &str) -> bool {
    std::env::var_os("SystemRoot")
        .map(|r| PathBuf::from(r).join("System32").join(file).is_file())
        .unwrap_or(false)
}

pub fn self_check() -> SelfCheck {
    let portable = exe_dir().join(PORTABLE_MARKER).is_file();
    #[cfg(target_os = "windows")]
    let (webview2, vcpp, vulkan) = (
        // The runtime registers under EdgeUpdate; the bootstrapper check in
        // webview2_check.rs is the authoritative gate before window creation.
        // Here we only report the loader DLLs a support log can act on.
        if windows_system32_has("WebView2Loader.dll") { "present" } else { "check-installer" },
        if windows_system32_has("vcruntime140.dll") && windows_system32_has("msvcp140.dll") {
            "present"
        } else {
            "missing"
        },
        if windows_system32_has("vulkan-1.dll") { "present" } else { "missing" },
    );
    #[cfg(not(target_os = "windows"))]
    let (webview2, vcpp, vulkan) = ("n/a", "n/a", "n/a");
    let data_dir = crate::os_paths::data_dir();
    let log_dir = crate::os_paths::log_dir();
    let summary = format!(
        "EasternModel {} os={} arch={} portable={} webview2={} vcpp={} vulkan={} data={} logs={}",
        crate::app_identity::APP_VERSION,
        std::env::consts::OS,
        std::env::consts::ARCH,
        portable,
        webview2,
        vcpp,
        vulkan,
        data_dir.display(),
        log_dir.display(),
    );
    SelfCheck {
        version: crate::app_identity::APP_VERSION.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        data_dir: data_dir.display().to_string(),
        log_dir: log_dir.display().to_string(),
        portable,
        webview2: webview2.to_string(),
        vcpp_runtime: vcpp.to_string(),
        vulkan_loader: vulkan.to_string(),
        summary,
    }
}

#[tauri::command]
pub fn startup_self_check() -> SelfCheck {
    self_check()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dirs(tag: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("em357-{tag}-{}", std::process::id()));
        let exe = base.join("exe");
        let data = base.join("data");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&exe).unwrap();
        (exe, data)
    }

    #[test]
    fn copy_not_move_with_marker_and_legacy_kept() {
        let (exe, data) = dirs("copy");
        std::fs::write(exe.join("store_backup.json"), r#"{"chats":[1,2]}"#).unwrap();
        let r = migrate_legacy_state(&exe, &data);
        assert_eq!(r.status, "migrated");
        assert_eq!(r.copied, vec!["store_backup.json"]);
        assert!(exe.join("store_backup.json").is_file(), "legacy copy kept");
        assert!(data.join("store_backup.json").is_file());
        assert!(data.join(MIGRATION_MARKER).is_file());
        assert_eq!(migrate_legacy_state(&exe, &data).status, "already");
    }

    #[test]
    fn portable_marker_skips_migration() {
        let (exe, data) = dirs("portable");
        std::fs::write(exe.join(PORTABLE_MARKER), "").unwrap();
        std::fs::write(exe.join("config.json"), "{}").unwrap();
        let r = migrate_legacy_state(&exe, &data);
        assert_eq!(r.status, "portable");
        assert!(!data.join("config.json").exists());
    }

    #[test]
    fn existing_data_dir_file_is_never_overwritten() {
        let (exe, data) = dirs("keep");
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(exe.join("config.json"), r#"{"old":true}"#).unwrap();
        std::fs::write(data.join("config.json"), r#"{"new":true}"#).unwrap();
        let r = migrate_legacy_state(&exe, &data);
        assert_eq!(r.skipped_existing, vec!["config.json"]);
        assert_eq!(
            std::fs::read_to_string(data.join("config.json")).unwrap(),
            r#"{"new":true}"#
        );
    }

    #[test]
    fn corrupt_legacy_json_falls_back_without_marker_or_partial_copy() {
        let (exe, data) = dirs("corrupt");
        std::fs::write(exe.join("store_backup.json"), "{not json").unwrap();
        let r = migrate_legacy_state(&exe, &data);
        assert_eq!(r.status, "failed-fallback");
        assert!(!r.errors.is_empty());
        assert!(!data.join("store_backup.json").exists(), "no partial copy");
        assert!(!data.join(MIGRATION_MARKER).exists(), "retry next start");
        assert!(exe.join("store_backup.json").is_file(), "legacy untouched");
    }

    #[test]
    fn fresh_machine_no_legacy_is_quiet() {
        let (exe, data) = dirs("fresh");
        let r = migrate_legacy_state(&exe, &data);
        assert_eq!(r.status, "no-legacy");
        assert!(data.join(MIGRATION_MARKER).is_file());
    }

    #[test]
    fn self_check_summary_carries_version_and_dirs() {
        let c = self_check();
        assert!(c.summary.contains(crate::app_identity::APP_VERSION));
        assert!(c.summary.contains("data="));
        assert!(c.summary.contains("logs="));
    }
}
