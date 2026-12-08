import { useCallback, useEffect, useState } from 'react'
import { Play, RefreshCw, ExternalLink, Plus, Loader2, Check } from 'lucide-react'
import { backendCall, isTauri, openExternal } from '../../api/backend'
import { useProviderStore } from '../../stores/providerStore'
import { sameEndpoint } from '../../lib/openai-entries'
import {
  MAGNITUDE_DEFAULT_URL,
  MAGNITUDE_DOCS_URL,
  formatMagnitudeStatus,
  type MagnitudeServerStatus,
} from '../../lib/magnitude-backend'

/**
 * Magnitude (magnitudedev/magnitude, Apache 2.0) 本地推理引擎管理卡片。
 *
 * 支持检测本机 CLI 与 127.0.0.1:10100 运行状态、一键后台拉起 `magnitude serve`，
 * 并可将 Magnitude 作为并行本地后端添加到服务商列表而不顶替内置 LU 引擎。
 */
export function MagnitudeEngineCard() {
  const providers = useProviderStore((s) => s.providers)
  const openaiEntries = useProviderStore((s) => s.openaiEntries)
  const addOpenAIEntry = useProviderStore((s) => s.addOpenAIEntry)
  const updateOpenAIEntry = useProviderStore((s) => s.updateOpenAIEntry)

  const [status, setStatus] = useState<MagnitudeServerStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [starting, setStarting] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!isTauri()) return
    setChecking(true)
    setNote(null)
    try {
      const res = await backendCall<MagnitudeServerStatus>('magnitude_server_status')
      setStatus(res)
    } catch {
      setStatus(null)
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const existingEntry = openaiEntries.find((e) => sameEndpoint(e.baseUrl, MAGNITUDE_DEFAULT_URL))
  const inMainSlot = providers.openai.enabled && sameEndpoint(providers.openai.baseUrl, MAGNITUDE_DEFAULT_URL)
  const alreadyEnabled = inMainSlot || !!existingEntry?.enabled

  const handleEnableSideBySide = () => {
    if (alreadyEnabled) return
    if (existingEntry?.entryId) {
      updateOpenAIEntry(existingEntry.entryId, { enabled: true })
    } else {
      addOpenAIEntry({
        name: 'Magnitude',
        baseUrl: MAGNITUDE_DEFAULT_URL,
        isLocal: true,
      })
    }
    setNote('已将 Magnitude 接入为并行本地后端，可在顶部模型选择器或本地 API (magnitude/<模型>) 中使用。')
  }

  const handleStart = async () => {
    setStarting(true)
    setNote(null)
    try {
      const res = await backendCall<MagnitudeServerStatus>('start_magnitude_server')
      setStatus(res)
      if (!alreadyEnabled) {
        handleEnableSideBySide()
      } else {
        setNote('Magnitude 服务已启动。')
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div
      data-testid="magnitude-engine-card"
      className="rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] p-2.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              status?.running ? 'bg-green-500' : 'bg-gray-500'
            }`}
          />
          <span className="text-[0.68rem] font-medium text-gray-800 dark:text-gray-200 truncate">
            Magnitude 推理引擎
          </span>
          <span className="t-micro px-1.5 py-0.5 rounded bg-gray-200/80 dark:bg-white/8 text-gray-600 dark:text-gray-400 shrink-0">
            MoE SSD 分层
          </span>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={checking}
          title="重新检测 Magnitude 状态"
          className="p-1 rounded text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 disabled:opacity-40"
        >
          <RefreshCw size={11} className={checking ? 'animate-spin' : ''} />
        </button>
      </div>

      <p className="t-micro text-gray-600 dark:text-gray-400 leading-relaxed">
        状态：{formatMagnitudeStatus(status)}。默认地址 <code>{MAGNITUDE_DEFAULT_URL}</code>，
        启动后可与内置 LU 引擎并行使用，并自动聚合至本地 API 的 <code>magnitude/</code> 通道。
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        {isTauri() && status?.cliPresent && !status.running && (
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={starting}
            data-testid="magnitude-start-btn"
            className="flex items-center gap-1 px-2 py-1 rounded bg-green-600/15 border border-green-500/30 text-[0.62rem] text-green-700 dark:text-green-300 hover:bg-green-600/25 disabled:opacity-50"
          >
            {starting ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />}
            {starting ? '正在启动…' : '一键启动 magnitude serve'}
          </button>
        )}

        {alreadyEnabled ? (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 border border-gray-200 dark:border-white/10 text-[0.62rem] text-green-700 dark:text-green-400">
            <Check size={10} /> 已接入并行后端
          </span>
        ) : (
          <button
            type="button"
            onClick={handleEnableSideBySide}
            data-testid="magnitude-enable-btn"
            className="flex items-center gap-1 px-2 py-1 rounded bg-blue-600/15 border border-blue-500/30 text-[0.62rem] text-blue-700 dark:text-blue-300 hover:bg-blue-600/25"
          >
            <Plus size={10} /> 接入为并行后端
          </button>
        )}

        {(!status || !status.cliPresent) && (
          <button
            type="button"
            onClick={() => void openExternal(MAGNITUDE_DOCS_URL)}
            className="flex items-center gap-1 px-2 py-1 rounded bg-white/5 border border-gray-200 dark:border-white/10 text-[0.62rem] text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
          >
            <ExternalLink size={10} /> 获取 Magnitude
          </button>
        )}
      </div>

      {note && (
        <div className="t-micro text-gray-600 dark:text-gray-400 leading-snug">{note}</div>
      )}
    </div>
  )
}
