import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useChatStore } from '../../stores/chatStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useContextBreakdownStore } from '../../stores/contextBreakdownStore'
import { estimateNextStep, layoutBreakdown, withNewerMessages, type BreakdownKey } from '../../lib/context-breakdown'
import { resolveCompactThreshold } from '../../lib/compact-trigger'
import { formatContextWindow } from '../../lib/formatters'
import { conversationUsageTotals, lastPromptTokPerSec } from '../../lib/request-usage'
import { isLocalModelByName } from '../../api/agents/model-locality'

/** A token count in the window's own notation, where 0 is a count, not Auto. */
function tokensText(n: number): string {
  return n > 0 ? formatContextWindow(n) : '0'
}

/** A conversation total can run to millions; compact it, exact in title. */
function totalText(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return n.toLocaleString('en-US')
}

const exact = (n: number): string => n.toLocaleString('en-US')

/** Row labels in the panel's own language. The breakdown library still
 *  carries a mix, so the panel names its rows itself. */
const ROW_LABEL: Record<BreakdownKey, string> = {
  system: '系统提示',
  tools: '工具',
  projectFiles: '项目文件',
  memory: '记忆',
  conversation: '对话',
  toolResults: '工具结果',
}

/**
 * What fills the context window, like Claude Code's /context (U5), with
 * the three usage numbers that are easy to confuse kept on separate
 * lines at the top: how full the window is now (one step), what this
 * conversation has processed in total (every reported call summed), and
 * how much of the reported input the backend served from its prompt
 * cache. The category split stays below them.
 *
 * Rendered only while the context list is open, so its subscription to the
 * conversation costs nothing while the user types or a run streams.
 *
 * The numbers come from the request the last agent step built
 * (contextBreakdownStore). Without a step, the conversation as stored is
 * estimated and the header says 约. Rows an estimate cannot see (the
 * agent's system prompt, its tools, project files, memory) say so instead of
 * showing a made-up number.
 */
export function ContextBreakdownPanel({
  window,
  modelWindow,
  agent,
}: {
  /** The meter's denominator: what one step may send. */
  window: number
  /** The model's own window, for the auto-compact 32K rule. */
  modelWindow: number
  /** Code tab or Agent mode. */
  agent: boolean
}) {
  const convId = useChatStore((s) => s.activeConversationId)
  const conv = useChatStore((s) => s.conversations.find((c) => c.id === s.activeConversationId))
  const stored = useContextBreakdownStore((s) => (convId ? s.byConv[convId] : undefined))
  // W48 (GitHub #257): the system prompt the last request really carried.
  const sentSystem = useContextBreakdownStore((s) => (convId ? s.systemByConv[convId] : undefined))
  const [showSystem, setShowSystem] = useState(false)
  const autoCompact = useSettingsStore((s) => s.settings.autoCompact)
  const autoCompactThreshold = useSettingsStore((s) => s.settings.autoCompactThreshold)

  if (!(window > 0)) return null

  const breakdown = stored
    ? withNewerMessages(stored, conv?.messages ?? [])
    : { ...estimateNextStep(conv?.messages ?? [], { systemPrompt: conv?.systemPrompt, agent }), since: 0 }
  const threshold = resolveCompactThreshold(
    { autoCompact, autoCompactThreshold },
    window,
    modelWindow > 0 ? modelWindow : window,
    {
      local: isLocalModelByName(conv?.model ?? ''),
      promptTokPerSec: lastPromptTokPerSec(conv?.messages ?? []),
    },
  )
  const lay = layoutBreakdown(breakdown, window, threshold)
  const about = breakdown.kind === 'estimate'
  const anyUnknown = breakdown.rows.some((r) => r.unknown)
  const over = breakdown.total > window
  const totals = conversationUsageTotals(conv?.messages ?? [])
  const occupancyPct = Math.round((breakdown.total / window) * 100)
  const cachePct = totals.cachedInputTokens > 0
    ? Math.round((totals.cachedTokens / totals.cachedInputTokens) * 100)
    : null

  return (
    <section
      data-testid="context-breakdown"
      aria-label="上下文窗口被什么占用"
      className={`${showSystem ? "w-[22rem]" : "w-60"} max-w-full px-2 pt-1 pb-1.5 flex flex-col gap-1`}
    >
      <div data-testid="usage-occupancy" className="flex items-baseline justify-between gap-2">
        <span className="t-label text-gray-400">当前上下文占用</span>
        <span data-testid="context-breakdown-total" className="t-micro lu-hud-num text-gray-600 dark:text-gray-300">
          {about ? '约 ' : ''}{tokensText(breakdown.total)} / {formatContextWindow(window)} · {occupancyPct}%
        </span>
      </div>

      <div data-testid="usage-conversation-total" className="flex items-baseline justify-between gap-2">
        <span className="t-label text-gray-400 shrink-0">本对话累计处理</span>
        {totals.reportedAnswers > 0 ? (
          <span
            className="t-micro lu-hud-num text-gray-600 dark:text-gray-300 text-right"
            title={`入 ${exact(totals.inputTokens)} · 出 ${exact(totals.outputTokens)}，共 ${totals.calls} 次模型调用，${totals.reportedAnswers}/${totals.totalAnswers} 条回答有后端报告`}
          >
            入 {totalText(totals.inputTokens)} · 出 {totalText(totals.outputTokens)} · {totals.calls} 次调用
            {totals.reportedAnswers < totals.totalAnswers
              ? ` · ${totals.reportedAnswers}/${totals.totalAnswers} 条有报告`
              : ''}
          </span>
        ) : (
          <span className="t-micro text-gray-400">暂无后端报告</span>
        )}
      </div>

      <div data-testid="usage-cache" className="flex items-baseline justify-between gap-2">
        <span className="t-label text-gray-400 shrink-0">缓存命中</span>
        {cachePct !== null ? (
          <span
            className="t-micro lu-hud-num text-gray-600 dark:text-gray-300 text-right"
            title={`${exact(totals.cachedTokens)} / ${exact(totals.cachedInputTokens)} 入 token 来自后端提示缓存，${totals.cachedReportedAnswers}/${totals.reportedAnswers} 条有报告的回答报告了缓存`}
          >
            {cachePct}%（{totalText(totals.cachedTokens)} / {totalText(totals.cachedInputTokens)} 入）
            {totals.cachedReportedAnswers < totals.reportedAnswers
              ? ` · ${totals.cachedReportedAnswers}/${totals.reportedAnswers} 条有缓存报告`
              : ''}
          </span>
        ) : (
          <span className="t-micro text-gray-400">后端未报告</span>
        )}
      </div>

      <div className="relative h-1.5 rounded-full bg-gray-100 dark:bg-white/[0.07] overflow-hidden">
        <div
          className={`h-full rounded-full ${over ? 'bg-red-400' : 'bg-gray-400 dark:bg-gray-400'}`}
          style={{ width: `${lay.usedShare * 100}%` }}
        />
        {lay.thresholdShare !== null && (
          <span
            aria-hidden
            data-testid="context-breakdown-threshold"
            className="absolute top-0 bottom-0 w-px bg-gray-700 dark:bg-gray-200 opacity-60"
            style={{ left: `${lay.thresholdShare * 100}%` }}
          />
        )}
      </div>

      <ul className="flex flex-col gap-0.5 mt-0.5">
        {breakdown.rows.map((r) => (
          <li key={r.key} data-testid={`context-row-${r.key}`} className="grid grid-cols-[1fr_3rem_3.25rem] items-center gap-2 t-micro">
            {r.key === 'system' && sentSystem ? (
              <button
                type="button"
                data-testid="context-system-toggle"
                aria-expanded={showSystem}
                onClick={() => setShowSystem((v) => !v)}
                title={showSystem ? '隐藏系统提示词' : '显示上次请求发送的系统提示词'}
                className="flex min-w-0 items-center gap-0.5 text-left text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
              >
                {showSystem ? <ChevronDown size={10} className="shrink-0" /> : <ChevronRight size={10} className="shrink-0" />}
                <span className="truncate">{ROW_LABEL[r.key]}</span>
              </button>
            ) : (
              <span className="text-gray-600 dark:text-gray-300 truncate">{ROW_LABEL[r.key]}</span>
            )}
            <span className="h-1 rounded-full bg-gray-100 dark:bg-white/[0.07] overflow-hidden">
              <span
                className="block h-full rounded-full bg-gray-400 dark:bg-gray-500"
                style={{ width: r.tokens > 0 ? `max(2px, ${lay.share[r.key] * 100}%)` : '0' }}
              />
            </span>
            <span className={`text-right lu-hud-num ${r.unknown ? 'text-gray-400' : 'text-gray-600 dark:text-gray-300'}`}>
              {r.unknown ? '尚无数据' : tokensText(r.tokens)}
            </span>
          </li>
        ))}
        {showSystem && sentSystem && (
          <li data-testid="context-system-text" className="t-micro">
            <span className="block text-gray-400 mb-0.5">
              发送于 {new Date(sentSystem.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}，与模型收到的完全一致
            </span>
            {sentSystem.text.trim() ? (
              <pre className="max-h-48 overflow-y-auto scrollbar-thin whitespace-pre-wrap wrap-anywhere select-text font-mono text-[0.55rem] leading-relaxed text-gray-600 dark:text-gray-300">{sentSystem.text}</pre>
            ) : (
              <span className="block text-gray-500">上次请求没有系统提示词。</span>
            )}
          </li>
        )}
        <li data-testid="context-row-free" className="grid grid-cols-[1fr_3rem_3.25rem] items-center gap-2 t-micro">
          <span className="text-gray-400">剩余</span>
          <span className="h-1 rounded-full bg-gray-100 dark:bg-white/[0.07] overflow-hidden">
            <span
              className="block h-full rounded-full bg-gray-200 dark:bg-white/20"
              style={{ width: `${(lay.free / window) * 100}%` }}
            />
          </span>
          <span className="text-right lu-hud-num text-gray-400">{tokensText(lay.free)}</span>
        </li>
      </ul>

      <p className="t-micro text-gray-400 leading-snug">
        {lay.thresholdTokens !== null
          ? `接近 ${formatContextWindow(lay.thresholdTokens)} 时自动压缩。`
          : ''}
        {about
          ? anyUnknown
            ? '依据本对话估算。其余部分在第一步之后显示。'
            : '依据本对话估算。'
          : breakdown.since > 0
            ? '来自已发送的最后一步，加上此后的对话。'
            : '来自已发送的最后一步。'}
      </p>
    </section>
  )
}
