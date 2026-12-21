/**
 * Mechanical trim fallback (3.5.9, OOM batch 1).
 *
 * The agent loop's window chain (trim -> mid-run compaction -> decay ->
 * fitToWindow) used to sit in a bare `catch { sendMessages = agentMessages }`:
 * any throw in the chain silently sent the FULL history, tool catalogue on
 * top. On a local model whose VRAM headroom is already marginal that is the
 * difference between a long conversation and an OOM (2026-12-21 21:52 HKT,
 * 32.4K context). A failed trim must never widen the request.
 *
 * This is the deliberately dumb replacement, independent of the chain that
 * just failed: keep the system prompt, keep the newest rounds that fit the
 * send budget, truncate tool results (then other long turns) head-and-tail
 * when even the newest round alone is too big. If the system prompt plus a
 * truncated newest message still cannot fit, it throws and the caller stops
 * the send with an explicit error instead of sending anything.
 *
 * Send copy only: the input array and its messages are never mutated.
 */
import { estimateMessageTokens } from './context-compaction'
import { charsPerToken, estimateTokens } from './token-estimate'

export interface TrimFallbackMessage {
  role: string
  content: string
  images?: unknown[]
}

export interface TrimFallbackResult<T> {
  messages: T[]
  /** Estimated prompt tokens of `messages` (catalogue not included). */
  tokens: number
  /** Older messages dropped whole. */
  dropped: number
  /** Messages whose content was truncated to fit. */
  truncated: number
}

/** Thrown when no mechanical cut fits the budget; the caller must not send. */
export class TrimFallbackError extends Error {
  readonly budget: number
  readonly tokens: number
  constructor(budget: number, tokens: number) {
    super(
      `上下文裁剪失败，已停止发送以避免显存溢出（预算 ${budget} tokens，机械裁剪后仍需 ${tokens} tokens）。请新建对话或缩短历史后重试。`,
    )
    this.name = 'TrimFallbackError'
    this.budget = budget
    this.tokens = tokens
  }
}

const TRUNCATION_MARK = '\n…[truncated by trim fallback]…\n'
/** Below this a truncated message keeps no useful signal; drop instead. */
const MIN_KEPT_TOKENS = 64

function textOf(m: TrimFallbackMessage): string {
  return typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
}

function sizeOf<T extends TrimFallbackMessage>(messages: T[]): number {
  return estimateMessageTokens(
    messages.map((m) => ({ ...m, content: textOf(m) })) as never,
  )
}

/** Head-and-tail cut of `text` to about `targetTokens` estimated tokens. */
function cutToTokens(text: string, targetTokens: number): string {
  if (estimateTokens(text) <= targetTokens) return text
  const keepChars = Math.max(0, Math.floor(targetTokens * charsPerToken(text)) - TRUNCATION_MARK.length)
  if (keepChars <= 0) return TRUNCATION_MARK.trim()
  const head = Math.ceil(keepChars * 0.6)
  const tail = keepChars - head
  let cut = text.slice(0, head) + TRUNCATION_MARK + (tail > 0 ? text.slice(-tail) : '')
  // The estimate is script-aware but the char conversion is approximate;
  // shrink once more if it still reads over target.
  const over = estimateTokens(cut) - targetTokens
  if (over > 0 && cut.length > TRUNCATION_MARK.length + 16) {
    const drop = Math.min(cut.length - TRUNCATION_MARK.length - 16, Math.ceil(over * charsPerToken(cut)) + 8)
    cut = cut.slice(0, Math.max(0, head - drop)) + TRUNCATION_MARK + (tail > 0 ? text.slice(-tail) : '')
  }
  return cut
}

/**
 * Fit `messages` into `budgetTokens` mechanically. Throws TrimFallbackError
 * when the system prompt alone (or with the newest message truncated to its
 * floor) exceeds the budget, and on a non-positive budget.
 */
export function mechanicalTrimFallback<T extends TrimFallbackMessage>(
  messages: T[],
  budgetTokens: number,
): TrimFallbackResult<T> {
  const budget = Math.floor(budgetTokens)
  if (!Number.isFinite(budget) || budget <= 0) {
    throw new TrimFallbackError(budgetTokens, sizeOf(messages))
  }
  if (messages.length === 0) return { messages: [], tokens: 0, dropped: 0, truncated: 0 }

  const system = messages[0].role === 'system' ? messages[0] : null
  const rest = system ? messages.slice(1) : messages.slice()
  if (system && sizeOf([system]) > budget) {
    throw new TrimFallbackError(budget, sizeOf([system]))
  }

  // Images ride as base64 the token estimate never sees; on the fallback
  // copy only the newest image-bearing message keeps them.
  let lastImageAt = -1
  rest.forEach((m, i) => {
    if (Array.isArray(m.images) && m.images.length > 0) lastImageAt = i
  })
  const prepared = rest.map((m, i) =>
    Array.isArray(m.images) && m.images.length > 0 && i !== lastImageAt
      ? { ...m, images: undefined }
      : m,
  )

  // Newest rounds first: take the longest suffix that fits beside the
  // system prompt. The newest message is always taken; if it alone busts
  // the budget it is truncated below rather than dropped, so the model
  // still sees the current question / latest tool result.
  const systemTokens = system ? sizeOf([system]) : 0
  let start = prepared.length
  let used = systemTokens
  for (let i = prepared.length - 1; i >= 0; i--) {
    const cost = sizeOf([prepared[i]])
    if (i < prepared.length - 1 && used + cost > budget) break
    used += cost
    start = i
  }
  let kept = prepared.slice(start)
  // Never open on a tool result whose call fell outside the window; strict
  // providers reject that outright (same rule as trimWorkingHistory).
  while (kept.length > 1 && kept[0].role === 'tool') kept = kept.slice(1)
  const dropped = prepared.length - kept.length

  let out: T[] = system ? [system, ...kept] : kept
  let truncated = 0
  // Still over (the newest message alone, or a suffix the estimate let
  // through): truncate the largest tool result first, then the largest
  // other non-system turn, until it fits or nothing truncatable remains.
  for (let guard = 0; guard <= out.length + 2 && sizeOf(out) > budget; guard++) {
    const total = sizeOf(out)
    let at = -1
    let largest = MIN_KEPT_TOKENS
    for (const role of ['tool', null] as const) {
      for (let i = system ? 1 : 0; i < out.length; i++) {
        if (role !== null && out[i].role !== role) continue
        // The current question is never truncated: if it alone busts the
        // budget the fallback fails and the send stops with an error,
        // rather than the model answering half a question.
        if (i === out.length - 1 && out[i].role === 'user') continue
        const cost = estimateTokens(textOf(out[i]))
        if (cost > largest) {
          largest = cost
          at = i
        }
      }
      if (at >= 0) break
    }
    if (at < 0) break
    const target = Math.max(MIN_KEPT_TOKENS, largest - (total - budget) - 16)
    const cut = cutToTokens(textOf(out[at]), target)
    if (cut.length >= textOf(out[at]).length) break
    out = out.map((m, i) => (i === at ? { ...m, content: cut } : m))
    truncated++
  }

  const tokens = sizeOf(out)
  if (tokens > budget) throw new TrimFallbackError(budget, tokens)
  return { messages: out, tokens, dropped, truncated }
}
