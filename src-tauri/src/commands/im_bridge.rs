// IM 机器人零公网远程桥接（Telegram / Discord / 飞书 Feishu）— P0-2 (v3.2.0)
//
// 全部复用仓库现有 reqwest + tokio，零新增 Rust crate，全出站 HTTPS 长轮询/定时轮询，
// 无需用户配置公网 IP、域名或内网穿透即可通过聊天软件远程调用本地大模型。

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Local;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{watch, Mutex};

const MAX_LOGS: usize = 40;
const MAX_HISTORY_TURNS_LIMIT: usize = 30;
const TELEGRAM_MAX_CHARS: usize = 4000;
const DISCORD_MAX_CHARS: usize = 1900;
const FEISHU_MAX_CHARS: usize = 3800;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImBridgeConfig {
    /// 本地 OpenAI 兼容网关根地址（例如 http://127.0.0.1:18731/v1）
    pub backend_base_url: String,
    /// 可选网关 API Key
    #[serde(default)]
    pub backend_api_key: String,
    /// 默认推理模型 ID
    pub model: String,
    /// 可选系统提示词
    #[serde(default)]
    pub system_prompt: String,
    /// 每个会话保留的最大历史对话轮数
    #[serde(default = "default_max_history_turns")]
    pub max_history_turns: usize,

    // Telegram 配置
    #[serde(default)]
    pub telegram_enabled: bool,
    #[serde(default)]
    pub telegram_token: String,
    #[serde(default)]
    pub telegram_allowed_users: Vec<String>,

    // Discord 配置
    #[serde(default)]
    pub discord_enabled: bool,
    #[serde(default)]
    pub discord_token: String,
    #[serde(default)]
    pub discord_allowed_channels: Vec<String>,
    #[serde(default)]
    pub discord_allowed_users: Vec<String>,

    // 飞书 Feishu 配置
    #[serde(default)]
    pub feishu_enabled: bool,
    #[serde(default)]
    pub feishu_app_id: String,
    #[serde(default)]
    pub feishu_app_secret: String,
    #[serde(default)]
    pub feishu_chat_ids: Vec<String>,
    #[serde(default)]
    pub feishu_allowed_users: Vec<String>,
    #[serde(default)]
    pub feishu_webhook_url: String,
}

fn default_max_history_turns() -> usize {
    8
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImBridgeChannelState {
    pub enabled: bool,
    pub connected: bool,
    pub detail: String,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImBridgeStatus {
    pub running: bool,
    pub active_model: String,
    pub handled_messages: u64,
    pub started_at: Option<String>,
    pub telegram: ImBridgeChannelState,
    pub discord: ImBridgeChannelState,
    pub feishu: ImBridgeChannelState,
    pub logs: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImBridgeTestResult {
    pub ok: bool,
    pub platform: String,
    pub message: String,
}

#[derive(Debug, Clone)]
struct ChatTurn {
    role: String,
    content: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum BridgeCommand {
    Help,
    Status,
    Clear,
    ShowModel,
    SetModel(String),
    Prompt(String),
}

struct BridgeShared {
    config: ImBridgeConfig,
    active_model: String,
    handled_messages: u64,
    started_at: String,
    telegram: ImBridgeChannelState,
    discord: ImBridgeChannelState,
    feishu: ImBridgeChannelState,
    logs: VecDeque<String>,
    sessions: HashMap<String, Vec<ChatTurn>>,
}

impl BridgeShared {
    fn new(config: ImBridgeConfig) -> Self {
        let active_model = config.model.trim().to_string();
        let telegram = ImBridgeChannelState {
            enabled: config.telegram_enabled,
            connected: false,
            detail: if config.telegram_enabled {
                "正在连接 Telegram...".to_string()
            } else {
                "未启用".to_string()
            },
            last_error: None,
        };
        let discord = ImBridgeChannelState {
            enabled: config.discord_enabled,
            connected: false,
            detail: if config.discord_enabled {
                "正在连接 Discord...".to_string()
            } else {
                "未启用".to_string()
            },
            last_error: None,
        };
        let feishu = ImBridgeChannelState {
            enabled: config.feishu_enabled,
            connected: false,
            detail: if config.feishu_enabled {
                "正在连接飞书...".to_string()
            } else {
                "未启用".to_string()
            },
            last_error: None,
        };
        Self {
            config,
            active_model,
            handled_messages: 0,
            started_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
            telegram,
            discord,
            feishu,
            logs: VecDeque::with_capacity(MAX_LOGS),
            sessions: HashMap::new(),
        }
    }

    fn push_log(&mut self, msg: impl Into<String>) {
        let line = format!("[{}] {}", Local::now().format("%H:%M:%S"), msg.into());
        if self.logs.len() >= MAX_LOGS {
            self.logs.pop_front();
        }
        self.logs.push_back(line);
    }

    fn snapshot(&self, running: bool) -> ImBridgeStatus {
        ImBridgeStatus {
            running,
            active_model: self.active_model.clone(),
            handled_messages: self.handled_messages,
            started_at: Some(self.started_at.clone()),
            telegram: self.telegram.clone(),
            discord: self.discord.clone(),
            feishu: self.feishu.clone(),
            logs: self.logs.iter().cloned().collect(),
        }
    }
}

struct BridgeRuntime {
    stop_tx: watch::Sender<bool>,
    shared: Arc<Mutex<BridgeShared>>,
    tasks: Vec<tauri::async_runtime::JoinHandle<()>>,
}

static RUNTIME: Lazy<Mutex<Option<BridgeRuntime>>> = Lazy::new(|| Mutex::new(None));

// ── 纯逻辑辅助函数（便于单元测试） ────────────────────────────────────────────

/// 将任意形式的本地网关根地址规整为 `/v1/chat/completions` 完整地址。
pub(crate) fn normalize_openai_chat_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "http://127.0.0.1:18731/v1/chat/completions".to_string();
    }
    if trimmed.ends_with("/chat/completions") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/v1") {
        return format!("{trimmed}/chat/completions");
    }
    format!("{trimmed}/v1/chat/completions")
}

/// 将任意形式的本地网关根地址规整为 `/v1/models` 完整地址。
pub(crate) fn normalize_openai_models_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "http://127.0.0.1:18731/v1/models".to_string();
    }
    if trimmed.ends_with("/models") {
        return trimmed.to_string();
    }
    if let Some(prefix) = trimmed.strip_suffix("/chat/completions") {
        return format!("{prefix}/models");
    }
    if trimmed.ends_with("/v1") {
        return format!("{trimmed}/models");
    }
    format!("{trimmed}/v1/models")
}

/// 白名单校验：白名单为空时放行所有用户，非空时要求至少一个 candidate 精确匹配。
pub(crate) fn is_allowed(candidates: &[&str], allow_list: &[String]) -> bool {
    let cleaned: Vec<&str> = allow_list
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if cleaned.is_empty() {
        return true;
    }
    candidates
        .iter()
        .map(|c| c.trim())
        .filter(|c| !c.is_empty())
        .any(|c| cleaned.contains(&c))
}

/// 解析聊天消息中的内建控制命令。
pub(crate) fn parse_bridge_command(raw: &str) -> BridgeCommand {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower == "/help" || lower == "/start" {
        return BridgeCommand::Help;
    }
    if lower == "/status" {
        return BridgeCommand::Status;
    }
    if lower == "/clear" || lower == "/reset" {
        return BridgeCommand::Clear;
    }
    if lower == "/model" {
        return BridgeCommand::ShowModel;
    }
    if let Some(rest) = trimmed
        .strip_prefix("/model ")
        .or_else(|| trimmed.strip_prefix("/MODEL "))
    {
        let next = rest.trim();
        if next.is_empty() {
            return BridgeCommand::ShowModel;
        }
        return BridgeCommand::SetModel(next.to_string());
    }
    BridgeCommand::Prompt(trimmed.to_string())
}

/// 按字符数安全切分长回复，严格按 Unicode char 边界切分，优先在段落/换行/空格处断开。
pub(crate) fn split_message_chunks(text: &str, max_chars: usize) -> Vec<String> {
    let limit = max_chars.max(64);
    let chars: Vec<char> = text.chars().collect();
    if chars.is_empty() {
        return vec![String::new()];
    }
    if chars.len() <= limit {
        return vec![text.to_string()];
    }

    let mut chunks = Vec::new();
    let mut start = 0usize;
    while start < chars.len() {
        let end = (start + limit).min(chars.len());
        if end == chars.len() {
            let tail: String = chars[start..end].iter().collect();
            chunks.push(tail);
            break;
        }
        // 在窗口后半段寻找更自然的换行或空格断点
        let search_floor = start + limit / 2;
        let mut split_at = end;
        for idx in (search_floor..end).rev() {
            if chars[idx] == '\n' {
                split_at = idx + 1;
                break;
            }
        }
        if split_at == end {
            for idx in (search_floor..end).rev() {
                if chars[idx].is_whitespace() {
                    split_at = idx + 1;
                    break;
                }
            }
        }
        let part: String = chars[start..split_at].iter().collect();
        let trimmed_part = part.trim_end().to_string();
        if !trimmed_part.is_empty() {
            chunks.push(trimmed_part);
        }
        start = split_at;
        while start < chars.len() && chars[start] == '\n' {
            start += 1;
        }
    }
    if chunks.is_empty() {
        vec![text.to_string()]
    } else {
        chunks
    }
}

/// 从飞书消息 `body.content` JSON 中提取纯文本并剔除 `@_user_N` 占位符。
pub(crate) fn extract_feishu_text_content(raw_json: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(raw_json).ok()?;
    let text = parsed.get("text")?.as_str()?;
    let mut words = Vec::new();
    for token in text.split_whitespace() {
        if token.starts_with("@_user_") {
            continue;
        }
        words.push(token);
    }
    let cleaned = words.join(" ").trim().to_string();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

/// 剔除 Discord 消息中的 `@Bot` 提及标签。
pub(crate) fn strip_discord_mention(text: &str, bot_id: &str) -> String {
    let direct = format!("<@{bot_id}>");
    let nick = format!("<@!{bot_id}>");
    text.replace(&direct, "")
        .replace(&nick, "")
        .trim()
        .to_string()
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("EasternModel-IM-Bridge/3.2.0")
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

// ── 本地大模型推理与会话路由 ──────────────────────────────────────────────────

async fn handle_incoming_message(
    client: &reqwest::Client,
    shared: &Arc<Mutex<BridgeShared>>,
    platform_label: &str,
    session_key: &str,
    user_text: &str,
) -> String {
    match parse_bridge_command(user_text) {
        BridgeCommand::Help => {
            "EasternModel 本地大模型远程桥接指令：\n\
             /help - 查看帮助\n\
             /status - 查看当前模型与运行统计\n\
             /model <模型ID> - 切换当前推理模型\n\
             /clear - 清空当前会话记忆\n\
             直接发送任何文本即可调用本机部署的大模型回答。"
                .to_string()
        }
        BridgeCommand::Status => {
            let guard = shared.lock().await;
            format!(
                "EasternModel IM 桥接运行中\n当前模型: {}\n累计处理消息: {}\n启动时间: {}",
                guard.active_model, guard.handled_messages, guard.started_at
            )
        }
        BridgeCommand::Clear => {
            let mut guard = shared.lock().await;
            guard.sessions.remove(session_key);
            guard.push_log(format!("{platform_label} 会话 {session_key} 已清空上下文"));
            "已清空当前会话上下文。".to_string()
        }
        BridgeCommand::ShowModel => {
            let guard = shared.lock().await;
            format!(
                "当前使用模型: {}\n发送 `/model 模型ID` 可在线切换模型。",
                guard.active_model
            )
        }
        BridgeCommand::SetModel(next_model) => {
            let mut guard = shared.lock().await;
            guard.active_model = next_model.clone();
            guard.push_log(format!("{platform_label} 远程切换模型 -> {next_model}"));
            format!("已切换当前模型为: {next_model}")
        }
        BridgeCommand::Prompt(prompt) => {
            if prompt.is_empty() {
                return String::new();
            }
            let (url, api_key, model, system_prompt, history, max_turns) = {
                let guard = shared.lock().await;
                let url = normalize_openai_chat_url(&guard.config.backend_base_url);
                let api_key = guard.config.backend_api_key.trim().to_string();
                let model = guard.active_model.clone();
                let system_prompt = guard.config.system_prompt.trim().to_string();
                let history = guard.sessions.get(session_key).cloned().unwrap_or_default();
                let max_turns = guard
                    .config
                    .max_history_turns
                    .clamp(1, MAX_HISTORY_TURNS_LIMIT);
                (url, api_key, model, system_prompt, history, max_turns)
            };

            let mut messages = Vec::new();
            if !system_prompt.is_empty() {
                messages.push(json!({ "role": "system", "content": system_prompt }));
            }
            for turn in &history {
                messages.push(json!({ "role": turn.role, "content": turn.content }));
            }
            messages.push(json!({ "role": "user", "content": prompt }));

            let mut req = client.post(&url).json(&json!({
                "model": model,
                "messages": messages,
                "stream": false,
            }));
            if !api_key.is_empty() {
                req = req.bearer_auth(&api_key);
            }

            let reply = match req.send().await {
                Ok(resp) => {
                    let status = resp.status();
                    match resp.json::<Value>().await {
                        Ok(body) if status.is_success() => body
                            .pointer("/choices/0/message/content")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| "模型返回了空内容，请检查当前模型是否就绪。".to_string()),
                        Ok(body) => {
                            let err_msg = body
                                .pointer("/error/message")
                                .and_then(|v| v.as_str())
                                .unwrap_or("本地网关返回错误");
                            format!("本地模型调用失败 (HTTP {}): {}", status.as_u16(), err_msg)
                        }
                        Err(e) => format!("解析本地模型响应失败 (HTTP {}): {}", status.as_u16(), e),
                    }
                }
                Err(e) => format!("无法连接到本地推理网关 ({url}): {e}"),
            };

            let mut guard = shared.lock().await;
            guard.handled_messages += 1;
            let entry = guard.sessions.entry(session_key.to_string()).or_default();
            entry.push(ChatTurn {
                role: "user".to_string(),
                content: prompt,
            });
            entry.push(ChatTurn {
                role: "assistant".to_string(),
                content: reply.clone(),
            });
            let max_items = max_turns * 2;
            if entry.len() > max_items {
                let overflow = entry.len() - max_items;
                entry.drain(0..overflow);
            }
            let active_model = guard.active_model.clone();
            guard.push_log(format!(
                "{platform_label} 已回复会话 {session_key}（模型 {active_model}）"
            ));
            reply
        }
    }
}

// ── Telegram 长轮询通道 ──────────────────────────────────────────────────────

async fn telegram_send_message(
    client: &reqwest::Client,
    token: &str,
    chat_id: i64,
    reply_to_message_id: Option<i64>,
    text: &str,
) -> Result<(), String> {
    let url = format!("https://api.telegram.org/bot{token}/sendMessage");
    for chunk in split_message_chunks(text, TELEGRAM_MAX_CHARS) {
        let mut payload = json!({
            "chat_id": chat_id,
            "text": chunk,
        });
        if let Some(mid) = reply_to_message_id {
            payload["reply_to_message_id"] = json!(mid);
        }
        let resp = client
            .post(&url)
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("Telegram 发送消息网络错误: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Telegram sendMessage 失败 (HTTP {status}): {body}"));
        }
    }
    Ok(())
}

async fn run_telegram_loop(
    shared: Arc<Mutex<BridgeShared>>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let (token, allowed_users) = {
        let guard = shared.lock().await;
        (
            guard.config.telegram_token.trim().to_string(),
            guard.config.telegram_allowed_users.clone(),
        )
    };
    if token.is_empty() {
        let mut guard = shared.lock().await;
        guard.telegram.connected = false;
        guard.telegram.last_error = Some("未填写 Telegram Bot Token".to_string());
        guard.telegram.detail = "配置缺失".to_string();
        return;
    }

    let poll_client = match build_http_client(40) {
        Ok(c) => c,
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.telegram.last_error = Some(e);
            return;
        }
    };
    let llm_client = match build_http_client(180) {
        Ok(c) => c,
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.telegram.last_error = Some(e);
            return;
        }
    };

    // 验证 Bot Token
    let me_url = format!("https://api.telegram.org/bot{token}/getMe");
    match poll_client.get(&me_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(v) = resp.json::<Value>().await {
                let uname = v
                    .pointer("/result/username")
                    .and_then(|u| u.as_str())
                    .unwrap_or("bot");
                let mut guard = shared.lock().await;
                guard.telegram.connected = true;
                guard.telegram.last_error = None;
                guard.telegram.detail = format!("已连接 @{uname}（长轮询）");
                guard.push_log(format!("Telegram 通道已上线: @{uname}"));
            }
        }
        Ok(resp) => {
            let status = resp.status().as_u16();
            let mut guard = shared.lock().await;
            guard.telegram.connected = false;
            guard.telegram.last_error = Some(format!("Token 鉴权失败 (HTTP {status})"));
            guard.telegram.detail = "鉴权失败".to_string();
            return;
        }
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.telegram.connected = false;
            guard.telegram.last_error = Some(format!("连接 Telegram API 失败: {e}"));
            guard.telegram.detail = "网络不可达".to_string();
            return;
        }
    }

    // 跳过启动前的历史未读消息
    let mut offset: i64 = 0;
    let init_url = format!("https://api.telegram.org/bot{token}/getUpdates?timeout=0&offset=-1");
    if let Ok(resp) = poll_client.get(&init_url).send().await {
        if let Ok(body) = resp.json::<Value>().await {
            if let Some(arr) = body.get("result").and_then(|v| v.as_array()) {
                if let Some(last_id) = arr
                    .last()
                    .and_then(|u| u.get("update_id"))
                    .and_then(|id| id.as_i64())
                {
                    offset = last_id + 1;
                }
            }
        }
    }

    loop {
        if *stop_rx.borrow() {
            break;
        }
        let poll_url = format!(
            "https://api.telegram.org/bot{token}/getUpdates?timeout=25&offset={offset}"
        );
        let resp_res = tokio::select! {
            _ = stop_rx.changed() => break,
            res = poll_client.get(&poll_url).send() => res,
        };

        let resp = match resp_res {
            Ok(r) => r,
            Err(e) => {
                {
                    let mut guard = shared.lock().await;
                    guard.telegram.last_error = Some(format!("轮询异常: {e}"));
                }
                tokio::select! {
                    _ = stop_rx.changed() => break,
                    _ = tokio::time::sleep(Duration::from_secs(3)) => continue,
                }
            }
        };

        let body: Value = match resp.json().await {
            Ok(v) => v,
            Err(_) => continue,
        };
        let updates = match body.get("result").and_then(|v| v.as_array()) {
            Some(arr) => arr,
            None => continue,
        };

        for upd in updates {
            if let Some(uid) = upd.get("update_id").and_then(|v| v.as_i64()) {
                offset = offset.max(uid + 1);
            }
            let Some(msg) = upd.get("message") else {
                continue;
            };
            let Some(text) = msg.get("text").and_then(|v| v.as_str()) else {
                continue;
            };
            let Some(chat_id) = msg.pointer("/chat/id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let from_id = msg
                .pointer("/from/id")
                .and_then(|v| v.as_i64())
                .map(|v| v.to_string())
                .unwrap_or_default();
            let from_username = msg
                .pointer("/from/username")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let chat_id_str = chat_id.to_string();

            if !is_allowed(
                &[from_id.as_str(), from_username, chat_id_str.as_str()],
                &allowed_users,
            ) {
                let mut guard = shared.lock().await;
                guard.push_log(format!(
                    "Telegram 已拦截非白名单用户: id={from_id} chat={chat_id}"
                ));
                continue;
            }

            let message_id = msg.get("message_id").and_then(|v| v.as_i64());
            let session_key = format!("tg:{chat_id}");
            let reply = handle_incoming_message(
                &llm_client,
                &shared,
                "Telegram",
                &session_key,
                text,
            )
            .await;

            if !reply.is_empty() {
                if let Err(e) =
                    telegram_send_message(&poll_client, &token, chat_id, message_id, &reply).await
                {
                    let mut guard = shared.lock().await;
                    guard.telegram.last_error = Some(e.clone());
                    guard.push_log(e);
                }
            }
        }
    }

    let mut guard = shared.lock().await;
    guard.telegram.connected = false;
    guard.telegram.detail = "已停止".to_string();
}

// ── Discord 出站 REST 轮询通道 ────────────────────────────────────────────────

async fn discord_send_message(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    reply_to_id: Option<&str>,
    text: &str,
) -> Result<(), String> {
    let url = format!("https://discord.com/api/v10/channels/{channel_id}/messages");
    for (idx, chunk) in split_message_chunks(text, DISCORD_MAX_CHARS)
        .into_iter()
        .enumerate()
    {
        let mut payload = json!({ "content": chunk });
        if idx == 0 {
            if let Some(mid) = reply_to_id {
                payload["message_reference"] = json!({ "message_id": mid });
            }
        }
        let resp = client
            .post(&url)
            .header("Authorization", format!("Bot {token}"))
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("Discord 发送消息网络错误: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Discord 回复失败 (HTTP {status}): {body}"));
        }
    }
    Ok(())
}

async fn run_discord_loop(
    shared: Arc<Mutex<BridgeShared>>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let (token, channels, allowed_users) = {
        let guard = shared.lock().await;
        (
            guard.config.discord_token.trim().to_string(),
            guard
                .config
                .discord_allowed_channels
                .iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>(),
            guard.config.discord_allowed_users.clone(),
        )
    };

    if token.is_empty() || channels.is_empty() {
        let mut guard = shared.lock().await;
        guard.discord.connected = false;
        guard.discord.last_error = Some(
            "Discord 通道需要填写 Bot Token 和至少一个监听频道 ID".to_string(),
        );
        guard.discord.detail = "配置缺失".to_string();
        return;
    }

    let http = match build_http_client(30) {
        Ok(c) => c,
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.discord.last_error = Some(e);
            return;
        }
    };
    let llm_client = match build_http_client(180) {
        Ok(c) => c,
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.discord.last_error = Some(e);
            return;
        }
    };

    // 获取 Bot 自身信息
    let me_resp = http
        .get("https://discord.com/api/v10/users/@me")
        .header("Authorization", format!("Bot {token}"))
        .send()
        .await;
    let (bot_id, bot_name) = match me_resp {
        Ok(resp) if resp.status().is_success() => match resp.json::<Value>().await {
            Ok(v) => (
                v.get("id")
                    .and_then(|s| s.as_str())
                    .unwrap_or_default()
                    .to_string(),
                v.get("username")
                    .and_then(|s| s.as_str())
                    .unwrap_or("DiscordBot")
                    .to_string(),
            ),
            Err(e) => {
                let mut guard = shared.lock().await;
                guard.discord.last_error = Some(format!("解析 Discord Bot 信息失败: {e}"));
                return;
            }
        },
        Ok(resp) => {
            let status = resp.status().as_u16();
            let mut guard = shared.lock().await;
            guard.discord.last_error = Some(format!("Discord Token 鉴权失败 (HTTP {status})"));
            guard.discord.detail = "鉴权失败".to_string();
            return;
        }
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.discord.last_error = Some(format!("连接 Discord API 失败: {e}"));
            guard.discord.detail = "网络不可达".to_string();
            return;
        }
    };

    // 初始化每个频道的基线消息 ID，避免重复响应历史消息
    let mut last_ids: HashMap<String, String> = HashMap::new();
    for ch in &channels {
        let init_url = format!("https://discord.com/api/v10/channels/{ch}/messages?limit=1");
        if let Ok(resp) = http
            .get(&init_url)
            .header("Authorization", format!("Bot {token}"))
            .send()
            .await
        {
            if let Ok(arr) = resp.json::<Vec<Value>>().await {
                if let Some(id) = arr.first().and_then(|m| m.get("id")).and_then(|v| v.as_str()) {
                    last_ids.insert(ch.clone(), id.to_string());
                }
            }
        }
    }

    {
        let mut guard = shared.lock().await;
        guard.discord.connected = true;
        guard.discord.last_error = None;
        guard.discord.detail = format!("已连接 {bot_name}（监听 {} 个频道）", channels.len());
        guard.push_log(format!(
            "Discord 通道已上线: {bot_name}，监听 {} 个频道",
            channels.len()
        ));
    }

    loop {
        tokio::select! {
            _ = stop_rx.changed() => break,
            _ = tokio::time::sleep(Duration::from_millis(2500)) => {}
        }
        if *stop_rx.borrow() {
            break;
        }

        for ch in &channels {
            let url = match last_ids.get(ch) {
                Some(after) => format!(
                    "https://discord.com/api/v10/channels/{ch}/messages?after={after}&limit=10"
                ),
                None => format!("https://discord.com/api/v10/channels/{ch}/messages?limit=5"),
            };

            let resp = match http
                .get(&url)
                .header("Authorization", format!("Bot {token}"))
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    let mut guard = shared.lock().await;
                    guard.discord.last_error = Some(format!("拉取频道 {ch} 消息失败: {e}"));
                    continue;
                }
            };

            if resp.status().as_u16() == 429 {
                let retry_secs = resp
                    .json::<Value>()
                    .await
                    .ok()
                    .and_then(|v| v.get("retry_after").and_then(|r| r.as_f64()))
                    .unwrap_or(5.0)
                    .clamp(1.0, 30.0);
                tokio::time::sleep(Duration::from_secs_f64(retry_secs)).await;
                continue;
            }

            if !resp.status().is_success() {
                let status = resp.status().as_u16();
                let mut guard = shared.lock().await;
                guard.discord.last_error = Some(format!(
                    "读取 Discord 频道 {ch} 失败 (HTTP {status})，请检查 Bot 频道读取与 Message Content 权限"
                ));
                continue;
            }

            let mut msgs = match resp.json::<Vec<Value>>().await {
                Ok(v) => v,
                Err(_) => continue,
            };
            // Discord 返回顺序通常从新到旧，按 snowflake ID 升序排列确保先后次序正确
            msgs.sort_by_key(|m| {
                m.get("id")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0)
            });

            for msg in msgs {
                let Some(mid) = msg.get("id").and_then(|v| v.as_str()) else {
                    continue;
                };
                last_ids.insert(ch.clone(), mid.to_string());

                let is_bot = msg
                    .pointer("/author/bot")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let author_id = msg
                    .pointer("/author/id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let author_name = msg
                    .pointer("/author/username")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if is_bot || author_id == bot_id {
                    continue;
                }

                if !is_allowed(&[author_id, author_name], &allowed_users) {
                    let mut guard = shared.lock().await;
                    guard.push_log(format!(
                        "Discord 已拦截非白名单用户: {author_name} ({author_id})"
                    ));
                    continue;
                }

                let raw_content = msg
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let cleaned = strip_discord_mention(raw_content, &bot_id);
                if cleaned.is_empty() {
                    continue;
                }

                let session_key = format!("dc:{ch}:{author_id}");
                let reply = handle_incoming_message(
                    &llm_client,
                    &shared,
                    "Discord",
                    &session_key,
                    &cleaned,
                )
                .await;
                if !reply.is_empty() {
                    if let Err(e) =
                        discord_send_message(&http, &token, ch, Some(mid), &reply).await
                    {
                        let mut guard = shared.lock().await;
                        guard.discord.last_error = Some(e.clone());
                        guard.push_log(e);
                    }
                }
            }
        }
    }

    let mut guard = shared.lock().await;
    guard.discord.connected = false;
    guard.discord.detail = "已停止".to_string();
}

// ── 飞书 Feishu 零公网通道（开放平台应用轮询 + Webhook 兼容） ──────────────────

async fn fetch_feishu_tenant_token(
    client: &reqwest::Client,
    app_id: &str,
    app_secret: &str,
) -> Result<(String, u64), String> {
    let resp = client
        .post("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal")
        .json(&json!({
            "app_id": app_id,
            "app_secret": app_secret,
        }))
        .send()
        .await
        .map_err(|e| format!("请求飞书 tenant_access_token 失败: {e}"))?;
    let status = resp.status().as_u16();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析飞书认证响应失败: {e}"))?;
    let code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    if code != 0 {
        let msg = body
            .get("msg")
            .and_then(|v| v.as_str())
            .unwrap_or("飞书鉴权错误");
        return Err(format!("飞书认证失败 (HTTP {status}, code={code}): {msg}"));
    }
    let token = body
        .get("tenant_access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "飞书响应中缺少 tenant_access_token".to_string())?
        .to_string();
    let expire = body.get("expire").and_then(|v| v.as_u64()).unwrap_or(7200);
    Ok((token, expire))
}

async fn feishu_reply_message(
    client: &reqwest::Client,
    tenant_token: &str,
    message_id: &str,
    text: &str,
) -> Result<(), String> {
    let url = format!("https://open.feishu.cn/open-apis/im/v1/messages/{message_id}/reply");
    for chunk in split_message_chunks(text, FEISHU_MAX_CHARS) {
        let content_json = json!({ "text": chunk }).to_string();
        let resp = client
            .post(&url)
            .bearer_auth(tenant_token)
            .json(&json!({
                "msg_type": "text",
                "content": content_json,
            }))
            .send()
            .await
            .map_err(|e| format!("飞书回复消息网络错误: {e}"))?;
        let body: Value = resp.json().await.unwrap_or(Value::Null);
        let code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = body
                .get("msg")
                .and_then(|v| v.as_str())
                .unwrap_or("未知错误");
            return Err(format!("飞书回复失败 (code={code}): {msg}"));
        }
    }
    Ok(())
}

async fn run_feishu_loop(
    shared: Arc<Mutex<BridgeShared>>,
    mut stop_rx: watch::Receiver<bool>,
) {
    let (app_id, app_secret, chat_ids, allowed_users, webhook_url) = {
        let guard = shared.lock().await;
        (
            guard.config.feishu_app_id.trim().to_string(),
            guard.config.feishu_app_secret.trim().to_string(),
            guard
                .config
                .feishu_chat_ids
                .iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>(),
            guard.config.feishu_allowed_users.clone(),
            guard.config.feishu_webhook_url.trim().to_string(),
        )
    };

    if (app_id.is_empty() || app_secret.is_empty() || chat_ids.is_empty()) && webhook_url.is_empty()
    {
        let mut guard = shared.lock().await;
        guard.feishu.connected = false;
        guard.feishu.last_error = Some(
            "飞书通道需填写 App ID、App Secret 与监听群 Chat ID（或配置自定义机器人 Webhook）"
                .to_string(),
        );
        guard.feishu.detail = "配置缺失".to_string();
        return;
    }

    // 仅配置了自定义机器人 Webhook 的轻量模式
    if app_id.is_empty() || app_secret.is_empty() || chat_ids.is_empty() {
        let mut guard = shared.lock().await;
        guard.feishu.connected = true;
        guard.feishu.last_error = None;
        guard.feishu.detail = "Webhook 推送就绪（双向对话需补全 App 凭证与群 ID）".to_string();
        guard.push_log("飞书通道已进入 Webhook 推送模式");
        drop(guard);
        let _ = stop_rx.changed().await;
        let mut guard = shared.lock().await;
        guard.feishu.connected = false;
        guard.feishu.detail = "已停止".to_string();
        return;
    }

    let http = match build_http_client(30) {
        Ok(c) => c,
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.feishu.last_error = Some(e);
            return;
        }
    };
    let llm_client = match build_http_client(180) {
        Ok(c) => c,
        Err(e) => {
            let mut guard = shared.lock().await;
            guard.feishu.last_error = Some(e);
            return;
        }
    };

    let (mut tenant_token, expire_secs) =
        match fetch_feishu_tenant_token(&http, &app_id, &app_secret).await {
            Ok(pair) => pair,
            Err(e) => {
                let mut guard = shared.lock().await;
                guard.feishu.connected = false;
                guard.feishu.last_error = Some(e);
                guard.feishu.detail = "鉴权失败".to_string();
                return;
            }
        };
    let mut token_deadline = Instant::now() + Duration::from_secs(expire_secs.saturating_sub(300));

    // 为每个监听群记录启动基线时间戳，跳过历史消息
    let mut baseline_ms: HashMap<String, i64> = HashMap::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    for chat_id in &chat_ids {
        let url = format!(
            "https://open.feishu.cn/open-apis/im/v1/messages?container_id_type=chat&container_id={}&sort_type=ByCreateTimeDesc&page_size=5",
            urlencoding::encode(chat_id)
        );
        if let Ok(resp) = http.get(&url).bearer_auth(&tenant_token).send().await {
            if let Ok(body) = resp.json::<Value>().await {
                if let Some(items) = body.pointer("/data/items").and_then(|v| v.as_array()) {
                    let mut latest = 0i64;
                    for item in items {
                        if let Some(mid) = item.get("message_id").and_then(|v| v.as_str()) {
                            seen_ids.insert(mid.to_string());
                        }
                        if let Some(ts) = item
                            .get("create_time")
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.parse::<i64>().ok())
                        {
                            latest = latest.max(ts);
                        }
                    }
                    baseline_ms.insert(chat_id.clone(), latest);
                }
            }
        }
    }

    {
        let mut guard = shared.lock().await;
        guard.feishu.connected = true;
        guard.feishu.last_error = None;
        guard.feishu.detail = format!("已连接飞书应用（监听 {} 个群）", chat_ids.len());
        guard.push_log(format!(
            "飞书通道已上线，监听 {} 个群聊会话",
            chat_ids.len()
        ));
    }

    loop {
        tokio::select! {
            _ = stop_rx.changed() => break,
            _ = tokio::time::sleep(Duration::from_secs(3)) => {}
        }
        if *stop_rx.borrow() {
            break;
        }

        // 自动续签 tenant_access_token
        if Instant::now() >= token_deadline {
            match fetch_feishu_tenant_token(&http, &app_id, &app_secret).await {
                Ok((new_token, next_expire)) => {
                    tenant_token = new_token;
                    token_deadline =
                        Instant::now() + Duration::from_secs(next_expire.saturating_sub(300));
                }
                Err(e) => {
                    let mut guard = shared.lock().await;
                    guard.feishu.last_error = Some(e);
                    continue;
                }
            }
        }

        for chat_id in &chat_ids {
            let url = format!(
                "https://open.feishu.cn/open-apis/im/v1/messages?container_id_type=chat&container_id={}&sort_type=ByCreateTimeDesc&page_size=10",
                urlencoding::encode(chat_id)
            );
            let resp = match http.get(&url).bearer_auth(&tenant_token).send().await {
                Ok(r) => r,
                Err(e) => {
                    let mut guard = shared.lock().await;
                    guard.feishu.last_error = Some(format!("拉取飞书群 {chat_id} 消息失败: {e}"));
                    continue;
                }
            };
            let body: Value = match resp.json().await {
                Ok(v) => v,
                Err(_) => continue,
            };
            if body.get("code").and_then(|v| v.as_i64()).unwrap_or(-1) != 0 {
                let err_msg = body
                    .get("msg")
                    .and_then(|v| v.as_str())
                    .unwrap_or("获取消息列表失败");
                let mut guard = shared.lock().await;
                guard.feishu.last_error = Some(format!("飞书群 {chat_id}: {err_msg}"));
                continue;
            }
            let Some(items) = body.pointer("/data/items").and_then(|v| v.as_array()) else {
                continue;
            };

            let mut ordered: Vec<&Value> = items.iter().collect();
            ordered.sort_by_key(|item| {
                item.get("create_time")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<i64>().ok())
                    .unwrap_or(0)
            });

            let base = *baseline_ms.get(chat_id).unwrap_or(&0);
            for item in ordered {
                let Some(mid) = item.get("message_id").and_then(|v| v.as_str()) else {
                    continue;
                };
                if seen_ids.contains(mid) {
                    continue;
                }
                let create_ms = item
                    .get("create_time")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<i64>().ok())
                    .unwrap_or(0);
                if create_ms <= base {
                    seen_ids.insert(mid.to_string());
                    continue;
                }
                seen_ids.insert(mid.to_string());
                baseline_ms.insert(chat_id.clone(), create_ms.max(base));

                // 防止 seen_ids 无限增长
                if seen_ids.len() > 2000 {
                    seen_ids.clear();
                    seen_ids.insert(mid.to_string());
                }

                let sender_type = item
                    .pointer("/sender/sender_type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if sender_type != "user" {
                    continue;
                }
                let msg_type = item.get("msg_type").and_then(|v| v.as_str()).unwrap_or("");
                if msg_type != "text" {
                    continue;
                }
                let sender_id = item
                    .pointer("/sender/id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if !is_allowed(&[sender_id, chat_id.as_str()], &allowed_users) {
                    let mut guard = shared.lock().await;
                    guard.push_log(format!("飞书已拦截非白名单发送者: {sender_id}"));
                    continue;
                }
                let raw_content = item
                    .pointer("/body/content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let Some(text) = extract_feishu_text_content(raw_content) else {
                    continue;
                };

                let session_key = format!("fs:{chat_id}:{sender_id}");
                let reply = handle_incoming_message(
                    &llm_client,
                    &shared,
                    "飞书",
                    &session_key,
                    &text,
                )
                .await;
                if !reply.is_empty() {
                    if let Err(e) =
                        feishu_reply_message(&http, &tenant_token, mid, &reply).await
                    {
                        let mut guard = shared.lock().await;
                        guard.feishu.last_error = Some(e.clone());
                        guard.push_log(e);
                    }
                }
            }
        }
    }

    let mut guard = shared.lock().await;
    guard.feishu.connected = false;
    guard.feishu.detail = "已停止".to_string();
}

// ── Tauri 对外命令 ────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn im_bridge_start(config: ImBridgeConfig) -> Result<ImBridgeStatus, String> {
    if !config.telegram_enabled && !config.discord_enabled && !config.feishu_enabled {
        return Err("请至少启用一个 IM 通道（Telegram、Discord 或飞书）".to_string());
    }
    if config.model.trim().is_empty() {
        return Err("请先指定用于回复的本地模型 ID".to_string());
    }

    // 若已有旧实例在运行，先优雅停机
    {
        let mut rt_guard = RUNTIME.lock().await;
        if let Some(old) = rt_guard.take() {
            let _ = old.stop_tx.send(true);
            for handle in old.tasks {
                handle.abort();
            }
        }
    }

    let (stop_tx, stop_rx) = watch::channel(false);
    let shared = Arc::new(Mutex::new(BridgeShared::new(config.clone())));
    {
        let mut guard = shared.lock().await;
        let active_model = guard.active_model.clone();
        guard.push_log(format!(
            "IM 桥接服务已启动（后端 {}，模型 {}）",
            normalize_openai_chat_url(&config.backend_base_url),
            active_model
        ));
    }

    let mut tasks = Vec::new();
    if config.telegram_enabled {
        let s = Arc::clone(&shared);
        let rx = stop_rx.clone();
        tasks.push(tauri::async_runtime::spawn(async move {
            run_telegram_loop(s, rx).await;
        }));
    }
    if config.discord_enabled {
        let s = Arc::clone(&shared);
        let rx = stop_rx.clone();
        tasks.push(tauri::async_runtime::spawn(async move {
            run_discord_loop(s, rx).await;
        }));
    }
    if config.feishu_enabled {
        let s = Arc::clone(&shared);
        let rx = stop_rx.clone();
        tasks.push(tauri::async_runtime::spawn(async move {
            run_feishu_loop(s, rx).await;
        }));
    }

    let status = {
        let guard = shared.lock().await;
        guard.snapshot(true)
    };

    let mut rt_guard = RUNTIME.lock().await;
    *rt_guard = Some(BridgeRuntime {
        stop_tx,
        shared,
        tasks,
    });
    tracing::info!("IM bridge started");
    Ok(status)
}

#[tauri::command]
pub async fn im_bridge_stop() -> Result<ImBridgeStatus, String> {
    let old = {
        let mut rt_guard = RUNTIME.lock().await;
        rt_guard.take()
    };
    if let Some(rt) = old {
        let _ = rt.stop_tx.send(true);
        for handle in rt.tasks {
            handle.abort();
        }
        let mut guard = rt.shared.lock().await;
        guard.telegram.connected = false;
        guard.discord.connected = false;
        guard.feishu.connected = false;
        guard.push_log("IM 桥接服务已停止");
        tracing::info!("IM bridge stopped");
        return Ok(guard.snapshot(false));
    }
    Ok(ImBridgeStatus::default())
}

#[tauri::command]
pub async fn im_bridge_status() -> Result<ImBridgeStatus, String> {
    let shared_opt = {
        let rt_guard = RUNTIME.lock().await;
        rt_guard.as_ref().map(|rt| Arc::clone(&rt.shared))
    };
    if let Some(shared) = shared_opt {
        let guard = shared.lock().await;
        Ok(guard.snapshot(true))
    } else {
        Ok(ImBridgeStatus::default())
    }
}

#[tauri::command]
pub async fn im_bridge_test_connection(
    platform: String,
    config: ImBridgeConfig,
) -> Result<ImBridgeTestResult, String> {
    let client = build_http_client(15)?;
    let key = platform.trim().to_ascii_lowercase();

    match key.as_str() {
        "telegram" => {
            let token = config.telegram_token.trim();
            if token.is_empty() {
                return Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: "请先输入 Telegram Bot Token".to_string(),
                });
            }
            let url = format!("https://api.telegram.org/bot{token}/getMe");
            match client.get(&url).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let body: Value = resp.json().await.unwrap_or(Value::Null);
                    let uname = body
                        .pointer("/result/username")
                        .and_then(|v| v.as_str())
                        .unwrap_or("bot");
                    Ok(ImBridgeTestResult {
                        ok: true,
                        platform: key,
                        message: format!("Telegram 连接成功，机器人 @{uname}"),
                    })
                }
                Ok(resp) => Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: format!("Telegram 鉴权失败 (HTTP {})", resp.status().as_u16()),
                }),
                Err(e) => Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: format!("无法连接 Telegram API: {e}"),
                }),
            }
        }
        "discord" => {
            let token = config.discord_token.trim();
            if token.is_empty() {
                return Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: "请先输入 Discord Bot Token".to_string(),
                });
            }
            match client
                .get("https://discord.com/api/v10/users/@me")
                .header("Authorization", format!("Bot {token}"))
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    let body: Value = resp.json().await.unwrap_or(Value::Null);
                    let uname = body
                        .get("username")
                        .and_then(|v| v.as_str())
                        .unwrap_or("DiscordBot");
                    Ok(ImBridgeTestResult {
                        ok: true,
                        platform: key,
                        message: format!("Discord 连接成功，机器人 {uname}"),
                    })
                }
                Ok(resp) => Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: format!("Discord 鉴权失败 (HTTP {})", resp.status().as_u16()),
                }),
                Err(e) => Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: format!("无法连接 Discord API: {e}"),
                }),
            }
        }
        "feishu" => {
            let app_id = config.feishu_app_id.trim();
            let app_secret = config.feishu_app_secret.trim();
            let webhook = config.feishu_webhook_url.trim();
            if !app_id.is_empty() && !app_secret.is_empty() {
                match fetch_feishu_tenant_token(&client, app_id, app_secret).await {
                    Ok((_tok, expire)) => {
                        return Ok(ImBridgeTestResult {
                            ok: true,
                            platform: key,
                            message: format!(
                                "飞书应用凭证校验通过（Token 有效期 {expire} 秒）"
                            ),
                        });
                    }
                    Err(e) => {
                        return Ok(ImBridgeTestResult {
                            ok: false,
                            platform: key,
                            message: e,
                        });
                    }
                }
            }
            if !webhook.is_empty() {
                let resp = client
                    .post(webhook)
                    .json(&json!({
                        "msg_type": "text",
                        "content": { "text": "EasternModel IM 远程桥接测试消息：飞书 Webhook 连通正常。" }
                    }))
                    .send()
                    .await;
                return match resp {
                    Ok(r) if r.status().is_success() => Ok(ImBridgeTestResult {
                        ok: true,
                        platform: key,
                        message: "已向飞书自定义机器人 Webhook 发送测试消息".to_string(),
                    }),
                    Ok(r) => Ok(ImBridgeTestResult {
                        ok: false,
                        platform: key,
                        message: format!("飞书 Webhook 返回异常 (HTTP {})", r.status().as_u16()),
                    }),
                    Err(e) => Ok(ImBridgeTestResult {
                        ok: false,
                        platform: key,
                        message: format!("飞书 Webhook 请求失败: {e}"),
                    }),
                };
            }
            Ok(ImBridgeTestResult {
                ok: false,
                platform: key,
                message: "请先填写飞书 App ID + App Secret 或自定义机器人 Webhook URL".to_string(),
            })
        }
        "backend" => {
            let url = normalize_openai_models_url(&config.backend_base_url);
            let mut req = client.get(&url);
            if !config.backend_api_key.trim().is_empty() {
                req = req.bearer_auth(config.backend_api_key.trim());
            }
            match req.send().await {
                Ok(r) if r.status().is_success() => Ok(ImBridgeTestResult {
                    ok: true,
                    platform: key,
                    message: format!("本地推理网关可达 ({url})"),
                }),
                Ok(r) => Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: format!("本地推理网关返回 HTTP {}", r.status().as_u16()),
                }),
                Err(e) => Ok(ImBridgeTestResult {
                    ok: false,
                    platform: key,
                    message: format!("本地推理网关不可达: {e}"),
                }),
            }
        }
        other => Err(format!("不支持的测试平台: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_chat_url_variants() {
        assert_eq!(
            normalize_openai_chat_url("http://127.0.0.1:18731"),
            "http://127.0.0.1:18731/v1/chat/completions"
        );
        assert_eq!(
            normalize_openai_chat_url("http://127.0.0.1:18731/v1/"),
            "http://127.0.0.1:18731/v1/chat/completions"
        );
        assert_eq!(
            normalize_openai_chat_url("http://127.0.0.1:11434/v1/chat/completions"),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            normalize_openai_models_url("http://127.0.0.1:18731/v1/chat/completions"),
            "http://127.0.0.1:18731/v1/models"
        );
    }

    #[test]
    fn allow_list_checks() {
        assert!(is_allowed(&["12345"], &[]));
        assert!(is_allowed(&["12345"], &["".to_string(), "  ".to_string()]));
        assert!(is_allowed(
            &["999", "alice"],
            &["alice".to_string(), "bob".to_string()]
        ));
        assert!(!is_allowed(
            &["999", "charlie"],
            &["alice".to_string(), "bob".to_string()]
        ));
    }

    #[test]
    fn parse_commands_and_model_switch() {
        assert_eq!(parse_bridge_command("/help"), BridgeCommand::Help);
        assert_eq!(parse_bridge_command("/status"), BridgeCommand::Status);
        assert_eq!(parse_bridge_command("/clear"), BridgeCommand::Clear);
        assert_eq!(parse_bridge_command("/model"), BridgeCommand::ShowModel);
        assert_eq!(
            parse_bridge_command("/model qwen2.5:14b"),
            BridgeCommand::SetModel("qwen2.5:14b".to_string())
        );
        assert_eq!(
            parse_bridge_command("总结一下今天的工作"),
            BridgeCommand::Prompt("总结一下今天的工作".to_string())
        );
    }

    #[test]
    fn split_message_chunks_unicode_safe() {
        let text = "中文测试段落一，用于验证按字符边界切分不会崩溃。\n".repeat(12);
        let chunks = split_message_chunks(&text, 80);
        assert!(chunks.len() > 2);
        for chunk in &chunks {
            assert!(chunk.chars().count() <= 80);
        }
        let rejoined = chunks.join("\n");
        assert!(rejoined.contains("中文测试段落一"));
    }

    #[test]
    fn extract_feishu_and_discord_text() {
        let raw = r#"{"text":"@_user_1 帮我分析这段代码"}"#;
        assert_eq!(
            extract_feishu_text_content(raw).as_deref(),
            Some("帮我分析这段代码")
        );
        assert_eq!(
            strip_discord_mention("<@!123456> 你好世界", "123456"),
            "你好世界"
        );
        assert_eq!(
            strip_discord_mention("<@123456> /status", "123456"),
            "/status"
        );
    }
}
