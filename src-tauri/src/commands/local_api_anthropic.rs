//! Anthropic Messages API (`/v1/messages` & `/v1/messages/count_tokens`) 协议转换层。
//!
//! 让 Claude Code、Cline、Roo Code、Anthropic SDK 等客户端通过 EasternModel 统一的
//! 本地 API 网关直接驱动内置 `llama.cpp` 引擎、Ollama、LM Studio 与 Magnitude 模型。
//!
//! 所有核心转换函数与流式 SSE 状态机均为纯函数/纯状态机，不依赖网络，便于单元测试覆盖。

use std::collections::BTreeMap;
use serde_json::{json, Value};

/// 将 Anthropic `/v1/messages` 请求体转换为 OpenAI `/v1/chat/completions` 请求体。
pub fn anthropic_to_openai_request(req: &Value, upstream_model: &str) -> Result<Value, String> {
    let raw_messages = req
        .get("messages")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Missing required parameter: 'messages' (array).".to_string())?;
    if raw_messages.is_empty() {
        return Err("Parameter 'messages' must not be empty.".to_string());
    }

    let mut out_messages: Vec<Value> = Vec::new();

    // 1. system 提示词（字符串或内容块数组）
    if let Some(sys) = req.get("system") {
        let sys_text = extract_text_content(sys);
        if !sys_text.is_empty() {
            out_messages.push(json!({
                "role": "system",
                "content": sys_text,
            }));
        }
    }

    // 2. 逐条转换 messages
    for msg in raw_messages {
        let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("user");
        let content = msg.get("content").unwrap_or(&Value::Null);

        match role {
            "assistant" => {
                convert_assistant_message(content, &mut out_messages);
            }
            "user" => {
                convert_user_message(content, &mut out_messages);
            }
            other => {
                let text = extract_text_content(content);
                out_messages.push(json!({
                    "role": other,
                    "content": text,
                }));
            }
        }
    }

    let mut body = serde_json::Map::new();
    body.insert("model".into(), Value::String(upstream_model.to_string()));
    body.insert("messages".into(), Value::Array(out_messages));

    if let Some(max_tokens) = req.get("max_tokens").and_then(|v| v.as_u64()) {
        body.insert("max_tokens".into(), json!(max_tokens));
    }
    if let Some(temp) = req.get("temperature").and_then(|v| v.as_f64()) {
        body.insert("temperature".into(), json!(temp));
    }
    if let Some(top_p) = req.get("top_p").and_then(|v| v.as_f64()) {
        body.insert("top_p".into(), json!(top_p));
    }
    if let Some(top_k) = req.get("top_k").and_then(|v| v.as_u64()) {
        body.insert("top_k".into(), json!(top_k));
    }
    if let Some(stops) = req.get("stop_sequences").and_then(|v| v.as_array()) {
        if !stops.is_empty() {
            body.insert("stop".into(), Value::Array(stops.clone()));
        }
    }
    if let Some(stream) = req.get("stream").and_then(|v| v.as_bool()) {
        body.insert("stream".into(), Value::Bool(stream));
    }

    // 3. 工具定义（Anthropic input_schema -> OpenAI function parameters）
    if let Some(tools) = req.get("tools").and_then(|v| v.as_array()) {
        let mapped: Vec<Value> = tools
            .iter()
            .filter_map(|t| {
                let name = t.get("name").and_then(|v| v.as_str())?;
                let desc = t.get("description").and_then(|v| v.as_str()).unwrap_or("");
                let params = t
                    .get("input_schema")
                    .cloned()
                    .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
                Some(json!({
                    "type": "function",
                    "function": {
                        "name": name,
                        "description": desc,
                        "parameters": params,
                    }
                }))
            })
            .collect();
        if !mapped.is_empty() {
            body.insert("tools".into(), Value::Array(mapped));
        }
    }

    // 4. tool_choice 映射
    if let Some(tc) = req.get("tool_choice") {
        if let Some(mapped_tc) = convert_tool_choice(tc) {
            body.insert("tool_choice".into(), mapped_tc);
        }
    }

    Ok(Value::Object(body))
}

fn convert_tool_choice(tc: &Value) -> Option<Value> {
    let kind = tc.get("type").and_then(|v| v.as_str())?;
    match kind {
        "auto" => Some(Value::String("auto".into())),
        "any" => Some(Value::String("required".into())),
        "none" => Some(Value::String("none".into())),
        "tool" => {
            let name = tc.get("name").and_then(|v| v.as_str())?;
            Some(json!({
                "type": "function",
                "function": { "name": name }
            }))
        }
        _ => None,
    }
}

fn extract_text_content(val: &Value) -> String {
    match val {
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .filter_map(|item| match item {
                Value::String(s) => Some(s.clone()),
                Value::Object(map) => {
                    let kind = map.get("type").and_then(|v| v.as_str()).unwrap_or("text");
                    if kind == "text" {
                        map.get("text").and_then(|v| v.as_str()).map(str::to_string)
                    } else {
                        None
                    }
                }
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn convert_user_message(content: &Value, out: &mut Vec<Value>) {
    match content {
        Value::String(s) => {
            out.push(json!({ "role": "user", "content": s }));
        }
        Value::Array(blocks) => {
            let mut tool_results: Vec<Value> = Vec::new();
            let mut parts: Vec<Value> = Vec::new();
            let mut has_image = false;

            for block in blocks {
                let kind = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                match kind {
                    "tool_result" => {
                        let tool_use_id = block
                            .get("tool_use_id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let res_text = match block.get("content") {
                            Some(Value::String(s)) => s.clone(),
                            Some(Value::Array(arr)) => extract_text_content(&Value::Array(arr.clone())),
                            Some(other) => other.to_string(),
                            None => String::new(),
                        };
                        tool_results.push(json!({
                            "role": "tool",
                            "tool_call_id": tool_use_id,
                            "content": res_text,
                        }));
                    }
                    "text" => {
                        if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                            parts.push(json!({ "type": "text", "text": t }));
                        }
                    }
                    "image" => {
                        if let Some(src) = block.get("source") {
                            let src_type = src.get("type").and_then(|v| v.as_str()).unwrap_or("");
                            if src_type == "base64" {
                                let mime = src
                                    .get("media_type")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("image/png");
                                if let Some(data) = src.get("data").and_then(|v| v.as_str()) {
                                    has_image = true;
                                    parts.push(json!({
                                        "type": "image_url",
                                        "image_url": { "url": format!("data:{};base64,{}", mime, data) }
                                    }));
                                }
                            } else if src_type == "url" {
                                if let Some(url) = src.get("url").and_then(|v| v.as_str()) {
                                    has_image = true;
                                    parts.push(json!({
                                        "type": "image_url",
                                        "image_url": { "url": url }
                                    }));
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }

            // OpenAI 要求 tool 角色紧接在包含 tool_calls 的 assistant 消息之后
            out.extend(tool_results);

            if !parts.is_empty() {
                if has_image {
                    out.push(json!({ "role": "user", "content": parts }));
                } else {
                    let joined = parts
                        .iter()
                        .filter_map(|p| p.get("text").and_then(|v| v.as_str()))
                        .collect::<Vec<_>>()
                        .join("\n");
                    out.push(json!({ "role": "user", "content": joined }));
                }
            }
        }
        _ => {
            out.push(json!({ "role": "user", "content": "" }));
        }
    }
}

fn convert_assistant_message(content: &Value, out: &mut Vec<Value>) {
    match content {
        Value::String(s) => {
            out.push(json!({ "role": "assistant", "content": s }));
        }
        Value::Array(blocks) => {
            let mut texts: Vec<String> = Vec::new();
            let mut thinkings: Vec<String> = Vec::new();
            let mut tool_calls: Vec<Value> = Vec::new();

            for block in blocks {
                let kind = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                match kind {
                    "text" => {
                        if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                            texts.push(t.to_string());
                        }
                    }
                    "thinking" => {
                        if let Some(t) = block.get("thinking").and_then(|v| v.as_str()) {
                            thinkings.push(t.to_string());
                        }
                    }
                    "tool_use" => {
                        let id = block
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("toolu_{}", uuid::Uuid::new_v4().simple()));
                        let name = block
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let input = block.get("input").cloned().unwrap_or_else(|| json!({}));
                        let args_str = serde_json::to_string(&input).unwrap_or_else(|_| "{}".into());
                        tool_calls.push(json!({
                            "id": id,
                            "type": "function",
                            "function": {
                                "name": name,
                                "arguments": args_str,
                            }
                        }));
                    }
                    _ => {}
                }
            }

            let mut msg = serde_json::Map::new();
            msg.insert("role".into(), Value::String("assistant".into()));
            if texts.is_empty() && !tool_calls.is_empty() {
                msg.insert("content".into(), Value::Null);
            } else {
                msg.insert("content".into(), Value::String(texts.join("\n")));
            }
            if !thinkings.is_empty() {
                msg.insert("reasoning_content".into(), Value::String(thinkings.join("\n")));
            }
            if !tool_calls.is_empty() {
                msg.insert("tool_calls".into(), Value::Array(tool_calls));
            }
            out.push(Value::Object(msg));
        }
        _ => {
            out.push(json!({ "role": "assistant", "content": "" }));
        }
    }
}

/// 将 OpenAI `finish_reason` 映射为 Anthropic `stop_reason`。
pub fn map_finish_reason(reason: Option<&str>) -> &'static str {
    match reason {
        Some("length") => "max_tokens",
        Some("tool_calls") | Some("function_call") => "tool_use",
        Some("stop") | Some("end_turn") => "end_turn",
        _ => "end_turn",
    }
}

/// 将非流式 OpenAI `/v1/chat/completions` 响应体转换为 Anthropic `/v1/messages` 响应体。
pub fn openai_to_anthropic_response(resp: &Value, qualified_model: &str) -> Value {
    let raw_id = resp
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let msg_id = if raw_id.starts_with("msg_") {
        raw_id.to_string()
    } else if !raw_id.is_empty() {
        format!("msg_{}", raw_id)
    } else {
        format!("msg_{}", uuid::Uuid::new_v4().simple())
    };

    let choice = resp.get("choices").and_then(|v| v.as_array()).and_then(|a| a.first());
    let message = choice.and_then(|c| c.get("message"));
    let finish_reason = choice.and_then(|c| c.get("finish_reason")).and_then(|v| v.as_str());

    let mut content_blocks: Vec<Value> = Vec::new();

    if let Some(m) = message {
        // 推理过程块（DeepSeek / Qwen3 / llama.cpp reasoning_content）
        let reasoning = m
            .get("reasoning_content")
            .or_else(|| m.get("reasoning"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !reasoning.is_empty() {
            content_blocks.push(json!({
                "type": "thinking",
                "thinking": reasoning,
            }));
        }

        // 正文文本块
        if let Some(text) = m.get("content").and_then(|v| v.as_str()) {
            if !text.is_empty() {
                content_blocks.push(json!({
                    "type": "text",
                    "text": text,
                }));
            }
        }

        // 工具调用块
        if let Some(tcs) = m.get("tool_calls").and_then(|v| v.as_array()) {
            for tc in tcs {
                let id = tc
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("toolu_{}", uuid::Uuid::new_v4().simple()));
                let func = tc.get("function");
                let name = func
                    .and_then(|f| f.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let args_val = match func.and_then(|f| f.get("arguments")) {
                    Some(Value::String(s)) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| json!({})),
                    Some(Value::Object(obj)) => Value::Object(obj.clone()),
                    _ => json!({}),
                };
                content_blocks.push(json!({
                    "type": "tool_use",
                    "id": id,
                    "name": name,
                    "input": args_val,
                }));
            }
        }
    }

    if content_blocks.is_empty() {
        content_blocks.push(json!({ "type": "text", "text": "" }));
    }

    let has_tool_use = content_blocks
        .iter()
        .any(|b| b.get("type").and_then(|v| v.as_str()) == Some("tool_use"));
    let stop_reason = if has_tool_use {
        "tool_use"
    } else {
        map_finish_reason(finish_reason)
    };

    let input_tokens = resp
        .get("usage")
        .and_then(|u| u.get("prompt_tokens"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let output_tokens = resp
        .get("usage")
        .and_then(|u| u.get("completion_tokens"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    json!({
        "id": msg_id,
        "type": "message",
        "role": "assistant",
        "model": qualified_model,
        "content": content_blocks,
        "stop_reason": stop_reason,
        "stop_sequence": Value::Null,
        "usage": {
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
        }
    })
}

/// 构造 Anthropic 协议规范错误 JSON。
pub fn anthropic_error_json(err_type: &str, message: &str) -> Value {
    json!({
        "type": "error",
        "error": {
            "type": err_type,
            "message": message,
        }
    })
}

/// 估算 Anthropic `/v1/messages/count_tokens` 输入 token 数（兼容中英文与工具 Schema）。
pub fn estimate_anthropic_input_tokens(req: &Value) -> u64 {
    let mut chars: usize = 0;
    if let Some(sys) = req.get("system") {
        chars += sys.to_string().chars().count();
    }
    if let Some(msgs) = req.get("messages") {
        chars += msgs.to_string().chars().count();
    }
    if let Some(tools) = req.get("tools") {
        chars += tools.to_string().chars().count();
    }
    ((chars as f64) / 3.5).ceil().max(1.0) as u64
}

fn sse_event(event: &str, data: &Value) -> Vec<u8> {
    format!("event: {}\ndata: {}\n\n", event, data).into_bytes()
}

/// 将 OpenAI 流式 SSE 逐块实时转换为 Anthropic Messages 流式 SSE 的状态机。
pub struct AnthropicSseTranslator {
    msg_id: String,
    model: String,
    rest: Vec<u8>,
    started: bool,
    finished: bool,
    next_index: usize,
    thinking_block: Option<usize>,
    text_block: Option<usize>,
    /// OpenAI tool_calls index -> Anthropic content_block index
    tool_blocks: BTreeMap<usize, usize>,
    open_blocks: Vec<usize>,
    stop_reason: &'static str,
    pub usage: Option<(u64, u64)>,
}

impl AnthropicSseTranslator {
    pub fn new(qualified_model: &str) -> Self {
        Self {
            msg_id: format!("msg_{}", uuid::Uuid::new_v4().simple()),
            model: qualified_model.to_string(),
            rest: Vec::new(),
            started: false,
            finished: false,
            next_index: 0,
            thinking_block: None,
            text_block: None,
            tool_blocks: BTreeMap::new(),
            open_blocks: Vec::new(),
            stop_reason: "end_turn",
            usage: None,
        }
    }

    fn ensure_started(&mut self, out: &mut Vec<u8>) {
        if self.started {
            return;
        }
        self.started = true;
        let input_tokens = self.usage.map(|(p, _)| p).unwrap_or(0);
        out.extend_from_slice(&sse_event(
            "message_start",
            &json!({
                "type": "message_start",
                "message": {
                    "id": self.msg_id,
                    "type": "message",
                    "role": "assistant",
                    "model": self.model,
                    "content": [],
                    "stop_reason": Value::Null,
                    "stop_sequence": Value::Null,
                    "usage": {
                        "input_tokens": input_tokens,
                        "output_tokens": 0,
                    }
                }
            }),
        ));
    }

    fn close_block(&mut self, idx: usize, out: &mut Vec<u8>) {
        if let Some(pos) = self.open_blocks.iter().position(|&x| x == idx) {
            self.open_blocks.remove(pos);
            out.extend_from_slice(&sse_event(
                "content_block_stop",
                &json!({
                    "type": "content_block_stop",
                    "index": idx,
                }),
            ));
        }
    }

    fn close_thinking(&mut self, out: &mut Vec<u8>) {
        if let Some(idx) = self.thinking_block.take() {
            self.close_block(idx, out);
        }
    }

    fn close_text(&mut self, out: &mut Vec<u8>) {
        if let Some(idx) = self.text_block.take() {
            self.close_block(idx, out);
        }
    }

    fn emit_finish(&mut self, out: &mut Vec<u8>) {
        if self.finished {
            return;
        }
        self.finished = true;
        self.ensure_started(out);
        let remaining: Vec<usize> = self.open_blocks.drain(..).collect();
        for idx in remaining {
            out.extend_from_slice(&sse_event(
                "content_block_stop",
                &json!({
                    "type": "content_block_stop",
                    "index": idx,
                }),
            ));
        }
        self.thinking_block = None;
        self.text_block = None;

        let output_tokens = self.usage.map(|(_, c)| c).unwrap_or(0);
        out.extend_from_slice(&sse_event(
            "message_delta",
            &json!({
                "type": "message_delta",
                "delta": {
                    "stop_reason": self.stop_reason,
                    "stop_sequence": Value::Null,
                },
                "usage": {
                    "output_tokens": output_tokens,
                }
            }),
        ));
        out.extend_from_slice(&sse_event(
            "message_stop",
            &json!({ "type": "message_stop" }),
        ));
    }

    /// 推入一段上游 OpenAI SSE 原始字节，产出可立即下发的 Anthropic SSE 字节。
    pub fn push(&mut self, chunk: &[u8]) -> Vec<u8> {
        self.rest.extend_from_slice(chunk);
        let mut out = Vec::new();
        while let Some(nl) = self.rest.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.rest.drain(..=nl).collect();
            self.process_line(&line, &mut out);
        }
        out
    }

    /// 流结束时刷出剩余缓冲与收尾事件。
    pub fn finish(&mut self) -> Vec<u8> {
        let mut out = Vec::new();
        if !self.rest.is_empty() {
            let tail = std::mem::take(&mut self.rest);
            self.process_line(&tail, &mut out);
        }
        self.emit_finish(&mut out);
        out
    }

    fn process_line(&mut self, line: &[u8], out: &mut Vec<u8>) {
        let Ok(text) = std::str::from_utf8(line) else {
            return;
        };
        let trimmed = text.trim();
        let Some(payload) = trimmed.strip_prefix("data:") else {
            return;
        };
        let payload = payload.trim();
        if payload.is_empty() {
            return;
        }
        if payload == "[DONE]" {
            self.emit_finish(out);
            return;
        }
        let Ok(json) = serde_json::from_str::<Value>(payload) else {
            return;
        };

        // 读取 usage（流末尾块可能携带）
        if let Some(u) = json.get("usage") {
            let p = u.get("prompt_tokens").and_then(|v| v.as_u64());
            let c = u.get("completion_tokens").and_then(|v| v.as_u64());
            if p.is_some() || c.is_some() {
                let prev = self.usage.unwrap_or((0, 0));
                self.usage = Some((p.unwrap_or(prev.0), c.unwrap_or(prev.1)));
            }
        }

        let Some(choice) = json
            .get("choices")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
        else {
            return;
        };

        if let Some(reason) = choice.get("finish_reason").and_then(|v| v.as_str()) {
            self.stop_reason = map_finish_reason(Some(reason));
        }

        let Some(delta) = choice.get("delta") else {
            return;
        };

        // 1. 思考增量
        let reasoning = delta
            .get("reasoning_content")
            .or_else(|| delta.get("reasoning"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !reasoning.is_empty() {
            self.ensure_started(out);
            let idx = match self.thinking_block {
                Some(i) => i,
                None => {
                    let i = self.next_index;
                    self.next_index += 1;
                    self.thinking_block = Some(i);
                    self.open_blocks.push(i);
                    out.extend_from_slice(&sse_event(
                        "content_block_start",
                        &json!({
                            "type": "content_block_start",
                            "index": i,
                            "content_block": { "type": "thinking", "thinking": "" }
                        }),
                    ));
                    i
                }
            };
            out.extend_from_slice(&sse_event(
                "content_block_delta",
                &json!({
                    "type": "content_block_delta",
                    "index": idx,
                    "delta": { "type": "thinking_delta", "thinking": reasoning }
                }),
            ));
        }

        // 2. 文本增量
        if let Some(content) = delta.get("content").and_then(|v| v.as_str()) {
            if !content.is_empty() {
                self.ensure_started(out);
                self.close_thinking(out);
                let idx = match self.text_block {
                    Some(i) => i,
                    None => {
                        let i = self.next_index;
                        self.next_index += 1;
                        self.text_block = Some(i);
                        self.open_blocks.push(i);
                        out.extend_from_slice(&sse_event(
                            "content_block_start",
                            &json!({
                                "type": "content_block_start",
                                "index": i,
                                "content_block": { "type": "text", "text": "" }
                            }),
                        ));
                        i
                    }
                };
                out.extend_from_slice(&sse_event(
                    "content_block_delta",
                    &json!({
                        "type": "content_block_delta",
                        "index": idx,
                        "delta": { "type": "text_delta", "text": content }
                    }),
                ));
            }
        }

        // 3. 工具调用增量
        if let Some(tcs) = delta.get("tool_calls").and_then(|v| v.as_array()) {
            for tc in tcs {
                self.ensure_started(out);
                self.close_thinking(out);
                self.close_text(out);
                self.stop_reason = "tool_use";

                let oai_idx = tc.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                let block_idx = if let Some(&existing) = self.tool_blocks.get(&oai_idx) {
                    existing
                } else {
                    let i = self.next_index;
                    self.next_index += 1;
                    self.tool_blocks.insert(oai_idx, i);
                    self.open_blocks.push(i);
                    let id = tc
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("toolu_{}", uuid::Uuid::new_v4().simple()));
                    let name = tc
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    out.extend_from_slice(&sse_event(
                        "content_block_start",
                        &json!({
                            "type": "content_block_start",
                            "index": i,
                            "content_block": {
                                "type": "tool_use",
                                "id": id,
                                "name": name,
                                "input": {}
                            }
                        }),
                    ));
                    i
                };

                if let Some(arg_delta) = tc
                    .get("function")
                    .and_then(|f| f.get("arguments"))
                    .and_then(|v| v.as_str())
                {
                    if !arg_delta.is_empty() {
                        out.extend_from_slice(&sse_event(
                            "content_block_delta",
                            &json!({
                                "type": "content_block_delta",
                                "index": block_idx,
                                "delta": {
                                    "type": "input_json_delta",
                                    "partial_json": arg_delta
                                }
                            }),
                        ));
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_anthropic_request_with_system_tools_and_tool_result() {
        let req = json!({
            "model": "lu/qwen3-coder",
            "max_tokens": 1024,
            "system": [{ "type": "text", "text": "You are a coding assistant." }],
            "tools": [{
                "name": "read_file",
                "description": "Read a file",
                "input_schema": {
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }
            }],
            "tool_choice": { "type": "auto" },
            "messages": [
                { "role": "user", "content": "Read main.rs" },
                {
                    "role": "assistant",
                    "content": [
                        { "type": "text", "text": "Reading file..." },
                        { "type": "tool_use", "id": "toolu_1", "name": "read_file", "input": { "path": "main.rs" } }
                    ]
                },
                {
                    "role": "user",
                    "content": [
                        { "type": "tool_result", "tool_use_id": "toolu_1", "content": "fn main() {}" }
                    ]
                }
            ]
        });

        let oai = anthropic_to_openai_request(&req, "qwen3-coder").expect("converts");
        assert_eq!(oai["model"], "qwen3-coder");
        assert_eq!(oai["max_tokens"], 1024);
        assert_eq!(oai["tool_choice"], "auto");
        assert_eq!(oai["tools"][0]["function"]["name"], "read_file");
        let msgs = oai["messages"].as_array().unwrap();
        assert_eq!(msgs[0]["role"], "system");
        assert_eq!(msgs[1]["role"], "user");
        assert_eq!(msgs[2]["role"], "assistant");
        assert_eq!(msgs[2]["tool_calls"][0]["id"], "toolu_1");
        assert_eq!(msgs[3]["role"], "tool");
        assert_eq!(msgs[3]["tool_call_id"], "toolu_1");
    }

    #[test]
    fn converts_non_streaming_openai_response_with_tool_call_and_reasoning() {
        let resp = json!({
            "id": "chatcmpl-123",
            "choices": [{
                "finish_reason": "tool_calls",
                "message": {
                    "role": "assistant",
                    "reasoning_content": "Let me inspect the file.",
                    "content": "Checking now.",
                    "tool_calls": [{
                        "id": "call_abc",
                        "type": "function",
                        "function": { "name": "read_file", "arguments": "{\"path\":\"Cargo.toml\"}" }
                    }]
                }
            }],
            "usage": { "prompt_tokens": 42, "completion_tokens": 18 }
        });

        let out = openai_to_anthropic_response(&resp, "lu/qwen3-coder");
        assert_eq!(out["type"], "message");
        assert_eq!(out["model"], "lu/qwen3-coder");
        assert_eq!(out["stop_reason"], "tool_use");
        assert_eq!(out["usage"]["input_tokens"], 42);
        assert_eq!(out["usage"]["output_tokens"], 18);
        let blocks = out["content"].as_array().unwrap();
        assert_eq!(blocks.len(), 3);
        assert_eq!(blocks[0]["type"], "thinking");
        assert_eq!(blocks[1]["type"], "text");
        assert_eq!(blocks[2]["type"], "tool_use");
        assert_eq!(blocks[2]["input"]["path"], "Cargo.toml");
    }

    #[test]
    fn streams_openai_sse_to_valid_anthropic_events() {
        let mut tr = AnthropicSseTranslator::new("magnitude/qwen3-coder");
        let c1 = b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hmm\"}}]}\n\n";
        let c2 = b"data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n";
        let c3 = b"data: {\"choices\":[{\"delta\":{\"content\":\"lo\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}\n\n";
        let c4 = b"data: [DONE]\n\n";

        let mut all = Vec::new();
        all.extend_from_slice(&tr.push(c1));
        all.extend_from_slice(&tr.push(c2));
        all.extend_from_slice(&tr.push(c3));
        all.extend_from_slice(&tr.push(c4));
        all.extend_from_slice(&tr.finish());

        let s = String::from_utf8(all).unwrap();
        assert!(s.contains("event: message_start"));
        assert!(s.contains("thinking_delta"));
        assert!(s.contains("text_delta"));
        assert!(s.contains("\"text\":\"Hel\""));
        assert!(s.contains("\"text\":\"lo\""));
        assert!(s.contains("event: message_delta"));
        assert!(s.contains("event: message_stop"));
        assert_eq!(tr.usage, Some((10, 5)));
    }

    #[test]
    fn estimates_tokens_non_zero() {
        let req = json!({
            "model": "lu/demo",
            "messages": [{ "role": "user", "content": "Hello world" }]
        });
        assert!(estimate_anthropic_input_tokens(&req) >= 1);
    }
}
