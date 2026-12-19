import { useEffect, useState } from 'react'
import { Zap } from 'lucide-react'
import { useChatStore } from '../../stores/chatStore'
import { useGenerationStore } from '../../stores/generationStore'
import { formatTokPerSec } from '../../lib/generation-speed'

/** `0:07`, `3:24`, `1:02:03` — elapsed prompt-processing time. */
function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const sec = String(totalSec % 60).padStart(2, '0')
  const min = Math.floor(totalSec / 60) % 60
  const hours = Math.floor(totalSec / 3600)
  return hours > 0 ? `${hours}:${String(min).padStart(2, '0')}:${sec}` : `${min}:${sec}`
}

/**
 * Generation speed next to the context counter: a live `~` estimate while
 * the reply streams, the exact server-reported tok/s once it lands
 * (lib/generation-speed.ts). Before the first token there is no speed to
 * show, but on a slow local model that prompt-processing phase runs for
 * minutes; the strip then names the phase and its elapsed time instead of
 * sitting empty (2026-12-19: a 27,847-token uncached prompt, ~21 min, no
 * readout at all). The placeholder carries no tok/s figure, so it cannot
 * be mistaken for one.
 *
 * The speed object carries no output token count of its own. Once the turn
 * lands it does carry the generation time, and rate × time is the count
 * the server reported (or the tracker's estimate of it), so that derived
 * count rides next to the speed. While streaming there is neither a count
 * nor an elapsed time in the store, so no count is shown then; the title
 * says when it appears instead of inventing one.
 */
export function GenerationSpeed() {
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const speed = useGenerationStore((s) =>
    activeConversationId ? s.speeds[activeConversationId] : undefined,
  )
  const promptStartedAt = useGenerationStore((s) =>
    activeConversationId ? s.promptProcessing[activeConversationId] : undefined,
  )
  const generating = useGenerationStore((s) =>
    activeConversationId ? !!s.generating[activeConversationId] : false,
  )
  const [now, setNow] = useState(() => Date.now())
  const promptPhase = !speed && promptStartedAt !== undefined && generating
  useEffect(() => {
    if (!promptPhase) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [promptPhase, promptStartedAt])
  // `now` can predate the phase (mounted long before the call started);
  // the first tick is at most a second out, the floor keeps it honest.
  const elapsedMs = promptStartedAt === undefined ? 0 : Math.max(0, now - promptStartedAt)
  if (!speed) {
    if (!promptPhase || promptStartedAt === undefined) return null
    return (
      <span
        className="inline-flex items-center gap-0.5 text-[0.55rem] lu-hud-num text-gray-500 dark:text-gray-400"
        title="正在处理 prompt（首个 token 尚未返回）；生成速度在输出开始后显示，结束时以服务端 timings 定格"
        data-testid="generation-prompt-processing"
      >
        <Zap size={9} aria-hidden />
        prompt 处理中 · {formatElapsed(elapsedMs)}
      </span>
    )
  }
  const outputTokens = speed.generationMs && speed.generationMs > 0
    ? Math.round(speed.tokPerSec * (speed.generationMs / 1000))
    : undefined
  const title = (speed.estimated
    ? '生成速度（流式估算，服务端返回 timings 后定格为精确值）'
    : '生成速度（服务端 timings）'
      + (speed.promptTokPerSec
        ? `；prompt 处理 ${formatTokPerSec(speed.promptTokPerSec)} tok/s`
        : '')
      + (speed.generationMs
        ? `；生成耗时 ${(speed.generationMs / 1000).toFixed(1)}s`
        : ''))
    + (outputTokens !== undefined
      ? `；本轮${speed.estimated ? '约' : ''}生成 ${outputTokens} token`
      : '；本轮已生成 token 数在生成结束、服务端返回 timings 后显示')
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[0.55rem] lu-hud-num text-gray-500 dark:text-gray-400"
      title={title}
      data-testid="generation-speed"
    >
      <Zap size={9} aria-hidden />
      {speed.estimated ? '~' : ''}{formatTokPerSec(speed.tokPerSec)} tok/s
      {outputTokens !== undefined && (
        <span data-testid="generation-output-tokens">
          · {speed.estimated ? '~' : ''}{outputTokens} tok
        </span>
      )}
    </span>
  )
}
