/**
 * Thinking repetition on the wire: a self-hosted local server whose
 * reasoning oscillates between the same plans is stopped by the provider
 * with a visible reason, instead of generating until the user gives up.
 * The detector rules themselves are pinned in
 * lib/__tests__/thinking-repetition.test.ts.
 *
 * Run: npx vitest run src/api/providers/__tests__/thinking-repetition-stop.test.ts
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const transport = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../../backend', () => ({
  localFetch: vi.fn(async () => new Response('{}', { status: 404 })),
  localFetchStream: (...args: unknown[]) => transport.fetch(...args),
  isPrivateOrLanHost: () => true,
  isDirectFetchAllowed: () => true,
  hostnameOf: (url: string) => new URL(url).hostname,
  ensureProxyAllowsHost: vi.fn(), backendCall: vi.fn(), isTauri: () => false,
}))
vi.mock('../../builtin-ensure', () => ({
  ensureBuiltinEngineAlive: vi.fn(), explainDeadEngine: (e: unknown) => e,
  explainEngineTransportMessage: (s: string) => s, isManagedBuiltinSlot: () => false,
}))

import { OpenAIProvider } from '../openai-provider'

afterEach(() => vi.clearAllMocks())

const PLAN_A = '方案甲先检查输入边界条件，再处理中间状态转换，最后核对输出格式是否完整无误。'
const PLAN_B = '方案乙先拆分处理步骤，再逐段验证中间结果，最后合并并检查整体一致性问题。'
const unique = (i: number) =>
  `第${i}项检查关注变量${i}在条件${i + 100}下的变化趋势，以及它和其余各项之间的相互影响关系，` +
  `同时还要核对边界取值和异常路径下结果是否仍然成立。`

function streamOf(reasoningPieces: string[], onSignal: (s: AbortSignal | undefined) => void) {
  transport.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const signal = init.signal ?? undefined
    onSignal(signal)
    return new Response(new ReadableStream({
      start(controller) {
        const enc = new TextEncoder()
        for (const piece of reasoningPieces) {
          const event = JSON.stringify({ choices: [{ delta: { reasoning_content: piece } }] })
          controller.enqueue(enc.encode(`data: ${event}\n\n`))
        }
        signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')), { once: true })
      },
    }))
  })
}

const selfHosted = () => new OpenAIProvider({
  id: 'openai', name: 'llama.cpp', enabled: true, apiKey: '',
  baseUrl: 'http://localhost:8080/v1', isLocal: true,
})

describe('self-hosted thinking repetition stop', () => {
  it('aborts an oscillating thought and says why, without waiting for EOF', async () => {
    let signal: AbortSignal | undefined
    const pieces = Array.from({ length: 100 }, () => `${PLAN_A}\n${PLAN_B}\n`)
    streamOf(pieces, (s) => { signal = s })
    const run = async () => {
      for await (const _chunk of selfHosted().chatStream(
        'local-model', [{ role: 'user', content: 'hi' }], { thinking: true },
      )) { /* drain until the stop */ }
    }
    await expect(run()).rejects.toThrow(/thinking kept repeating itself/)
    expect(signal?.aborted).toBe(true)
    expect(transport.fetch).toHaveBeenCalledTimes(1)
  })

  it('a long thought that keeps saying new things is left alone', async () => {
    let signal: AbortSignal | undefined
    const pieces = Array.from({ length: 180 }, (_, i) => `${unique(i)}\n`)
    transport.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined
      const events = pieces
        .map((piece) => `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: piece } }] })}\n\n`)
        .join('')
      return new Response(`${events}data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n`)
    })
    let content = ''
    for await (const chunk of selfHosted().chatStream(
      'local-model', [{ role: 'user', content: 'hi' }], { thinking: true },
    )) {
      content += chunk.content
    }
    expect(content).toBe('answer')
    expect(signal?.aborted).toBe(false)
  })
})
