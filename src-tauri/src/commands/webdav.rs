//! WebDAV 端到端加密云同步（支持坚果云、Nextcloud、群晖 NAS、Alist 等任意标准 WebDAV 服务）。
//!
//! 隐私与安全设计：
//! - 所有上传的对话与配置快照均在本地用 `PBKDF2-HMAC-SHA256`（100,000 次迭代 + 16 字节随机盐）
//!   派生 256 位密钥，并以 `AES-256-GCM`（12 字节随机 Nonce）加密后才发出；
//! - 服务端只保存密文信封 `easternmodel-sync.enc.json`，无法读取任何明文内容；
//! - 全部依赖仓库既有的 `ring`、`reqwest`、`base64`、`serde_json`，不引入额外 crate。

use std::num::NonZeroU32;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use reqwest::Method;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::pbkdf2;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};

const ENVELOPE_FORMAT: &str = "easternmodel-webdav-v1";
const PBKDF2_ITERATIONS: u32 = 100_000;
const SYNC_FILENAME: &str = "easternmodel-sync.enc.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct EncryptedEnvelope {
    format: String,
    alg: String,
    kdf: String,
    iter: u32,
    salt: String,
    nonce: String,
    ciphertext: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavTestResult {
    pub ok: bool,
    pub status: u16,
    pub target_url: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavPushResult {
    pub ok: bool,
    pub target_url: String,
    pub bytes: usize,
}

/// 拼接 WebDAV 目录 URL 与目标文件 URL，防止多余斜杠或路径穿越。
pub fn resolve_webdav_urls(base_url: &str, remote_dir: &str) -> Result<(String, String), String> {
    let base = base_url.trim().trim_end_matches('/');
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err("WebDAV 服务器地址必须以 http:// 或 https:// 开头。".into());
    }
    let clean_segments: Vec<&str> = remote_dir
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .collect();
    let dir_url = if clean_segments.is_empty() {
        base.to_string()
    } else {
        format!("{}/{}", base, clean_segments.join("/"))
    };
    let file_url = format!("{}/{}", dir_url, SYNC_FILENAME);
    Ok((dir_url, file_url))
}

/// 使用 AES-256-GCM + PBKDF2-HMAC-SHA256 加密同步载荷为版本化 JSON 信封。
pub fn encrypt_sync_payload(plaintext: &[u8], passphrase: &str) -> Result<Vec<u8>, String> {
    if passphrase.trim().len() < 4 {
        return Err("端到端同步加密口令至少需要 4 个字符。".into());
    }
    let rng = SystemRandom::new();
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    rng.fill(&mut salt).map_err(|_| "生成加密盐失败。".to_string())?;
    rng.fill(&mut nonce_bytes).map_err(|_| "生成随机数失败。".to_string())?;

    let mut key_bytes = [0u8; 32];
    let iter = NonZeroU32::new(PBKDF2_ITERATIONS).ok_or_else(|| "无效迭代次数".to_string())?;
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        iter,
        &salt,
        passphrase.as_bytes(),
        &mut key_bytes,
    );

    let unbound = UnboundKey::new(&AES_256_GCM, &key_bytes).map_err(|_| "初始化加密密钥失败。".to_string())?;
    let key = LessSafeKey::new(unbound);
    let nonce = Nonce::assume_unique_for_key(nonce_bytes);

    let mut in_out = plaintext.to_vec();
    key.seal_in_place_append_tag(nonce, Aad::from(ENVELOPE_FORMAT.as_bytes()), &mut in_out)
        .map_err(|_| "加密备份数据失败。".to_string())?;

    let envelope = EncryptedEnvelope {
        format: ENVELOPE_FORMAT.into(),
        alg: "AES-256-GCM".into(),
        kdf: "PBKDF2-HMAC-SHA256".into(),
        iter: PBKDF2_ITERATIONS,
        salt: B64.encode(salt),
        nonce: B64.encode(nonce_bytes),
        ciphertext: B64.encode(in_out),
    };
    serde_json::to_vec_pretty(&envelope).map_err(|e| format!("序列化加密信封失败: {}", e))
}

/// 解密 WebDAV 下载的加密信封，口令错误或数据被篡改时会立即拒绝。
pub fn decrypt_sync_payload(envelope_bytes: &[u8], passphrase: &str) -> Result<Vec<u8>, String> {
    let envelope: EncryptedEnvelope = serde_json::from_slice(envelope_bytes)
        .map_err(|_| "云端文件不是有效的 EasternModel 加密同步格式。".to_string())?;
    if envelope.format != ENVELOPE_FORMAT {
        return Err(format!("不支持的同步信封版本: {}", envelope.format));
    }
    let salt = B64
        .decode(&envelope.salt)
        .map_err(|_| "加密信封盐值损坏。".to_string())?;
    let nonce_raw = B64
        .decode(&envelope.nonce)
        .map_err(|_| "加密信封 Nonce 损坏。".to_string())?;
    let nonce_arr: [u8; 12] = nonce_raw
        .try_into()
        .map_err(|_| "加密信封 Nonce 长度异常。".to_string())?;
    let mut ciphertext = B64
        .decode(&envelope.ciphertext)
        .map_err(|_| "加密信封密文损坏。".to_string())?;

    let iter = NonZeroU32::new(envelope.iter.max(10_000))
        .ok_or_else(|| "无效 KDF 迭代次数。".to_string())?;
    let mut key_bytes = [0u8; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        iter,
        &salt,
        passphrase.as_bytes(),
        &mut key_bytes,
    );

    let unbound = UnboundKey::new(&AES_256_GCM, &key_bytes).map_err(|_| "初始化解密密钥失败。".to_string())?;
    let key = LessSafeKey::new(unbound);
    let nonce = Nonce::assume_unique_for_key(nonce_arr);

    let plaintext = key
        .open_in_place(nonce, Aad::from(ENVELOPE_FORMAT.as_bytes()), &mut ciphertext)
        .map_err(|_| "解密失败：同步加密口令不正确或云端文件已损坏。".to_string())?;
    Ok(plaintext.to_vec())
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {}", e))
}

fn apply_basic_auth(
    req: reqwest::RequestBuilder,
    username: &str,
    password: &str,
) -> reqwest::RequestBuilder {
    if username.trim().is_empty() && password.is_empty() {
        req
    } else {
        req.basic_auth(username.trim(), Some(password))
    }
}

/// 测试 WebDAV 服务器连通性与目录鉴权。
#[tauri::command]
pub async fn webdav_test(
    url: String,
    username: String,
    password: String,
    remote_path: String,
) -> Result<WebDavTestResult, String> {
    let (dir_url, _) = resolve_webdav_urls(&url, &remote_path)?;
    let client = build_client()?;
    let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;

    let resp = apply_basic_auth(
        client
            .request(propfind, &dir_url)
            .header("Depth", "0"),
        &username,
        &password,
    )
    .send()
    .await
    .map_err(|e| format!("无法连接 WebDAV 服务器: {}", e))?;

    let status = resp.status().as_u16();
    // 200/207 = 目录已存在且鉴权通过；404 = 鉴权通过但目录尚未创建（推送时自动 MKCOL）
    if status == 200 || status == 207 {
        Ok(WebDavTestResult {
            ok: true,
            status,
            target_url: dir_url,
            message: "连接成功，目录可读写。".into(),
        })
    } else if status == 404 {
        Ok(WebDavTestResult {
            ok: true,
            status,
            target_url: dir_url,
            message: "连接与鉴权通过，首次上传时将自动创建同步目录。".into(),
        })
    } else if status == 401 || status == 403 {
        Err(format!("WebDAV 鉴权失败（HTTP {}），请检查账号与应用专用密码。", status))
    } else {
        Err(format!("WebDAV 返回 HTTP {}，请确认服务器地址是否支持 WebDAV。", status))
    }
}

/// 将同步 JSON 载荷本地 AES-256-GCM 加密后上传至 WebDAV。
#[tauri::command]
pub async fn webdav_push(
    url: String,
    username: String,
    password: String,
    remote_path: String,
    passphrase: String,
    payload_json: String,
) -> Result<WebDavPushResult, String> {
    let (dir_url, file_url) = resolve_webdav_urls(&url, &remote_path)?;
    let encrypted = encrypt_sync_payload(payload_json.as_bytes(), &passphrase)?;
    let client = build_client()?;

    // 尝试自动创建目录（已存在时 WebDAV 通常返回 405 Method Not Allowed，可安全忽略）
    if dir_url != url.trim().trim_end_matches('/') {
        if let Ok(mkcol) = Method::from_bytes(b"MKCOL") {
            let _ = apply_basic_auth(client.request(mkcol, &dir_url), &username, &password)
                .send()
                .await;
        }
    }

    let bytes = encrypted.len();
    let resp = apply_basic_auth(
        client
            .put(&file_url)
            .header("Content-Type", "application/json; charset=utf-8")
            .body(encrypted),
        &username,
        &password,
    )
    .send()
    .await
    .map_err(|e| format!("上传 WebDAV 失败: {}", e))?;

    let status = resp.status();
    if status.is_success() {
        Ok(WebDavPushResult {
            ok: true,
            target_url: file_url,
            bytes,
        })
    } else {
        Err(format!("WebDAV 上传被拒绝（HTTP {}），请检查目录权限。", status.as_u16()))
    }
}

/// 从 WebDAV 拉取加密备份并在本地解密返回明文 JSON。
#[tauri::command]
pub async fn webdav_pull(
    url: String,
    username: String,
    password: String,
    remote_path: String,
    passphrase: String,
) -> Result<String, String> {
    let (_, file_url) = resolve_webdav_urls(&url, &remote_path)?;
    let client = build_client()?;

    let resp = apply_basic_auth(client.get(&file_url), &username, &password)
        .send()
        .await
        .map_err(|e| format!("从 WebDAV 拉取失败: {}", e))?;

    let status = resp.status();
    if status.as_u16() == 404 {
        return Err("云端尚未找到同步文件（easternmodel-sync.enc.json），请先在一台设备上点击「立即加密上传」。".into());
    }
    if !status.is_success() {
        return Err(format!("WebDAV 下载失败（HTTP {}）。", status.as_u16()));
    }

    let raw = resp.bytes().await.map_err(|e| format!("读取响应失败: {}", e))?;
    let plain = decrypt_sync_payload(&raw, &passphrase)?;
    String::from_utf8(plain).map_err(|_| "解密后的数据不是有效 UTF-8 文本。".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_encrypted_sync_payload_and_rejects_wrong_passphrase() {
        let sample = br#"{"version":1,"conversations":[{"id":"c1","title":"Hello"}]}"#;
        let enc = encrypt_sync_payload(sample, "my-secret-pass").expect("encrypts");
        let text = String::from_utf8(enc.clone()).unwrap();
        assert!(text.contains(ENVELOPE_FORMAT));
        assert!(!text.contains("Hello"), "plaintext must never leak into envelope");

        let dec = decrypt_sync_payload(&enc, "my-secret-pass").expect("decrypts");
        assert_eq!(dec, sample);

        let bad = decrypt_sync_payload(&enc, "wrong-pass");
        assert!(bad.is_err());
    }

    #[test]
    fn resolves_webdav_urls_safely() {
        let (dir, file) = resolve_webdav_urls("https://dav.jianguoyun.com/dav/", "/EasternModel/../Backup/")
            .expect("valid");
        assert_eq!(dir, "https://dav.jianguoyun.com/dav/EasternModel/Backup");
        assert_eq!(file, "https://dav.jianguoyun.com/dav/EasternModel/Backup/easternmodel-sync.enc.json");
        assert!(resolve_webdav_urls("ftp://example.com", "a").is_err());
    }
}
