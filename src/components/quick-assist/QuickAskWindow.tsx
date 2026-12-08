import { useCallback, useEffect, useRef, useState } from 'react'
import { Send, Square, Copy, Check, ArrowUpRight, X, Sparkles } from 'lucide-react'
import { backendCall } from '../../api/backend'
import { getProviderForModel } from '../../api/providers'
import { useModelStore } from '../../stores/modelStore'
import { useProviderStore } from '../../stores/providerStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { MarkdownRenderer } from '../chat/MarkdownRenderer'
import {
  QUICK_ASK_OPEN_EVENT,
  SELECTION_ACTIONS,
  buildSelectionPrompt,
  type SelectionAction,
} from '../../lib/quick-assist'

interface OpenPayload {
  mode?: 'ask' | 'selection'
  text?: string
}

/**
 * 独立轻量全局悬浮窗（`quick-ask`）。
 *
 * 按下全局快捷浮窗或划词热键即时弹出，支持一键翻译/解释/总结/润色、
 * 实时流式输出，并可一键将问答无缝转入主窗口继续长对话。
 */
export function QuickAskWindow() {
  const selectedModel = useModelStore((s) => s.activeModel)
  const theme = useSettingsStore((s) => s.settings.theme)

  const [mode, setMode] = useState<'ask' | 'selection'>('ask')
  const [selectedText, setSelectedText] = useState('')
  const [input, setInput] = useState('')
  const [lastPrompt, setLastPrompt] = useState('')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [copied, setCopied] = useState(false)

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme !== 'light')
    document.documentElement.classList.toggle('light', theme === 'light')
  }, [theme])

  useEffect(() => {
    void useProviderStore.getState().hydrateProviderKeys().catch(() => {})
    setTimeout(() => inputRef.current?.focus(), 60)
  }, [])

  const hideWindow = useCallback(() => {
    abortRef.current?.abort()
    void backendCall('quick_assist_hide').catch(() => {})
  }, [])

  // Esc 快速关闭悬浮窗
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        hideWindow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hideWindow])

  // 监听 Rust 发来的唤起与划词文本载荷
  useEffect(() => {
    let unlisten: (() => void) | null = null
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        unlisten = await listen<OpenPayload>(QUICK_ASK_OPEN_EVENT, (event) => {
          const nextMode = event.payload?.mode === 'selection' ? 'selection' : 'ask'
          const nextText = (event.payload?.text || '').trim()
          setMode(nextMode)
          setSelectedText(nextText)
          setError(null)
          if (nextMode === 'ask') {
            setInput('')
          }
          setTimeout(() => inputRef.current?.focus(), 40)
        })
      } catch {
        // 浏览器调试环境静默
      }
    })()
    return () => { unlisten?.() }
  }, [])

  const runPrompt = useCallback(async (promptText: string) => {
    const cleaned = promptText.trim()
    if (!cleaned || streaming) return
    const model = useModelStore.getState().activeModel
    if (!model) {
      setError('尚未选择可用模型，请先在主窗口选择一个本地或云端模型。')
      return
    }

    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    setLastPrompt(cleaned)
    setAnswer('')
    setError(null)
    setStreaming(true)

    try {
      const { provider, modelId } = getProviderForModel(model)
      let acc = ''
      for await (const chunk of provider.chatStream(
        modelId,
        [{ role: 'user', content: cleaned }],
        {
          temperature: useSettingsStore.getState().settings.temperature,
          signal: ctrl.signal,
        },
      )) {
        if (chunk.content) {
          acc += chunk.content
          setAnswer(acc)
        }
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setStreaming(false)
    }
  }, [streaming])

  const handleSubmit = () => {
    const combined = mode === 'selection' && selectedText && input.trim()
      ? `${input.trim()}\n\n参考选中内容：\n${selectedText}`
      : (input.trim() || selectedText)
    if (!combined) return
    void runPrompt(combined)
  }

  const handleQuickAction = (actionId: SelectionAction['id']) => {
    const source = selectedText || input.trim()
    if (!source) return
    void runPrompt(buildSelectionPrompt(actionId, source))
  }

  const handleCopy = () => {
    if (!answer) return
    void navigator.clipboard.writeText(answer)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const handleHandoff = () => {
    void backendCall('quick_assist_handoff_to_main', {
      prompt: lastPrompt || input || selectedText,
      answer,
      model: selectedModel || null,
    }).catch(() => {})
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0c0e14] text-gray-100 border border-white/15 rounded-xl overflow-hidden select-none">
      {/* 顶部可拖拽标题栏 */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between px-3.5 py-2.5 bg-white/[0.03] border-b border-white/10"
      >
        <div className="flex items-center gap-2 min-w-0" data-tauri-drag-region>
          <Sparkles size={13} className="text-blue-400 shrink-0" />
          <span className="text-xs font-medium text-white truncate">
            {mode === 'selection' ? '划词助手' : '快速提问'}
          </span>
          {selectedModel && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/8 text-gray-400 font-mono truncate max-w-[260px]">
              {selectedModel}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={hideWindow}
          className="p-1 rounded text-gray-400 hover:text-white hover:bg-white/10"
          title="关闭 (Esc)"
        >
          <X size={14} />
        </button>
      </div>

      {/* 划词引用预览 + 快捷动作栏 */}
      {selectedText && (
        <div className="px-3.5 pt-2.5 space-y-2 border-b border-white/8 pb-2.5 bg-white/[0.015]">
          <div className="text-[11px] text-gray-400 line-clamp-2 select-text bg-black/30 rounded px-2.5 py-1.5 border border-white/8">
            {selectedText}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SELECTION_ACTIONS.map((act) => (
              <button
                key={act.id}
                type="button"
                disabled={streaming}
                onClick={() => handleQuickAction(act.id)}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-500/15 border border-blue-400/25 text-blue-200 hover:bg-blue-500/25 disabled:opacity-40 transition-colors"
              >
                {act.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 回答展示区 */}
      <div className="flex-1 overflow-y-auto px-4 py-3 select-text text-sm">
        {error && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg p-2.5 mb-2">
            {error}
          </div>
        )}
        {answer ? (
          <MarkdownRenderer content={answer} />
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-gray-500">
            {selectedText
              ? '点击上方快捷动作，或在下方输入追问并按 Enter 发送。'
              : '输入任意问题并按 Enter 发送，按 Esc 隐藏浮窗。'}
          </div>
        )}
      </div>

      {/* 底部输入与动作栏 */}
      <div className="p-3 border-t border-white/10 bg-white/[0.02] space-y-2">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSubmit()
              }
            }}
            placeholder={selectedText ? '针对选中内容提问（Enter 发送）…' : '向本地大模型快速提问（Enter 发送）…'}
            className="flex-1 resize-none rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-xs text-gray-100 placeholder-gray-500 focus:border-blue-400/50 outline-none select-text"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="h-9 px-3 rounded-lg bg-red-600/80 hover:bg-red-600 text-white text-xs flex items-center gap-1"
            >
              <Square size={12} /> 停止
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs flex items-center gap-1"
            >
              <Send size={12} /> 发送
            </button>
          )}
        </div>

        {(answer || lastPrompt) && (
          <div className="flex items-center justify-between text-[11px] text-gray-400">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!answer}
              className="flex items-center gap-1 hover:text-white disabled:opacity-40"
            >
              {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
              {copied ? '已复制答案' : '复制答案'}
            </button>
            <button
              type="button"
              onClick={handleHandoff}
              className="flex items-center gap-1 text-blue-300 hover:text-blue-200"
            >
              在主窗口继续对话 <ArrowUpRight size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
