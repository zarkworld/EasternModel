import { useEffect, useRef, useState } from 'react'
import { v4 as uuid } from 'uuid'
import { X, Send, Square, Trash2, Copy, Check, MessageSquarePlus } from 'lucide-react'
import { getProviderForModel } from '../../api/providers'
import type { ChatMessage } from '../../api/providers/types'
import { useChatStore } from '../../stores/chatStore'
import { useModelStore } from '../../stores/modelStore'
import { buildSideChatSystemPrompt } from '../../lib/chat-turns'
import { MarkdownRenderer } from './MarkdownRenderer'

interface SideMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
}

interface Props {
  conversationId: string | null
  onClose: () => void
}

/**
 * 支线追问侧栏（Side Chat Drawer，v3.3.0）。
 *
 * 在主对话右侧独立进行概念解释、报错排查或翻译，不修改主线程历史与上下文窗口。
 */
export function SideChatDrawer({ conversationId, onClose }: Props) {
  const activeModel = useModelStore((s) => s.activeModel)
  const mainMessages = useChatStore((s) => {
    if (!conversationId) return []
    return s.conversations.find((c) => c.id === conversationId)?.messages ?? []
  })

  const [messages, setMessages] = useState<SideMessage[]>([])
  const [includeSnapshot, setIncludeSnapshot] = useState(true)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages])

  const handleStop = () => {
    abortRef.current?.abort()
    setStreaming(false)
  }

  const handleCopy = (id: string, content: string) => {
    void navigator.clipboard?.writeText(content).catch(() => {})
    setCopiedId(id)
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600)
  }

  const handleSend = async () => {
    const clean = input.trim()
    if (!clean || streaming) return
    const model = (activeModel || '').trim()
    if (!model) return

    const userMsg: SideMessage = { id: uuid(), role: 'user', content: clean }
    const assistantId = uuid()
    const nextHistory = [...messages, userMsg]
    setMessages([...nextHistory, { id: assistantId, role: 'assistant', content: '' }])
    setInput('')
    setStreaming(true)

    const ctrl = new AbortController()
    abortRef.current = ctrl

    try {
      const sysPrompt = buildSideChatSystemPrompt(mainMessages, includeSnapshot)
      const payload: ChatMessage[] = [
        { role: 'system', content: sysPrompt },
        ...nextHistory.map((m) => ({ role: m.role, content: m.content })),
      ]
      const { provider, modelId } = getProviderForModel(model)
      let acc = ''
      for await (const chunk of provider.chatStream(modelId, payload, {
        temperature: 0.5,
        signal: ctrl.signal,
      })) {
        if (chunk.content) {
          acc += chunk.content
          const snapshotText = acc
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: snapshotText } : m)),
          )
        }
      }
      if (!acc) {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: '（未返回文本内容）' } : m)),
        )
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        const msg = err instanceof Error ? err.message : String(err)
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, content: `请求失败：${msg}` } : m,
          ),
        )
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
    }
  }

  return (
    <aside
      data-testid="side-chat-drawer"
      className="w-[340px] sm:w-[380px] shrink-0 h-full border-l border-gray-200 dark:border-white/[0.06] bg-white dark:bg-[#1a1a1d] flex flex-col"
    >
      {/* 头部标题与控制 */}
      <div className="px-3 py-2 border-b border-gray-200 dark:border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <MessageSquarePlus size={13} className="text-blue-500 shrink-0" />
          <span className="text-[0.72rem] font-semibold text-gray-900 dark:text-gray-100 truncate">
            支线追问
          </span>
          <span className="text-[0.58rem] text-gray-400 truncate">不污染主对话</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              handleStop()
              setMessages([])
            }}
            title="清空支线记录"
            className="p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10"
          >
            <Trash2 size={12} />
          </button>
          <button
            type="button"
            onClick={() => {
              handleStop()
              onClose()
            }}
            aria-label="关闭支线追问"
            className="p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* 快照开关 */}
      <div className="px-3 py-1.5 border-b border-gray-100 dark:border-white/[0.04] flex items-center justify-between text-[0.6rem] text-gray-500 dark:text-gray-400">
        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeSnapshot}
            onChange={(e) => setIncludeSnapshot(e.target.checked)}
            className="accent-blue-500"
          />
          <span>携带主对话最近上下文（只读快照）</span>
        </label>
      </div>

      {/* 消息流 */}
      <div ref={listRef} className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-2.5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 text-[0.65rem] text-gray-400 space-y-1.5">
            <MessageSquarePlus size={20} className="opacity-40" />
            <p className="font-medium text-gray-500 dark:text-gray-300">随手开一条支线追问</p>
            <p className="leading-relaxed">
              遇到复杂概念、报错或翻译想插一句又不想打断主线程思考时，在这里随时发问。
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-lg p-2.5 text-[0.68rem] ${
                m.role === 'user'
                  ? 'bg-blue-500/10 text-gray-900 dark:text-blue-100 ml-6'
                  : 'bg-gray-50 dark:bg-white/[0.03] text-gray-800 dark:text-gray-200 mr-2 border border-gray-200/70 dark:border-white/[0.06]'
              }`}
            >
              {m.role === 'user' ? (
                <div className="whitespace-pre-wrap break-words">{m.content}</div>
              ) : (
                <div className="space-y-1.5">
                  <MarkdownRenderer content={m.content || '正在思考…'} />
                  {m.content && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleCopy(m.id, m.content)}
                        className="inline-flex items-center gap-1 text-[0.58rem] text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                      >
                        {copiedId === m.id ? <Check size={10} /> : <Copy size={10} />}
                        <span>{copiedId === m.id ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* 输入栏 */}
      <div className="p-2.5 border-t border-gray-200 dark:border-white/[0.06] space-y-1.5">
        <div className="flex gap-1.5 items-end">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSend()
              }
            }}
            placeholder={activeModel ? '在此输入支线问题（Enter 发送）…' : '请先在左侧选择一个模型'}
            disabled={!activeModel || streaming}
            className="flex-1 resize-none rounded-lg px-2.5 py-1.5 text-[0.68rem] bg-gray-100 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:border-blue-400 disabled:opacity-50"
          />
          {streaming ? (
            <button
              type="button"
              onClick={handleStop}
              aria-label="停止支线生成"
              className="p-2 rounded-lg bg-red-500/15 text-red-500 hover:bg-red-500/25 transition-colors shrink-0"
            >
              <Square size={13} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!activeModel || !input.trim()}
              aria-label="发送支线问题"
              className="p-2 rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors shrink-0"
            >
              <Send size={13} />
            </button>
          )}
        </div>
      </div>
    </aside>
  )
}
