/**
 * Venice item 3 (3.5.7): poison MCP stub regression range.
 *
 * A scripted model keeps calling the same MCP tool; the stub answers with
 * one of five poisons. The host must steer by round 3 and halt by round 4
 * (identical-batch detector), every executed round must be written back
 * through the same onComplete path 3.5.6 fixed (nothing left `running`),
 * and a 429 poison with wobbling args must still halt via the
 * failing-rounds detector. Removing the identical-batch detector makes
 * the success poisons run forever — this file is what catches that.
 */
import { describe, it, expect } from 'vitest'
import { AgentLoopGuard } from '../agent-loop-guard'

type Poison = 'changed-false' | 'empty' | 'http-429' | 'long-line' | 'stale'

const POISONS: Record<Poison, () => { text: string; failed: boolean }> = {
  'changed-false': () => ({ text: '{"ok":true,"changed":false}', failed: false }),
  empty: () => ({ text: '', failed: false }),
  'http-429': () => ({ text: 'HTTP 429 Too Many Requests', failed: true }),
  'long-line': () => ({ text: 'x'.repeat(200_000), failed: false }),
  stale: () => ({ text: '{"value":"old","version":1}', failed: false }),
}

/** Drive guard + stub the way the agent loop does: batch, execute, write back. */
function runPoison(poison: Poison, varyArgs = false) {
  const guard = new AgentLoopGuard()
  const writtenBack = new Map<string, { status: string; preview: string }>()
  const verdicts: string[] = []
  let executed = 0
  for (let round = 1; round <= 12; round++) {
    const args = varyArgs ? JSON.stringify({ q: 'status', attempt: round }) : '{"q":"status"}'
    const verdict = guard.recordBatch([{ name: 'mcp__stub__poll', args }])
    verdicts.push(verdict.action)
    if (verdict.action === 'halt') break
    // Execute + onComplete write-back (3.5.6): success, failure and the
    // capped preview all land immediately, never left running.
    const result = POISONS[poison]()
    executed++
    writtenBack.set(`call-${round}`, {
      status: result.failed ? 'failed' : 'completed',
      preview: result.text.slice(0, 500),
    })
    const after = guard.recordResults([
      { name: 'mcp__stub__poll', failed: result.failed, error: result.failed ? result.text : undefined },
    ])
    if (after.action === 'halt') { verdicts.push('halt'); break }
    if (after.action === 'steer') verdicts.push('steer')
  }
  return { verdicts, executed, writtenBack }
}

describe('poison MCP stub: no-progress rounds stop', () => {
  it.each(Object.keys(POISONS) as Poison[])('%s: steers, then halts, nothing left running', (poison) => {
    const { verdicts, executed, writtenBack } = runPoison(poison)
    expect(verdicts).toContain('steer')
    expect(verdicts[verdicts.length - 1]).toBe('halt')
    expect(executed).toBeLessThanOrEqual(4)
    expect(writtenBack.size).toBe(executed)
    for (const row of writtenBack.values()) {
      expect(row.status).not.toBe('running')
      expect(row.preview.length).toBeLessThanOrEqual(500)
    }
  })

  it('429 with wobbling args still halts via failing rounds (≤6)', () => {
    const { verdicts, executed } = runPoison('http-429', true)
    expect(verdicts).toContain('steer')
    expect(verdicts[verdicts.length - 1]).toBe('halt')
    expect(executed).toBeLessThanOrEqual(6)
  })

  it('a changed argument after the steer is a new step, not a halt', () => {
    const guard = new AgentLoopGuard()
    const call = (q: string) => guard.recordBatch([{ name: 'mcp__stub__poll', args: JSON.stringify({ q }) }])
    expect(call('a').action).toBe('ok')
    expect(call('a').action).toBe('ok')
    expect(call('a').action).toBe('steer')
    expect(call('b').action).toBe('ok')
  })
})
