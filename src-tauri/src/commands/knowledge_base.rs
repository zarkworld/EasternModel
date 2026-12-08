//! 跨对话持久知识库（Knowledge Base 2.0）桌面后端辅助命令：
//! 1. `kb_scan_folder`：安全递归扫描本地文件夹内的文本/Markdown/数据/代码文件用于增量同步；
//! 2. `kb_rerank`：通过 Rust `reqwest` 调用任意本地或云端 Rerank API（绕开 WebView CSP 限制），
//!    兼容 SiliconFlow / Jina / Cohere / vLLM / TEI / Xinference 常见返回结构。

use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use walkdir::WalkDir;

const DEFAULT_MAX_FILES: usize = 120;
const MAX_SCAN_DEPTH: usize = 4;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;

const IGNORED_DIRS: [&str; 12] = [
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
];

const TEXT_EXTENSIONS: [&str; 30] = [
    "md", "markdown", "txt", "rst", "adoc", "org", "csv", "tsv", "json", "jsonl", "yaml", "yml",
    "toml", "xml", "html", "htm", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java",
    "c", "cpp", "h", "sql",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KbScannedFile {
    pub relative_path: String,
    pub name: String,
    pub size: u64,
    pub mtime_ms: u64,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KbRerankScore {
    pub index: usize,
    pub score: f64,
}

/// 判断目录名是否应当在知识库文件夹扫描时跳过。
pub fn should_skip_dir_name(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    IGNORED_DIRS.iter().any(|d| *d == low)
}

/// 判断文件扩展名是否为支持直接读取的纯文本/代码/文档格式。
pub fn is_supported_kb_text_ext(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let low = ext.to_ascii_lowercase();
    TEXT_EXTENSIONS.iter().any(|e| *e == low)
}

/// 兼容解析 SiliconFlow / Cohere / Jina (`{ results: [{ index, relevance_score }] }`)
/// 以及 TEI (`[{ index, score }]`) 常见 Rerank 响应结构。
pub fn parse_rerank_response(val: &Value) -> Vec<KbRerankScore> {
    let items: Option<&Vec<Value>> = val
        .get("results")
        .and_then(Value::as_array)
        .or_else(|| val.get("data").and_then(Value::as_array))
        .or_else(|| val.as_array());

    let Some(arr) = items else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(index) = item.get("index").and_then(Value::as_u64).map(|n| n as usize) else {
            continue;
        };
        let score = item
            .get("relevance_score")
            .or_else(|| item.get("score"))
            .and_then(Value::as_f64);
        if let Some(s) = score {
            if s.is_finite() {
                out.push(KbRerankScore { index, score: s });
            }
        }
    }
    out.sort_by(|a, b| b.score.total_cmp(&a.score));
    out
}

/// 递归扫描用户指定的本地知识库目录，返回可直接切片索引的文本文件内容。
#[tauri::command]
pub async fn kb_scan_folder(
    folder_path: String,
    max_files: Option<usize>,
) -> Result<Vec<KbScannedFile>, String> {
    let root = folder_path.trim().to_string();
    if root.is_empty() {
        return Err("文件夹路径不能为空。".into());
    }
    let limit = max_files.unwrap_or(DEFAULT_MAX_FILES).clamp(1, 500);

    tokio::task::spawn_blocking(move || {
        let base = Path::new(&root);
        if !base.exists() || !base.is_dir() {
            return Err(format!("找不到可读文件夹：{}", root));
        }

        let mut results = Vec::new();
        let walker = WalkDir::new(base)
            .max_depth(MAX_SCAN_DEPTH)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                if e.file_type().is_dir() {
                    let name = e.file_name().to_string_lossy();
                    return !should_skip_dir_name(&name);
                }
                true
            });

        for entry in walker.flatten() {
            if results.len() >= limit {
                break;
            }
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if !is_supported_kb_text_ext(path) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let size = meta.len();
            if size == 0 || size > MAX_FILE_BYTES {
                continue;
            }
            let Ok(raw_bytes) = std::fs::read(path) else {
                continue;
            };
            // 跳过包含 NUL 字节的疑似二进制文件
            if raw_bytes.iter().take(1024).any(|b| *b == 0) {
                continue;
            }
            let content = String::from_utf8_lossy(&raw_bytes).to_string();
            if content.trim().is_empty() {
                continue;
            }
            let rel = path
                .strip_prefix(base)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| rel.clone());
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);

            results.push(KbScannedFile {
                relative_path: rel,
                name,
                size,
                mtime_ms,
                content,
            });
        }

        Ok(results)
    })
    .await
    .map_err(|e| format!("扫描文件夹任务异常: {}", e))?
}

/// 调用本地或云端 Reranker HTTP 接口对候选片段精排。
#[tauri::command]
pub async fn kb_rerank(
    endpoint: String,
    api_key: String,
    model: String,
    query: String,
    documents: Vec<String>,
    top_n: usize,
) -> Result<Vec<KbRerankScore>, String> {
    let url = endpoint.trim().to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Rerank 接口地址必须以 http:// 或 https:// 开头。".into());
    }
    if documents.is_empty() {
        return Ok(Vec::new());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("初始化 Rerank 客户端失败: {}", e))?;

    let mut payload = json!({
        "query": query,
        "documents": documents,
        "top_n": top_n.clamp(1, documents.len()),
        "return_documents": false,
    });
    if !model.trim().is_empty() {
        payload["model"] = json!(model.trim());
    }

    let mut req = client.post(&url).json(&payload);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("请求 Rerank 服务失败: {}", e))?;
    let status = resp.status();
    let val: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 Rerank 返回内容失败 (HTTP {}): {}", status.as_u16(), e))?;

    if !status.is_success() {
        let msg = val
            .get("message")
            .or_else(|| val.get("error").and_then(|e| e.get("message")))
            .and_then(Value::as_str)
            .unwrap_or("未知错误");
        return Err(format!("Rerank 服务返回 HTTP {}: {}", status.as_u16(), msg));
    }

    let parsed = parse_rerank_response(&val);
    if parsed.is_empty() {
        return Err("Rerank 响应中未找到有效相关性分数。".into());
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_supported_text_extensions_and_skips_build_dirs() {
        assert!(is_supported_kb_text_ext(Path::new("notes/arch.md")));
        assert!(is_supported_kb_text_ext(Path::new("src/main.rs")));
        assert!(!is_supported_kb_text_ext(Path::new("image.png")));
        assert!(!is_supported_kb_text_ext(Path::new("model.gguf")));
        assert!(should_skip_dir_name("node_modules"));
        assert!(should_skip_dir_name(".GIT"));
        assert!(!should_skip_dir_name("docs"));
    }

    #[test]
    fn parses_siliconflow_and_tei_rerank_responses() {
        let sf = json!({
            "results": [
                { "index": 1, "relevance_score": 0.42 },
                { "index": 0, "relevance_score": 0.91 }
            ]
        });
        let r1 = parse_rerank_response(&sf);
        assert_eq!(r1.len(), 2);
        assert_eq!(r1[0].index, 0);
        assert!((r1[0].score - 0.91).abs() < 1e-6);

        let tei = json!([
            { "index": 2, "score": 0.88 },
            { "index": 0, "score": 0.15 }
        ]);
        let r2 = parse_rerank_response(&tei);
        assert_eq!(r2[0].index, 2);
        assert_eq!(r2[1].index, 0);
    }
}
