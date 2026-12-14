import { useRef, useState } from 'react'
import {
  Globe,
  Sparkles,
  Square,
  Copy,
  Check,
  X,
  Send,
  BookOpen,
  ExternalLink,
  Loader2,
} from 'lucide-react'
import { backendCall, isTauri, openExternal } from '../../api/backend'
import { getProviderForModel } from '../../api/providers'
import { resolveSearchCall } from '../../lib/search-keys'
import { useModelStore } from '../../stores/modelStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useNotesStore } from '../../stores/notesStore'
import type { WebFetchResult, WebSearchResult } from '../../types/bridge'
import {
  buildResearchPlanPrompt,
  buildResearchSynthesisPrompt,
  dedupeResearchSources,
  formatResearchMarkdown,
  parseResearchQueries,
  type RawResearchHit,
  type ResearchDepth,
  type ResearchSource,
  type ResearchStage,
} from '../../lib/deep-research'
import { MarkdownRenderer } from './MarkdownRenderer'

interface Props {
  conversationId: string | null
  onInsertReport: (markdown: string) => void
  onClose: () => void
}

const STAGE_LABELS: Record<ResearchStage, string> = {
  idle: '准备就绪',
  planning: '1/4 正在拆解研究子问题…',
  searching: '2/4 正在多路并发联网检索…',
  reading: '3/4 正在抓取网页正文提炼证据…',
  synthesizing: '4/4 正在综合撰写结构化引用报告…',
  done: '研究完成',
  error: '研究中断',
}

/**
 * 一键深度研究侧栏（Deep Research Drawer，v3.4.0）。
 * 规划子检索词 -> 并发调用博查/Bing/自动搜索引擎 -> 抓取重点网页正文 -> 流式生成带引用角标的中文研究报告。
 */
export function DeepResearchDrawer({ conversationId, onInsertReport, onClose }: Props) {
  const activeModel = useModelStore((s) => s.activeModel)
  const createNoteFromMessage = useNotesStore((s) => s.createNoteFromMessage)

  const [topic, setTopic] = useState('')
  const [depth, setDepth] = useState<ResearchDepth>('quick')
  const [stage, setStage] = useState<ResearchStage>('idle')
  const [queries, setQueries] = useState<string[]>([])
  const [sources, setSources] = useState<ResearchSource[]>([])
  const [report, setReport] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [savedNoteTip, setSavedNoteTip] = useState(false)

  const abortRef = useRef<AbortController | null>(null)

  const running =
    stage === 'planning' ||
    stage === 'searching' ||
    stage === 'reading' ||
    stage === 'synthesizing'

  const handleStop = () => {
    abortRef.current?.abort()
    setStage((cur) => (cur === 'synthesizing' && report.trim() ? 'done' : 'idle'))
  }

  const handleCopy = () => {
    const finalMd = formatResearchMarkdown(topic, report, sources)
    void navigator.clipboard?.writeText(finalMd).catch(() => {})
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const handleSaveToNote = () => {
    const finalMd = formatResearchMarkdown(topic, report, sources)
    if (!finalMd.trim()) return
    createNoteFromMessage(
      `深度研究：${topic.trim().slice(0, 24)}`,
      finalMd,
      conversationId ?? undefined,
      '技术调研',
    )
    setSavedNoteTip(true)
    window.setTimeout(() => setSavedNoteTip(false), 2000)
  }

  const handleStart = async () => {
    const cleanTopic = topic.trim()
    if (!cleanTopic || running) return
    const model = (activeModel || '').trim()
    if (!model) {
      setErrorMsg('请先选择一个可用模型，再发起深度研究。')
      setStage('error')
      return
    }

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setErrorMsg(null)
    setQueries([])
    setSources([])
    setReport('')
    setStage('planning')

    try {
      const { provider, modelId } = getProviderForModel(model)
      const maxQ = depth === 'quick' ? 3 : 5

      // 1. 规划检索词
      let planRaw = ''
      for await (const chunk of provider.chatStream(
        modelId,
        [{ role: 'user', content: buildResearchPlanPrompt(cleanTopic, depth) }],
        { temperature: 0.3, maxTokens: 600, thinking: false, signal: ctrl.signal },
      )) {
        if (chunk.content) planRaw += chunk.content
      }
      if (ctrl.signal.aborted) return

      const planned = parseResearchQueries(planRaw, cleanTopic, maxQ)
      setQueries(planned)

      // 2. 并发联网搜索
      setStage('searching')
      const hits: RawResearchHit[] = []
      if (isTauri()) {
        const searchCall = await resolveSearchCall()
        const searchSettings = useSettingsStore.getState().settings
        const searchSettled = await Promise.allSettled(
          planned.map((q) =>
            backendCall<WebSearchResult>('web_search', {
              query: q,
              count: 4,
              provider: searchCall.provider,
              braveApiKey: searchCall.braveApiKey,
              tavilyApiKey: searchCall.tavilyApiKey,
              exaApiKey: (searchSettings.exaApiKey || '').trim(),
              bochaApiKey: (searchSettings.bochaApiKey || '').trim(),
              userAgent: (searchSettings.searchUserAgent || '').trim() || undefined,
            }),
          ),
        )
        for (const res of searchSettled) {
          if (res.status !== 'fulfilled') continue
          const data = res.value
          if (Array.isArray(data.results)) {
            for (const item of data.results) {
              hits.push({
                title: item.title || item.url,
                url: item.url,
                snippet: item.snippet || '',
                tier: data.provider,
              })
            }
          }
        }
      }
      if (ctrl.signal.aborted) return

      const deduped = dedupeResearchSources(hits, depth === 'quick' ? 8 : 12)
      setSources(deduped)

      // 3. 深读前 3 个高相关页面正文
      let enriched = deduped
      if (isTauri() && deduped.length > 0) {
        setStage('reading')
        const userAgent =
          (useSettingsStore.getState().settings.searchUserAgent || '').trim() || undefined
        const topUrls = deduped.slice(0, 3)
        const fetchedSettled = await Promise.allSettled(
          topUrls.map((s) =>
            backendCall<WebFetchResult>('web_fetch', { url: s.url, userAgent }),
          ),
        )
        const byUrl = new Map<string, string>()
        topUrls.forEach((src, i) => {
          const item = fetchedSettled[i]
          if (item?.status === 'fulfilled' && item.value.status >= 200 && item.value.status < 300) {
            const text = (item.value.text || '').trim()
            if (text) byUrl.set(src.url, text)
          }
        })
        enriched = deduped.map((s) => ({
          ...s,
          excerpt: byUrl.get(s.url) ?? s.excerpt,
        }))
        setSources(enriched)
      }
      if (ctrl.signal.aborted) return

      // 4. 综合撰写流式研究报告
      setStage('synthesizing')
      const synthPrompt = buildResearchSynthesisPrompt(cleanTopic, enriched)
      let acc = ''
      for await (const chunk of provider.chatStream(
        modelId,
        [{ role: 'user', content: synthPrompt }],
        { temperature: 0.4, maxTokens: 3200, signal: ctrl.signal },
      )) {
        if (chunk.content) {
          acc += chunk.content
          setReport(acc)
        }
      }
      if (!ctrl.signal.aborted) {
        setReport((prev) => formatResearchMarkdown(cleanTopic, prev || acc, enriched))
        setStage('done')
      }
    } catch (err) {
      if (ctrl.signal.aborted) return
      setErrorMsg(err instanceof Error ? err.message : String(err))
      setStage('error')
    }
  }

  return (
    <aside
      data-testid="deep-research-drawer"
      className="w-[420px] shrink-0 h-full border-l border-gray-200 dark:border-white/[0.06] bg-white dark:bg-lu-overlay flex flex-col"
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-gray-200 dark:border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Globe size={14} className="text-blue-500 shrink-0" />
          <span className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
            一键深度研究
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
          aria-label="关闭深度研究"
        >
          <X size={13} />
        </button>
      </div>

      {/* Topic input & depth */}
      <div className="p-3 border-b border-gray-200 dark:border-white/[0.06] space-y-2">
        <textarea
          rows={2}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="输入想要深入调研的主题，例如：对比本地运行 Qwen4-35B 与 DeepSeek-R1 的显存占用与推理吞吐…"
          className="w-full resize-none px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-black/25 border border-gray-200 dark:border-white/10 text-[0.72rem] text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:border-blue-400"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-lg border border-gray-200 dark:border-white/10 p-0.5 bg-gray-50 dark:bg-white/[0.02]">
            {([
              { id: 'quick', label: '快速 3 路' },
              { id: 'standard', label: '标准 5 路' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={running}
                onClick={() => setDepth(opt.id)}
                className={`px-2 py-0.5 rounded-md text-[0.62rem] transition-colors ${
                  depth === opt.id
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {running ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white text-[0.66rem] font-medium hover:bg-red-500 transition-colors"
            >
              <Square size={10} />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!topic.trim()}
              onClick={() => void handleStart()}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-blue-600 text-white text-[0.66rem] font-medium hover:bg-blue-500 disabled:opacity-45 transition-colors"
            >
              <Sparkles size={11} />
              <span>开始研究</span>
            </button>
          )}
        </div>

        {/* Stage pill */}
        {stage !== 'idle' && (
          <div className="flex items-center gap-1.5 text-[0.64rem] text-blue-600 dark:text-blue-400">
            {running && <Loader2 size={11} className="animate-spin shrink-0" />}
            <span>{STAGE_LABELS[stage]}</span>
          </div>
        )}

        {errorMsg && (
          <div className="text-[0.64rem] text-red-500 dark:text-red-400 leading-snug">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Body: queries + sources + report */}
      <div className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-3">
        {queries.length > 0 && (
          <div className="space-y-1">
            <div className="text-[0.62rem] font-medium text-gray-500">检索规划子词</div>
            <div className="flex flex-wrap gap-1">
              {queries.map((q) => (
                <span
                  key={q}
                  className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-white/[0.06] text-[0.6rem] text-gray-700 dark:text-gray-300"
                >
                  {q}
                </span>
              ))}
            </div>
          </div>
        )}

        {sources.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[0.62rem] font-medium text-gray-500">
              已采集参考来源（{sources.length} 篇）
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto scrollbar-thin pr-1">
              {sources.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => void openExternal(s.url)}
                  className="w-full text-left px-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/[0.06] hover:border-blue-400/50 bg-gray-50/70 dark:bg-white/[0.02] flex items-start justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-[0.64rem] font-medium text-gray-800 dark:text-gray-200 truncate">
                      [{s.index}] {s.title}
                    </div>
                    <div className="text-[0.58rem] text-gray-400 truncate">
                      {s.excerpt ? '已抓取正文 · ' : ''}
                      {s.url}
                    </div>
                  </div>
                  <ExternalLink size={11} className="text-gray-400 shrink-0 mt-0.5" />
                </button>
              ))}
            </div>
          </div>
        )}

        {report && (
          <div className="rounded-xl border border-gray-200 dark:border-white/[0.06] bg-gray-50/40 dark:bg-black/20 p-3 text-[0.74rem] leading-relaxed">
            <MarkdownRenderer content={report} />
          </div>
        )}

        {stage === 'idle' && !report && (
          <div className="text-center text-[0.68rem] text-gray-400 py-8 px-4 leading-relaxed">
            依托本地直连博查 / Bing 国内搜索与网页正文提取，自动规划多路查询并生成带角标引用 `[1][2]` 的结构化研究报告。
          </div>
        )}
      </div>

      {/* Footer actions */}
      {report && !running && (
        <div className="p-2.5 border-t border-gray-200 dark:border-white/[0.06] flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-gray-200 dark:border-white/10 text-[0.64rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
          >
            {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
            <span>{copied ? '已复制' : '复制报告'}</span>
          </button>
          <button
            type="button"
            onClick={handleSaveToNote}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-gray-200 dark:border-white/10 text-[0.64rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
          >
            <BookOpen size={11} />
            <span>{savedNoteTip ? '已存笔记' : '存为笔记'}</span>
          </button>
          <button
            type="button"
            onClick={() => onInsertReport(formatResearchMarkdown(topic, report, sources))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[0.64rem] font-medium hover:bg-blue-500 transition-colors"
          >
            <Send size={11} />
            <span>插入对话</span>
          </button>
        </div>
      )}
    </aside>
  )
}
