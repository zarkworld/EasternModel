/**
 * IM 机器人零公网远程桥接纯逻辑与系统密钥库存取（P0-2, v3.2.0）
 *
 * 所有 Bot Token、App Secret 与 Webhook URL 均只存入 OS 系统密钥库
 * （secretParkSet / secretParkGet），绝不写入 localStorage 或配置文件。
 */

import { backendCall, isTauri, secretParkGet, secretParkSet } from '../api/backend'

export interface ImBridgeSecrets {
  telegramToken: string
  discordToken: string
  feishuAppSecret: string
  feishuWebhookUrl: string
  backendApiKey: string
}

export interface ImBridgeConfigPayload {
  backendBaseUrl: string
  backendApiKey: string
  model: string
  systemPrompt: string
  maxHistoryTurns: number
  telegramEnabled: boolean
  telegramToken: string
  telegramAllowedUsers: string[]
  discordEnabled: boolean
  discordToken: string
  discordAllowedChannels: string[]
  discordAllowedUsers: string[]
  feishuEnabled: boolean
  feishuAppId: string
  feishuAppSecret: string
  feishuChatIds: string[]
  feishuAllowedUsers: string[]
  feishuWebhookUrl: string
}

export interface ImBridgeChannelState {
  enabled: boolean
  connected: boolean
  detail: string
  lastError: string | null
}

export interface ImBridgeStatus {
  running: boolean
  activeModel: string
  handledMessages: number
  startedAt: string | null
  telegram: ImBridgeChannelState
  discord: ImBridgeChannelState
  feishu: ImBridgeChannelState
  logs: string[]
}

export interface ImBridgeTestResult {
  ok: boolean
  platform: string
  message: string
}

const SECRET_KEYS = {
  telegramToken: 'im-bridge-telegram-token',
  discordToken: 'im-bridge-discord-token',
  feishuAppSecret: 'im-bridge-feishu-app-secret',
  feishuWebhookUrl: 'im-bridge-feishu-webhook-url',
  backendApiKey: 'im-bridge-backend-api-key',
} as const

/** 将逗号、分号、中文逗号或换行分隔的白名单/频道列表拆分为去重字符串数组。 */
export function parseAllowList(raw: string | undefined | null): string[] {
  if (!raw) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[\s,;，；\n]+/)) {
    const cleaned = part.trim()
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
  }
  return out
}

/** 构造默认的本地网关根地址（优先指向 EasternModel 本地 API 网关）。 */
export function resolveDefaultBridgeBaseUrl(localApiPort?: number): string {
  const port = localApiPort && localApiPort >= 1024 && localApiPort <= 65535 ? localApiPort : 18731
  return `http://127.0.0.1:${port}/v1`
}

/** 从非敏感设置与系统密钥库组装发往 Rust 后端的桥接启动载荷。 */
export function buildImBridgePayload(params: {
  backendBaseUrl?: string
  localApiPort?: number
  model?: string
  systemPrompt?: string
  maxHistoryTurns?: number
  telegramEnabled?: boolean
  telegramAllowedUsers?: string
  discordEnabled?: boolean
  discordAllowedChannels?: string
  discordAllowedUsers?: string
  feishuEnabled?: boolean
  feishuAppId?: string
  feishuChatIds?: string
  feishuAllowedUsers?: string
  secrets: ImBridgeSecrets
}): ImBridgeConfigPayload {
  const baseUrl = (params.backendBaseUrl || '').trim() || resolveDefaultBridgeBaseUrl(params.localApiPort)
  return {
    backendBaseUrl: baseUrl,
    backendApiKey: params.secrets.backendApiKey.trim(),
    model: (params.model || '').trim(),
    systemPrompt: (params.systemPrompt || '').trim(),
    maxHistoryTurns: Math.min(30, Math.max(1, params.maxHistoryTurns ?? 8)),
    telegramEnabled: Boolean(params.telegramEnabled),
    telegramToken: params.secrets.telegramToken.trim(),
    telegramAllowedUsers: parseAllowList(params.telegramAllowedUsers),
    discordEnabled: Boolean(params.discordEnabled),
    discordToken: params.secrets.discordToken.trim(),
    discordAllowedChannels: parseAllowList(params.discordAllowedChannels),
    discordAllowedUsers: parseAllowList(params.discordAllowedUsers),
    feishuEnabled: Boolean(params.feishuEnabled),
    feishuAppId: (params.feishuAppId || '').trim(),
    feishuAppSecret: params.secrets.feishuAppSecret.trim(),
    feishuChatIds: parseAllowList(params.feishuChatIds),
    feishuAllowedUsers: parseAllowList(params.feishuAllowedUsers),
    feishuWebhookUrl: params.secrets.feishuWebhookUrl.trim(),
  }
}

export async function loadImBridgeSecrets(): Promise<ImBridgeSecrets> {
  if (!isTauri()) {
    return {
      telegramToken: '',
      discordToken: '',
      feishuAppSecret: '',
      feishuWebhookUrl: '',
      backendApiKey: '',
    }
  }
  const [telegramToken, discordToken, feishuAppSecret, feishuWebhookUrl, backendApiKey] = await Promise.all([
    secretParkGet(SECRET_KEYS.telegramToken).catch(() => null),
    secretParkGet(SECRET_KEYS.discordToken).catch(() => null),
    secretParkGet(SECRET_KEYS.feishuAppSecret).catch(() => null),
    secretParkGet(SECRET_KEYS.feishuWebhookUrl).catch(() => null),
    secretParkGet(SECRET_KEYS.backendApiKey).catch(() => null),
  ])
  return {
    telegramToken: telegramToken ?? '',
    discordToken: discordToken ?? '',
    feishuAppSecret: feishuAppSecret ?? '',
    feishuWebhookUrl: feishuWebhookUrl ?? '',
    backendApiKey: backendApiKey ?? '',
  }
}

export async function saveImBridgeSecrets(secrets: ImBridgeSecrets): Promise<void> {
  if (!isTauri()) return
  await Promise.all([
    secretParkSet(SECRET_KEYS.telegramToken, secrets.telegramToken.trim()),
    secretParkSet(SECRET_KEYS.discordToken, secrets.discordToken.trim()),
    secretParkSet(SECRET_KEYS.feishuAppSecret, secrets.feishuAppSecret.trim()),
    secretParkSet(SECRET_KEYS.feishuWebhookUrl, secrets.feishuWebhookUrl.trim()),
    secretParkSet(SECRET_KEYS.backendApiKey, secrets.backendApiKey.trim()),
  ])
}

export async function startImBridge(config: ImBridgeConfigPayload): Promise<ImBridgeStatus> {
  return backendCall<ImBridgeStatus>('im_bridge_start', { config })
}

export async function stopImBridge(): Promise<ImBridgeStatus> {
  return backendCall<ImBridgeStatus>('im_bridge_stop')
}

export async function fetchImBridgeStatus(): Promise<ImBridgeStatus> {
  return backendCall<ImBridgeStatus>('im_bridge_status')
}

export async function testImBridgeConnection(
  platform: 'telegram' | 'discord' | 'feishu' | 'backend',
  config: ImBridgeConfigPayload,
): Promise<ImBridgeTestResult> {
  return backendCall<ImBridgeTestResult>('im_bridge_test_connection', { platform, config })
}
