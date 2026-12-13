/**
 * Auto-compaction on a slow local model (owner case, 2026-12-13): the 35B
 * summariser generates ~5.5 tok/s, so the flat 120s deadline could never
 * cover a 1200-token summary plus reading the transcript — every attempt
 * failed and the notice gave no reason.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../api/providers', () => ({
  getProviderForModel: vi.fn(),
  getProviderIdFromModel: vi.fn(),
}))

import {
  runCompactSummary,
  compactTimeoutFor,
  compactFailureText,
  COMPACT_TIMEOUT_MS,
  COMPACT_TIMEOUT_MAX_MS,
  COMPACT_MAX_TOKENS,
  THINKING_ONLY_DETAIL,
} from '../compact-run'
import { compactOutcomeMessage } from '../run-compact-command'
import { getProviderForModel } from '../../api/providers'

const providerFor = getProviderForModel as unknown as ReturnType<typeof vi.fn>

const verlauf = Array.from({ length: 24 }, (_, i) => ({
  role: i % 2 ? 'assistant' : 'user',
  content: `Turn ${i}: ` + 'content '.repeat(60),
}))

let chunks: Array<Record<string, unknown>>

describe('compactTimeoutFor', () => {
  it('never goes below the old flat deadline', () => {
    expect(compactTimeoutFor(0, 0)).toBe(COMPACT_TIMEOUT_MS)
    expect(compactTimeoutFor(900, 100)).toBe(COMPACT_TIMEOUT_MS)
  })

  it('covers a slow local model writing a full summary', () => {
    // 30k chars of transcript (~10k tokens) + 1200 output tokens at the
    // assumed 8 / 4 tok/s floors: 1250s + 300s, clamped to the ceiling —
    // and in any case far past the old 120s that always timed out.
    const ms = compactTimeoutFor(30_000, COMPACT_MAX_TOKENS)
    expect(ms).toBeGreaterThan(218_000)
    expect(ms).toBeLessThanOrEqual(COMPACT_TIMEOUT_MAX_MS)
  })

  it('scales with the transcript and clamps at the ceiling', () => {
    expect(compactTimeoutFor(60_000, COMPACT_MAX_TOKENS)).toBe(COMPACT_TIMEOUT_MAX_MS)
    expect(compactTimeoutFor(9_000, COMPACT_MAX_TOKENS))
      .toBeLessThan(compactTimeoutFor(18_000, COMPACT_MAX_TOKENS))
  })
})

describe('compactFailureText', () => {
  it('names the concrete cause', () => {
    expect(compactFailureText('call-failed', 'timed out (aborted)')).toContain('timed out')
    expect(compactFailureText('unusable', THINKING_ONLY_DETAIL)).toContain('thinking')
    expect(compactFailureText('unusable', 'cut-off')).toContain('cut off')
    expect(compactFailureText('unusable', 'empty answer')).toContain('empty')
    expect(compactFailureText('call-failed', 'HTTP 400 context length exceeded'))
      .toContain('HTTP 400')
  })
})

describe('runCompactSummary failure detail', () => {
  beforeEach(() => {
    chunks = []
    providerFor.mockReset()
    providerFor.mockImplementation((name: string) => ({
      modelId: name,
      provider: {
        chatStream: async function* () {
          for (const c of chunks) yield c
        },
      },
    }))
  })

  it('reports thinking-only when the budget went to the thinking channel', async () => {
    chunks = [
      { content: '', thinking: 'long reasoning '.repeat(50), done: false },
      { content: '', done: true, finishReason: 'length' },
    ]
    const r = await runCompactSummary({ turns: verlauf, activeModel: 'qwen' })
    expect(r).toMatchObject({ ok: false, reason: 'unusable', detail: THINKING_ONLY_DETAIL })
  })

  it('reports cut-off, not empty, when content was truncated', async () => {
    chunks = [
      { content: 'TASK\nHalf a summary', done: false },
      { content: '', done: true, finishReason: 'length' },
    ]
    const r = await runCompactSummary({ turns: verlauf, activeModel: 'qwen' })
    expect(r).toMatchObject({ ok: false, reason: 'unusable', detail: 'cut-off' })
  })

  it('the transcript notice carries the reason', () => {
    const msg = compactOutcomeMessage(
      { ok: false, reason: 'call-failed', detail: 'timed out' } as never,
    )
    expect(msg).toContain('Auto-compaction did not go through')
    expect(msg).toContain('timed out')
  })
})
