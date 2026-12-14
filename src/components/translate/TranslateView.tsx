import { useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Copy,
  Check,
  Sparkles,
  Square,
  Trash2,
  BookOpen,
  History,
  ChevronDown,
  ChevronRight,
  Languages,
} from 'lucide-react'
import { getProviderForModel } from '../../api/providers'
import { displayModelName } from '../../api/providers/model-name'
import { useModelStore } from '../../stores/modelStore'
import { useTranslationStore } from '../../stores/translationStore'
import { useNotesStore } from '../../stores/notesStore'
import {
  TRANSLATION_LANGUAGES,
  TRANSLATION_STYLES,
  buildTranslationPrompt,
  parseGlossary,
  type TranslationStyleId,
} from '../../lib/translation-studio'

/**
 * 独立双栏翻译工作区（Translation Studio，v3.4.0）。
 */
export function TranslateView() {
  const activeModel = useModelStore((s) => s.activeModel)
  const models = useModelStore((s) => s.models)
  const createNoteFromMessage = useNotesStore((s) => s.createNoteFromMessage)

  const {
    sourceLang,
    targetLang,
    style,
    glossaryText,
    compareEnabled,
    secondModel,
    history,
    setSourceLang,
    setTargetLang,
    swapLanguages,
    setStyle,
    setGlossaryText,
    setCompareEnabled,
    setSecondModel,
    addHistory,
    removeHistory,
    clearHistory,
  } = useTranslationStore()

  const [sourceText, setSourceText] = useState('')
  const [translatedText, setTranslatedText] = useState('')
  const [secondTranslatedText, setSecondTranslatedText] = useState('')
  const [translating, setTranslating] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copiedWhich, setCopiedWhich] = useState<'primary' | 'secondary' | null>(null)
  const [savedTip, setSavedTip] = useState(false)
  const [glossaryOpen, setGlossaryOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const abortRef = useRef<AbortController | null>(null)

  const handleStop = () => {
    abortRef.current?.abort()
    setTranslating(false)
  }

  const handleCopy = (which: 'primary' | 'secondary', text: string) => {
    if (!text.trim()) return
    void navigator.clipboard?.writeText(text).catch(() => {})
    setCopiedWhich(which)
    window.setTimeout(() => setCopiedWhich((cur) => (cur === which ? null : cur)), 1600)
  }

  const handleSaveToNote = () => {
    if (!translatedText.trim()) return
    const md = [
      '## 原文',
      '',
      sourceText.trim(),
      '',
      `## 译文（${activeModel ? displayModelName(activeModel) : '主模型'}）`,
      '',
      translatedText.trim(),
      ...(compareEnabled && secondTranslatedText.trim()
        ? [
            '',
            `## 对照译文（${secondModel ? displayModelName(secondModel) : '第二模型'}）`,
            '',
            secondTranslatedText.trim(),
          ]
        : []),
    ].join('\n')
    createNoteFromMessage(`翻译摘录：${sourceText.trim().slice(0, 20)}`, md, undefined, '技术调研')
    setSavedTip(true)
    window.setTimeout(() => setSavedTip(false), 1800)
  }

  const runSingleStream = async (
    fullModelName: string,
    prompt: string,
    signal: AbortSignal,
    onUpdate: (acc: string) => void,
  ): Promise<string> => {
    const { provider, modelId } = getProviderForModel(fullModelName)
    let acc = ''
    for await (const chunk of provider.chatStream(
      modelId,
      [{ role: 'user', content: prompt }],
      { temperature: 0.2, maxTokens: 2800, thinking: false, signal },
    )) {
      if (chunk.content) {
        acc += chunk.content
        onUpdate(acc)
      }
    }
    return acc.trim()
  }

  const handleTranslate = async () => {
    const clean = sourceText.trim()
    if (!clean || translating) return
    const primaryModel = (activeModel || models[0]?.name || '').trim()
    if (!primaryModel) {
      setErrorMsg('请先在设置或模型管理中选择一个可用模型。')
      return
    }

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setErrorMsg(null)
    setTranslatedText('')
    setSecondTranslatedText('')
    setTranslating(true)

    const prompt = buildTranslationPrompt({
      text: clean,
      sourceLang,
      targetLang,
      style,
      glossary: parseGlossary(glossaryText),
    })

    const peerModel =
      compareEnabled && secondModel && secondModel !== primaryModel ? secondModel : ''

    try {
      const primaryPromise = runSingleStream(primaryModel, prompt, ctrl.signal, setTranslatedText)
      const secondPromise = peerModel
        ? runSingleStream(peerModel, prompt, ctrl.signal, setSecondTranslatedText)
        : Promise.resolve('')

      const [out1, out2] = await Promise.all([primaryPromise, secondPromise])
      if (!ctrl.signal.aborted && out1) {
        addHistory({
          sourceLang,
          targetLang,
          style,
          sourceText: clean,
          translatedText: out1,
          model: primaryModel,
          secondModel: peerModel || undefined,
          secondTranslatedText: out2 || undefined,
        })
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setErrorMsg(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setTranslating(false)
    }
  }

  return (
    <div data-testid="translate-view" className="h-full flex flex-col overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-4 py-3 border-b border-gray-200 dark:border-white/[0.06] flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1.5 mr-2">
          <Languages size={15} className="text-blue-500" />
          <h2 className="text-xs font-semibold text-gray-900 dark:text-gray-100">双栏翻译</h2>
        </div>

        {/* Language selectors + swap */}
        <div className="flex items-center gap-1.5">
          <select
            aria-label="源语言"
            value={sourceLang}
            onChange={(e) => setSourceLang(e.target.value)}
            className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-white/[0.06] border border-gray-200 dark:border-white/10 text-[0.72rem] text-gray-800 dark:text-gray-200"
          >
            {TRANSLATION_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={swapLanguages}
            title="互换源语言与目标语言"
            className="p-1.5 rounded-lg border border-gray-200 dark:border-white/10 text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
          >
            <ArrowLeftRight size={12} />
          </button>
          <select
            aria-label="目标语言"
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-white/[0.06] border border-gray-200 dark:border-white/10 text-[0.72rem] text-gray-800 dark:text-gray-200"
          >
            {TRANSLATION_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        {/* Style pills */}
        <div className="flex items-center gap-1 bg-gray-100 dark:bg-white/[0.04] rounded-lg p-0.5">
          {TRANSLATION_STYLES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStyle(s.id as TranslationStyleId)}
              className={`px-2 py-1 rounded-md text-[0.68rem] transition-colors ${
                style === s.id
                  ? 'bg-white dark:bg-white/15 text-blue-600 dark:text-blue-300 font-medium shadow-xs'
                  : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="flex-1" />

        {/* Dual model toggle */}
        <label className="inline-flex items-center gap-1.5 text-[0.7rem] text-gray-600 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={compareEnabled}
            onChange={(e) => setCompareEnabled(e.target.checked)}
            className="rounded border-gray-300 dark:border-white/20"
          />
          <span>双模型对照</span>
        </label>
        {compareEnabled && (
          <select
            aria-label="第二对照模型"
            value={secondModel}
            onChange={(e) => setSecondModel(e.target.value)}
            className="max-w-[180px] px-2 py-1 rounded-lg bg-gray-100 dark:bg-white/[0.06] border border-gray-200 dark:border-white/10 text-[0.68rem] text-gray-800 dark:text-gray-200"
          >
            <option value="">选择对照模型…</option>
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {displayModelName(m.name)}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={() => setGlossaryOpen((v) => !v)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[0.68rem] transition-colors ${
            glossaryOpen
              ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-300'
              : 'border-gray-200 dark:border-white/10 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
          }`}
        >
          {glossaryOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span>术语表</span>
        </button>

        <button
          type="button"
          onClick={() => setHistoryOpen((v) => !v)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[0.68rem] transition-colors ${
            historyOpen
              ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-300'
              : 'border-gray-200 dark:border-white/10 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
          }`}
        >
          <History size={12} />
          <span>历史 ({history.length})</span>
        </button>
      </div>

      {/* Glossary Drawer */}
      {glossaryOpen && (
        <div className="px-4 py-2.5 border-b border-gray-200 dark:border-white/[0.06] bg-gray-50/70 dark:bg-white/[0.02] space-y-1">
          <div className="text-[0.66rem] text-gray-500">
            自定义术语对照表（每行一条，支持 `原文 = 译文` 或 `原文 -&gt; 译文`）：
          </div>
          <textarea
            rows={2}
            value={glossaryText}
            onChange={(e) => setGlossaryText(e.target.value)}
            placeholder="例如：KV Cache = 键值缓存&#10;Speculative Decoding -> 投机解码"
            className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-black/30 border border-gray-200 dark:border-white/10 text-[0.7rem] text-gray-800 dark:text-gray-100 focus:outline-none focus:border-blue-400"
          />
        </div>
      )}

      {/* Dual Panes + Optional History */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-200 dark:divide-white/[0.06] min-h-0">
          {/* Source Pane */}
          <div className="flex flex-col p-4 min-h-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[0.7rem] font-medium text-gray-500">
                原文输入（Ctrl+Enter 翻译 · {sourceText.length} 字）
              </span>
              <div className="flex items-center gap-1.5">
                {sourceText && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceText('')
                      setTranslatedText('')
                      setSecondTranslatedText('')
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[0.64rem] text-gray-400 hover:text-red-500 transition-colors"
                  >
                    <Trash2 size={11} />
                    <span>清空</span>
                  </button>
                )}
                {translating ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-red-600 text-white text-[0.7rem] font-medium hover:bg-red-500 transition-colors"
                  >
                    <Square size={11} />
                    <span>停止</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!sourceText.trim()}
                    onClick={() => void handleTranslate()}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-blue-600 text-white text-[0.7rem] font-medium hover:bg-blue-500 disabled:opacity-45 transition-colors"
                  >
                    <Sparkles size={11} />
                    <span>立即翻译</span>
                  </button>
                )}
              </div>
            </div>

            <textarea
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void handleTranslate()
                }
              }}
              placeholder="在此输入或粘贴需要翻译的段落、技术文档、论文或邮件正文…"
              className="flex-1 w-full resize-none rounded-xl p-3 bg-gray-50/70 dark:bg-black/20 border border-gray-200 dark:border-white/[0.08] text-[0.82rem] leading-relaxed text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:border-blue-400"
            />
          </div>

          {/* Target Pane */}
          <div className="flex flex-col p-4 min-h-0 gap-3 overflow-y-auto scrollbar-thin">
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[0.7rem] font-medium text-gray-500">
                  译文输出 · {activeModel ? displayModelName(activeModel) : '未选模型'}
                </span>
                <div className="flex items-center gap-1.5">
                  {translatedText && (
                    <>
                      <button
                        type="button"
                        onClick={handleSaveToNote}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-gray-200 dark:border-white/10 text-[0.64rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                      >
                        <BookOpen size={11} />
                        <span>{savedTip ? '已存笔记' : '存为笔记'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy('primary', translatedText)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-gray-200 dark:border-white/10 text-[0.64rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                      >
                        {copiedWhich === 'primary' ? (
                          <Check size={11} className="text-emerald-500" />
                        ) : (
                          <Copy size={11} />
                        )}
                        <span>{copiedWhich === 'primary' ? '已复制' : '复制译文'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {errorMsg && (
                <div className="mb-2 text-[0.68rem] text-red-500 dark:text-red-400">
                  {errorMsg}
                </div>
              )}

              <div className="flex-1 overflow-y-auto scrollbar-thin rounded-xl p-3 bg-gray-50/40 dark:bg-black/15 border border-gray-200 dark:border-white/[0.06] text-[0.82rem] leading-relaxed text-gray-900 dark:text-gray-100 whitespace-pre-wrap select-text">
                {translatedText || (
                  <span className="text-gray-400 text-[0.74rem]">
                    翻译结果将在此实时流式呈现…
                  </span>
                )}
              </div>
            </div>

            {compareEnabled && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[0.68rem] font-medium text-gray-500">
                    对照译文 · {secondModel ? displayModelName(secondModel) : '请在上方选择第二模型'}
                  </span>
                  {secondTranslatedText && (
                    <button
                      type="button"
                      onClick={() => handleCopy('secondary', secondTranslatedText)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-gray-200 dark:border-white/10 text-[0.64rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                    >
                      {copiedWhich === 'secondary' ? (
                        <Check size={11} className="text-emerald-500" />
                      ) : (
                        <Copy size={11} />
                      )}
                      <span>{copiedWhich === 'secondary' ? '已复制' : '复制对照'}</span>
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto scrollbar-thin rounded-xl p-3 bg-gray-50/40 dark:bg-black/15 border border-gray-200 dark:border-white/[0.06] text-[0.8rem] leading-relaxed text-gray-900 dark:text-gray-100 whitespace-pre-wrap select-text">
                  {secondTranslatedText || (
                    <span className="text-gray-400 text-[0.7rem]">对照模型译文输出区…</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* History Side List */}
        {historyOpen && (
          <aside className="w-72 shrink-0 border-l border-gray-200 dark:border-white/[0.06] flex flex-col bg-gray-50/50 dark:bg-black/20">
            <div className="px-3 py-2 border-b border-gray-200 dark:border-white/[0.06] flex items-center justify-between">
              <span className="text-[0.7rem] font-medium text-gray-700 dark:text-gray-300">
                最近翻译记录
              </span>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={clearHistory}
                  className="text-[0.62rem] text-gray-400 hover:text-red-500 transition-colors"
                >
                  清空
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto scrollbar-thin p-2 space-y-1.5">
              {history.length === 0 ? (
                <div className="text-center text-[0.66rem] text-gray-400 py-8">暂无历史记录</div>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    className="group rounded-lg border border-gray-200 dark:border-white/[0.06] bg-white dark:bg-white/[0.02] p-2 hover:border-blue-400/40 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSourceLang(item.sourceLang)
                        setTargetLang(item.targetLang)
                        setStyle(item.style)
                        setSourceText(item.sourceText)
                        setTranslatedText(item.translatedText)
                        setSecondTranslatedText(item.secondTranslatedText ?? '')
                      }}
                      className="w-full text-left space-y-1"
                    >
                      <div className="text-[0.66rem] text-gray-800 dark:text-gray-200 line-clamp-2">
                        {item.sourceText}
                      </div>
                      <div className="text-[0.6rem] text-gray-400 line-clamp-1">
                        → {item.translatedText}
                      </div>
                    </button>
                    <div className="mt-1 flex items-center justify-between text-[0.58rem] text-gray-400">
                      <span>{new Date(item.createdAt).toLocaleTimeString()}</span>
                      <button
                        type="button"
                        onClick={() => removeHistory(item.id)}
                        className="opacity-0 group-hover:opacity-100 hover:text-red-500 transition-opacity"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
