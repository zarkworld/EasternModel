// Per-conversation KV cache persistence settings: switch, disk cap, folder,
// current usage and clear. The behaviour lives in api/kv-cache.ts; this
// panel only edits settings.kvCache* and reads the usage back.

import { useEffect, useState } from 'react'
import { Zap } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { clearKvCache, kvCacheUsage } from '../../api/kv-cache'
import { KV_CACHE_DEFAULT_MAX_GB } from '../../lib/kv-cache-persist'

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`
}

export function KvCacheSettings() {
  const enabled = useSettingsStore((s) => s.settings.kvCachePersistEnabled)
  const maxGb = useSettingsStore((s) => s.settings.kvCacheMaxGb)
  const dir = useSettingsStore((s) => s.settings.kvCacheDir)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [usage, setUsage] = useState<{ dir: string; totalBytes: number; count: number } | null>(null)
  const [clearing, setClearing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const refresh = () => {
    void kvCacheUsage().then(setUsage).catch(() => setUsage(null))
  }
  useEffect(refresh, [dir])

  const clear = async () => {
    setClearing(true)
    try {
      await clearKvCache()
      setConfirmClear(false)
      refresh()
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="pt-2 border-t border-white/[0.06] space-y-2">
      <div className="flex items-center gap-1.5 text-[0.7rem] text-gray-700 dark:text-gray-300">
        <Zap size={11} className="text-violet-500" />
        长对话缓存持久化
      </div>
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={enabled !== false}
          onChange={(e) => updateSettings({ kvCachePersistEnabled: e.target.checked })}
          className="mt-0.5"
        />
        <div>
          <div className="text-[0.65rem] text-gray-300">按对话保存 KV cache（仅内置引擎）</div>
          <div className="text-[0.55rem] text-gray-500 leading-relaxed">
            每轮结束后把主对话的 KV cache 存到磁盘，重开对话发第一条消息时恢复，长对话不用重新处理全部历史。短对话（&lt;4K token）不存；Ollama / LM Studio / 云端不参与。缓存文件较大（35B 模型约 0.46MB/token，30K token 对话约 13.8GB），上限只是 LRU 天花板、不会预分配磁盘，磁盘紧张可调低。
          </div>
        </div>
      </label>
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="超过上限时按最近使用时间删除最旧的对话缓存，当前对话不删。">
          缓存上限（GB）
        </span>
        <input
          type="number"
          value={maxGb}
          min={1}
          onChange={(e) => {
            const n = parseFloat(e.target.value)
            updateSettings({ kvCacheMaxGb: Number.isNaN(n) ? KV_CACHE_DEFAULT_MAX_GB : Math.max(1, n) })
          }}
          className="w-20 px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-right text-gray-300 font-mono focus:outline-none focus:border-white/20"
        />
      </div>
      <div className="space-y-1">
        <div className="text-[0.7rem] text-gray-700 dark:text-gray-400">缓存目录</div>
        <input
          type="text"
          value={dir ?? ''}
          placeholder={usage?.dir || '应用数据目录 / kv-cache'}
          onChange={(e) => updateSettings({ kvCacheDir: e.target.value })}
          className="w-full px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-gray-300 font-mono focus:outline-none focus:border-white/20"
        />
        <div className="text-[0.55rem] text-gray-500 leading-relaxed">
          留空使用应用数据目录。改路径后下次启动引擎生效；旧目录的缓存不会自动迁移。
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[0.6rem] text-gray-500">
          {usage ? `当前占用 ${formatBytes(usage.totalBytes)} · ${usage.count} 个对话` : '占用读取中…'}
        </div>
        <button
          type="button"
          onClick={() => setConfirmClear(true)}
          disabled={clearing || confirmClear}
          data-testid="kv-cache-clear"
          className="shrink-0 px-2.5 py-1 rounded-md text-[0.6rem] font-medium bg-white dark:bg-white/10 text-gray-800 dark:text-white hover:bg-gray-100 dark:hover:bg-white/15 border border-gray-200 dark:border-white/15 transition-colors disabled:opacity-50"
        >
          {clearing ? '清空中…' : '清空缓存'}
        </button>
      </div>
      {confirmClear && (
        <div role="alertdialog" aria-label="清空 KV 缓存" data-testid="kv-cache-clear-confirm" className="rounded border border-gray-300 dark:border-white/15 px-2 py-1.5 space-y-1.5">
          <div className="text-[0.6rem] text-gray-700 dark:text-gray-200 leading-relaxed">
            确认清空{usage?.dir ? `「${usage.dir}」` : '缓存目录'}中
            {usage ? ` ${usage.count} 个对话的缓存（${formatBytes(usage.totalBytes)}）` : '的全部对话缓存'}
            ？只删除本应用写入的 kv-*.bin 缓存文件及其索引，目录里的其他文件不动。删除后不可恢复，长对话下次发送需重新处理全部历史。
          </div>
          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              disabled={clearing}
              className="text-[0.6rem] px-2 py-1 text-gray-600 dark:text-gray-300 hover:underline disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void clear()}
              disabled={clearing}
              data-testid="kv-cache-clear-yes"
              className="text-[0.6rem] px-2 py-1 rounded border border-red-500/60 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-50"
            >
              {clearing ? '清空中…' : '确认清空'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
