//! OpenAI Responses API (`POST /v1/responses`) 协议转换器。
//!
//! 职责：
//! 1. 将 OpenAI Responses API 请求（含 `instructions`、`input` 文本/消息/图片/函数结果、
//!    `tools`、`max_output_tokens`、`reasoning`、`stream`）无损映射为 OpenAI Chat Completions 请求；
//! 2. 将非流式 Chat Completions 响应转换为标准 `object: "response"` 结构；
//! 3. 通过 `ResponsesSseTranslator` 状态机将上游 SSE 流实时翻译为 Responses API 事件流
//!    （`response.created`、`response.output_text.delta`、`response.function_call_arguments.delta`、
//!    `response.completed` 等）。

use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 将 Responses API 请求体转换为上游 OpenAI Chat Completions 请求体。
pub fn responses_to_openai_request(req: &Value, upstream_model: &str) -> Result<Value, String> {
    let mut messages: Vec<Value> = Vec::new();

    if let Some(instr) = req.get("instructions").and_then(Value::as_str) {
        if !instr.trim().is_empty() {
            messages.push(json!({ "role": "system", "content": instr }));
        }
    }

    let Some(input) = req.get("input") else {
        return Err("Missing required parameter: 'input'.".into());
    };

    match input {
        Value::String(s) => {
            messages.push(json!({ "role": "user", "content": s }));
        }
        Value::Array(items) => {
            for item in items {
                convert_input_item(item, &mut messages);
            }
        }
        Value::Object(_) => {
            convert_input_item(input, &mut messages);
        }
        _ => {
            return Err("Parameter 'input' must be a string or an array of input items.".into());
        }
    }

    if messages.is_empty() {
        return Err("Parameter 'input' resolved to an empty message list.".into());
    }

    let mut out = Map::new();
    out.insert("model".into(), Value::String(upstream_model.to_string()));
    out.insert("messages".into(), Value::Array(messages));

    if let Some(max_out) = req
        .get("max_output_tokens")
        .or_else(|| req.get("max_tokens"))
        .and_then(Value::as_u64)
    {
        out.insert("max_tokens".into(), json!(max_out));
    }
    if let Some(temp) = req.get("temperature").and_then(Value::as_f64) {
        out.insert("temperature".into(), json!(temp));
    }
    if let Some(top_p) = req.get("top_p").and_then(Value::as_f64) {
        out.insert("top_p".into(), json!(top_p));
    }
    if let Some(effort) = req
        .get("reasoning")
        .and_then(|r| r.get("effort"))
        .and_then(Value::as_str)
    {
        out.insert("reasoning_effort".into(), json!(effort));
    }

    let stream = req.get("stream").and_then(Value::as_bool).unwrap_or(false);
    out.insert("stream".into(), Value::Bool(stream));
    if stream {
        out.insert("stream_options".into(), json!({ "include_usage": true }));
    }

    if let Some(tools) = req.get("tools").and_then(Value::as_array) {
        let converted: Vec<Value> = tools
            .iter()
            .filter_map(convert_response_tool)
            .collect();
        if !converted.is_empty() {
            out.insert("tools".into(), Value::Array(converted));
        }
    }

    if let Some(tc) = req.get("tool_choice") {
        if let Some(s) = tc.as_str() {
            out.insert("tool_choice".into(), Value::String(s.to_string()));
        } else if let Some(name) = tc.get("name").and_then(Value::as_str) {
            out.insert(
                "tool_choice".into(),
                json!({ "type": "function", "function": { "name": name } }),
            );
        }
    }

    Ok(Value::Object(out))
}

fn convert_input_item(item: &Value, out: &mut Vec<Value>) {
    if let Some(s) = item.as_str() {
        out.push(json!({ "role": "user", "content": s }));
        return;
    }

    let item_type = item.get("type").and_then(Value::as_str).unwrap_or("message");
    match item_type {
        "function_call_output" => {
            let call_id = item
                .get("call_id")
                .or_else(|| item.get("id"))
                .and_then(Value::as_str)
                .unwrap_or("call_0");
            let output_str = match item.get("output") {
                Some(Value::String(s)) => s.clone(),
                Some(other) => other.to_string(),
                None => String::new(),
            };
            out.push(json!({
                "role": "tool",
                "tool_call_id": call_id,
                "content": output_str,
            }));
        }
        "function_call" => {
            let call_id = item
                .get("call_id")
                .or_else(|| item.get("id"))
                .and_then(Value::as_str)
                .unwrap_or("call_0");
            let name = item.get("name").and_then(Value::as_str).unwrap_or("tool");
            let args = match item.get("arguments") {
                Some(Value::String(s)) => s.clone(),
                Some(other) => other.to_string(),
                None => "{}".into(),
            };
            out.push(json!({
                "role": "assistant",
                "content": Value::Null,
                "tool_calls": [{
                    "id": call_id,
                    "type": "function",
                    "function": { "name": name, "arguments": args }
                }]
            }));
        }
        _ => {
            let raw_role = item.get("role").and_then(Value::as_str).unwrap_or("user");
            let role = if raw_role == "developer" { "system" } else { raw_role };
            let content = convert_content_parts(item.get("content"));
            out.push(json!({ "role": role, "content": content }));
        }
    }
}

fn convert_content_parts(content: Option<&Value>) -> Value {
    match content {
        None => Value::String(String::new()),
        Some(Value::String(s)) => Value::String(s.clone()),
        Some(Value::Array(parts)) => {
            let mut oai_parts = Vec::new();
            let mut text_only = true;
            let mut texts = Vec::new();

            for p in parts {
                let kind = p.get("type").and_then(Value::as_str).unwrap_or("input_text");
                match kind {
                    "input_text" | "output_text" | "text" => {
                        let t = p.get("text").and_then(Value::as_str).unwrap_or("");
                        texts.push(t.to_string());
                        oai_parts.push(json!({ "type": "text", "text": t }));
                    }
                    "input_image" | "image_url" => {
                        let url = p
                            .get("image_url")
                            .and_then(|v| v.as_str().or_else(|| v.get("url").and_then(Value::as_str)));
                        if let Some(u) = url {
                            text_only = false;
                            oai_parts.push(json!({
                                "type": "image_url",
                                "image_url": { "url": u }
                            }));
                        }
                    }
                    _ => {}
                }
            }

            if text_only {
                Value::String(texts.join("\n"))
            } else {
                Value::Array(oai_parts)
            }
        }
        Some(other) => Value::String(other.to_string()),
    }
}

fn convert_response_tool(tool: &Value) -> Option<Value> {
    let kind = tool.get("type").and_then(Value::as_str).unwrap_or("function");
    if kind != "function" {
        return None;
    }
    if let Some(func) = tool.get("function").and_then(Value::as_object) {
        return Some(json!({ "type": "function", "function": func }));
    }
    let name = tool.get("name").and_then(Value::as_str)?;
    let desc = tool.get("description").and_then(Value::as_str).unwrap_or("");
    let params = tool
        .get("parameters")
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
}

/// 将非流式 OpenAI Chat Completions 响应转换为 OpenAI Responses API 对象。
pub fn openai_to_responses_object(resp: &Value, qualified_model: &str) -> Value {
    let resp_id = format!("resp_{}", uuid::Uuid::new_v4().simple());
    let msg_id = format!("msg_{}", uuid::Uuid::new_v4().simple());
    let choice = resp.get("choices").and_then(Value::as_array).and_then(|a| a.first());
    let msg = choice.and_then(|c| c.get("message"));
    let finish_reason = choice
        .and_then(|c| c.get("finish_reason"))
        .and_then(Value::as_str);

    let mut output: Vec<Value> = Vec::new();
    let mut text_collected = String::new();

    if let Some(reasoning) = msg
        .and_then(|m| m.get("reasoning_content").or_else(|| m.get("reasoning")))
        .and_then(Value::as_str)
    {
        if !reasoning.is_empty() {
            output.push(json!({
                "id": format!("rs_{}", uuid::Uuid::new_v4().simple()),
                "type": "reasoning",
                "status": "completed",
                "summary": [{ "type": "summary_text", "text": reasoning }]
            }));
        }
    }

    if let Some(text) = msg.and_then(|m| m.get("content")).and_then(Value::as_str) {
        if !text.is_empty() {
            text_collected.push_str(text);
            output.push(json!({
                "id": msg_id,
                "type": "message",
                "status": "completed",
                "role": "assistant",
                "content": [{
                    "type": "output_text",
                    "text": text,
                    "annotations": []
                }]
            }));
        }
    }

    if let Some(tool_calls) = msg.and_then(|m| m.get("tool_calls")).and_then(Value::as_array) {
        for tc in tool_calls {
            let call_id = tc
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("call_{}", uuid::Uuid::new_v4().simple()));
            let func = tc.get("function");
            let name = func.and_then(|f| f.get("name")).and_then(Value::as_str).unwrap_or("tool");
            let args = func
                .and_then(|f| f.get("arguments"))
                .and_then(Value::as_str)
                .unwrap_or("{}");
            output.push(json!({
                "id": format!("fc_{}", uuid::Uuid::new_v4().simple()),
                "type": "function_call",
                "status": "completed",
                "call_id": call_id,
                "name": name,
                "arguments": args
            }));
        }
    }

    let prompt_tokens = resp
        .get("usage")
        .and_then(|u| u.get("prompt_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let completion_tokens = resp
        .get("usage")
        .and_then(|u| u.get("completion_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);

    let status = if finish_reason == Some("length") {
        "incomplete"
    } else {
        "completed"
    };

    json!({
        "id": resp_id,
        "object": "response",
        "created_at": unix_now(),
        "status": status,
        "error": Value::Null,
        "incomplete_details": if status == "incomplete" { json!({ "reason": "max_output_tokens" }) } else { Value::Null },
        "model": qualified_model,
        "output": output,
        "output_text": text_collected,
        "usage": {
            "input_tokens": prompt_tokens,
            "output_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
        }
    })
}

fn sse_event(event: &str, data: &Value) -> Vec<u8> {
    format!("event: {}\ndata: {}\n\n", event, data).into_bytes()
}

struct StreamToolState {
    item_id: String,
    call_id: String,
    name: String,
    output_index: usize,
    args: String,
}

/// 将上游 OpenAI Chat Completions SSE 流实时翻译为 Responses API SSE 事件流的状态机。
pub struct ResponsesSseTranslator {
    resp_id: String,
    msg_id: String,
    model: String,
    created_at: u64,
    rest: Vec<u8>,
    started: bool,
    finished: bool,
    seq: u64,
    next_output_index: usize,
    text_output_index: Option<usize>,
    text_accum: String,
    tool_states: BTreeMap<usize, StreamToolState>,
    finish_reason: Option<String>,
    pub usage: Option<(u64, u64)>,
}

impl ResponsesSseTranslator {
    pub fn new(qualified_model: &str) -> Self {
        Self {
            resp_id: format!("resp_{}", uuid::Uuid::new_v4().simple()),
            msg_id: format!("msg_{}", uuid::Uuid::new_v4().simple()),
            model: qualified_model.to_string(),
            created_at: unix_now(),
            rest: Vec::new(),
            started: false,
            finished: false,
            seq: 0,
            next_output_index: 0,
            text_output_index: None,
            text_accum: String::new(),
            tool_states: BTreeMap::new(),
            finish_reason: None,
            usage: None,
        }
    }

    fn next_seq(&mut self) -> u64 {
        let cur = self.seq;
        self.seq += 1;
        cur
    }

    fn base_response_json(&self, status: &str, output: Vec<Value>) -> Value {
        let (in_tok, out_tok) = self.usage.unwrap_or((0, 0));
        json!({
            "id": self.resp_id,
            "object": "response",
            "created_at": self.created_at,
            "status": status,
            "error": Value::Null,
            "model": self.model,
            "output": output,
            "output_text": self.text_accum,
            "usage": {
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "total_tokens": in_tok + out_tok,
            }
        })
    }

    fn ensure_started(&mut self, out: &mut Vec<u8>) {
        if self.started {
            return;
        }
        self.started = true;
        let seq1 = self.next_seq();
        let created = self.base_response_json("in_progress", vec![]);
        out.extend_from_slice(&sse_event(
            "response.created",
            &json!({ "type": "response.created", "sequence_number": seq1, "response": created }),
        ));
        let seq2 = self.next_seq();
        let in_prog = self.base_response_json("in_progress", vec![]);
        out.extend_from_slice(&sse_event(
            "response.in_progress",
            &json!({ "type": "response.in_progress", "sequence_number": seq2, "response": in_prog }),
        ));
    }

    fn ensure_text_item(&mut self, out: &mut Vec<u8>) -> usize {
        if let Some(idx) = self.text_output_index {
            return idx;
        }
        let idx = self.next_output_index;
        self.next_output_index += 1;
        self.text_output_index = Some(idx);

        let seq1 = self.next_seq();
        out.extend_from_slice(&sse_event(
            "response.output_item.added",
            &json!({
                "type": "response.output_item.added",
                "sequence_number": seq1,
                "output_index": idx,
                "item": {
                    "id": self.msg_id,
                    "type": "message",
                    "status": "in_progress",
                    "role": "assistant",
                    "content": []
                }
            }),
        ));
        let seq2 = self.next_seq();
        out.extend_from_slice(&sse_event(
            "response.content_part.added",
            &json!({
                "type": "response.content_part.added",
                "sequence_number": seq2,
                "item_id": self.msg_id,
                "output_index": idx,
                "content_index": 0,
                "part": { "type": "output_text", "text": "", "annotations": [] }
            }),
        ));
        idx
    }

    pub fn push(&mut self, chunk: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        self.rest.extend_from_slice(chunk);
        while let Some(pos) = self.rest.iter().position(|&b| b == b'\n') {
            let line = self.rest.drain(..=pos).collect::<Vec<u8>>();
            self.process_line(&line, &mut out);
        }
        out
    }

    pub fn finish(&mut self) -> Vec<u8> {
        let mut out = Vec::new();
        if !self.rest.is_empty() {
            let line = std::mem::take(&mut self.rest);
            self.process_line(&line, &mut out);
        }
        self.emit_completed(&mut out);
        out
    }

    fn process_line(&mut self, line: &[u8], out: &mut Vec<u8>) {
        let Ok(s) = std::str::from_utf8(line) else {
            return;
        };
        let trimmed = s.trim();
        let Some(data) = trimmed.strip_prefix("data:") else {
            return;
        };
        let data = data.trim();
        if data.is_empty() {
            return;
        }
        if data == "[DONE]" {
            self.emit_completed(out);
            return;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return;
        };

        if let Some(u) = v.get("usage") {
            if let (Some(p), Some(c)) = (
                u.get("prompt_tokens").and_then(Value::as_u64),
                u.get("completion_tokens").and_then(Value::as_u64),
            ) {
                self.usage = Some((p, c));
            }
        }

        let Some(choice) = v.get("choices").and_then(Value::as_array).and_then(|a| a.first()) else {
            return;
        };
        if let Some(fr) = choice.get("finish_reason").and_then(Value::as_str) {
            self.finish_reason = Some(fr.to_string());
        }
        let Some(delta) = choice.get("delta") else {
            return;
        };

        self.ensure_started(out);

        if let Some(text) = delta.get("content").and_then(Value::as_str) {
            if !text.is_empty() {
                let output_index = self.ensure_text_item(out);
                self.text_accum.push_str(text);
                let seq = self.next_seq();
                out.extend_from_slice(&sse_event(
                    "response.output_text.delta",
                    &json!({
                        "type": "response.output_text.delta",
                        "sequence_number": seq,
                        "item_id": self.msg_id,
                        "output_index": output_index,
                        "content_index": 0,
                        "delta": text
                    }),
                ));
            }
        }

        if let Some(tcs) = delta.get("tool_calls").and_then(Value::as_array) {
            for tc in tcs {
                let tc_idx = tc.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                let func = tc.get("function");
                let maybe_name = func.and_then(|f| f.get("name")).and_then(Value::as_str);
                let maybe_args = func.and_then(|f| f.get("arguments")).and_then(Value::as_str);
                let maybe_call_id = tc.get("id").and_then(Value::as_str);

                if !self.tool_states.contains_key(&tc_idx) {
                    let output_index = self.next_output_index;
                    self.next_output_index += 1;
                    let item_id = format!("fc_{}", uuid::Uuid::new_v4().simple());
                    let call_id = maybe_call_id
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("call_{}", tc_idx));
                    let name = maybe_name.unwrap_or("tool").to_string();
                    let seq = self.next_seq();
                    out.extend_from_slice(&sse_event(
                        "response.output_item.added",
                        &json!({
                            "type": "response.output_item.added",
                            "sequence_number": seq,
                            "output_index": output_index,
                            "item": {
                                "id": item_id,
                                "type": "function_call",
                                "status": "in_progress",
                                "call_id": call_id,
                                "name": name,
                                "arguments": ""
                            }
                        }),
                    ));
                    self.tool_states.insert(
                        tc_idx,
                        StreamToolState {
                            item_id,
                            call_id,
                            name,
                            output_index,
                            args: String::new(),
                        },
                    );
                }

                if let Some(args_delta) = maybe_args {
                    if !args_delta.is_empty() {
                        let seq = self.next_seq();
                        if let Some(st) = self.tool_states.get_mut(&tc_idx) {
                            st.args.push_str(args_delta);
                            out.extend_from_slice(&sse_event(
                                "response.function_call_arguments.delta",
                                &json!({
                                    "type": "response.function_call_arguments.delta",
                                    "sequence_number": seq,
                                    "item_id": st.item_id,
                                    "output_index": st.output_index,
                                    "delta": args_delta
                                }),
                            ));
                        }
                    }
                }
            }
        }
    }

    fn emit_completed(&mut self, out: &mut Vec<u8>) {
        if self.finished {
            return;
        }
        self.ensure_started(out);
        self.finished = true;

        let mut final_output: Vec<(usize, Value)> = Vec::new();

        if let Some(text_idx) = self.text_output_index {
            let seq1 = self.next_seq();
            out.extend_from_slice(&sse_event(
                "response.output_text.done",
                &json!({
                    "type": "response.output_text.done",
                    "sequence_number": seq1,
                    "item_id": self.msg_id,
                    "output_index": text_idx,
                    "content_index": 0,
                    "text": self.text_accum
                }),
            ));
            let seq2 = self.next_seq();
            out.extend_from_slice(&sse_event(
                "response.content_part.done",
                &json!({
                    "type": "response.content_part.done",
                    "sequence_number": seq2,
                    "item_id": self.msg_id,
                    "output_index": text_idx,
                    "content_index": 0,
                    "part": { "type": "output_text", "text": self.text_accum, "annotations": [] }
                }),
            ));
            let msg_item = json!({
                "id": self.msg_id,
                "type": "message",
                "status": "completed",
                "role": "assistant",
                "content": [{ "type": "output_text", "text": self.text_accum, "annotations": [] }]
            });
            let seq3 = self.next_seq();
            out.extend_from_slice(&sse_event(
                "response.output_item.done",
                &json!({
                    "type": "response.output_item.done",
                    "sequence_number": seq3,
                    "output_index": text_idx,
                    "item": msg_item
                }),
            ));
            final_output.push((text_idx, msg_item));
        }

        let tool_indices: Vec<usize> = self.tool_states.keys().copied().collect();
        for idx in tool_indices {
            let (item_id, call_id, name, output_index, args) = {
                let st = &self.tool_states[&idx];
                (st.item_id.clone(), st.call_id.clone(), st.name.clone(), st.output_index, st.args.clone())
            };
            let seq1 = self.next_seq();
            out.extend_from_slice(&sse_event(
                "response.function_call_arguments.done",
                &json!({
                    "type": "response.function_call_arguments.done",
                    "sequence_number": seq1,
                    "item_id": item_id,
                    "output_index": output_index,
                    "arguments": args
                }),
            ));
            let fc_item = json!({
                "id": item_id,
                "type": "function_call",
                "status": "completed",
                "call_id": call_id,
                "name": name,
                "arguments": args
            });
            let seq2 = self.next_seq();
            out.extend_from_slice(&sse_event(
                "response.output_item.done",
                &json!({
                    "type": "response.output_item.done",
                    "sequence_number": seq2,
                    "output_index": output_index,
                    "item": fc_item
                }),
            ));
            final_output.push((output_index, fc_item));
        }

        final_output.sort_by_key(|(idx, _)| *idx);
        let items: Vec<Value> = final_output.into_iter().map(|(_, v)| v).collect();
        let status = if self.finish_reason.as_deref() == Some("length") {
            "incomplete"
        } else {
            "completed"
        };
        let completed_resp = self.base_response_json(status, items);
        let seq = self.next_seq();
        out.extend_from_slice(&sse_event(
            "response.completed",
            &json!({
                "type": "response.completed",
                "sequence_number": seq,
                "response": completed_resp
            }),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_responses_input_instructions_tools_and_function_output() {
        let req = json!({
            "model": "lu/qwen3",
            "instructions": "Be terse.",
            "max_output_tokens": 512,
            "reasoning": { "effort": "medium" },
            "tools": [{
                "type": "function",
                "name": "read_file",
                "description": "Read a file",
                "parameters": { "type": "object", "properties": { "path": { "type": "string" } } }
            }],
            "input": [
                { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "check main.rs" }] },
                { "type": "function_call", "call_id": "call_1", "name": "read_file", "arguments": "{\"path\":\"main.rs\"}" },
                { "type": "function_call_output", "call_id": "call_1", "output": "fn main() {}" }
            ]
        });

        let oai = responses_to_openai_request(&req, "qwen3").unwrap();
        assert_eq!(oai["model"], "qwen3");
        assert_eq!(oai["max_tokens"], 512);
        assert_eq!(oai["reasoning_effort"], "medium");
        let msgs = oai["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 4);
        assert_eq!(msgs[0]["role"], "system");
        assert_eq!(msgs[1]["role"], "user");
        assert_eq!(msgs[2]["role"], "assistant");
        assert_eq!(msgs[3]["role"], "tool");
        assert_eq!(msgs[3]["tool_call_id"], "call_1");
        assert_eq!(oai["tools"][0]["function"]["name"], "read_file");
    }

    #[test]
    fn converts_non_streaming_openai_response_to_responses_object() {
        let oai = json!({
            "choices": [{
                "finish_reason": "stop",
                "message": {
                    "role": "assistant",
                    "reasoning_content": "step 1",
                    "content": "Done!",
                    "tool_calls": [{
                        "id": "call_abc",
                        "type": "function",
                        "function": { "name": "ping", "arguments": "{}" }
                    }]
                }
            }],
            "usage": { "prompt_tokens": 12, "completion_tokens": 8 }
        });
        let resp = openai_to_responses_object(&oai, "lu/qwen3");
        assert_eq!(resp["object"], "response");
        assert_eq!(resp["status"], "completed");
        assert_eq!(resp["output_text"], "Done!");
        assert_eq!(resp["usage"]["total_tokens"], 20);
        let outputs = resp["output"].as_array().unwrap();
        assert_eq!(outputs.len(), 3);
        assert_eq!(outputs[0]["type"], "reasoning");
        assert_eq!(outputs[1]["type"], "message");
        assert_eq!(outputs[2]["type"], "function_call");
    }

    #[test]
    fn streams_openai_sse_into_responses_sse_events() {
        let mut tr = ResponsesSseTranslator::new("lu/qwen3");
        let mut collected = String::new();
        let c1 = b"data: {\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\n";
        let c2 = b"data: {\"choices\":[{\"delta\":{\"content\":\"world\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":5,\"completion_tokens\":2}}\n\n";
        let c3 = b"data: [DONE]\n\n";
        collected.push_str(&String::from_utf8_lossy(&tr.push(c1)));
        collected.push_str(&String::from_utf8_lossy(&tr.push(c2)));
        collected.push_str(&String::from_utf8_lossy(&tr.push(c3)));
        collected.push_str(&String::from_utf8_lossy(&tr.finish()));

        assert!(collected.contains("event: response.created"));
        assert!(collected.contains("event: response.output_text.delta"));
        assert!(collected.contains("event: response.output_text.done"));
        assert!(collected.contains("event: response.completed"));
        assert_eq!(tr.usage, Some((5, 2)));
    }
}
