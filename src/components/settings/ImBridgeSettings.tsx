import { useState, useEffect, useCallback } from 'react'
import {
  Bot,
  Play,
  Square,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Loader2,
  Shield,
  MessageSquare,
  Send,
  Terminal,
  Lock,
} from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { useModelStore } from '../../stores/modelStore'
import { useLocalApiStore } from '../../stores/localApiStore'
import { isTauri } from '../../api/backend'
import { InlineToggle } from './InlineToggle'
import {
  buildImBridgePayload,
  fetchImBridgeStatus,
  loadImBridgeSecrets,
  resolveDefaultBridgeBaseUrl,
  saveImBridgeSecrets,
  startImBridge,
  stopImBridge,
  testImBridgeConnection,
  type ImBridgeSecrets,
  type ImBridgeStatus,
  type ImBridgeTestResult,
} from '../../lib/im-bridge'

type ChannelTab = 'telegram' | 'feishu' | 'discord'

const EMPTY_SECRETS: ImBridgeSecrets = {
  telegramToken: '',
  discordToken: '',
  feishuAppSecret: '',
  feishuWebhookUrl: '',
  backendApiKey: '',
}

export function ImBridgeSettings() {
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const activeModel = useModelStore((s) => s.activeModel)
  const localPort = useLocalApiStore((s) => s.port)
  const desktop = isTauri()

  const [secrets, setSecrets] = useState<ImBridgeSecrets>(EMPTY_SECRETS)
  const [secretsLoaded, setSecretsLoaded] = useState(false)
  const [status, setStatus] = useState<ImBridgeStatus | null>(null)
  const [activeTab, setActiveTab] = useState<ChannelTab>('telegram')
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<ImBridgeTestResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)

  const refreshStatus = useCallback(async () => {
    if (!desktop) return
    try {
      const next = await fetchImBridgeStatus()
      setStatus(next)
    } catch {
      // 忽略暂时的 IPC 不可达
    }
  }, [desktop])

  useEffect(() => {
    if (!desktop) return
    let cancelled = false
    Promise.all([
      loadImBridgeSecrets(),
      fetchImBridgeStatus().catch(() => null),
    ]).then(([loadedSecrets, currentStatus]) => {
      if (cancelled) return
      setSecrets(loadedSecrets)
      setSecretsLoaded(true)
      if (currentStatus) setStatus(currentStatus)
    })
    return () => {
      cancelled = true
    }
  }, [desktop])

  // 桥接运行期间每 4 秒轮询一次最新状态与日志
  useEffect(() => {
    if (!desktop || !status?.running) return
    const timer = window.setInterval(() => {
      void refreshStatus()
    }, 4000)
    return () => window.clearInterval(timer)
  }, [desktop, status?.running, refreshStatus])

  const effectiveModel = (settings.imBridgeModel || '').trim() || activeModel || 'lu/default'
  const effectiveBaseUrl =
    (settings.imBridgeBaseUrl || '').trim() || resolveDefaultBridgeBaseUrl(localPort)

  const buildPayload = () =>
    buildImBridgePayload({
      backendBaseUrl: effectiveBaseUrl,
      localApiPort: localPort,
      model: effectiveModel,
      systemPrompt: settings.imBridgeSystemPrompt,
      maxHistoryTurns: 8,
      telegramEnabled: settings.imTelegramEnabled,
      telegramAllowedUsers: settings.imTelegramAllowedUsers,
      discordEnabled: settings.imDiscordEnabled,
      discordAllowedChannels: settings.imDiscordAllowedChannels,
      discordAllowedUsers: settings.imDiscordAllowedUsers,
      feishuEnabled: settings.imFeishuEnabled,
      feishuAppId: settings.imFeishuAppId,
      feishuChatIds: settings.imFeishuChatIds,
      feishuAllowedUsers: settings.imFeishuAllowedUsers,
      secrets,
    })

  const handleSaveSecrets = async () => {
    setError(null)
    try {
      await saveImBridgeSecrets(secrets)
      setSavedNotice(true)
      window.setTimeout(() => setSavedNotice(false), 2000)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleStart = async () => {
    setBusy(true)
    setError(null)
    setTestResult(null)
    try {
      await saveImBridgeSecrets(secrets)
      const next = await startImBridge(buildPayload())
      setStatus(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleStop = async () => {
    setBusy(true)
    setError(null)
    try {
      const next = await stopImBridge()
      setStatus(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleTest = async (platform: 'telegram' | 'discord' | 'feishu' | 'backend') => {
    setTesting(platform)
    setError(null)
    setTestResult(null)
    try {
      await saveImBridgeSecrets(secrets)
      const res = await testImBridgeConnection(platform, buildPayload())
      setTestResult(res)
    } catch (err) {
      setTestResult({
        ok: false,
        platform,
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setTesting(null)
    }
  }

  if (!desktop) {
    return (
      <p className="text-[0.7rem] text-gray-500 dark:text-gray-400">
        IM 远程桥接仅在桌面客户端中可用。
      </p>
    )
  }

  const isRunning = Boolean(status?.running)

  return (
    <div className="space-y-3 text-[0.7rem]">
      {/* 顶部说明与启停栏 */}
      <div className="rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] p-3 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 font-medium text-gray-900 dark:text-gray-100">
              <Bot size={14} className="text-blue-500 shrink-0" />
              <span>IM 机器人零公网远程桥接</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[0.6rem] font-medium ${
                  isRunning
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-gray-200 dark:bg-white/10 text-gray-600 dark:text-gray-400'
                }`}
              >
                {isRunning ? '运行中' : '未启动'}
              </span>
            </div>
            <p className="text-[0.66rem] text-gray-500 dark:text-gray-400 leading-relaxed">
              通过出站长轮询直接连通 Telegram、飞书或 Discord，无需公网 IP 或内网穿透。远程支持 /help、/status、/model 模型ID、/clear 指令。
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void refreshStatus()}
              title="刷新桥接状态"
              className="p-1.5 rounded border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
            >
              <RefreshCw size={12} />
            </button>
            {isRunning ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStop()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[0.68rem] font-medium bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 disabled:opacity-50 transition-colors"
              >
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Square size={11} />}
                <span>停止桥接</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || !secretsLoaded}
                onClick={() => void handleStart()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[0.68rem] font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
              >
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={11} />}
                <span>启动桥接</span>
              </button>
            )}
          </div>
        </div>

        {/* 通道在线状态概览 */}
        {status && isRunning && (
          <div className="grid grid-cols-3 gap-2 pt-1 border-t border-gray-200/70 dark:border-white/[0.06]">
            {(
              [
                ['Telegram', status.telegram],
                ['飞书', status.feishu],
                ['Discord', status.discord],
              ] as const
            ).map(([name, ch]) => (
              <div
                key={name}
                className="rounded border border-gray-200/80 dark:border-white/[0.08] px-2 py-1.5 bg-white/70 dark:bg-black/20"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-gray-800 dark:text-gray-200">{name}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      !ch.enabled
                        ? 'bg-gray-400'
                        : ch.connected
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                    }`}
                  />
                </div>
                <p className="text-[0.62rem] text-gray-500 dark:text-gray-400 truncate mt-0.5">
                  {ch.lastError || ch.detail || '未启用'}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 本地模型与网关目标配置 */}
      <div className="rounded-lg border border-gray-200 dark:border-white/10 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-medium text-gray-800 dark:text-gray-200">推理后端与模型</span>
          <button
            type="button"
            disabled={testing !== null}
            onClick={() => void handleTest('backend')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[0.64rem] bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 disabled:opacity-50 transition-colors"
          >
            {testing === 'backend' ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
            <span>检测网关连通</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="block text-[0.65rem] text-gray-600 dark:text-gray-400">
              本地网关地址（OpenAI 兼容 /v1）
            </span>
            <input
              type="text"
              value={settings.imBridgeBaseUrl ?? ''}
              onChange={(e) => updateSettings({ imBridgeBaseUrl: e.target.value })}
              placeholder={resolveDefaultBridgeBaseUrl(localPort)}
              className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[0.65rem] text-gray-600 dark:text-gray-400">
              默认模型 ID（留空则沿用当前聊天模型）
            </span>
            <input
              type="text"
              value={settings.imBridgeModel ?? ''}
              onChange={(e) => updateSettings({ imBridgeModel: e.target.value })}
              placeholder={activeModel || 'lu/default'}
              className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="block text-[0.65rem] text-gray-600 dark:text-gray-400">
              网关 API Key（若本地 API 开启了密钥验证）
            </span>
            <input
              type="password"
              value={secrets.backendApiKey}
              onChange={(e) => setSecrets((prev) => ({ ...prev, backendApiKey: e.target.value }))}
              placeholder="可选，仅存入系统密钥库"
              className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[0.65rem] text-gray-600 dark:text-gray-400">
              系统提示词（可选）
            </span>
            <input
              type="text"
              value={settings.imBridgeSystemPrompt ?? ''}
              onChange={(e) => updateSettings({ imBridgeSystemPrompt: e.target.value })}
              placeholder="例如：你是我的私人本地 AI 助手，请使用简体中文简洁回复"
              className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem]"
            />
          </label>
        </div>
      </div>

      {/* 三大 IM 平台配置切换 */}
      <div className="rounded-lg border border-gray-200 dark:border-white/10 overflow-hidden">
        <div className="flex border-b border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02]">
          {(
            [
              ['telegram', 'Telegram', Boolean(settings.imTelegramEnabled)],
              ['feishu', '飞书 Feishu', Boolean(settings.imFeishuEnabled)],
              ['discord', 'Discord', Boolean(settings.imDiscordEnabled)],
            ] as const
          ).map(([id, label, enabled]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex-1 px-3 py-2 text-[0.68rem] font-medium flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                activeTab === id
                  ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-white dark:bg-white/[0.04]'
                  : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
              }`}
            >
              <MessageSquare size={12} />
              <span>{label}</span>
              {enabled && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />}
            </button>
          ))}
        </div>

        <div className="p-3 space-y-2.5">
          {activeTab === 'telegram' && (
            <>
              <div className="flex items-center justify-between">
                <span className="font-medium text-gray-800 dark:text-gray-200">
                  启用 Telegram Bot 长轮询通道
                </span>
                <InlineToggle
                  enabled={Boolean(settings.imTelegramEnabled)}
                  onChange={() => updateSettings({ imTelegramEnabled: !settings.imTelegramEnabled })}
                  label={settings.imTelegramEnabled ? '已开启' : '已关闭'}
                />
              </div>
              <label className="block space-y-1">
                <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                  Bot Token（向 @BotFather 申请，仅存系统密钥库）
                </span>
                <input
                  type="password"
                  value={secrets.telegramToken}
                  onChange={(e) => setSecrets((prev) => ({ ...prev, telegramToken: e.target.value }))}
                  placeholder="123456789:AAHxxxxxxxxxxxxxxxxxxxx"
                  className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                  允许的用户 ID / 用户名 / 群 Chat ID（逗号分隔，留空则允许所有会话）
                </span>
                <input
                  type="text"
                  value={settings.imTelegramAllowedUsers ?? ''}
                  onChange={(e) => updateSettings({ imTelegramAllowedUsers: e.target.value })}
                  placeholder="例如：100234567, my_username"
                  className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                />
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => void handleTest('telegram')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[0.65rem] bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 disabled:opacity-50"
                >
                  {testing === 'telegram' ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                  <span>测试 Telegram 连接</span>
                </button>
              </div>
            </>
          )}

          {activeTab === 'feishu' && (
            <>
              <div className="flex items-center justify-between">
                <span className="font-medium text-gray-800 dark:text-gray-200">
                  启用飞书 Feishu 零公网通道
                </span>
                <InlineToggle
                  enabled={Boolean(settings.imFeishuEnabled)}
                  onChange={() => updateSettings({ imFeishuEnabled: !settings.imFeishuEnabled })}
                  label={settings.imFeishuEnabled ? '已开启' : '已关闭'}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                    飞书自建应用 App ID
                  </span>
                  <input
                    type="text"
                    value={settings.imFeishuAppId ?? ''}
                    onChange={(e) => updateSettings({ imFeishuAppId: e.target.value })}
                    placeholder="cli_xxxxxxxxxxxx"
                    className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                    App Secret（仅存系统密钥库）
                  </span>
                  <input
                    type="password"
                    value={secrets.feishuAppSecret}
                    onChange={(e) => setSecrets((prev) => ({ ...prev, feishuAppSecret: e.target.value }))}
                    placeholder="飞书开放平台应用密钥"
                    className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                  监听群聊 Chat ID（逗号分隔，需在飞书开放平台开启 im:message 权限并将机器人拉入群）
                </span>
                <input
                  type="text"
                  value={settings.imFeishuChatIds ?? ''}
                  onChange={(e) => updateSettings({ imFeishuChatIds: e.target.value })}
                  placeholder="oc_xxxxxxxxxxxxxxxx"
                  className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                    允许发言人 ID 白名单（可选）
                  </span>
                  <input
                    type="text"
                    value={settings.imFeishuAllowedUsers ?? ''}
                    onChange={(e) => updateSettings({ imFeishuAllowedUsers: e.target.value })}
                    placeholder="ou_xxxx，留空允许群内全员"
                    className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                    自定义群机器人 Webhook URL（可选，仅存密钥库）
                  </span>
                  <input
                    type="password"
                    value={secrets.feishuWebhookUrl}
                    onChange={(e) => setSecrets((prev) => ({ ...prev, feishuWebhookUrl: e.target.value }))}
                    placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => void handleTest('feishu')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[0.65rem] bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 disabled:opacity-50"
                >
                  {testing === 'feishu' ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                  <span>测试飞书连接</span>
                </button>
              </div>
            </>
          )}

          {activeTab === 'discord' && (
            <>
              <div className="flex items-center justify-between">
                <span className="font-medium text-gray-800 dark:text-gray-200">
                  启用 Discord Bot 通道
                </span>
                <InlineToggle
                  enabled={Boolean(settings.imDiscordEnabled)}
                  onChange={() => updateSettings({ imDiscordEnabled: !settings.imDiscordEnabled })}
                  label={settings.imDiscordEnabled ? '已开启' : '已关闭'}
                />
              </div>
              <label className="block space-y-1">
                <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                  Discord Bot Token（需在开发者后台启用 Message Content Intent，仅存系统密钥库）
                </span>
                <input
                  type="password"
                  value={secrets.discordToken}
                  onChange={(e) => setSecrets((prev) => ({ ...prev, discordToken: e.target.value }))}
                  placeholder="MTxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                    监听频道 ID（必填，多个用逗号分隔）
                  </span>
                  <input
                    type="text"
                    value={settings.imDiscordAllowedChannels ?? ''}
                    onChange={(e) => updateSettings({ imDiscordAllowedChannels: e.target.value })}
                    placeholder="123456789012345678"
                    className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[0.65rem] text-gray-600 dark:text-gray-400">
                    允许用户 ID / 用户名（留空允许频道全员）
                  </span>
                  <input
                    type="text"
                    value={settings.imDiscordAllowedUsers ?? ''}
                    onChange={(e) => updateSettings({ imDiscordAllowedUsers: e.target.value })}
                    placeholder="可选，逗号分隔"
                    className="w-full px-2 py-1.5 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 text-[0.68rem] font-mono"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => void handleTest('discord')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[0.65rem] bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 disabled:opacity-50"
                >
                  {testing === 'discord' ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                  <span>测试 Discord 连接</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 密钥保存与安全声明 */}
      <div className="flex items-center justify-between gap-2 text-[0.65rem] text-gray-500 dark:text-gray-400">
        <span className="inline-flex items-center gap-1">
          <Lock size={11} className="text-emerald-500 shrink-0" />
          <span>所有 Bot Token 与 App Secret 仅存入操作系统安全密钥库，不会写入明文配置。</span>
        </span>
        <button
          type="button"
          onClick={() => void handleSaveSecrets()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 shrink-0"
        >
          <Shield size={11} />
          <span>{savedNotice ? '已存入密钥库' : '仅保存凭证'}</span>
        </button>
      </div>

      {/* 测试结果与错误反馈 */}
      {testResult && (
        <div
          className={`flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-[0.67rem] border ${
            testResult.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
          ) : (
            <XCircle size={13} className="shrink-0 mt-0.5" />
          )}
          <span>{testResult.message}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-[0.67rem] border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300">
          <XCircle size={13} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* 实时日志面板 */}
      {status && status.logs.length > 0 && (
        <div className="rounded-lg border border-gray-200 dark:border-white/10 bg-gray-950 text-gray-200 p-2.5 space-y-1">
          <div className="flex items-center justify-between text-[0.62rem] text-gray-400">
            <span className="inline-flex items-center gap-1">
              <Terminal size={11} />
              <span>桥接运行日志（累计回复 {status.handledMessages} 条）</span>
            </span>
            <span>模型：{status.activeModel}</span>
          </div>
          <div className="max-h-36 overflow-y-auto font-mono text-[0.62rem] space-y-0.5 leading-relaxed">
            {status.logs.map((line, idx) => (
              <div key={`${idx}-${line}`} className="text-gray-300 break-all">
                {line}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
