import { useEffect, useState } from 'react'
import { Cloud, CloudUpload, CloudDownload, ShieldCheck, Loader2 } from 'lucide-react'
import { useChatStore } from '../../stores/chatStore'
import { useMCPStore } from '../../stores/mcpStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { backendCall, isTauri } from '../../api/backend'
import {
  WEBDAV_PRESETS,
  buildWebDavSnapshot,
  loadWebDavSecrets,
  parseWebDavSnapshot,
  saveWebDavSecrets,
} from '../../lib/webdav-sync'

interface WebDavTestResult {
  ok: boolean
  status: number
  targetUrl: string
  message: string
}

interface WebDavPushResult {
  ok: boolean
  targetUrl: string
  bytes: number
}

/**
 * WebDAV 端到端加密云同步卡片（挂载在「聊天备份」区块下方）。
 * 支持坚果云、Nextcloud、群晖 NAS、Alist 等任意标准 WebDAV 服务。
 */
export function WebDavSyncPanel() {
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const conversations = useChatStore((s) => s.conversations)
  const importConversations = useChatStore((s) => s.importConversations)
  const mcpServers = useMCPStore((s) => s.servers)
  const addMcpServer = useMCPStore((s) => s.addServer)

  const [password, setPassword] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState<'test' | 'push' | 'pull' | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [isError, setIsError] = useState(false)

  useEffect(() => {
    if (!isTauri()) return
    void loadWebDavSecrets().then(({ password: pw, passphrase: pp }) => {
      if (pw) setPassword(pw)
      if (pp) setPassphrase(pp)
    })
  }, [])

  const url = settings.webdavUrl ?? ''
  const username = settings.webdavUsername ?? ''
  const remotePath = settings.webdavRemotePath ?? 'EasternModel'

  const setOk = (msg: string) => {
    setIsError(false)
    setStatusMsg(msg)
  }
  const setErr = (err: unknown) => {
    setIsError(true)
    setStatusMsg(err instanceof Error ? err.message : String(err))
  }

  const handleTest = async () => {
    if (!isTauri()) {
      setErr('WebDAV 加密同步仅在桌面端可用。')
      return
    }
    setBusy('test')
    setStatusMsg(null)
    try {
      await saveWebDavSecrets(password, passphrase)
      const res = await backendCall<WebDavTestResult>('webdav_test', {
        url,
        username,
        password,
        remotePath,
      })
      setOk(res.message)
    } catch (err) {
      setErr(err)
    } finally {
      setBusy(null)
    }
  }

  const handlePush = async () => {
    if (!isTauri()) {
      setErr('WebDAV 加密同步仅在桌面端可用。')
      return
    }
    setBusy('push')
    setStatusMsg(null)
    try {
      await saveWebDavSecrets(password, passphrase)
      const payloadJson = buildWebDavSnapshot(conversations, mcpServers)
      const res = await backendCall<WebDavPushResult>('webdav_push', {
        url,
        username,
        password,
        remotePath,
        passphrase,
        payloadJson,
      })
      const kb = (res.bytes / 1024).toFixed(1)
      setOk(`已端到端加密上传 ${conversations.length} 条对话与 ${mcpServers.length} 个 MCP 配置（${kb} KB）。`)
    } catch (err) {
      setErr(err)
    } finally {
      setBusy(null)
    }
  }

  const handlePull = async () => {
    if (!isTauri()) {
      setErr('WebDAV 加密同步仅在桌面端可用。')
      return
    }
    setBusy('pull')
    setStatusMsg(null)
    try {
      await saveWebDavSecrets(password, passphrase)
      const plain = await backendCall<string>('webdav_pull', {
        url,
        username,
        password,
        remotePath,
        passphrase,
      })
      const snap = parseWebDavSnapshot(plain)
      const { added, skipped } = importConversations(snap.conversations, 'merge')
      let mcpAdded = 0
      const existingNames = new Set(useMCPStore.getState().servers.map((s) => s.name))
      for (const srv of snap.mcpServers) {
        if (!existingNames.has(srv.name)) {
          addMcpServer(srv)
          existingNames.add(srv.name)
          mcpAdded += 1
        }
      }
      setOk(`拉取解密成功：新增 ${added} 条对话（跳过 ${skipped} 条已有），新增 ${mcpAdded} 个 MCP 配置。`)
    } catch (err) {
      setErr(err)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      data-testid="webdav-sync-panel"
      className="mt-3 pt-3 border-t border-gray-200 dark:border-white/10 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Cloud size={13} className="text-blue-400" />
          <span className="text-xs font-medium text-gray-800 dark:text-gray-200">
            WebDAV 端到端加密云同步
          </span>
        </div>
        <div className="flex items-center gap-1">
          {WEBDAV_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => updateSettings({ webdavUrl: p.url, webdavRemotePath: p.remotePath })}
              className="px-1.5 py-0.5 rounded t-micro bg-white/5 border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <p className="t-micro text-gray-500 leading-relaxed flex items-start gap-1.5">
        <ShieldCheck size={12} className="shrink-0 mt-0.5 text-green-500" />
        <span>
          数据在本地先经 AES-256-GCM 加密再上传至您的坚果云、Nextcloud、群晖 NAS 或 Alist；密码与同步口令仅保存于系统密钥库。
        </span>
      </p>

      <div className="space-y-1.5">
        <input
          type="text"
          value={url}
          onChange={(e) => updateSettings({ webdavUrl: e.target.value })}
          placeholder="WebDAV 地址（如 https://dav.jianguoyun.com/dav/）"
          className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs font-mono"
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={username}
            onChange={(e) => updateSettings({ webdavUsername: e.target.value })}
            placeholder="账号 / 邮箱"
            className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
          />
          <input
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="应用专用密码"
            className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={remotePath}
            onChange={(e) => updateSettings({ webdavRemotePath: e.target.value })}
            placeholder="远端目录（默认 EasternModel）"
            className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs font-mono"
          />
          <input
            type="password"
            autoComplete="off"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="端到端加密口令（至少 4 位）"
            className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={busy !== null || !url.trim()}
          className="px-2.5 py-1 rounded border border-gray-200 dark:border-white/10 text-xs text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-white/25 disabled:opacity-40"
        >
          {busy === 'test' ? '测试中…' : '测试连接'}
        </button>
        <button
          type="button"
          onClick={() => void handlePush()}
          disabled={busy !== null || !url.trim() || passphrase.trim().length < 4}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600/15 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300 hover:bg-blue-600/25 disabled:opacity-40"
        >
          {busy === 'push' ? <Loader2 size={11} className="animate-spin" /> : <CloudUpload size={12} />}
          立即加密上传
        </button>
        <button
          type="button"
          onClick={() => void handlePull()}
          disabled={busy !== null || !url.trim() || passphrase.trim().length < 4}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-green-600/15 border border-green-500/30 text-xs text-green-700 dark:text-green-300 hover:bg-green-600/25 disabled:opacity-40"
        >
          {busy === 'pull' ? <Loader2 size={11} className="animate-spin" /> : <CloudDownload size={12} />}
          从云端拉取合并
        </button>
      </div>

      {statusMsg && (
        <div className={`t-micro leading-snug ${isError ? 'text-red-500 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
          {statusMsg}
        </div>
      )}
    </div>
  )
}
