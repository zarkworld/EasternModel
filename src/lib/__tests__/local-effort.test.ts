/**
 * Local effort and Think budget, the pure forms in lib/local-effort.ts.
 *
 * The wire shapes per server are pinned in
 * api/providers/__tests__/local-effort-payload.test.ts; here the rules
 * themselves: a self-hosted llama.cpp now gets the same
 * thinking_budget_tokens as the bundled engine, High and Max get the
 * hard cap instead of no limit, and the budget form runs on its own
 * when no rung was picked.
 *
 * Run: npx vitest run src/lib/__tests__/local-effort.test.ts
 */
import { describe, it, expect } from 'vitest'
import {
  applyLocalEffort, applyLocalThinkBudget, isLlamaCppProps, templateReadsEffort,
  type EffortBody,
} from '../local-effort'
import { LOCAL_THINK_HARD_CAP } from '../think-budget'

describe('applyLocalEffort: engine and self-hosted llama.cpp alike', () => {
  it('Low and Medium set their rung budget beside the template variable', () => {
    for (const server of ['engine', 'llamacpp'] as const) {
      const low: EffortBody = { reasoning_effort: 'low' }
      applyLocalEffort(low, server, 0)
      expect(low.chat_template_kwargs).toEqual({ reasoning_effort: 'low' })
      expect(low.thinking_budget_tokens).toBe(1024)
      const medium: EffortBody = { reasoning_effort: 'medium' }
      applyLocalEffort(medium, server, 0)
      expect(medium.thinking_budget_tokens).toBe(4096)
    }
  })

  it('High and Max set the hard cap, Max still reaching the template as high', () => {
    for (const server of ['engine', 'llamacpp'] as const) {
      const high: EffortBody = { reasoning_effort: 'high' }
      applyLocalEffort(high, server, 0)
      expect(high.thinking_budget_tokens).toBe(LOCAL_THINK_HARD_CAP)
      const max: EffortBody = { reasoning_effort: 'max' }
      applyLocalEffort(max, server, 0)
      expect(max.chat_template_kwargs).toEqual({ reasoning_effort: 'high' })
      expect(max.thinking_budget_tokens).toBe(LOCAL_THINK_HARD_CAP)
    }
  })

  it('an explicit Think budget wins on a self-hosted server too', () => {
    const body: EffortBody = { reasoning_effort: 'low' }
    applyLocalEffort(body, 'llamacpp', 7777)
    expect(body.thinking_budget_tokens).toBe(7777)
  })

  it('a budget already on the body is left alone', () => {
    const body: EffortBody = { reasoning_effort: 'high', thinking_budget_tokens: 2048 }
    applyLocalEffort(body, 'llamacpp', 0)
    expect(body.thinking_budget_tokens).toBe(2048)
  })

  it('the off rungs and a missing rung touch nothing', () => {
    for (const rung of ['none', 'minimal', undefined]) {
      const body: EffortBody = { reasoning_effort: rung }
      applyLocalEffort(body, 'llamacpp', 3333)
      expect(body.chat_template_kwargs).toBeUndefined()
      expect('thinking_budget_tokens' in body).toBe(false)
    }
  })

  it('KoboldCpp, LM Studio and an unplaced server get no budget field', () => {
    for (const server of ['kobold', 'lmstudio', 'unknown'] as const) {
      const body: EffortBody = { reasoning_effort: 'low' }
      applyLocalEffort(body, server, 3333)
      expect('thinking_budget_tokens' in body).toBe(false)
      expect(body.chat_template_kwargs).toBeUndefined()
    }
  })
})

describe('applyLocalThinkBudget: the budget without the rung form', () => {
  it('no rung picked still gets the hard cap on engine and llama.cpp', () => {
    for (const server of ['engine', 'llamacpp'] as const) {
      const body: EffortBody = { reasoning_effort: 'high' }
      applyLocalThinkBudget(body, server, true, 0, undefined)
      expect(body.thinking_budget_tokens).toBe(LOCAL_THINK_HARD_CAP)
      expect(body.chat_template_kwargs).toBeUndefined()
    }
  })

  it('a chosen rung keeps its budget where the template form did not run', () => {
    const body: EffortBody = { reasoning_effort: 'low' }
    applyLocalThinkBudget(body, 'llamacpp', true, 0, 'low')
    expect(body.thinking_budget_tokens).toBe(1024)
  })

  it('an explicit budget goes out even with no ladder at all', () => {
    const body: EffortBody = {}
    applyLocalThinkBudget(body, 'llamacpp', true, 8192, undefined)
    expect(body.thinking_budget_tokens).toBe(8192)
  })

  it('Think off, an unplaced server and a budget already set all stay untouched', () => {
    const off: EffortBody = {}
    applyLocalThinkBudget(off, 'llamacpp', false, 3333, 'high')
    expect('thinking_budget_tokens' in off).toBe(false)
    const unknown: EffortBody = {}
    applyLocalThinkBudget(unknown, 'unknown', true, 3333, 'high')
    expect('thinking_budget_tokens' in unknown).toBe(false)
    const set: EffortBody = { thinking_budget_tokens: 1111 }
    applyLocalThinkBudget(set, 'engine', true, 0, 'low')
    expect(set.thinking_budget_tokens).toBe(1111)
  })
})

describe('placing a self-hosted llama.cpp from /props', () => {
  it('a chat template in the answer places the server for the budget', () => {
    expect(isLlamaCppProps({ chat_template: '{{ messages }}{% if enable_thinking %}<think>{% endif %}' })).toBe(true)
    expect(isLlamaCppProps({ chat_template: 'Reasoning: {{ reasoning_effort }}' })).toBe(true)
  })

  it('no template, no placing, and the rung check stays its own question', () => {
    for (const props of [undefined, null, {}, { chat_template: '' }, { chat_template: 42 }, 'llama']) {
      expect(isLlamaCppProps(props)).toBe(false)
    }
    const noRung = { chat_template: '{{ messages }}{% if enable_thinking %}<think>{% endif %}' }
    expect(isLlamaCppProps(noRung)).toBe(true)
    expect(templateReadsEffort(noRung)).toBe(false)
  })
})
