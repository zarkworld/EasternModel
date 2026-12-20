/**
 * 3.5.6 optimisation batch regressions:
 *  - tool results write back per call (onComplete), not per batch
 *  - composer think budget recognises a self-hosted llama.cpp
 *  - external KV slot folder auto-detection candidates
 *  - no-progress watchdog for delegate_task/run_workflow, set_settings cap
 *  - restart stale-running cleanup
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { executeParallel, APPROVE_ALL } from '../../api/agents/tool-executor'
import { classifyLocalServer } from '../../api/local-server-probe'
import { thinkBudgetSupport } from '../think-budget'
import { externalKvDirCandidates } from '../kv-cache-persist'
import { raceWithToolTimeout, toolCallCapMs, NO_PRACTICAL_CAP_MS } from '../tool-timeout'
import { beatToolActivity, resetToolActivity } from '../tool-activity'
import { markStaleToolCallOnBlock } from '../stale-tool-calls'
import type { AgentBlock } from '../../types/agent-mode'

describe('per-call write-back (onComplete)', () => {
  it('a finished call reports before its slow sibling settles', async () => {
    const seen: string[] = []
    let releaseSlow!: () => void
    const slow = new Promise<string>((r) => { releaseSlow = () => r('slow done') })
    const batch = executeParallel(
      [
        { id: 'fast', toolName: 'file_read', args: {} },
        { id: 'slow', toolName: 'web_fetch', args: {} },
      ],
      {
        getTool: (name) => ({ name }),
        awaitApproval: APPROVE_ALL,
        execute: (name) => (name === 'file_read' ? Promise.resolve('fast done') : slow),
      },
      { onComplete: (res) => seen.push(`${res.id}:${res.status}`) },
    )
    // Let the fast call settle while the slow one is still in flight: the
    // write-back must already have happened (the stuck-running fix).
    await new Promise((r) => setTimeout(r, 20))
    expect(seen).toEqual(['fast:completed'])
    releaseSlow()
    const results = await batch
    expect(seen).toEqual(['fast:completed', 'slow:completed'])
    expect(results.map((r) => r.id)).toEqual(['fast', 'slow'])
  })

  it('a failure also writes back at once, not at batch end', async () => {
    const seen: string[] = []
    let releaseSlow!: () => void
    const slow = new Promise<string>((r) => { releaseSlow = () => r('ok') })
    const batch = executeParallel(
      [
        { id: 'bad', toolName: 'file_read', args: {} },
        { id: 'slow', toolName: 'web_fetch', args: {} },
      ],
      {
        getTool: (name) => ({ name }),
        awaitApproval: APPROVE_ALL,
        execute: (name) => (name === 'file_read' ? Promise.reject(new Error('boom')) : slow),
      },
      { onComplete: (res) => seen.push(`${res.id}:${res.status}`) },
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(seen).toEqual(['bad:failed'])
    releaseSlow()
    await batch
  })
})

describe('think budget on a self-hosted llama.cpp', () => {
  const fetchOf = (bodies: Record<string, unknown>) => async (url: string) => {
    for (const [suffix, body] of Object.entries(bodies)) {
      if (url.endsWith(suffix)) return body
    }
    return null
  }

  it('classifies a llama.cpp /props answer and enables the budget', async () => {
    const server = await classifyLocalServer('http://127.0.0.1:8080/v1', fetchOf({
      '/props': { chat_template: '{{ messages }}', model_path: 'E:\\LocModel\\model.gguf' },
    }))
    expect(server).toBe('llamacpp')
    expect(thinkBudgetSupport('openai', false, server)).toBe('llamacpp')
    // Without the probe answer the field stayed disabled (the bug).
    expect(thinkBudgetSupport('openai', false)).toBe('none')
  })

  it('KoboldCpp and LM Studio stay unsupported, Kobold asked first', async () => {
    const kobold = await classifyLocalServer('http://127.0.0.1:5001/v1', fetchOf({
      '/api/extra/version': { result: 'KoboldCpp' },
      '/props': { chat_template: 'x' },
    }))
    expect(kobold).toBe('kobold')
    expect(thinkBudgetSupport('openai', false, kobold)).toBe('none')
    const lmstudio = await classifyLocalServer('http://127.0.0.1:1234/v1', fetchOf({
      '/api/v1/models': { models: [] },
    }))
    expect(lmstudio).toBe('lmstudio')
    expect(thinkBudgetSupport('openai', false, lmstudio)).toBe('none')
  })
})

describe('external KV slot folder auto-detection', () => {
  it('candidates sit beside the served model file', () => {
    expect(externalKvDirCandidates('E:\\LocModel\\Qwen4-35B.gguf')).toEqual([
      'E:\\LocModel\\kv-slots',
      'E:\\LocModel\\kv-cache',
    ])
    expect(externalKvDirCandidates('/models/qwen.gguf')).toEqual([
      '/models/kv-slots',
      '/models/kv-cache',
    ])
    expect(externalKvDirCandidates('model.gguf')).toEqual([])
    expect(externalKvDirCandidates('')).toEqual([])
  })
})

describe('no-progress watchdog', () => {
  beforeEach(() => resetToolActivity())

  it('set_settings waits on its card like set_setting', () => {
    expect(toolCallCapMs('set_settings', {}, {})).toBe(NO_PRACTICAL_CAP_MS)
    expect(toolCallCapMs('set_setting', {}, {})).toBe(NO_PRACTICAL_CAP_MS)
  })

  it('ends a delegate_task that shows no progress', async () => {
    await expect(raceWithToolTimeout(
      'delegate_task',
      NO_PRACTICAL_CAP_MS,
      () => new Promise<string>(() => {}),
      undefined,
      { stallMs: 60, tickMs: 10 },
    )).rejects.toThrow(/no progress/)
  })

  it('progress heartbeats keep a slow delegate_task alive', async () => {
    const beat = setInterval(() => beatToolActivity('delegate_task'), 20)
    try {
      const out = await raceWithToolTimeout(
        'delegate_task',
        NO_PRACTICAL_CAP_MS,
        () => new Promise<string>((r) => setTimeout(() => r('done'), 150)),
        undefined,
        { stallMs: 60, tickMs: 10 },
      )
      expect(out).toBe('done')
    } finally {
      clearInterval(beat)
    }
  })

  it('human-paced tools get no watchdog', async () => {
    const out = await raceWithToolTimeout(
      'computer_task',
      NO_PRACTICAL_CAP_MS,
      () => new Promise<string>((r) => setTimeout(() => r('answered'), 120)),
      undefined,
      { stallMs: 40, tickMs: 10 },
    )
    expect(out).toBe('answered')
  })
})

describe('restart stale-running cleanup', () => {
  const block = (status: string): AgentBlock => ({
    id: 'b1',
    phase: 'tool_call',
    content: 'Running: shell_execute',
    timestamp: 1,
    toolCall: { id: 'c1', toolName: 'shell_execute', args: {}, status, timestamp: 1 } as AgentBlock['toolCall'],
    toolCalls: [{ id: 'c1', toolName: 'shell_execute', args: {}, status, timestamp: 1 } as NonNullable<AgentBlock['toolCalls']>[number]],
  })

  it('running and pending_approval become stopped, both slots', () => {
    for (const status of ['running', 'pending_approval']) {
      const b = block(status)
      expect(markStaleToolCallOnBlock(b)).toBe(true)
      expect(b.toolCall?.status).toBe('stopped')
      expect(b.toolCalls?.[0]?.status).toBe('stopped')
      expect(b.content).toBe('Stopped: shell_execute')
    }
  })

  it('terminal states and background jobs are left alone', () => {
    const done = block('completed')
    expect(markStaleToolCallOnBlock(done)).toBe(false)
    expect(done.toolCall?.status).toBe('completed')
    const bg = block('running')
    bg.toolCall!.background = { jobId: 'j1', startedAt: 1, state: 'running' }
    bg.toolCalls![0].background = { jobId: 'j1', startedAt: 1, state: 'running' }
    expect(markStaleToolCallOnBlock(bg)).toBe(false)
  })
})
