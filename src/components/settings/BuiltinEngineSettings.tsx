// ENG-2 (2.6.0) — expert tuning for the bundled llama-server. Values persist
// in settings.builtinEngine (store v18); api/engine.ts injects them into
// every start/swap, so this panel is the only UI that has to know they exist.
// "Apply & Restart" relaunches the running engine through swapBundledModel
// (same path the model picker uses); when stopped, the next start picks the
// values up automatically.

import { useRef, useState } from 'react'
import { Loader2, AlertTriangle, Check, Zap } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { Hinweis } from '../ui/Hinweis'
import { bundledEngineStatus, swapBundledModel, ENGINE_PORT } from '../../api/engine'
import { useBuiltinEngineStatus } from '../../hooks/useBuiltinEngineStatus'
import { enginePortLine } from '../../lib/engine-port'
import { engineOffloadLine } from '../../lib/engine-offload'
import { fitActionsOf } from '../../lib/engine-fit'
import { FitActionButtons } from '../ui/FitActionButtons'
import type { BuiltinEngineTuning } from '../../types/settings'
import { isMacOS, isWindows } from '../../api/backend'
import { engineOffloadWords, gpuLayersHint, gpuLayersLabel, gpuLayersTitle } from '../../lib/mac-pc-words'
import { KvCacheSettings } from './KvCacheSettings'
import { applyLargeMoePreset, LARGE_MOE_LLAMA_SERVER_ARGS } from '../../lib/engine-presets'

type KvType = BuiltinEngineTuning['cacheTypeK']
type SpeculativeMode = NonNullable<BuiltinEngineTuning['speculative']>

const SPECULATIVE_OPTIONS: { id: SpeculativeMode; label: string; title: string }[] = [
  { id: 'off', label: '关闭', title: '不启用投机解码（默认）' },
  { id: 'auto', label: '自动', title: '传 --spec-default，由 llama.cpp 自动选择策略' },
  { id: 'mtp', label: 'MTP', title: '传 --spec-type draft-mtp（适合内置 MTP 头的模型）' },
  { id: 'ngram', label: 'n-gram', title: '传 --spec-type ngram-mod（无需草稿模型，适合本地长文本和代码加速）' },
]

const KV_OPTIONS: { id: KvType; label: string }[] = [
  { id: 'f16', label: 'f16 — 完整精度（默认）' },
  { id: 'bf16', label: 'bf16 — 完整大小，范围更广' },
  { id: 'q8_0', label: 'q8_0 — 约 ½ 内存，接近无损' },
  { id: 'q4_0', label: 'q4_0 — 约 ¼ 内存，质量明显下降' },
]

const numberInputCls =
  'w-20 px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-right text-gray-300 font-mono focus:outline-none focus:border-white/20'
const selectCls =
  'px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-gray-300 focus:outline-none focus:border-white/20 [&>option]:bg-gray-900'

function modelNameFromPath(path: string | null): string | null {
  if (!path) return null
  return path.split(/[\\/]/).pop()?.replace(/\.gguf$/i, '') ?? null
}

/**
 * The Rust event a sidecar's death raises (commands/engine.rs).
 *
 * A16, Windows counter-check 02.09.: the panel read the engine status exactly
 * once, on mount. Kill lu-llama-server with the section standing open and the
 * line said "Engine running · Port: 8127" for the full thirty seconds the
 * counter-check watched, and only folding the section and unfolding it put it
 * right, because that mounted the panel again and asked again. A display that
 * is wrong about a process that is gone is worse than no display: it is the
 * answer to "why does chat not work" and it is the wrong answer.
 */
export function BuiltinEngineSettings() {
  const tuning = useSettingsStore((s) => s.settings.builtinEngine)
  const updateSettings = useSettingsStore((s) => s.updateSettings)

  const [copiedArgs, setCopiedArgs] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [applied, setApplied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A restart this panel started reads the status itself when it is done, and
  // a poll landing in the middle of it would show the gap as "未运行".
  // Die Schleife selbst steht in hooks/useBuiltinEngineStatus, weil die
  // Models-Seite dieselbe Frage stellen muss (Persona P2, 04.09.2026).
  const busyRef = useRef(false)
  busyRef.current = busy
  const { status, setStatus } = useBuiltinEngineStatus(() => busyRef.current)

  const patch = (p: Partial<BuiltinEngineTuning>) => {
    updateSettings({ builtinEngine: { ...tuning, ...p } })
    setDirty(true)
    setApplied(false)
  }

  // llama.cpp constraint: a quantized V-cache requires flash attention, the
  // server refuses to start otherwise. Say so instead of breaking silently.
  const vQuantNeedsFa = tuning.cacheTypeV !== 'f16' && tuning.flashAttn === 'off'

  const running = !!status?.running && !!status.model_path
  const loadedModel = modelNameFromPath(status?.model_path ?? null)

  const apply = async () => {
    if (!status?.model_path) return
    setBusy(true)
    setError(null)
    try {
      // Tuning is injected from settings inside swapBundledModel.
      await swapBundledModel(status.model_path)
      setStatus(await bundledEngineStatus())
      setDirty(false)
      setApplied(true)
      // Token counter + context dropdown re-read the live ctx.
      window.dispatchEvent(new Event('lu-context-reloaded'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Der klotzigste Fall im ganzen Baum: ein Satz, der nur erklaert, wofuer
          die Werte hier gut sind, stand in einem gelben Rahmen mit gelber
          Fuellung und fetter Ueberschrift und sah damit aus wie ein Absturz.
          Jetzt eine Zeile im ruhigen Ton. Regel: lib/hinweis.ts. */}
      <Hinweis icon={<Zap size={11} className="shrink-0 mt-[3px]" />}>
        Expert settings for the LU Engine. The defaults match what LU shipped with and are right for most machines. Every start of the engine uses these values; a running engine needs Apply &amp; Restart below.
      </Hinweis>

      {/* One-click preset (item 10): the measured shape for a big MoE on a
          small card. Writes through patch(), so the dirty/Apply flow below
          is the same as for a hand-typed value. */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="engine-preset-large-moe"
            onClick={() => patch(applyLargeMoePreset(tuning))}
            className="px-2.5 py-1 rounded-md text-[0.6rem] font-medium bg-white dark:bg-white/10 text-gray-800 dark:text-white hover:bg-gray-100 dark:hover:bg-white/15 border border-gray-200 dark:border-white/15 transition-colors"
          >
            大 MoE + 小显存（8GB 显卡 / 32GB 内存）
          </button>
          <button
            type="button"
            data-testid="engine-preset-copy-args"
            title={LARGE_MOE_LLAMA_SERVER_ARGS}
            onClick={() => {
              void navigator.clipboard?.writeText(LARGE_MOE_LLAMA_SERVER_ARGS)
                .then(() => setCopiedArgs(true))
                .catch(() => setCopiedArgs(false))
            }}
            className="px-2.5 py-1 rounded-md text-[0.6rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 border border-gray-200 dark:border-white/15 transition-colors"
          >
            {copiedArgs ? '已复制 llama-server 参数' : '复制 llama-server 参数'}
          </button>
        </div>
        <div className="text-[0.6rem] text-gray-500 leading-relaxed">
          一键写入 ctx 65536、Flash 注意力 on、KV cache q8_0/q8_0、GPU 层数全部。专家层由引擎自动卸载到 CPU/内存，显存只放注意力与共享层；35B-A3B 级模型在 8GB 显卡 + 32GB 内存上约 5 tok/s 量级，内存占用约模型文件大小加 KV cache（q8_0 约为 f16 的一半）。复制的参数供外置 llama-server 使用（--n-cpu-moe 44 为该硬件实测值）。
        </div>
      </div>

      {/* Live status */}
      <div className="text-[0.6rem] text-gray-500">
        {running ? (
          <>
            Engine running{loadedModel ? <> · <span className="text-gray-300">{loadedModel}</span></> : null}
            {/* Roh, ohne Tausendertrennung, weil das Eingabefeld drei Zeilen
                tiefer 8192 zeigt und der Hilfetext daneben von 16384 und 32768
                spricht. Gegenprobe G2, 04.09.2026: dieselbe Zahl stand hier
                als `ctx 8,192` und dort als `8192`, keine drei Zeilen
                auseinander. `String` und nicht `toLocaleString`, sonst waere
                der deutsche Punkt aus dem P2-Befund wieder da. */}
            {typeof status?.ctx === 'number' ? <> · ctx {String(status.ctx)}</> : null}
          </>
        ) : (
          '引擎未运行，设置将在下次启动时自动应用。'
        )}
      </div>
      {/* C81 (3.1.0): the last engine died on its own; say how, until the next start. */}
      {!running && status?.lastExit ? (
        <div className="t-micro text-red-600 dark:text-red-400 leading-relaxed" data-testid="builtin-engine-last-exit">
          {status.lastExit}
        </div>
      ) : null}
      {/* A13: which port the engine really holds. It starts its walk at 8127
          and takes the next free one when that is held, and until now the only
          place that said so was the log. */}
      <div className="t-micro text-gray-500" data-testid="builtin-engine-port">
        {enginePortLine(status, ENGINE_PORT)}
      </div>
      {/* 3.0.0: how much of the model the card really took. Empty on the
          ordinary machine, where every layer was asked for and got. A start
          that ended on the processor by itself says so HERE as well as in the
          standing line above the composer, because that line is an event and
          walks away, while this stays true for as long as the process runs. */}
      {engineOffloadLine(status) ? (
        <div className="t-micro text-gray-500" data-testid="builtin-engine-offload">
          {engineOffloadWords(engineOffloadLine(status), isMacOS())}
        </div>
      ) : null}
      {/* 3.0.8 (A25): how the model fits, with the numbers and one click for
          each change that would help. The same sentence the model menu shows. */}
      {running && status?.memoryNote ? (
        <div className="t-micro text-gray-500 leading-relaxed" data-testid="builtin-engine-fit">
          {status.memoryNote}
          <FitActionButtons
            actions={fitActionsOf(status.fitActions)}
            modelPath={status.model_path}
            onApplied={() => {
              void bundledEngineStatus().then(setStatus).catch(() => {})
              setDirty(false)
              setApplied(true)
            }}
            className="mt-1"
          />
        </div>
      ) : null}

      {/* Context length */}
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="上下文总 token 数，在服务器的并行槽之间动态共享（统一 KV 缓存）。越大越占内存。">上下文长度（令牌）</span>
        <input
          type="number"
          value={tuning.ctx}
          onChange={(e) => {
            // A number typed here is a choice (GH #129): the plan keeps it as
            // it is, and the agent mode does not raise it (3.0.8, A25).
            const ctx = Math.max(0, parseInt(e.target.value) || 0)
            patch({ ctx, ctxChosen: ctx > 0 })
          }}
          min={0}
          step={1024}
          placeholder="8192"
          className={numberInputCls}
        />
      </div>
      <div className="text-[0.6rem] text-gray-500 leading-relaxed">
        0 = default (8192), raised up to 32768 when the graphics card has room for it. A number you type here is kept; if it costs layers on the graphics card, the line above says how many.
      </div>

      {/* Flash attention */}
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="更快的注意力内核，内存占用更低。自动模式让 llama.cpp 按模型/GPU 决定。">Flash 注意力</span>
        <div className="flex gap-1 p-0.5 rounded-lg bg-gray-100 dark:bg-white/5">
          {(['auto', 'on', 'off'] as const).map((v) => (
            <button
              key={v}
              onClick={() => patch({ flashAttn: v })}
              className={`px-2 py-1 rounded text-[0.65rem] transition-colors ${
                tuning.flashAttn === v
                  ? 'bg-gray-200 dark:bg-white/10 text-gray-900 dark:text-white'
                  : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* KV cache quantization */}
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="K 缓存的精度。量化以少量质量换取大量内存 — q8_0 通常几乎无差别。">KV cache — K type</span>
        <select value={tuning.cacheTypeK} onChange={(e) => patch({ cacheTypeK: e.target.value as KvType })} className={selectCls}>
          {KV_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="V 缓存的精度。量化 V 需要 Flash 注意力。">KV cache — V type</span>
        <select value={tuning.cacheTypeV} onChange={(e) => patch({ cacheTypeV: e.target.value as KvType })} className={selectCls}>
          {KV_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
      </div>
      <div className="text-[0.6rem] text-gray-500 leading-relaxed">
        Memory vs. quality: q8_0 on K+V roughly halves KV-cache memory at near-identical output; q4_0 quarters it but can degrade long-context answers.
      </div>
      {vQuantNeedsFa && (
        <Hinweis ton="fehler" icon={<AlertTriangle size={11} className="shrink-0 mt-[3px]" />}>
          A quantized V cache requires flash attention. With it off the engine refuses to start, so switch flash attention to auto or on.
        </Hinweis>
      )}

      {/* 投机解码加速 */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="启用投机解码可提升长回复与代码生成的 tokens/s 速度，无需额外草稿模型即可选择 n-gram 或自动模式。">
          投机解码加速
        </span>
        <div className="flex gap-1 p-0.5 rounded-lg bg-gray-100 dark:bg-white/5">
          {SPECULATIVE_OPTIONS.map((opt) => {
            const currentSpec = tuning.speculative ?? 'off'
            return (
              <button
                key={opt.id}
                type="button"
                title={opt.title}
                onClick={() => patch({ speculative: opt.id })}
                className={`px-2 py-1 rounded text-[0.65rem] transition-colors ${
                  currentSpec === opt.id
                    ? 'bg-gray-200 dark:bg-white/10 text-gray-900 dark:text-white'
                    : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </div>
      <div className="text-[0.6rem] text-gray-500 leading-relaxed">
        推荐：不确定时保持关闭；本地 Qwen4 / 代码续写推荐选择 n-gram（对应 --spec-type ngram-mod）。
      </div>

      {/* Threads */}
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title="用于生成的 CPU 线程数。-1 = 自动（由 llama.cpp 决定）。">CPU 线程</span>
        <input
          type="number"
          value={tuning.threads}
          onChange={(e) => { const n = parseInt(e.target.value); patch({ threads: Number.isNaN(n) ? -1 : Math.max(-1, n) }) }}
          min={-1}
          placeholder="-1"
          className={numberInputCls}
        />
      </div>

      {/* GPU layers. A Mac reads its own words (lib/mac-pc-words). */}
      <div className="flex items-center justify-between">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400" title={gpuLayersTitle(isMacOS())}>{gpuLayersLabel(isMacOS())}</span>
        <input
          type="number"
          value={tuning.gpuLayers}
          onChange={(e) => { const n = parseInt(e.target.value); patch({ gpuLayers: Number.isNaN(n) ? -1 : Math.max(-1, n) }) }}
          min={-1}
          placeholder="-1"
          className={numberInputCls}
        />
      </div>
      <div className="text-[0.6rem] text-gray-500 leading-relaxed">
        {gpuLayersHint(isMacOS())}
      </div>

      {/* mlock / mmap */}
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" checked={tuning.mlock} onChange={(e) => patch({ mlock: e.target.checked })} className="mt-0.5" />
        <div>
          <div className="text-[0.65rem] text-gray-300">将模型锁定在内存中（mlock）</div>
          <div className="text-[0.55rem] text-gray-500 leading-relaxed">防止系统将模型换出。需要足够的可用内存来容纳整个模型。</div>
        </div>
      </label>
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" checked={tuning.noMmap} onChange={(e) => patch({ noMmap: e.target.checked })} className="mt-0.5" />
        <div>
          <div className="text-[0.65rem] text-gray-300">完整加载到内存（禁用 mmap）</div>
          <div className="text-[0.55rem] text-gray-500 leading-relaxed">
            Slower start, but can smooth out generation on slow disks / network drives.
            {isWindows() && ' On Windows LU already loads without mmap whenever layers go to the graphics card, so the model is not held in RAM a second time.'}
          </div>
        </div>
      </label>

      {/* Apply */}
      <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[0.6rem] text-gray-500 leading-relaxed">
            {running
              ? dirty
                ? '更改尚未生效 — 重启引擎以应用。'
                : '引擎正以上述设置运行。'
              : '无需重启 — 下次启动引擎时会使用这些设置。'}
          </div>
          <button
            onClick={apply}
            disabled={!running || busy || vQuantNeedsFa}
            className="shrink-0 px-2.5 py-1 rounded-md text-[0.6rem] font-medium bg-white dark:bg-white/10 text-gray-800 dark:text-white hover:bg-gray-100 dark:hover:bg-white/15 border border-gray-200 dark:border-white/15 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
          >
            {busy ? <Loader2 size={10} className="animate-spin" /> : applied ? <Check size={10} className="text-emerald-600 dark:text-emerald-400" /> : null}
            {busy ? '正在重启…' : '应用并重启引擎'}
          </button>
        </div>
        {error && (
          <Hinweis ton="fehler" className="break-all" icon={<AlertTriangle size={11} className="shrink-0 mt-[3px]" />}>
            {error}
          </Hinweis>
        )}
      </div>

      <KvCacheSettings />
    </div>
  )
}
