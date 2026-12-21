import type { ProviderId } from '../api/providers/types'

/**
 * The think budget: how many tokens a model may spend on reasoning before it
 * has to answer (Discord wish D12).
 *
 * 0 means "auto". Anthropic gets the automatic budget the provider has
 * always computed. A local llama.cpp server (the bundled engine or a
 * self-hosted one we can place, see localThinkBudgetForRequest) gets the
 * effort rung's budget, and High, Max or no rung at all gets
 * LOCAL_THINK_HARD_CAP: auto used to send no limit there, and one local
 * model spent about seventeen minutes oscillating inside a single thought
 * of more than ten thousand characters, switching between the same plans
 * without ever answering. A number above 0 is the user's own budget and
 * always wins over both, so raising the cap is a setting, not a code change.
 *
 * Which backends really take a token budget (read from their sources and API
 * references, 14.10.2026):
 *
 *  - Bundled engine (llama-server b9949, commit 049326a0; unchanged in b11960): per request
 *    `thinking_budget_tokens` on /v1/chat/completions, see
 *    tools/server/server-common.cpp. The server hands it to its reasoning
 *    budget sampler, which forces the end of the thought once the budget is
 *    spent. It only bites on a model whose template has a thinking end tag;
 *    any other model ignores it.
 *  - Anthropic: `thinking.budget_tokens`, at least 1024.
 *
 * And which do not, so the control says so instead of pretending:
 *
 *  - Ollama: `think` is on/off (or low/medium/high on a few models), no count.
 *  - A self-hosted llama.cpp: the same field as the bundled engine, sent
 *    once the server is placed as llama.cpp (its /props answer carries a
 *    chat template; lib/local-effort.ts). Its version is still unknown, so
 *    a server that refuses the field by name gets the request again without
 *    it from the provider's unknown-field ladder, and one that ignores
 *    unknown fields simply thinks on, bounded by the repetition detector
 *    in lib/thinking-repetition.ts.
 *  - LM Studio, KoboldCpp and other OpenAI-compatible servers: no budget
 *    field we can rely on, so none is sent.
 *  - OpenAI and the hosted models: `reasoning_effort` rungs only, which is
 *    the effort control beside the Think button.
 */

/** 'engine', 'llamacpp' and 'anthropic' take a token count, 'none' takes nothing. */
export type ThinkBudgetSupport = 'engine' | 'llamacpp' | 'anthropic' | 'none'

/** Anthropic refuses a smaller `budget_tokens`. */
export const ANTHROPIC_MIN_THINK_BUDGET = 1024

/** Ceiling for a stored value. Larger than any reasoning budget a served model
 *  can use; it only stops a hand-edited store from putting nonsense on the
 *  wire. */
export const THINK_BUDGET_MAX = 1_000_000

/** Step of the number field. */
export const THINK_BUDGET_STEP = 256

/**
 * The default hard cap on one local thought, in tokens, when the user set
 * no budget of their own and the effort rung sets none either (High, Max,
 * or no rung picked). It exists because of the oscillation above: without
 * it, auto plus High was an unbounded thought. It is only a default. An
 * explicit Think budget above 0 replaces it, larger or smaller, and Low
 * and Medium keep their own smaller budgets below.
 */
export const LOCAL_THINK_HARD_CAP = 2048

/** The Think budget a local llama.cpp server gets for a rung when the user
 *  set none. High and Max are absent on purpose: they fall through to
 *  LOCAL_THINK_HARD_CAP instead of to no limit. */
export const LOCAL_THINK_EFFORT_BUDGET: Readonly<Record<string, number>> = { low: 1024, medium: 2048 }

/** Any stored value as a whole number of tokens, 0 for "auto". */
export function normalizeThinkBudget(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(THINK_BUDGET_MAX, Math.max(0, Math.trunc(value)))
}

/**
 * Whether the backend behind this model slot takes a token budget.
 *
 * The OpenAI-compatible slot holds one backend at a time; only when it is the
 * app's own managed engine is the server version known.
 */
export function thinkBudgetSupport(
  providerId: ProviderId,
  managedEngine: boolean,
  localServer?: string,
): ThinkBudgetSupport {
  if (providerId === 'anthropic') return 'anthropic'
  if (providerId === 'openai' && managedEngine) return 'engine'
  // The caller has to place the server first (lib/local-effort.ts reads
  // /props); the provider id alone cannot tell a self-hosted llama.cpp
  // from LM Studio in the same slot.
  if (providerId === 'openai' && localServer === 'llamacpp') return 'llamacpp'
  return 'none'
}

/**
 * The count that goes on the wire for this request, or undefined to leave the
 * field out. Only while thinking is really on: with Think off there is no
 * thought to cap, and a budget must never switch thinking on by itself.
 */
export function thinkBudgetForRequest(thinking: boolean | undefined, budget: unknown): number | undefined {
  if (thinking !== true) return undefined
  const n = normalizeThinkBudget(budget)
  return n > 0 ? n : undefined
}

/**
 * The count that goes on the wire to a local server, or undefined to leave
 * the field out. Only the bundled engine and a self-hosted llama.cpp take
 * `thinking_budget_tokens`; every other local server gets nothing, exactly
 * as before. Only while thinking is really on, and never for the off rungs:
 * a budget must not switch thinking on by itself.
 *
 * The user's own budget above 0 always wins. Otherwise Low and Medium set
 * their rung budget and High, Max, any higher rung and no rung at all set
 * LOCAL_THINK_HARD_CAP, so one thought is bounded even when nobody picked
 * anything. `rung` is the rung that really goes out for this request, not
 * a stored rung the local ladder is still waiting on; the caller passes
 * undefined for that case, which is the no-rung cap.
 */
export function localThinkBudgetForRequest(
  server: string,
  thinking: boolean | undefined,
  ownBudget: unknown,
  rung?: string,
): number | undefined {
  if (thinking !== true) return undefined
  if (server !== 'engine' && server !== 'llamacpp') return undefined
  if (rung === 'none' || rung === 'minimal') return undefined
  const own = normalizeThinkBudget(ownBudget)
  if (own > 0) return own
  return (rung !== undefined && LOCAL_THINK_EFFORT_BUDGET[rung]) || LOCAL_THINK_HARD_CAP
}

/** The short line under the field: what the number does on THIS backend. */
export function thinkBudgetHint(support: ThinkBudgetSupport, budget: number): string {
  if (support === 'none') return 'Not supported by this backend.'
  if (budget <= 0) {
    // On a local llama.cpp server Auto follows the effort control beside
    // Think (issue 176, lib/local-effort.ts): Low and Medium set a budget,
    // High and no pick set the hard cap.
    return support === 'anthropic'
      ? 'Auto: the app picks a budget from Max tokens.'
      : `Auto: follows the effort setting. Low 1024, Medium 2048, High capped at ${LOCAL_THINK_HARD_CAP}.`
  }
  if (support === 'anthropic' && budget < ANTHROPIC_MIN_THINK_BUDGET) {
    return `Anthropic needs at least ${ANTHROPIC_MIN_THINK_BUDGET}, so ${ANTHROPIC_MIN_THINK_BUDGET} is sent.`
  }
  return 'Thinking stops after this many tokens.'
}
