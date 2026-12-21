/**
 * Think budget (D12): the pure rules in lib/think-budget.ts.
 *
 * Run: npx vitest run src/lib/__tests__/think-budget.test.ts
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  normalizeThinkBudget, thinkBudgetSupport, thinkBudgetForRequest, thinkBudgetHint,
  localThinkBudgetForRequest, LOCAL_THINK_HARD_CAP, THINK_BUDGET_MAX,
} from '../think-budget'
import { DEFAULT_SETTINGS } from '../constants'

describe('normalizeThinkBudget', () => {
  it('keeps whole positive counts', () => expect(normalizeThinkBudget(2048)).toBe(2048))
  it('truncates fractions', () => expect(normalizeThinkBudget(99.9)).toBe(99))
  it('reads garbage and negatives as auto', () => {
    for (const v of [undefined, null, 'abc', NaN, Infinity, -1]) expect(normalizeThinkBudget(v)).toBe(0)
  })
  it('caps a hand-edited giant value', () => expect(normalizeThinkBudget(1e12)).toBe(THINK_BUDGET_MAX))
})

describe('thinkBudgetSupport', () => {
  it('the managed engine and Anthropic take a count', () => {
    expect(thinkBudgetSupport('openai', true)).toBe('engine')
    expect(thinkBudgetSupport('anthropic', false)).toBe('anthropic')
  })
  it('a self-hosted llama.cpp takes one once the caller placed the server', () => {
    expect(thinkBudgetSupport('openai', false, 'llamacpp')).toBe('llamacpp')
    expect(thinkBudgetSupport('openai', false, 'lmstudio')).toBe('none')
    expect(thinkBudgetSupport('openai', false, 'kobold')).toBe('none')
    expect(thinkBudgetSupport('openai', false, 'unknown')).toBe('none')
  })
  it('nobody else does', () => {
    expect(thinkBudgetSupport('openai', false)).toBe('none')
    expect(thinkBudgetSupport('ollama', false)).toBe('none')
    expect(thinkBudgetSupport('ollama', true)).toBe('none')
    expect(thinkBudgetSupport('lu-cloud', false)).toBe('none')
    expect(thinkBudgetSupport('lu-cloud', false, 'llamacpp')).toBe('none')
  })
})

describe('localThinkBudgetForRequest', () => {
  it('the hard cap is the documented default', () => {
    expect(LOCAL_THINK_HARD_CAP).toBe(2048)
  })
  it('engine and self-hosted llama.cpp share the rung budgets', () => {
    for (const server of ['engine', 'llamacpp']) {
      expect(localThinkBudgetForRequest(server, true, 0, 'low')).toBe(1024)
      expect(localThinkBudgetForRequest(server, true, 0, 'medium')).toBe(2048)
    }
  })
  it('High, Max, a higher rung and no rung all get the hard cap, not no limit', () => {
    for (const server of ['engine', 'llamacpp']) {
      for (const rung of ['high', 'max', 'xhigh', undefined]) {
        expect(localThinkBudgetForRequest(server, true, 0, rung)).toBe(LOCAL_THINK_HARD_CAP)
      }
    }
  })
  it('an explicit budget wins over rung and cap, larger or smaller', () => {
    expect(localThinkBudgetForRequest('llamacpp', true, 8192, 'high')).toBe(8192)
    expect(localThinkBudgetForRequest('llamacpp', true, 512, 'low')).toBe(512)
    expect(localThinkBudgetForRequest('engine', true, 2048, undefined)).toBe(2048)
  })
  it('garbage reads as auto and still gets the cap', () => {
    expect(localThinkBudgetForRequest('llamacpp', true, -5, 'high')).toBe(LOCAL_THINK_HARD_CAP)
    expect(localThinkBudgetForRequest('llamacpp', true, 'abc', undefined)).toBe(LOCAL_THINK_HARD_CAP)
  })
  it('no other local server sees the field', () => {
    for (const server of ['lmstudio', 'kobold', 'unknown']) {
      expect(localThinkBudgetForRequest(server, true, 3333, 'low')).toBeUndefined()
      expect(localThinkBudgetForRequest(server, true, 0, 'high')).toBeUndefined()
    }
  })
  it('only while thinking is on, and never for the off rungs', () => {
    expect(localThinkBudgetForRequest('llamacpp', false, 3333, 'high')).toBeUndefined()
    expect(localThinkBudgetForRequest('llamacpp', undefined, 0, 'high')).toBeUndefined()
    expect(localThinkBudgetForRequest('engine', true, 0, 'none')).toBeUndefined()
    expect(localThinkBudgetForRequest('engine', true, 0, 'minimal')).toBeUndefined()
  })
})

describe('thinkBudgetForRequest', () => {
  it('only while thinking is on and the count is above 0', () => {
    expect(thinkBudgetForRequest(true, 1000)).toBe(1000)
    expect(thinkBudgetForRequest(true, 0)).toBeUndefined()
    expect(thinkBudgetForRequest(false, 1000)).toBeUndefined()
    expect(thinkBudgetForRequest(undefined, 1000)).toBeUndefined()
  })
})

describe('thinkBudgetHint', () => {
  it('says plainly when the backend has no budget', () => {
    expect(thinkBudgetHint('none', 0)).toBe('Not supported by this backend.')
    expect(thinkBudgetHint('none', 5000)).toBe('Not supported by this backend.')
  })
  it('names the Anthropic floor instead of hiding it', () => {
    expect(thinkBudgetHint('anthropic', 500)).toContain('1024')
  })
  it('names the hard cap on auto instead of promising no limit', () => {
    for (const s of ['engine', 'llamacpp'] as const) {
      expect(thinkBudgetHint(s, 0)).toContain(`High capped at ${LOCAL_THINK_HARD_CAP}`)
      expect(thinkBudgetHint(s, 0)).not.toContain('no limit')
    }
  })
  it('never uses a dash as punctuation in UI text', () => {
    for (const s of ['engine', 'llamacpp', 'anthropic', 'none'] as const) {
      for (const b of [0, 500, 4096]) expect(thinkBudgetHint(s, b)).not.toMatch(/[\u2013\u2014]| - /)
    }
  })
})

describe('defaults and wiring', () => {
  it('ships on auto, which the local hard cap now bounds', () => {
    expect(DEFAULT_SETTINGS.thinkingBudget).toBe(0)
  })

  const read = (rel: string) =>
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../..', rel), 'utf8')

  it('Chat, Agent mode and the Coding Agent all pass the budget on', () => {
    for (const f of ['hooks/useChat.ts', 'hooks/useAgentChat.ts', 'hooks/useCodex.ts']) {
      expect(read(f)).toContain('thinkingBudget: settings.thinkingBudget,')
    }
  })
})
