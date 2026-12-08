/**
 * WebDAV 端到端加密云同步前端辅助逻辑（快照序列化、合并与密钥库存取）。
 */
import type { Conversation } from '../types/chat'
import type { MCPServerConfig } from '../api/mcp/types'
import { secretParkGet, secretParkSet } from '../api/backend'

export const WEBDAV_PASSWORD_ACCOUNT = 'webdav-password'
export const WEBDAV_PASSPHRASE_ACCOUNT = 'webdav-passphrase'

export interface WebDavPreset {
  id: string
  name: string
  url: string
  remotePath: string
  hint: string
}

export const WEBDAV_PRESETS: readonly WebDavPreset[] = [
  {
    id: 'jianguoyun',
    name: '坚果云',
    url: 'https://dav.jianguoyun.com/dav/',
    remotePath: 'EasternModel',
    hint: '需在坚果云网页端「安全选项」中生成第三方应用专用密码。',
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud / 自建 NAS',
    url: 'https://your-server.example/remote.php/dav/files/username/',
    remotePath: 'EasternModel',
    hint: '填写 Nextcloud、群晖 NAS 或 Alist 的 WebDAV 地址。',
  },
]

export interface WebDavSyncSnapshot {
  format: 'easternmodel-sync-snapshot-v1'
  exportedAt: string
  conversations: Conversation[]
  mcpServers: MCPServerConfig[]
}

/** 构造要上传至 WebDAV 的同步快照 JSON 字符串。 */
export function buildWebDavSnapshot(
  conversations: Conversation[],
  mcpServers: MCPServerConfig[],
): string {
  const payload: WebDavSyncSnapshot = {
    format: 'easternmodel-sync-snapshot-v1',
    exportedAt: new Date().toISOString(),
    conversations,
    mcpServers,
  }
  return JSON.stringify(payload)
}

/** 解析从 WebDAV 解密拉取的同步快照，兼容旧版纯对话导出 JSON。 */
export function parseWebDavSnapshot(raw: string): {
  conversations: Conversation[]
  mcpServers: MCPServerConfig[]
} {
  const parsed = JSON.parse(raw) as Partial<WebDavSyncSnapshot> & { conversations?: Conversation[] }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('同步快照格式无效。')
  }
  const conversations = Array.isArray(parsed.conversations) ? parsed.conversations : []
  const mcpServers = Array.isArray(parsed.mcpServers) ? parsed.mcpServers : []
  return { conversations, mcpServers }
}

/** 从系统密钥库读取已保存的 WebDAV 密码和加密口令。 */
export async function loadWebDavSecrets(): Promise<{ password: string; passphrase: string }> {
  const [password, passphrase] = await Promise.all([
    secretParkGet(WEBDAV_PASSWORD_ACCOUNT).catch(() => null),
    secretParkGet(WEBDAV_PASSPHRASE_ACCOUNT).catch(() => null),
  ])
  return {
    password: password ?? '',
    passphrase: passphrase ?? '',
  }
}

/** 将 WebDAV 密码和端到端加密口令安全写入系统密钥库（不落盘 localStorage）。 */
export async function saveWebDavSecrets(password: string, passphrase: string): Promise<void> {
  if (password) {
    await secretParkSet(WEBDAV_PASSWORD_ACCOUNT, password)
  }
  if (passphrase) {
    await secretParkSet(WEBDAV_PASSPHRASE_ACCOUNT, passphrase)
  }
}
