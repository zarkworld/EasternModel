import { useState, useRef, useEffect } from 'react'
import { v4 as uuid } from 'uuid'
import {
  ArrowLeft,
  Send,
  Square,
  Zap,
  Clock,
  Hash,
  Plus,
  X,
  ArrowUpRight,
  Gauge,
} from 'lucide-react'
import {
  MAX_COMPARE_SLOTS,
  MIN_COMPARE_SLOTS,
  useCompareStore,
  type CompareSlot,
} from '../../stores/compareStore'
import { useModels } from '../../hooks/useModels'
import { useABCompare } from '../../hooks/useABCompare'
import { useChatStore } from '../../stores/chatStore'
import { useUIStore } from '../../stores/uiStore'
import { MarkdownRenderer } from './MarkdownRenderer'
import { StatusChip } from '../status/StatusChip'
import { deriveRunStatus } from '../status/run-status'
import { stripModelNoise } from '../../lib/strip-model-noise'
import { compareFailureText } from '../../lib/compare-failure'
import { displayModelName } from '../../api/providers/registry'

const SLOT_COLORS = [
  'text-red-400 border-red-500/30 bg-red-500/10',
  'text-blue-400 border-blue-500/30 bg-blue-500/10',
  'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
  'text-purple-400 border-purple-500/30 bg-purple-500/10',
]

function CompareColumn({
  slot,
  index,
  canRemove,
  textModels,
  onSelectModel,
  onRemove,
  onAdopt,
}: {
  slot: CompareSlot
  index: number
  canRemove: boolean
  textModels: Array<{ name: string }>
  onSelectModel: (model: string) => void
  onRemove: () => void
  onAdopt: (slot: CompareSlot, assistantIndex: number) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const colorCls = SLOT_COLORS[index % SLOT_COLORS.length]
  const labelChar = String.fromCharCode(65 + index)

  useEffect(() => {
    if (slot.isStreaming && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [slot.messages, slot.isStreaming])

  return (
    <div className="flex flex-col min-w-0 min-h-0 border border-gray-200/70 dark:border-white/[0.06] rounded-lg overflow-hidden bg-gray-50/40 dark:bg-white/[0.015]">
      {/* 栏头：模型选择器 + 性能指标 + 移除按钮 */}
      <div className="px-2.5 py-1.5 border-b border-gray-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <select
            value={slot.model}
            onChange={(e) => onSelectModel(e.target.value)}
            aria-label={`模型 ${labelChar}`}
            className={`max-w-[180px] truncate px-2 py-0.5 rounded-md border t-micro focus:outline-none ${colorCls}`}
          >
            <option value="">选择模型 {labelChar}</option>
            {textModels.map((m) => (
              <option key={m.name} value={m.name}>
                {displayModelName(m.name)}
              </option>
            ))}
          </select>
          {canRemove && (
            <button
              type="button"
              onClick={onRemove}
              title={`移除模型 ${labelChar}`}
              className="p-0.5 rounded text-gray-400 hover:text-red-400 hover:bg-red-500/10"
            >
              <X size={11} />
            </button>
          )}
        </div>

        {slot.stats && (
          <div className="flex flex-wrap items-center gap-2 text-[0.55rem] text-gray-500 dark:text-gray-400 lu-hud-num shrink-0">
            {slot.stats.ttftMs != null && (
              <span className="inline-flex items-center gap-0.5" title="首字延迟 (TTFT)">
                <Gauge size={9} />
                {(slot.stats.ttftMs / 1000).toFixed(2)}s TTFT
              </span>
            )}
            <span className="inline-flex items-center gap-0.5" title="生成速度">
              <Zap size={9} />
              {slot.stats.tokensPerSec.toFixed(1)} t/s
            </span>
            <span className="inline-flex items-center gap-0.5" title="总耗时">
              <Clock size={9} />
              {(slot.stats.timeMs / 1000).toFixed(1)}s
            </span>
            <span className="inline-flex items-center gap-0.5" title="输出 Chunk / Token 数">
              <Hash size={9} />
              {slot.stats.tokens}
            </span>
          </div>
        )}
      </div>

      {/* 栏内消息流 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-3">
        {slot.messages.map((msg, mIdx) => {
          const cleanText = msg.role === 'assistant' ? stripModelNoise(msg.content || '') : ''
          return (
            <div
              key={msg.id}
              className={`text-[0.7rem] ${
                msg.role === 'user'
                  ? 'text-gray-500 dark:text-gray-400 italic'
                  : 'text-gray-800 dark:text-gray-200'
              }`}
            >
              {msg.role === 'assistant' ? (
                <div className="space-y-1.5">
                  {cleanText || (!slot.isStreaming && !msg.error) ? (
                    <MarkdownRenderer content={cleanText} />
                  ) : (
                    !msg.error && (
                      <div role="status" data-testid={`compare-status-${slot.id}`}>
                        <StatusChip {...deriveRunStatus({ message: { content: '' } })} />
                      </div>
                    )
                  )}
                  {msg.error && (
                    <p
                      role="alert"
                      data-testid={`compare-error-${slot.id}`}
                      className="mt-1 whitespace-pre-wrap text-red-400"
                    >
                      {compareFailureText(msg.error)}
                    </p>
                  )}
                  {cleanText && !slot.isStreaming && !msg.error && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => onAdopt(slot, mIdx)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-gray-200 dark:border-white/10 text-[0.58rem] text-gray-500 dark:text-gray-300 hover:border-blue-400/50 hover:text-blue-500 transition-colors"
                      >
                        <ArrowUpRight size={10} />
                        <span>采纳并转入主对话</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p>{msg.content}</p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function ABCompare() {
  const {
    slots,
    addSlot,
    removeSlot,
    setSlotModel,
    setComparing,
    reset,
  } = useCompareStore()
  const { models } = useModels()
  const textModels = models.filter((m) => m.type === 'text')
  const { sendCompare, stopCompare } = useABCompare()
  const [input, setInput] = useState('')

  const readySlots = slots.filter((s) => s.model.trim().length > 0)
  const isStreaming = slots.some((s) => s.isStreaming)
  const canSend = readySlots.length >= 2 && !isStreaming

  const handleSend = () => {
    if (!input.trim() || !canSend) return
    void sendCompare(input)
    setInput('')
  }

  const handleAdopt = (slot: CompareSlot, assistantIndex: number) => {
    const assistantMsg = slot.messages[assistantIndex]
    if (!assistantMsg || assistantMsg.role !== 'assistant') return
    const userMsg = [...slot.messages.slice(0, assistantIndex)]
      .reverse()
      .find((m) => m.role === 'user')

    const cleanAnswer = stripModelNoise(assistantMsg.content || '')
    const chatStore = useChatStore.getState()
    const convId = chatStore.createConversation(slot.model, '')
    const now = Date.now()
    if (userMsg?.content) {
      chatStore.addMessage(convId, {
        id: uuid(),
        role: 'user',
        content: userMsg.content,
        timestamp: now,
      })
    }
    chatStore.addMessage(convId, {
      id: uuid(),
      role: 'assistant',
      content: cleanAnswer,
      modelId: slot.model,
      timestamp: now + 1,
    })
    chatStore.setActiveConversation(convId)
    setComparing(false)
    useUIStore.getState().setView('chat')
  }

  const gridColsClass =
    slots.length <= 2
      ? 'grid-cols-1 md:grid-cols-2'
      : slots.length === 3
        ? 'grid-cols-1 md:grid-cols-3'
        : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'

  return (
    <div className="h-full flex flex-col">
      {/* 顶部栏 */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200/70 dark:border-white/5 gap-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setComparing(false)
              reset()
            }}
            aria-label="返回"
            className="p-1 rounded-lg hover:bg-gray-200 dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
          >
            <ArrowLeft size={14} />
          </button>
          <span className="text-[0.72rem] font-semibold text-gray-900 dark:text-white">
            多模型并行对比 (Split Chat)
          </span>
          <span className="text-[0.6rem] text-gray-400">
            同时对比 {slots.length} 个模型输出、TTFT 与速率
          </span>
        </div>

        <div className="flex items-center gap-2">
          {slots.length < MAX_COMPARE_SLOTS && (
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => addSlot('')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-white/10 text-[0.62rem] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 disabled:opacity-40"
            >
              <Plus size={11} />
              <span>添加对比模型（最多 4 个）</span>
            </button>
          )}
        </div>
      </div>

      {/* 多栏分屏流式区 */}
      <div className={`flex-1 min-h-0 p-2 grid gap-2 ${gridColsClass}`}>
        {slots.map((slot, idx) => (
          <CompareColumn
            key={slot.id}
            slot={slot}
            index={idx}
            canRemove={slots.length > MIN_COMPARE_SLOTS && !isStreaming}
            textModels={textModels}
            onSelectModel={(m) => setSlotModel(slot.id, m)}
            onRemove={() => removeSlot(slot.id)}
            onAdopt={handleAdopt}
          />
        ))}
      </div>

      {/* 底部统一提问输入框 */}
      <div className="px-3 py-2 border-t border-gray-200/70 dark:border-white/5">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
            aria-label="多模型共用的提示词"
            placeholder={
              readySlots.length >= 2
                ? `一条提问同时发送给已选的 ${readySlots.length} 个模型…`
                : '请至少选择 2 个待对比的模型'
            }
            disabled={readySlots.length < 2 || isStreaming}
            className="flex-1 px-3 py-2 rounded-lg bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-[0.7rem] text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus:border-blue-400 disabled:opacity-40"
          />
          {isStreaming ? (
            <button
              type="button"
              onClick={stopCompare}
              aria-label="停止"
              className="px-3 py-2 rounded-lg bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors"
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSend}
              disabled={!input.trim() || !canSend}
              aria-label="发送给对比模型"
              className="px-3 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-30"
            >
              <Send size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
