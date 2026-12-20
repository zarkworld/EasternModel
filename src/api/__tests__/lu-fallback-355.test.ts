// @vitest-environment jsdom
/**
 * 3.5.5: LU Engine switched off + healthy external llama.cpp on 8080.
 * The send (chat, tools, compaction summary rides chatStream) reroutes to
 * the external server holding the same model, announced in the status row;
 * without a matching external server the old honest error stands. The
 * server's running n_ctx (65536) beats a stale saved 32K entry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const localFetch = vi.fn()
const localFetchStream = vi.fn()

vi.mock('../backend', async () => {
  const actual = await vi.importActual<typeof import('../backend')>('../backend')
  return {
    ...actual,
    isTauri: () => false,
    localFetch: (...a: Parameters<typeof import('../backend').localFetch>) => localFetch(...a),
    localFetchStream: (...a: Parameters<typeof import('../backend').localFetchStream>) => localFetchStream(...a),
    ensureProxyAllowsHost: async () => {},
  }
})

import { OpenAIProvider } from '../providers/openai-provider'
import { __resetLuFallbackForTests } from '../external-llama-fallback'
import { useProviderStore } from '../../stores/providerStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useLuEngineSwitchStore } from '../../stores/luEngineSwitchStore'
import type { ProviderConfig } from '../providers/types'

const MODEL = 'Qwen4-35B-A3B-Uncensored-Q4_K_M'
const EXT = 'http://127.0.0.1:8080/v1'

const engineOff: ProviderConfig = {
  id: 'openai', name: 'LU Engine', enabled: false,
  baseUrl: 'http://127.0.0.1:8127/v1', apiKey: '', isLocal: true, managed: true,
}

function props(modelPath: string) {
  return {
    chat_template: '{{ messages }}',
    model_path: modelPath,
    build_info: 'b13019',
    total_slots: 1,
    default_generation_settings: { n_ctx: 65536 },
  }
}

function serveExternal(modelPath = `E:\\LocModel\\${MODEL}.gguf`) {
  localFetch.mockImplementation(async (url: string) => {
    const u = String(url)
    if (u.endsWith('/api/extra/version')) return new Response('{}', { status: 404 })
    if (u.endsWith('/props')) return new Response(JSON.stringify(props(modelPath)), { status: 200 })
    if (u.endsWith('/chat/completions')) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'from external', tool_calls: [] } }],
        usage: { prompt_tokens: 10, completion_tokens: 3 },
      }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  })
  localFetchStream.mockImplementation(async () => new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: 'from external' } }] })}\n\n` +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
    'data: [DONE]\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  ))
}

function setup(entryEnabled = true) {
  useProviderStore.setState({
    providers: {
      ...useProviderStore.getState().providers,
      openai: engineOff,
      ollama: { ...useProviderStore.getState().providers.ollama, enabled: false },
      anthropic: { ...useProviderStore.getState().providers.anthropic, enabled: false },
      'lu-cloud': { ...useProviderStore.getState().providers['lu-cloud'], enabled: false },
    },
    openaiEntries: entryEnabled
      ? [{ id: 'openai', entryId: 'llama-8080', name: 'llama.cpp', enabled: true, baseUrl: EXT, apiKey: '', isLocal: true }]
      : [],
  })
}

beforeEach(() => {
  __resetLuFallbackForTests()
  useLuEngineSwitchStore.getState().dismiss()
  useSettingsStore.getState().updateSettings({ contextWindowByModel: {} })
})
afterEach(() => {
  localFetch.mockReset()
  localFetchStream.mockReset()
  useSettingsStore.getState().updateSettings({ contextWindowByModel: {} })
})

describe('LU off + external llama.cpp healthy', () => {
  it('chatStream reroutes to 8080 and announces it', async () => {
    setup()
    serveExternal()
    const provider = new OpenAIProvider(engineOff)
    let text = ''
    for await (const chunk of provider.chatStream(MODEL, [{ role: 'user', content: 'hi' }])) {
      text += chunk.content
    }
    expect(text).toBe('from external')
    const chatCalls = localFetchStream.mock.calls.map(([u]) => String(u))
    expect(chatCalls).toContain(`${EXT}/chat/completions`)
    expect(useLuEngineSwitchStore.getState().note).toContain('external llama.cpp')
    expect(useLuEngineSwitchStore.getState().note).toContain('8080')
  })

  it('chatWithTools reroutes the same way (agent + compaction summary path)', async () => {
    setup()
    serveExternal()
    const provider = new OpenAIProvider(engineOff)
    const out = await provider.chatWithTools(MODEL, [{ role: 'user', content: 'hi' }], [])
    expect(out.content).toBe('from external')
    const urls = localFetch.mock.calls.map(([u]) => String(u))
    expect(urls).toContain(`${EXT}/chat/completions`)
  })

  it('context window reads the external server n_ctx, beating a stale 32K entry', async () => {
    setup()
    serveExternal()
    const ext = new OpenAIProvider({
      id: 'openai', entryId: 'llama-8080', name: 'llama.cpp', enabled: true,
      baseUrl: EXT, apiKey: '', isLocal: true,
    })
    useSettingsStore.getState().updateSettings({
      contextWindowByModel: { [ext.contextWindowKey(MODEL)]: 32768 },
    })
    const provider = new OpenAIProvider(engineOff)
    const win = await provider.getContextWindow(MODEL)
    expect(win.tokens).toBe(65536)
    expect(win.source).toBe('probe')
    expect(win.raisedFrom).toBe(32768)
    expect(await provider.loadedContextLength(MODEL)).toBe(65536)
  })
})

describe('LU off + no usable external', () => {
  it('no external configured: the honest switched-off error stands', async () => {
    setup(false)
    serveExternal()
    const provider = new OpenAIProvider(engineOff)
    await expect(async () => {
      for await (const _ of provider.chatStream(MODEL, [{ role: 'user', content: 'hi' }])) { /* drain */ }
    }).rejects.toThrow(/LU Engine is switched off/)
    expect(localFetchStream).not.toHaveBeenCalled()
  })

  it('external holding a different model is not used', async () => {
    setup()
    serveExternal('E:\\LocModel\\Some-Other-Model-Q4_K_M.gguf')
    const provider = new OpenAIProvider(engineOff)
    await expect(provider.chatWithTools(MODEL, [{ role: 'user', content: 'hi' }], []))
      .rejects.toThrow(/LU Engine is switched off/)
    const urls = localFetch.mock.calls.map(([u]) => String(u))
    expect(urls.some((u) => u.endsWith('/chat/completions'))).toBe(false)
  })
})
