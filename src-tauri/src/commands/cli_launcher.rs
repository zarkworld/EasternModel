//! 一键探测并拉起本机外部 AI 编程 CLI（Claude Code / OpenAI Codex / OpenCode），
//! 自动注入 EasternModel 本地网关环境变量（类似 `ollama launch` 体验）。

use std::path::PathBuf;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedCodingCli {
    pub id: String,
    pub label: String,
    pub protocol: String,
    pub installed: bool,
    pub binary_path: Option<String>,
}

struct CliSpec {
    id: &'static str,
    label: &'static str,
    protocol: &'static str,
    bins: &'static [&'static str],
}

const CLI_SPECS: [CliSpec; 3] = [
    CliSpec {
        id: "claude",
        label: "Claude Code",
        protocol: "Anthropic (/v1/messages)",
        bins: &["claude", "claude.cmd", "claude.exe"],
    },
    CliSpec {
        id: "codex",
        label: "OpenAI Codex CLI",
        protocol: "OpenAI (/v1/responses)",
        bins: &["codex", "codex.cmd", "codex.exe"],
    },
    CliSpec {
        id: "opencode",
        label: "OpenCode",
        protocol: "OpenAI (/v1/chat/completions)",
        bins: &["opencode", "opencode.cmd", "opencode.exe"],
    },
];

fn find_cli_binary(bins: &[&str]) -> Option<PathBuf> {
    for name in bins {
        if let Ok(path) = which::which(name) {
            if path.exists() {
                return Some(path);
            }
        }
    }
    None
}

/// 根据目标工具生成需要注入的环境变量列表（纯函数便于单测）。
pub fn build_cli_env_vars(
    tool_id: &str,
    openai_base_url: &str,
    api_key: &str,
) -> Result<Vec<(String, String)>, String> {
    let base = openai_base_url.trim().trim_end_matches('/');
    let anth_base = base.strip_suffix("/v1").unwrap_or(base);
    match tool_id {
        "claude" => Ok(vec![
            ("ANTHROPIC_BASE_URL".into(), anth_base.to_string()),
            ("ANTHROPIC_AUTH_TOKEN".into(), api_key.to_string()),
        ]),
        "codex" | "opencode" => Ok(vec![
            ("OPENAI_BASE_URL".into(), base.to_string()),
            ("OPENAI_API_KEY".into(), api_key.to_string()),
        ]),
        _ => Err(format!("不支持的外部编程工具标识：{}", tool_id)),
    }
}

/// 检测本机已安装的外部编程 CLI 列表。
#[tauri::command]
pub async fn detect_coding_clis() -> Result<Vec<DetectedCodingCli>, String> {
    tokio::task::spawn_blocking(|| {
        CLI_SPECS
            .iter()
            .map(|spec| {
                let found = find_cli_binary(spec.bins);
                DetectedCodingCli {
                    id: spec.id.to_string(),
                    label: spec.label.to_string(),
                    protocol: spec.protocol.to_string(),
                    installed: found.is_some(),
                    binary_path: found.map(|p| p.to_string_lossy().to_string()),
                }
            })
            .collect()
    })
    .await
    .map_err(|e| format!("探测外部编程工具失败: {}", e))
}

/// 弹出终端窗口并在注入 EasternModel 本地 API 环境变量后直接启动目标编程 CLI。
#[tauri::command]
pub async fn launch_coding_cli(
    tool_id: String,
    openai_base_url: String,
    api_key: String,
    model: String,
    cwd: Option<String>,
) -> Result<String, String> {
    let spec = CLI_SPECS
        .iter()
        .find(|s| s.id == tool_id)
        .ok_or_else(|| format!("不支持的工具标识：{}", tool_id))?;

    let bin = find_cli_binary(spec.bins)
        .ok_or_else(|| format!("本机未检测到 {}，请先安装后再一键启动。", spec.label))?;

    let env_vars = build_cli_env_vars(&tool_id, &openai_base_url, &api_key)?;
    let work_dir = cwd
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));

    let cleaned_model = model.trim().to_string();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;

        let mut cmd = std::process::Command::new("powershell.exe");
        let bin_str = bin.to_string_lossy().replace('\'', "''");
        let model_arg = if cleaned_model.is_empty() || cleaned_model.contains('<') {
            String::new()
        } else {
            let safe_m = cleaned_model.replace('\'', "''");
            match tool_id.as_str() {
                "claude" | "codex" => format!(" --model '{}'", safe_m),
                _ => String::new(),
            }
        };
        let ps_cmd = format!("& '{}'{}", bin_str, model_arg);

        cmd.arg("-NoExit")
            .arg("-Command")
            .arg(&ps_cmd)
            .current_dir(&work_dir)
            .creation_flags(CREATE_NEW_CONSOLE);
        for (k, v) in &env_vars {
            cmd.env(k, v);
        }
        cmd.spawn()
            .map_err(|e| format!("拉起 {} 终端失败: {}", spec.label, e))?;
        return Ok(format!(
            "已在新终端窗口启动 {}（工作目录：{}）。",
            spec.label,
            work_dir.display()
        ));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (bin, env_vars, work_dir, cleaned_model);
        Err("一键拉起终端窗口当前优先支持 Windows，macOS/Linux 请点击复制启动命令后在终端执行。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_protocol_specific_env_vars() {
        let claude = build_cli_env_vars("claude", "http://127.0.0.1:8129/v1", "tok_123").unwrap();
        assert_eq!(
            claude,
            vec![
                ("ANTHROPIC_BASE_URL".into(), "http://127.0.0.1:8129".into()),
                ("ANTHROPIC_AUTH_TOKEN".into(), "tok_123".into()),
            ]
        );

        let codex = build_cli_env_vars("codex", "http://127.0.0.1:8129/v1", "tok_123").unwrap();
        assert_eq!(
            codex,
            vec![
                ("OPENAI_BASE_URL".into(), "http://127.0.0.1:8129/v1".into()),
                ("OPENAI_API_KEY".into(), "tok_123".into()),
            ]
        );

        assert!(build_cli_env_vars("unknown", "http://127.0.0.1:8129/v1", "t").is_err());
    }
}
