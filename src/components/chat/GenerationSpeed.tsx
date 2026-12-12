import { Zap } from 'lucide-react'
import { useChatStore } from '../../stores/chatStore'
import { useGenerationStore } from '../../stores/generationStore'
import { formatTokPerSec } from '../../lib/generation-speed'

/**
 * Generation speed next to the context counter: a live `~` estimate while
 * the reply streams, the exact server-reported tok/s once it lands
 * (lib/generation-speed.ts). Renders nothing until there is a number worth
 * showing, so the strip never carries a placeholder.
 */
export function GenerationSpeed() {
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const speed = useGenerationStore((s) =>
    activeConversationId ? s.speeds[activeConversationId] : undefined,
  )
  if (!speed) return null
  const title = speed.estimated
    ? '生成速度（流式估算，服务端返回 timings 后定格为精确值）'
    : '生成速度（服务端 timings）'
      + (speed.promptTokPerSec
        ? `；prompt 处理 ${formatTokPerSec(speed.promptTokPerSec)} tok/s`
        : '')
      + (speed.generationMs
        ? `；生成耗时 ${(speed.generationMs / 1000).toFixed(1)}s`
        : '')
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[0.55rem] lu-hud-num text-gray-500 dark:text-gray-400"
      title={title}
      data-testid="generation-speed"
    >
      <Zap size={9} aria-hidden />
      {speed.estimated ? '~' : ''}{formatTokPerSec(speed.tokPerSec)} tok/s
    </span>
  )
}
