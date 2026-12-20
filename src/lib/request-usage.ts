import type { Message, RequestUsage } from '../types/chat'
import type { ChatBilling } from '../api/providers/types'
import { useChatStore } from '../stores/chatStore'
import { FLASH_MARK_LABEL } from './flash-entitlement'
import { formatTokPerSec, speedFromCounts } from './generation-speed'

/**
 * Tokens per answer, the line under it and `/usage`.
 *
 * Discord 22.10.2026 (#general): "Whats the cmd to see how much tokens was
 * used in the previous request?" The app had the numbers and showed none of
 * them: `message.usage` is the context counter's anchor and keeps only the
 * LAST model call of an answer, which is right for "how full is the window"
 * and wrong for "what did this request take". An agent answer makes several
 * calls, each one reads the whole prompt again, and the request took their
 * sum. So the sum lives in its own field, `message.requestUsage`.
 *
 * Only what a backend reported counts: Ollama's prompt_eval_count/eval_count,
 * usage.prompt_tokens/completion_tokens of an OpenAI compatible server (LU
 * Engine, LU Cloud, LM Studio), Anthropic's input/output tokens. A call
 * without numbers adds nothing, and an answer without any shows no line.
 * There is no estimate here on purpose: a char/4 guess under an answer reads
 * like a meter reading.
 *
 * Credits: the app does not learn what an answer cost. LU Cloud books it on
 * the server (cache, upstream cost) and sends only how it billed the request
 * (`x-lu-chat-billing`). So a Flash answer on the free allowance says
 * "No credits", the same word as the model picker, and a credit answer says
 * that it used credits without inventing an amount.
 */

/** What one model call reports. */
export interface CallCounts {
  promptEvalCount?: number
  evalCount?: number
  cachedPromptCount?: number
  /** The backend reported a prompt-cache count for this call, even when
   *  that count is 0. A present `cachedPromptCount` (0 included) implies
   *  it; the flag exists for transports that know a count was reported
   *  but cannot carry the 0 itself. */
  cachedReported?: boolean
  evalDurationMs?: number
  promptEvalDurationMs?: number
  billing?: ChatBilling
}

const count = (n: number | undefined): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0

/**
 * Adds one call to the running sum of a request. Returns `prev` unchanged
 * when the call reported nothing, so a caller can skip the store write.
 */
export function addCallUsage(prev: RequestUsage | undefined, call: CallCounts): RequestUsage | undefined {
  const input = count(call.promptEvalCount)
  const output = count(call.evalCount)
  const reported = input > 0 || output > 0
  // A reported cache count of 0 is a report ("nothing hit"), not silence:
  // it must survive as cachedReported so the line can say 0% cached
  // instead of saying nothing. Negative/non-finite is not a report.
  const cacheReported = call.cachedReported === true
    || (typeof call.cachedPromptCount === 'number'
      && Number.isFinite(call.cachedPromptCount) && call.cachedPromptCount >= 0)
  if (!reported && !call.billing && !cacheReported) return prev
  const base: RequestUsage = prev ?? { inputTokens: 0, outputTokens: 0, calls: 0 }
  const billing: ChatBilling | undefined =
    base.billing === 'credits' || call.billing === 'credits' ? 'credits' : (call.billing ?? base.billing)
  const cached = Math.min(count(call.cachedPromptCount), input)
  const cachedSum = (base.cachedTokens ?? 0) + cached
  const cachedKnown = cacheReported || base.cachedReported === true || cachedSum > 0
  const generationMs = (base.generationMs ?? 0) + count(call.evalDurationMs)
  const promptMs = (base.promptMs ?? 0) + count(call.promptEvalDurationMs)
  const generationTokens = (base.generationTokens ?? 0) + (count(call.evalDurationMs) > 0 ? output : 0)
  // The prompt time a server reports covers only the tokens it actually
  // processed; cache hits were not processed and must not inflate the
  // rate (3.5.2: a 21K cache hit over a short prompt time read as
  // thousands of tok/s, and the slow-model compact cap never saw the
  // real speed). Without a reported cache count the whole input stands.
  const uncached = cacheReported ? Math.max(0, input - cached) : input
  const promptTokensTimed = (base.promptTokensTimed ?? 0) + (count(call.promptEvalDurationMs) > 0 ? uncached : 0)
  return {
    inputTokens: base.inputTokens + input,
    outputTokens: base.outputTokens + output,
    calls: base.calls + (reported ? 1 : 0),
    ...(billing ? { billing } : {}),
    ...(cachedKnown ? { cachedTokens: cachedSum, cachedReported: true } : {}),
    ...(generationMs > 0 ? { generationMs, generationTokens } : {}),
    ...(promptMs > 0 ? { promptMs, promptTokensTimed } : {}),
  }
}

/**
 * One request's sum, written onto its answer after every call that reported.
 * Made fresh per request, so a regenerate or a new agent run never adds onto
 * the numbers of the previous one.
 */
export function requestUsageTracker(conversationId: string, messageId: string): { add: (call: CallCounts) => void } {
  let sum: RequestUsage | undefined
  return {
    add(call) {
      const next = addCallUsage(sum, call)
      if (next === sum || !next) return
      sum = next
      useChatStore.getState().updateMessageRequestUsage(conversationId, messageId, next)
    },
  }
}

const fmt = (n: number): string => n.toLocaleString('en-US')

/** The small line under an answer, and its title. Null when there is nothing real to say. */
export function requestUsageLine(u: RequestUsage | undefined): { text: string; title: string } | null {
  if (!u) return null
  const parts: string[] = []
  const notes: string[] = []
  if (u.calls > 0) {
    parts.push(`${fmt(u.inputTokens)} in`, `${fmt(u.outputTokens)} out`)
    notes.push(
      `Tokens for this answer, as reported by the model: ${fmt(u.inputTokens)} in (prompt with system prompt, tools and history), ${fmt(u.outputTokens)} out.`,
    )
    if (u.calls > 1) notes.push(`Summed over ${u.calls} model calls.`)
    // CA (14.11.2026): what the backend served from its prompt cache. On a
    // long agent run that is most of the input, and it is billed at a
    // fraction; a run that shows none is paying full price on every step.
    // Exact server-reported speed (llama.cpp timings / Ollama durations).
    // Summed over calls, so an agent answer shows its weighted average.
    const speed = speedFromCounts(u.generationTokens ?? u.outputTokens, u.generationMs, u.promptTokensTimed ?? u.inputTokens, u.promptMs)
    if (speed) {
      parts.push(`${formatTokPerSec(speed.tokPerSec)} tok/s`)
      notes.push(
        `生成速度 ${formatTokPerSec(speed.tokPerSec)} tok/s（服务端 timings，生成耗时 ${(speed.generationMs! / 1000).toFixed(1)}s`
        + (speed.promptTokPerSec ? `；prompt 处理 ${formatTokPerSec(speed.promptTokPerSec)} tok/s` : '')
        + '）。',
      )
    }
    const cached = u.cachedTokens ?? 0
    if ((u.cachedReported || cached > 0) && u.inputTokens > 0) {
      const pct = Math.round((cached / u.inputTokens) * 100)
      parts.push(`${pct}% cached`)
      notes.push(cached > 0
        ? `${fmt(cached)} of the input tokens came from the model's prompt cache.`
        : `The backend reported 0 prompt-cache hits: none of the ${fmt(u.inputTokens)} input tokens came from the model's prompt cache.`)
    }
  }
  if (u.billing === 'flash') {
    parts.push(FLASH_MARK_LABEL)
    notes.push('Flash model on your plan: this answer used no credits.')
  } else if (u.billing === 'credits') {
    parts.push('Credits')
    notes.push('This answer used credits.')
  }
  if (parts.length === 0) return null
  return { text: parts.join(' · '), title: notes.join(' ') }
}

/** Whether a message is a model's answer, the unit usage is summed over.
 *  `modelId` marks one; a /goal confirmation is an assistant line the app
 *  wrote and carries none. App notices and hidden tool turns are not. */
const isAnswer = (m: Message): boolean =>
  m.role === 'assistant' && !m.hidden && Boolean(m.modelId || m.requestUsage)

/**
 * Everything this conversation has processed so far, summed over the
 * per-answer `requestUsage` sums. Only what backends reported: an answer
 * without numbers contributes nothing and is counted in `totalAnswers`
 * but not `reportedAnswers`, so a reader can label the coverage instead
 * of presenting a partial sum as the whole conversation.
 */
export interface ConversationUsageTotals {
  inputTokens: number
  outputTokens: number
  /** Prompt-cache hits, summed over the answers that reported them. */
  cachedTokens: number
  /** Input tokens of only the answers that reported a cache count: the
   *  honest denominator for a conversation cache share. */
  cachedInputTokens: number
  calls: number
  /** Answers whose backend reported token numbers. */
  reportedAnswers: number
  /** Answers that reported a prompt-cache count, 0 hits included. */
  cachedReportedAnswers: number
  /** All model answers in the conversation, reported or not. */
  totalAnswers: number
}

export function conversationUsageTotals(messages: Message[]): ConversationUsageTotals {
  const totals: ConversationUsageTotals = {
    inputTokens: 0, outputTokens: 0, cachedTokens: 0, cachedInputTokens: 0,
    calls: 0, reportedAnswers: 0, cachedReportedAnswers: 0, totalAnswers: 0,
  }
  for (const m of messages) {
    if (!isAnswer(m)) continue
    totals.totalAnswers += 1
    const u = m.requestUsage
    if (!u || u.calls <= 0) continue
    totals.reportedAnswers += 1
    const input = count(u.inputTokens)
    totals.inputTokens += input
    totals.outputTokens += count(u.outputTokens)
    totals.calls += count(u.calls)
    const cached = Math.min(count(u.cachedTokens), input)
    if (u.cachedReported || cached > 0) {
      totals.cachedReportedAnswers += 1
      totals.cachedTokens += cached
      totals.cachedInputTokens += input
    }
  }
  return totals
}

/** The conversation-total sentence shared by `/usage`; empty when no
 *  answer in the chat reported numbers. */
function conversationTotalsSentence(t: ConversationUsageTotals): string {
  if (t.reportedAnswers === 0) return ''
  const coverage = t.reportedAnswers < t.totalAnswers
    ? ` (reported for ${t.reportedAnswers} of ${t.totalAnswers} answers)`
    : ''
  let s = `This conversation so far: ${fmt(t.inputTokens)} tokens in, ${fmt(t.outputTokens)} tokens out`
    + ` over ${t.calls} model call${t.calls === 1 ? '' : 's'}${coverage}.`
  if (t.cachedReportedAnswers > 0 && t.cachedInputTokens > 0) {
    const pct = Math.round((t.cachedTokens / t.cachedInputTokens) * 100)
    s += ` Prompt cache: ${fmt(t.cachedTokens)} of ${fmt(t.cachedInputTokens)} reported input tokens (${pct}%).`
  }
  return s
}

/**
 * What `/usage` says: the newest answer in this chat, its prompt-cache
 * share, and the conversation total, in sentences.
 */
export function lastRequestUsageNotice(messages: Message[]): string {
  const last = [...messages].reverse().find(isAnswer)
  if (!last) return 'No answer in this chat yet, so there is no token count to show.'
  const totals = conversationTotalsSentence(conversationUsageTotals(messages))
  const u = last.requestUsage
  if (!u || (u.calls === 0 && !u.billing)) {
    const head = 'The last answer has no token count. Its backend did not report one, or the answer predates per-answer token counts.'
    return totals ? `${head} ${totals}` : head
  }
  const bits: string[] = []
  if (u.calls > 0) {
    bits.push(`Last answer: ${fmt(u.inputTokens)} tokens in, ${fmt(u.outputTokens)} tokens out`
      + (u.calls > 1 ? `, summed over ${u.calls} model calls.` : '.'))
    const cached = u.cachedTokens ?? 0
    if ((u.cachedReported || cached > 0) && u.inputTokens > 0) {
      const pct = Math.round((cached / u.inputTokens) * 100)
      bits.push(`Prompt cache: ${fmt(cached)} of ${fmt(u.inputTokens)} input tokens (${pct}%).`)
    } else {
      bits.push('Prompt cache: the backend did not report cache hits.')
    }
  } else {
    bits.push('Last answer: the backend reported no token count.')
  }
  if (u.billing === 'flash') bits.push(`${FLASH_MARK_LABEL}: a Flash model on your plan.`)
  else if (u.billing === 'credits') bits.push('It used credits.')
  if (totals) bits.push(totals)
  return bits.join(' ')
}

/**
 * The prompt-processing speed of the newest answer that reported one, in
 * uncached tokens per second, or undefined when none did. This is the
 * number the slow-local compact cap reads (lib/compact-trigger.ts): a
 * cache hit must not make a slow model look fast.
 */
export function lastPromptTokPerSec(messages: readonly Message[]): number | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const u = messages[i].requestUsage
    if (!u) continue
    const ms = count(u.promptMs)
    const tokens = count(u.promptTokensTimed)
    if (ms > 0 && tokens > 0) return tokens / (ms / 1000)
  }
  return undefined
}
