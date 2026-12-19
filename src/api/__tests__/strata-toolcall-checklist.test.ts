/**
 * Strata v0.2.35 tool-call fix list, checked against EasternModel
 * (2026-12-20 competitor increment): reasoning immediately followed by a
 * tool call being swallowed, a missing `</parameter>` close, forced
 * tool_choice + reasoning returning empty, and min_p=0 not reaching the
 * server. Each case pins the EasternModel behaviour for the same shape.
 *
 * Run: npx vitest run src/api/__tests__/strata-toolcall-checklist.test.ts
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { OpenAIProvider } from '../providers/openai-provider'
import { openAiSamplerFields, ollamaSamplerOptions } from '../providers/sampler-fields'
import { parseHermesToolCalls, parseFunctionXmlCalls, stripToolCallTags } from '../hermes-tool-calling'
import type { ProviderConfig, ChatStreamChunk } from '../providers/types'

function makeConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'openai',
    name: 'TestProvider',
    enabled: true,
    baseUrl: 'https://api.test.com/v1',
    apiKey: 'test-key',
    isLocal: false,
    ...overrides,
  }
}

function sseResponse(events: string[]): Response {
  return new Response(events.map(e => `data: ${e}\n\n`).join(''), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function streamChunks(events: string[], options?: Parameters<OpenAIProvider['chatStream']>[2]) {
  const provider = new OpenAIProvider(makeConfig())
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(sseResponse(events))
  const chunks: ChatStreamChunk[] = []
  for await (const c of provider.chatStream('m', [{ role: 'user', content: 'hi' }], options)) chunks.push(c)
  return chunks
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('reasoning around tool calls (native stream)', () => {
  it('a tool call right after reasoning deltas is not swallowed', async () => {
    const chunks = await streamChunks([
      '{"choices":[{"delta":{"reasoning_content":"I should read the file first."}}]}',
      '{"choices":[{"delta":{"reasoning_content":" Yes."}}]}',
      '{"choices":[{"delta":{"content":"","tool_calls":[{"index":0,"id":"call_1","function":{"name":"file_read","arguments":"{\\"path\\":\\"a.txt\\"}"}}]}}]}',
      '{"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
      '[DONE]',
    ])
    const done = chunks.find(c => c.done)
    expect(done?.finishReason).toBe('tool_calls')
    expect(done?.toolCalls).toHaveLength(1)
    expect(done?.toolCalls?.[0].function.name).toBe('file_read')
    expect(done?.toolCalls?.[0].function.arguments).toEqual({ path: 'a.txt' })
    // The reasoning still reached the thinking channel.
    expect(chunks.map(c => c.thinking ?? '').join('')).toContain('read the file')
  })

  it('reasoning and tool_calls in the SAME chunk both survive', async () => {
    const chunks = await streamChunks([
      '{"choices":[{"delta":{"reasoning_content":"thinking","tool_calls":[{"index":0,"id":"call_2","function":{"name":"web_search","arguments":"{\\"q\\":\\"x\\"}"}}]}}]}',
      '[DONE]',
    ])
    const done = chunks.find(c => c.done)
    expect(done?.toolCalls?.[0].function.arguments).toEqual({ q: 'x' })
    expect(chunks.some(c => c.thinking === 'thinking')).toBe(true)
  })

  it('final args delta sharing the finish_reason chunk is kept, usage after it too', async () => {
    const chunks = await streamChunks([
      '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_3","function":{"name":"file_write","arguments":"{\\"path\\":\\"b\\","}}]}}]}',
      '{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"content\\":\\"hi\\"}"}}]},"finish_reason":"tool_calls"}]}',
      '{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}',
      '[DONE]',
    ])
    const done = chunks.find(c => c.done)
    expect(done?.toolCalls?.[0].function.arguments).toEqual({ path: 'b', content: 'hi' })
    expect(done?.promptEvalCount).toBe(10)
    expect(done?.evalCount).toBe(5)
  })

  it('empty content with only tool_calls still yields the call', async () => {
    const chunks = await streamChunks([
      '{"choices":[{"delta":{"content":null,"tool_calls":[{"index":0,"id":"call_4","function":{"name":"shell_execute","arguments":"{\\"command\\":\\"ls\\"}"}}]},"finish_reason":"tool_calls"}]}',
      '[DONE]',
    ])
    expect(chunks.find(c => c.done)?.toolCalls).toHaveLength(1)
  })

  it('arguments sent as a parsed object instead of JSON text are not dropped', async () => {
    // Some OpenAI-compat servers (Ollama-shaped) send the object itself.
    const chunks = await streamChunks([
      '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_5","function":{"name":"file_read","arguments":{"path":"c.txt"}}}]},"finish_reason":"tool_calls"}]}',
      '[DONE]',
    ])
    expect(chunks.find(c => c.done)?.toolCalls?.[0].function.arguments).toEqual({ path: 'c.txt' })
  })
})

describe('tool_choice and min_p on the wire', () => {
  it('tools go out with tool_choice auto even when thinking is on (never forced)', async () => {
    const provider = new OpenAIProvider(makeConfig())
    let body: Record<string, unknown> = {}
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>
      return sseResponse(['[DONE]'])
    })
    const tools = [{
      type: 'function' as const,
      function: { name: 'file_read', description: 'read', parameters: { type: 'object' as const, properties: {}, required: [] } },
    }]
    for await (const _c of provider.chatStream('m', [{ role: 'user', content: 'hi' }], { tools, thinking: true })) { /* drain */ }
    expect(body.tool_choice).toBe('auto')
  })

  it('min_p=0 is forwarded, not treated as unset', () => {
    expect(openAiSamplerFields({ id: 'openai', isLocal: true }, { minP: 0 }).min_p).toBe(0)
    expect(ollamaSamplerOptions({ minP: 0 }).min_p).toBe(0)
  })
})

describe('missing closing tags (Hermes / Qwen XML transport)', () => {
  it('a parameter without </parameter> still carries its value', () => {
    const calls = parseFunctionXmlCalls(
      '<function=file_read>\n<parameter=path>\nnotes.txt\n</function>',
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].arguments).toEqual({ path: 'notes.txt' })
  })

  it('an unclosed parameter before the next parameter ends where the next begins', () => {
    const calls = parseFunctionXmlCalls(
      '<function=file_write>\n<parameter=path>\na.txt\n<parameter=content>\nhello\n</parameter>\n</function>',
    )
    expect(calls[0].arguments).toEqual({ path: 'a.txt', content: 'hello' })
  })

  it('a trailing <tool_call> without </tool_call> but complete JSON still parses', () => {
    const calls = parseHermesToolCalls(
      'Let me check.\n<tool_call>\n{"name": "web_search", "arguments": {"query": "x"}}',
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].name).toBe('web_search')
    expect(calls[0].arguments).toEqual({ query: 'x' })
  })

  it('a trailing unclosed <tool_call> with truncated JSON does not run half a call', () => {
    const calls = parseHermesToolCalls(
      '<tool_call>\n{"name": "file_write", "arguments": {"path": "a.txt", "content": "half a fi',
    )
    expect(calls).toEqual([])
  })

  it('stripToolCallTags removes the unclosed trailing block from the prose', () => {
    const out = stripToolCallTags(
      'Let me check.\n<tool_call>\n{"name": "web_search", "arguments": {"query": "x"}}',
    )
    expect(out).toBe('Let me check.')
  })
})
