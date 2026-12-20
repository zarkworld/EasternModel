// Per-conversation KV cache persistence settings: switch, disk cap, folder,
// current usage and clear. The behaviour lives in api/kv-cache.ts; this
// panel only edits settings.kvCache* and reads the usage back.

import { useEffect, useState } from 'react'
import { Zap } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { clearKvCache, kvCacheUsage, detectExternalKvDirForModel } from '../../api/kv-cache'
import { useModelStore } from '../../stores/modelStore'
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
  const externalDir = useSettingsStore((s) => s.settings.kvCacheExternalDir)
  const externalAuto = useSettingsStore((s) => s.settings.kvCacheExternalAuto)
  const activeModel = useModelStore((s) => s.activeModel)
  const [detectedDir, setDetectedDir] = useState('')
  const resumeMode = useSettingsStore((s) => s.settings.resumeContextMode)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [usage, setUsage] = useState<{ dir: string; totalBytes: number; count: number } | null>(null)
  const [clearing, setClearing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const refresh = () => {
    void kvCacheUsage().then(setUsage).catch(() => setUsage(null))
  }
  useEffect(refresh, [dir, externalDir])
  // 3.5.6: show the auto-detected external slot folder, probed the same
  // way the save/restore path probes it.
  useEffect(() => {
    let live = true
    void detectExternalKvDirForModel(activeModel ?? '').then((d) => { if (live) setDetectedDir(d) }).catch(() => {})
    return () => { live = false }
  }, [activeModel, externalDir, externalAuto])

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
          <div className="text-[0.65rem] text-gray-300">按对话保存 KV cache（内置引擎 / 外置 llama.cpp）</div>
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
          留空时默认放在应用安装目录旁（装在非 C: 盘时缓存就不占 C:），安装目录不可写时回落应用数据目录。改路径后下次启动引擎生效；旧目录的缓存不会自动迁移。
        </div>
      </div>
      <div className="space-y-1">
        <div className="text-[0.7rem] text-gray-700 dark:text-gray-400">外置 llama.cpp 的 slot 目录</div>
        <input
          type="text"
          value={externalDir ?? ''}
          placeholder="留空 = 外置 llama.cpp 不参与"
          onChange={(e) => updateSettings({ kvCacheExternalDir: e.target.value })}
          className="w-full px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-gray-300 font-mono focus:outline-none focus:border-white/20"
        />
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={externalAuto !== false}
            onChange={(e) => updateSettings({ kvCacheExternalAuto: e.target.checked })}
            className="mt-0.5"
          />
          <div>
            <div className="text-[0.65rem] text-gray-300">自动探测外置 slot 目录</div>
            <div className="text-[0.55rem] text-gray-500 leading-relaxed">
              上面留空时，在外置 llama.cpp 所服务模型文件旁查找已存在的 kv-slots / kv-cache 目录；找到且服务端 --slot-save-path 指向它时自动启用。手动填写的目录优先；关掉此项则只认手动填写。
            </div>
            {detectedDir && !(externalDir ?? '').trim() && externalAuto !== false && (
              <div className="text-[0.55rem] text-violet-400 leading-relaxed" data-testid="kv-external-detected">
                已自动探测到：{detectedDir}（外置缓存已按此目录启用）
              </div>
            )}
          </div>
        </label>
        <div className="text-[0.55rem] text-gray-500 leading-relaxed">
          自己启动的 llama-server 需带 --slot-save-path &lt;此目录&gt;（建议另加 --cache-ram 2048 限制内存缓存），这里填同一个目录（或靠上面的自动探测），外置模型（127.0.0.1 本机）才会按对话保存/恢复 KV cache；带 mmproj 的纯文本对话可用，含图片的历史不存。限制：仅本机 loopback；服务端忙（别人在生成）时跳过本次保存/恢复；改了 KV 量化（-ctk/-ctv）等服务端参数后旧缓存可能被服务端拒绝，此时自动冷启动并删除该条目，不会假装恢复成功。目录填错或服务端没开 --slot-save-path 时静默不生效。清空此项后外置缓存文件保留在原目录、不再计入占用，重新填回同一目录即可继续用或清空。
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="auto：继续长对话时发送压缩摘要+最近尾部，并允许自动压缩。full：整段历史原样发送，不应用已有摘要、暂停自动压缩；历史超过窗口时仍会做防溢出的机械裁剪。">
          继续任务的上下文
        </span>
        <select
          value={resumeMode === 'full' ? 'full' : 'auto'}
          onChange={(e) => updateSettings({ resumeContextMode: e.target.value === 'full' ? 'full' : 'auto' })}
          className="px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-gray-300 focus:outline-none focus:border-white/20"
        >
          <option value="auto">auto（摘要+尾部）</option>
          <option value="full">full（全量发送）</option>
        </select>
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
