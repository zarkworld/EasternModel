//! Magnitude (`magnitudedev/magnitude`, Apache 2.0) 本地推理引擎管理。
//!
//! 职责单一清晰：
//! 1. 探测本机是否已安装 `magnitude` CLI（标准目录 + PATH，不闪烁控制台窗口）；
//! 2. 300ms 快速 TCP 探测 `127.0.0.1:10100` 服务是否在线，在线时查询 `/inference/v1/models` 统计模型数；
//! 3. 一键静默拉起 `magnitude serve` 后台推理服务，并轮询等待端口就绪。

use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde::Serialize;

/// Magnitude 官方默认本地端口（`http://127.0.0.1:10100/inference/v1`）。
pub const MAGNITUDE_DEFAULT_PORT: u16 = 10100;

/// Magnitude OpenAI 兼容基址。
pub const MAGNITUDE_DEFAULT_BASE_URL: &str = "http://127.0.0.1:10100/inference/v1";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MagnitudeServerStatus {
    pub cli_present: bool,
    pub running: bool,
    pub base_url: String,
    pub models_count: usize,
    pub cli_path: Option<String>,
}

/// 300ms 超时检测本机端口是否开放，避免在 Windows 上同步 HTTP 连接关闭端口卡顿数秒。
pub(crate) fn magnitude_port_open(port: u16) -> bool {
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

/// 在常见安装位置及系统 PATH 中查找 `magnitude` 可执行文件。
pub(crate) fn magnitude_cli_path() -> Option<PathBuf> {
    let candidates = candidate_cli_paths();
    for p in candidates {
        if p.exists() && p.is_file() {
            return Some(p);
        }
    }

    if let Ok(p) = which::which("magnitude") {
        if p.exists() {
            return Some(p);
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(p) = which::which("magnitude.exe") {
            if p.exists() {
                return Some(p);
            }
        }
        if let Ok(p) = which::which("magnitude.cmd") {
            if p.exists() {
                return Some(p);
            }
        }
    }

    None
}

fn candidate_cli_paths() -> Vec<PathBuf> {
    let mut list = Vec::new();
    if let Some(home) = dirs::home_dir() {
        #[cfg(target_os = "windows")]
        {
            list.push(home.join(".magnitude").join("bin").join("magnitude.exe"));
            list.push(home.join(".local").join("bin").join("magnitude.exe"));
            list.push(home.join(".cargo").join("bin").join("magnitude.exe"));
        }
        #[cfg(not(target_os = "windows"))]
        {
            list.push(home.join(".magnitude").join("bin").join("magnitude"));
            list.push(home.join(".local").join("bin").join("magnitude"));
            list.push(home.join(".cargo").join("bin").join("magnitude"));
            list.push(PathBuf::from("/usr/local/bin/magnitude"));
            list.push(PathBuf::from("/opt/homebrew/bin/magnitude"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(la) = std::env::var("LOCALAPPDATA") {
            list.push(PathBuf::from(&la).join("Magnitude").join("magnitude.exe"));
            list.push(PathBuf::from(&la).join("Programs").join("Magnitude").join("magnitude.exe"));
        }
        if let Ok(ad) = std::env::var("APPDATA") {
            list.push(PathBuf::from(&ad).join("npm").join("magnitude.cmd"));
        }
    }

    list
}

/// 查询正在运行的 Magnitude `/inference/v1/models` 返回的模型数量。
async fn fetch_magnitude_models_count(port: u16) -> usize {
    let url = format!("http://127.0.0.1:{}/inference/v1/models", port);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
    {
        Ok(c) => c,
        Err(_) => return 0,
    };
    let Ok(resp) = client.get(&url).send().await else {
        return 0;
    };
    if !resp.status().is_success() {
        return 0;
    }
    let Ok(val) = resp.json::<serde_json::Value>().await else {
        return 0;
    };
    val.get("data")
        .and_then(|d| d.as_array())
        .map(|a| a.len())
        .unwrap_or(0)
}

/// 检查本机 Magnitude CLI 与本地推理服务运行状态。
#[tauri::command]
pub async fn magnitude_server_status() -> Result<MagnitudeServerStatus, String> {
    let cli = tokio::task::spawn_blocking(magnitude_cli_path)
        .await
        .map_err(|e| e.to_string())?;
    let running = tokio::task::spawn_blocking(|| magnitude_port_open(MAGNITUDE_DEFAULT_PORT))
        .await
        .map_err(|e| e.to_string())?;
    let models_count = if running {
        fetch_magnitude_models_count(MAGNITUDE_DEFAULT_PORT).await
    } else {
        0
    };
    Ok(MagnitudeServerStatus {
        cli_present: cli.is_some(),
        running,
        base_url: MAGNITUDE_DEFAULT_BASE_URL.to_string(),
        models_count,
        cli_path: cli.map(|p| p.to_string_lossy().to_string()),
    })
}

/// 后台静默启动 `magnitude serve`，并等待端口就绪（最长 15 秒）。
#[tauri::command]
pub async fn start_magnitude_server() -> Result<MagnitudeServerStatus, String> {
    let already = tokio::task::spawn_blocking(|| magnitude_port_open(MAGNITUDE_DEFAULT_PORT))
        .await
        .map_err(|e| e.to_string())?;
    if already {
        return magnitude_server_status().await;
    }

    let cli = tokio::task::spawn_blocking(magnitude_cli_path)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| {
            "未检测到 Magnitude CLI。请访问 https://magnitude.dev/ 安装后再试。".to_string()
        })?;

    let spawn_cli = cli.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let mut cmd = std::process::Command::new(&spawn_cli);
        cmd.arg("serve")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(super::CREATE_NO_WINDOW);
        }
        cmd.spawn()
            .map_err(|e| format!("启动 Magnitude 服务失败: {}", e))?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;

    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        let open = tokio::task::spawn_blocking(|| magnitude_port_open(MAGNITUDE_DEFAULT_PORT))
            .await
            .unwrap_or(false);
        if open {
            return magnitude_server_status().await;
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }

    Err("已尝试启动 magnitude serve，但在 15 秒内未检测到 127.0.0.1:10100 端口就绪。".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_port_and_base_match_documented_magnitude_api() {
        assert_eq!(MAGNITUDE_DEFAULT_PORT, 10100);
        assert_eq!(
            MAGNITUDE_DEFAULT_BASE_URL,
            "http://127.0.0.1:10100/inference/v1"
        );
    }

    #[test]
    fn candidate_paths_is_non_empty() {
        assert!(!candidate_cli_paths().is_empty());
    }
}
