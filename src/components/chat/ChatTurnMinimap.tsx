import { useMemo, useState } from 'react'
import type { Message } from '../../types/chat'
import { extractChatTurns } from '../../lib/chat-turns'

interface Props {
  messages: readonly Message[]
}

/**
 * 长对话右侧轮次导航轨道（Chat Turn Minimap，v3.3.0）。
 *
 * 仅在对话达到 3 轮及以上时显示极简刻度点，悬停可预览全部提问目录并一键平滑定位。
 */
export function ChatTurnMinimap({ messages }: Props) {
  const [hovered, setHovered] = useState(false)
  const turns = useMemo(() => extractChatTurns(messages), [messages])

  if (turns.length < 3) {
    return null
  }

  const scrollToTurn = (turnId: string) => {
    const target = document.getElementById(`chat-turn-${turnId}`)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  return (
    <div
      data-testid="chat-turn-minimap"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="hidden md:flex absolute right-1.5 top-1/2 -translate-y-1/2 z-20 items-center"
    >
      {/* 悬停展开的目录气泡 */}
      {hovered && (
        <div className="mr-1.5 w-56 max-h-64 overflow-y-auto scrollbar-thin rounded-xl border border-gray-200 dark:border-white/10 bg-white/95 dark:bg-[#18181b]/95 backdrop-blur-md shadow-xl p-1.5 space-y-0.5">
          <div className="px-2 py-0.5 text-[0.58rem] font-medium text-gray-400">
            对话轮次导航（{turns.length}）
          </div>
          {turns.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => scrollToTurn(t.id)}
              className="w-full text-left px-2 py-1 rounded-md text-[0.62rem] text-gray-700 dark:text-gray-300 hover:bg-blue-500/10 hover:text-blue-600 dark:hover:text-blue-300 flex items-center gap-1.5 transition-colors"
            >
              <span className="text-[0.55rem] font-mono text-gray-400 shrink-0">#{t.index}</span>
              <span className="truncate">{t.title}</span>
            </button>
          ))}
        </div>
      )}

      {/* 右侧极简刻度点列 */}
      <div
        aria-label="对话轮次导航"
        className="flex flex-col items-center gap-1.5 py-2 px-1 rounded-full bg-gray-100/70 dark:bg-white/[0.04] border border-gray-200/70 dark:border-white/[0.06] backdrop-blur-sm"
      >
        {turns.slice(-16).map((t, i, arr) => (
          <button
            key={t.id}
            type="button"
            onClick={() => scrollToTurn(t.id)}
            title={`#${t.index}: ${t.title}`}
            className={`rounded-full transition-all ${
              i === arr.length - 1
                ? 'w-2 h-2 bg-blue-500'
                : 'w-1.5 h-1.5 bg-gray-400/60 dark:bg-white/25 hover:bg-blue-400 hover:scale-125'
            }`}
          />
        ))}
      </div>
    </div>
  )
}
