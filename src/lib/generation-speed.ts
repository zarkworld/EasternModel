import { estimateTokens } from './token-estimate'

/**
 * Generation speed (tok/s) for the chat status strip and the usage line
 * under an answer.
 *
 * Two sources, in order of honesty:
 *  1. Server-reported timings (llama.cpp `timings.predicted_ms`, Ollama
 *     `eval_duration`): exact, shown plain.
 *  2. Client-side estimate while streaming (estimated tokens over elapsed
 *     wall time, smoothed over a short window): shown with a `~` prefix,
 *     because WebView buffering makes chunk arrival times lumpy.
 */

export interface GenerationSpeed {
  /** Generation tokens per second. */
  tokPerSec: number
  /** True when estimated client-side, false when server-reported. */
  estimated: boolean
  /** Prompt processing tokens per second, when the server reported it. */
  promptTokPerSec?: number
  /** Generation wall time in ms, when known. */
  generationMs?: number
}

const positive = (n: number | undefined): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0

/** Exact speed from server counts. Undefined when either side is missing. */
export function speedFromCounts(
  evalCount: number | undefined,
  evalDurationMs: number | undefined,
  promptEvalCount?: number,
  promptEvalDurationMs?: number,
): GenerationSpeed | undefined {
  if (!positive(evalCount) || !positive(evalDurationMs)) return undefined
  return {
    tokPerSec: evalCount / (evalDurationMs / 1000),
    estimated: false,
    promptTokPerSec:
      positive(promptEvalCount) && positive(promptEvalDurationMs)
        ? promptEvalCount / (promptEvalDurationMs / 1000)
        : undefined,
    generationMs: evalDurationMs,
  }
}

/** `5.3` under 100 tok/s, whole numbers above — one decimal is noise there. */
export function formatTokPerSec(tokPerSec: number): string {
  if (!Number.isFinite(tokPerSec) || tokPerSec <= 0) return '0'
  return tokPerSec >= 100 ? String(Math.round(tokPerSec)) : tokPerSec.toFixed(1)
}

/**
 * Live estimate while a reply streams. Feed every content/thinking delta;
 * `rate()` smooths over the trailing window so a buffered burst of chunks
 * does not spike the readout. Returns undefined until enough tokens and
 * time have passed for the number to mean anything.
 */
export class LiveSpeedTracker {
  private samples: { at: number; tokens: number }[] = []
  private totalTokens = 0
  private firstAt: number | undefined
  private lastAt: number | undefined

  private readonly windowMs: number

  constructor(windowMs = 3000) {
    this.windowMs = windowMs
  }

  feed(text: string, now: number = Date.now()): void {
    if (!text) return
    const tokens = estimateTokens(text)
    if (tokens <= 0) return
    if (this.firstAt === undefined) this.firstAt = now
    this.lastAt = now
    this.totalTokens += tokens
    this.samples.push({ at: now, tokens: this.totalTokens })
    const cutoff = now - this.windowMs
    while (this.samples.length > 2 && this.samples[0].at < cutoff) this.samples.shift()
  }

  rate(now: number = Date.now()): GenerationSpeed | undefined {
    if (this.firstAt === undefined || this.lastAt === undefined) return undefined
    if (this.totalTokens < 8) return undefined
    const oldest = this.samples[0]
    const spanMs = Math.max(now, this.lastAt) - oldest.at
    // Whole-run average early on (window not yet full), trailing window after.
    const tokens = this.samples.length > 1 && spanMs >= 1000
      ? this.totalTokens - oldest.tokens
      : this.totalTokens
    const elapsedMs = this.samples.length > 1 && spanMs >= 1000
      ? spanMs
      : Math.max(now, this.lastAt) - this.firstAt
    if (elapsedMs < 500 || tokens <= 0) return undefined
    return { tokPerSec: tokens / (elapsedMs / 1000), estimated: true }
  }

  /** Final estimate for backends that never report timings. */
  finalEstimate(now: number = Date.now()): GenerationSpeed | undefined {
    if (this.firstAt === undefined || this.totalTokens < 8) return undefined
    const elapsedMs = Math.max(now, this.lastAt ?? now) - this.firstAt
    if (elapsedMs < 500) return undefined
    return {
      tokPerSec: this.totalTokens / (elapsedMs / 1000),
      estimated: true,
      generationMs: elapsedMs,
    }
  }
}
