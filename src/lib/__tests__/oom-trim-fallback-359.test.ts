/**
 * 3.5.9, OOM batch 1 (2026-12-21 21:52 HKT: 32.4K context, ~813MB VRAM
 * headroom, OOM with no game running). Two code-side roots, pinned:
 *   1. the agent loop's trim chain sat in a bare catch that sent the FULL
 *      history on any throw — a failed trim widened the request;
 *   2. the first step budgeted its messages with catalogTokens = 0, because
 *      tool selection ran after the trim, so the catalogue came on top of
 *      the window uncounted.
 * Now: a trim throw cuts mechanically to the same budget (system prompt +
 * newest rounds, tool results truncated) or stops the send explicitly,
 * and this step's selected catalogue is measured before the budget.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { mechanicalTrimFallback, TrimFallbackError } from '../trim-fallback'
import { budgetBesideTheCatalog, catalogTokensOf } from '../send-window'
import { estimateMessageTokens } from '../context-compaction'

const words = (n: number, tag = 'word') =>
  Array.from({ length: n }, (_, i) => `${tag}${i % 89}`).join(' ')
const tokens = (ms: Array<{ role: string; content: string }>) =>
  estimateMessageTokens(ms as never)

const history = () => [
  { role: 'system', content: 'You are EasternModel. ' + words(200, 'sys') },
  { role: 'user', content: 'first question ' + words(4_000, 'old') },
  { role: 'assistant', content: words(2_000, 'ans') },
  { role: 'user', content: 'second question ' + words(4_000, 'mid') },
  { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'read', arguments: {} } }] },
  { role: 'tool', content: 'RESULT-START ' + words(6_000, 'res') + ' RESULT-END', tool_call_id: 'c1' },
  { role: 'user', content: 'latest question, keep me whole' },
]

describe('mechanical trim fallback', () => {
  it('a trim-chain throw sends at most the budget, never the full history', () => {
    // The injected fault: whatever the chain was doing, it threw, and the
    // caller now runs the fallback instead of sending agentMessages whole.
    const all = history()
    const budget = 3_000
    expect(tokens(all)).toBeGreaterThan(budget * 3)
    const r = mechanicalTrimFallback(all, budget)
    expect(r.tokens).toBeLessThanOrEqual(budget)
    expect(tokens(r.messages)).toBeLessThanOrEqual(budget)
    expect(r.messages.length).toBeLessThan(all.length)
    expect(r.dropped).toBeGreaterThan(0)
    // System prompt and the current question survive whole.
    expect(r.messages[0]).toBe(all[0])
    expect(r.messages[r.messages.length - 1].content).toBe('latest question, keep me whole')
    // Input untouched: the store keeps every result complete.
    expect(all[5].content).toContain('RESULT-END')
    expect(all).toHaveLength(7)
  })

  it('truncates a huge newest tool result head-and-tail instead of dropping it', () => {
    const all = [
      { role: 'system', content: 'sys ' + words(100) },
      { role: 'user', content: 'run it' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'shell', arguments: {} } }] },
      { role: 'tool', content: 'HEAD ' + words(20_000, 'log') + ' TAIL', tool_call_id: 'c1' },
    ]
    const r = mechanicalTrimFallback(all, 2_000)
    expect(r.tokens).toBeLessThanOrEqual(2_000)
    expect(r.truncated).toBeGreaterThan(0)
    const tool = r.messages[r.messages.length - 1]
    expect(tool.role).toBe('tool')
    expect(tool.content.startsWith('HEAD')).toBe(true)
    expect(tool.content.endsWith('TAIL')).toBe(true)
    expect(tool.content).toContain('truncated by trim fallback')
  })

  it('never opens on an orphan tool result', () => {
    const all = history()
    const r = mechanicalTrimFallback(all, 1_200)
    const first = r.messages[1]
    expect(first?.role).not.toBe('tool')
    expect(r.tokens).toBeLessThanOrEqual(1_200)
  })

  it('fails explicitly instead of sending when the system prompt alone busts the budget', () => {
    const all = [
      { role: 'system', content: words(10_000, 'sys') },
      { role: 'user', content: 'hi' },
    ]
    expect(() => mechanicalTrimFallback(all, 1_000)).toThrow(TrimFallbackError)
    expect(() => mechanicalTrimFallback(all, 1_000)).toThrow(/已停止发送/)
  })

  it('fails explicitly rather than truncating the current question', () => {
    const all = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: words(10_000, 'paste') },
    ]
    expect(() => mechanicalTrimFallback(all, 1_000)).toThrow(TrimFallbackError)
  })

  it('a non-positive budget is a failure, not a free pass', () => {
    expect(() => mechanicalTrimFallback(history(), 0)).toThrow(TrimFallbackError)
    expect(() => mechanicalTrimFallback(history(), Number.NaN)).toThrow(TrimFallbackError)
  })

  it('history that already fits passes through whole', () => {
    const all = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
    ]
    const r = mechanicalTrimFallback(all, 8_000)
    expect(r.messages).toHaveLength(2)
    expect(r.dropped).toBe(0)
    expect(r.truncated).toBe(0)
  })
})

describe('first-step catalogue budget', () => {
  const tools = Array.from({ length: 12 }, (_, i) => ({
    type: 'function',
    function: {
      name: `tool_${i}`,
      description: words(120, 'desc'),
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  }))

  it('the selected catalogue is measured, and the message budget shrinks by it', () => {
    const catalog = catalogTokensOf(tools)
    expect(catalog).toBeGreaterThan(1_000)
    const sendWindow = 26_214 // 0.8 x 32768
    const beside = budgetBesideTheCatalog(sendWindow, catalog)
    expect(beside).toBe(sendWindow - catalog)
    expect(beside + catalog).toBeLessThanOrEqual(sendWindow)
    // The old first step: catalogue charged as zero.
    expect(budgetBesideTheCatalog(sendWindow, 0)).toBe(sendWindow)
  })

  it('an empty selection costs nothing', () => {
    expect(catalogTokensOf([])).toBe(0)
  })

  it('the agent loop selects tools and charges the catalogue before it budgets', () => {
    const src = readFileSync('src/hooks/useAgentChat.ts', 'utf8')
    const select = src.indexOf('const selectedDefs = withCreateTools(gatePlanTool(await selectRelevantToolsAsync(')
    const charge = src.indexOf('catalogTokens = catalogTokensOf(stepTools)')
    const budget = src.indexOf('budgetBesideTheCatalog(calib.budget(sendWindow), catalogTokens)')
    const trim = src.indexOf('trimWorkingHistory(all, sendBudget')
    expect(select).toBeGreaterThan(0)
    expect(charge).toBeGreaterThan(select)
    expect(budget).toBeGreaterThan(charge)
    expect(trim).toBeGreaterThan(budget)
    // The native transport sends the same selection that was charged.
    expect(src).toContain('const tools: ToolDefinition[] = stepTools')
  })

  it('the trim catch no longer sends the full history', () => {
    const src = readFileSync('src/hooks/useAgentChat.ts', 'utf8')
    expect(src).not.toContain('sendMessages = agentMessages.slice()')
    expect(src).toContain('mechanicalTrimFallback(agentMessages, sendBudget)')
    expect(src).toContain("log.error('agent.trim_chain_failed'")
    expect(src).toContain("log.error('agent.trim_fallback_failed'")
    // An abort passes through; it is the user's stop, not a trim failure.
    expect(src).toContain("if (abort.signal.aborted || (trimErr as Error)?.name === 'AbortError') throw trimErr")
  })
})
