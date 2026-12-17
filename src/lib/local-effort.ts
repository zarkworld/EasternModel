import { asRecordArray, asString, asStringArray, prop } from '../types/json-guards'
import { LOCAL_THINK_EFFORT_BUDGET, localThinkBudgetForRequest } from './think-budget'

/**
 * Reasoning effort for local backends (issue 176).
 *
 * The composer's effort control used to exist only for hosted models whose
 * catalogue declares rungs. A local server never declared any, so every local
 * request with Think on carried `reasoning_effort: 'high'` and nothing else,
 * whatever the user wanted. Each local server takes effort in its own way,
 * and each way below is read from that server's source or documentation
 * (checked 15.10.2026). A server we cannot place gets no rungs and the
 * control says so, in the same way the Think budget field does.
 *
 *  - LU Engine (llama-server b9949, commit 049326a0): the server itself has
 *    no `reasoning_effort` field (no match anywhere under tools/server).
 *    b11960 (the pin since 3.0.9, E1) reads a top-level one and writes it
 *    over the template variable; LU keeps it off the engine's wire
 *    (openai-provider.ts keepEffortOffEngineTopLevel), so what follows holds.
 *    It passes `chat_template_kwargs` into the model's Jinja template
 *    (tools/server/server-common.cpp), and the templates that know effort
 *    read a `reasoning_effort` variable there (models/templates/
 *    openai-gpt-oss-120b.jinja: "Reasoning: low|medium|high"; docs/preset.md
 *    shows `chat-template-kwargs = {"reasoning_effort": "high"}`). For every
 *    other thinking model the server's real control is the token budget
 *    `thinking_budget_tokens`, so Low and Medium also set a budget there,
 *    unless the user set a Think budget of their own, which always wins.
 *    High, Max and no rung picked set the default hard cap instead of no
 *    limit (lib/think-budget.ts, LOCAL_THINK_HARD_CAP).
 *  - Self-hosted llama.cpp: same template variable and the same budget
 *    field, with the same rung budgets and hard cap. Rungs only when the
 *    template /props reports actually reads `reasoning_effort`, the same
 *    check llama.cpp's own web UI makes
 *    (tools/ui/src/lib/utils/chat-template-thinking-detector.ts), but the
 *    budget does not wait for that: a template that never reads the rung
 *    still belongs to a llama.cpp server when /props carries it, and that
 *    is exactly the server whose thought ran unbounded. Placing the
 *    server for the budget is isLlamaCppProps below, kept apart from the
 *    rung check so a model without rungs keeps its greyed control.
 *  - LM Studio 0.4.8 and later: top-level `reasoning_effort` on
 *    /v1/chat/completions (LM Studio 0.4.8 release notes, 26.03.2026). The
 *    rungs per model come from GET /api/v1/models,
 *    `capabilities.reasoning.allowed_options` ("off" | "on" | "low" |
 *    "medium" | "high", LM Studio REST docs, List your models).
 *  - KoboldCpp (koboldcpp.py 1.123, commit e1c41e17): top-level
 *    `reasoning_effort`; "low", "medium" and "high" cap the thought at 25, 50
 *    and 75 percent of the reply length, any other value leaves it
 *    unrestricted, and the same field is handed to the Jinja template. Max
 *    therefore sends no `reasoning_effort` at all, which is KoboldCpp's
 *    unrestricted case, rather than a word the template does not know.
 *    Recognised by GET /api/extra/version answering `"result": "KoboldCpp"`.
 */

export type LocalEffortServer = 'engine' | 'llamacpp' | 'lmstudio' | 'kobold' | 'unknown'

export const ENGINE_EFFORT_LEVELS: readonly string[] = ['low', 'medium', 'high']
export const LLAMACPP_EFFORT_LEVELS: readonly string[] = ['low', 'medium', 'high']
export const KOBOLD_EFFORT_LEVELS: readonly string[] = ['low', 'medium', 'high', 'max']

/** The Think budget a local llama.cpp server gets for a rung when the user
 *  set none, the bundled engine and a self-hosted one alike. High and Max
 *  are absent on purpose: they fall through to the hard cap. */
export const ENGINE_EFFORT_BUDGET: Readonly<Record<string, number>> = LOCAL_THINK_EFFORT_BUDGET
export const LLAMACPP_EFFORT_BUDGET: Readonly<Record<string, number>> = LOCAL_THINK_EFFORT_BUDGET

/** KoboldCpp's /api/extra/version body. */
export function isKoboldVersion(body: unknown): boolean {
  return asString(prop(body, 'result')) === 'KoboldCpp'
}

/** LM Studio's /api/v1/models body: is it one at all. */
export function isLmStudioV1Models(body: unknown): boolean {
  return Array.isArray(prop(body, 'models'))
}

/**
 * The rungs LM Studio declares for one model, in our words, or undefined
 * when it declares none ("on" and "off" are the Think button, not rungs).
 * Matched on the model key, which is the id /v1/models lists, and on the
 * ids of loaded instances.
 */
export function lmStudioEffortLevels(body: unknown, modelId: string): string[] | undefined {
  for (const m of asRecordArray(prop(body, 'models'))) {
    const ids = [asString(m.key), ...asRecordArray(m.loaded_instances).map((i) => asString(i.id))]
    if (!ids.includes(modelId)) continue
    const reasoning = prop(prop(m, 'capabilities'), 'reasoning')
    const levels = asStringArray(prop(reasoning, 'allowed_options'))
      .filter((o) => o === 'low' || o === 'medium' || o === 'high')
    return levels.length > 0 ? levels : undefined
  }
  return undefined
}

/**
 * Is this /props answer a llama.cpp server at all? A chat template in the
 * answer is the tell the provider already used to name the backend in the
 * greyed effort note. It places the server for the Think budget only; it
 * says nothing about effort rungs, which templateReadsEffort decides.
 */
export function isLlamaCppProps(props: unknown): boolean {
  return !!asString(prop(props, 'chat_template'))
}

/** Does the chat template llama.cpp reports in /props read `reasoning_effort`? */
export function templateReadsEffort(props: unknown): boolean {
  const tmpl = asString(prop(props, 'chat_template'))
  return !!tmpl && /\breasoning_effort\b/.test(tmpl)
}

/** Why a local model shows the effort control greyed out. */
export function localEffortNote(server: LocalEffortServer): string {
  switch (server) {
    case 'lmstudio': return 'LM Studio lists no effort levels for this model.'
    case 'llamacpp': return 'The chat template of this model has no effort setting.'
    default: return 'This backend does not take effort levels.'
  }
}

/** The fields of a chat body this module touches. */
export interface EffortBody {
  reasoning_effort?: string
  chat_template_kwargs?: Record<string, unknown>
  thinking_budget_tokens?: number
}

/**
 * Put the rung on the wire in the form this server reads. `body` already
 * carries the clamped rung as `reasoning_effort` (thinkingEffort in the
 * provider); this adds or reshapes what the server needs on top.
 * `ownBudget` is the user's Think budget, 0 for Auto.
 */
export function applyLocalEffort(body: EffortBody, server: LocalEffortServer, ownBudget: unknown): void {
  const rung = body.reasoning_effort
  if (!rung || rung === 'none' || rung === 'minimal') return
  const templateRung = rung === 'max' ? 'high' : rung
  switch (server) {
    case 'engine':
    case 'llamacpp':
      body.chat_template_kwargs = { ...(body.chat_template_kwargs ?? {}), reasoning_effort: templateRung }
      // A rung is on the body, so thinking is on for this request; the
      // budget form below carries the explicit-budget and hard-cap rules.
      applyLocalThinkBudget(body, server, true, ownBudget, rung)
      return
    case 'kobold':
      if (rung === 'max') delete body.reasoning_effort
      return
    default:
      return
  }
}

/**
 * Put the Think budget on the wire for a local server, without touching
 * the effort form. This is the half that must also run when no rung was
 * picked, when the model has no ladder, or when the template never reads
 * the rung: those requests used to carry no budget at all, which is how
 * one thought could oscillate for seventeen minutes. `rung` is the rung
 * that really goes out, undefined when none was picked, and the rules
 * themselves live in lib/think-budget.ts. A budget already on the body,
 * the user's own from applyThinkBudget or a custom row, is left alone.
 */
export function applyLocalThinkBudget(
  body: EffortBody,
  server: LocalEffortServer,
  thinking: boolean | undefined,
  ownBudget: unknown,
  rung?: string,
): void {
  if (body.thinking_budget_tokens !== undefined) return
  const budget = localThinkBudgetForRequest(server, thinking, ownBudget, rung)
  if (budget !== undefined) body.thinking_budget_tokens = budget
}

/**
 * 3.0.11: the rungs this model's chat template really renders.
 *
 * llama.cpp b11960 (the LU Engine pin since 3.0.9) tries every rung on the
 * template once at load time and reports the ones that render distinctly in
 * /props, `chat_template_caps.reasoning_effort_levels`, lowest first
 * (common/jinja/caps.cpp, tools/server/README.md). A template that raises on
 * a rung leaves it out; rungs that render the same are aliases and only the
 * highest name is listed. Undefined when the server reports no such list
 * (an older llama.cpp, LM Studio, KoboldCpp) or the template has no rungs.
 */
export function templateEffortLevels(props: unknown): string[] | undefined {
  const levels = asStringArray(prop(prop(props, 'chat_template_caps'), 'reasoning_effort_levels'))
  return levels.length > 0 ? levels : undefined
}

/** The order llama.cpp tries the rungs in (common/jinja/caps.cpp, b11960). */
const TEMPLATE_RUNG_ORDER: readonly string[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * A rung, fitted onto the rungs the template renders (bug report 3.0.10:
 * a Qwen3.8 27B template knows only low, medium and xhigh and raises
 * "Unexpected reasoning effort high", so every message died).
 *
 *  - Listed: unchanged.
 *  - Not listed: the next listed rung ABOVE it. Aliases are listed under
 *    their highest name, so a rung that is an alias is always found above
 *    itself, and for a template that raised on it the next one up is the
 *    nearest rung the template has. 'minimal' is never a target, it is a
 *    way of saying off (lib/effort.ts).
 *  - Nothing above it, or a word llama.cpp does not try: undefined, the
 *    caller drops the field and the template keeps its own default. A
 *    template that falls back silently lists its default nowhere, because
 *    it renders like an unknown word, so dropping is what that rung meant.
 *
 * No list at all: unchanged, which is the request from before this fix.
 */
export function fitRungToTemplate(rung: string, levels: readonly string[] | undefined): string | undefined {
  if (!levels || levels.length === 0 || levels.includes(rung)) return rung
  const at = TEMPLATE_RUNG_ORDER.indexOf(rung)
  if (at < 0) return undefined
  return TEMPLATE_RUNG_ORDER.slice(at + 1).find((r) => r !== 'minimal' && levels.includes(r))
}
