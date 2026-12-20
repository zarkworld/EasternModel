/**
 * 3.5.2 external llama.cpp KV persistence (api/kv-cache.ts): the declared
 * --slot-save-path folder plus a loopback /props probe turns an external
 * server into a KV backend; everything else skips silently, a busy slot
 * is never taken, and an image history is not saved externally.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const backendCall = vi.fn()
const localFetch = vi.fn()

vi.mock('../backend', () => ({
  backendCall: (...a: unknown[]) => backendCall(...a),
  localFetch: (...a: unknown[]) => localFetch(...a),
}))
vi.mock('../engine', () => ({
  bundledEngineStatus: async () => null,
}))
vi.mock('../builtin-ensure', () => ({
  isManagedBuiltinSlot: () => false,
}))

import { maybeRestoreKvCache, scheduleKvCacheSave, kvCacheUsage, clearKvCache, dropKvCacheForConversation, resetKvCacheStateForTests } from '../kv-cache'
import { useSettingsStore } from '../../stores/settingsStore'
import { useProviderStore } from '../../stores/providerStore'
import { prefixHashOf } from '../../lib/kv-cache-persist'

const EXT_DIR = 'D:\\llama-slots'
const longMessages = [
  { role: 'user', content: 'word '.repeat(4000) },
  { role: 'assistant', content: 'answer '.repeat(2000) },
]

let indexes: Map<string, string>
let slotActions: Array<Record<string, unknown>>
let slotsBody: unknown
let propsBody: unknown
let kobold: boolean

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as Response
}

beforeEach(() => {
  resetKvCacheStateForTests()
  indexes = new Map()
  slotActions = []
  slotsBody = [{ id: 0, is_processing: false, n_prompt_tokens: 9000 }]
  propsBody = {
    chat_template: '{{ messages }}',
    model_path: 'E:\\LocModel\\Qwen4-35B-A3B.gguf',
    build_info: 'b13019-x',
    total_slots: 1,
    modalities: { vision: true },
    default_generation_settings: { n_ctx: 65536 },
  }
  kobold = false
  backendCall.mockReset().mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === 'kv_cache_index_read') return indexes.get(String(args.dir)) ?? null
    if (cmd === 'kv_cache_index_write') {
      indexes.set(String(args.dir), String(args.content))
      return null
    }
    if (cmd === 'kv_cache_stat') {
      return { dir: String(args.dir), totalBytes: 123, files: [{ name: 'kv-x.bin', bytes: 123 }] }
    }
    if (cmd === 'kv_slot_action') {
      slotActions.push(args)
      return { ok: true, status: 200, body: {} }
    }
    return null
  })
  localFetch.mockReset().mockImplementation(async (url: string) => {
    if (url.endsWith('/api/extra/version')) {
      return kobold ? jsonResponse({ result: 'KoboldCpp' }) : jsonResponse({}, false)
    }
    if (url.endsWith('/props')) return jsonResponse(propsBody)
    if (url.endsWith('/slots')) return jsonResponse(slotsBody)
    return jsonResponse({}, false)
  })
  useSettingsStore.getState().updateSettings({
    kvCachePersistEnabled: true,
    kvCacheDir: '',
    kvCacheExternalDir: EXT_DIR,
    kvCacheMaxGb: 50,
  })
})

afterEach(() => {
  vi.useRealTimers()
})

let portSeq = 18100
function wireEntry(baseUrl?: string): { model: string; port: number } {
  const port = ++portSeq
  const entryId = `ext${port}`
  useProviderStore.setState((s) => ({
    openaiEntries: [
      ...s.openaiEntries.filter((e) => e.entryId !== entryId),
      {
        id: 'openai' as const,
        entryId,
        name: 'External llama',
        enabled: true,
        baseUrl: baseUrl ?? `http://127.0.0.1:${port}/v1`,
        apiKey: '',
        isLocal: true,
      },
    ],
  }))
  return { model: `openai:${entryId}::Qwen4-35B-A3B`, port }
}

async function saveAndFlush(snapshot: Parameters<typeof scheduleKvCacheSave>[0]) {
  vi.useFakeTimers()
  scheduleKvCacheSave(snapshot)
  await vi.advanceTimersByTimeAsync(2100)
  vi.useRealTimers()
}

describe('external llama.cpp KV persistence', () => {
  it('saves under the external namespace and restores on the next send', async () => {
    const { model, port } = wireEntry()
    const id = `conv-save-${port}`
    await saveAndFlush({ id, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(1)
    expect(slotActions[0]).toMatchObject({ port, action: 'save' })
    expect(String(slotActions[0].filename)).toMatch(/^kv-ext-[0-9a-f]{12}-conv-save-\d+\.bin$/)
    const index = JSON.parse(indexes.get(EXT_DIR) ?? '{}')
    const keys = Object.keys(index.entries)
    expect(keys).toHaveLength(1)
    expect(keys[0]).toContain(`:${id}`)
    expect(index.entries[keys[0]].conversationId).toBe(id)

    // A fresh conversation object with the same history restores. The
    // slot owner is this conversation, so use a second saved conversation
    // to prove the restore call itself: save another, then restore the
    // first by pointing the owner away.
    const id2 = `conv-save2-${port}`
    await saveAndFlush({ id: id2, model, systemPrompt: 'sys', messages: longMessages })
    slotActions = []
    await maybeRestoreKvCache({ id, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(1)
    expect(slotActions[0]).toMatchObject({ port, action: 'restore' })
  })

  it('does nothing without a declared external folder and detection off', async () => {
    const { model, port } = wireEntry()
    useSettingsStore.getState().updateSettings({ kvCacheExternalDir: '', kvCacheExternalAuto: false })
    await saveAndFlush({ id: `conv-nodir-${port}`, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)
    expect(localFetch).not.toHaveBeenCalled()
  })

  it('auto-detects the slot folder beside the model file (3.5.6)', async () => {
    const { model, port } = wireEntry()
    useSettingsStore.getState().updateSettings({ kvCacheExternalDir: '', kvCacheExternalAuto: true })
    const base = backendCall.getMockImplementation()
    backendCall.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'kv_dir_exists') return String(args.path) === 'E:\\LocModel\\kv-slots'
      return base?.(cmd, args)
    })
    await saveAndFlush({ id: `conv-auto-${port}`, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(1)
    expect(slotActions[0]).toMatchObject({ port, action: 'save' })
    const index = JSON.parse(indexes.get('E:\\LocModel\\kv-slots') ?? '{}')
    expect(Object.keys(index.entries)).toHaveLength(1)
  })

  it('detection finds no folder: still silent, no slot action', async () => {
    const { model, port } = wireEntry()
    useSettingsStore.getState().updateSettings({ kvCacheExternalDir: '', kvCacheExternalAuto: true })
    await saveAndFlush({ id: `conv-autonone-${port}`, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)
  })

  it('does nothing for a LAN server, KoboldCpp, or a non-llama /props', async () => {
    const lan = wireEntry('http://192.168.1.20:8080/v1')
    await saveAndFlush({ id: `conv-lan-${lan.port}`, model: lan.model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)

    const kob = wireEntry()
    kobold = true
    await saveAndFlush({ id: `conv-kob-${kob.port}`, model: kob.model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)

    const lm = wireEntry()
    kobold = false
    propsBody = { model_path: '/m.gguf' } // no chat_template: not llama.cpp
    await saveAndFlush({ id: `conv-lm-${lm.port}`, model: lm.model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)
  })

  it('skips the save while the external slot is busy or holds another conversation', async () => {
    const { model, port } = wireEntry()
    slotsBody = [{ id: 0, is_processing: true, n_prompt_tokens: 9000 }]
    await saveAndFlush({ id: `conv-busy-${port}`, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)

    slotsBody = [{ id: 0, is_processing: false, n_prompt_tokens: 300 }]
    await saveAndFlush({ id: `conv-foreign-${port}`, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)
  })

  it('skips save and restore for a history with images', async () => {
    const { model, port } = wireEntry()
    await saveAndFlush({
      id: `conv-img-${port}`, model, systemPrompt: 'sys', messages: longMessages, hasImages: true,
    })
    expect(slotActions).toHaveLength(0)
  })

  it('a busy slot skips the restore without deleting the entry', async () => {
    const { model, port } = wireEntry()
    const id = `conv-rbusy-${port}`
    await saveAndFlush({ id, model, systemPrompt: 'sys', messages: longMessages })
    const id2 = `conv-rbusy2-${port}`
    await saveAndFlush({ id: id2, model, systemPrompt: 'sys', messages: longMessages })
    slotActions = []
    slotsBody = [{ id: 0, is_processing: true, n_prompt_tokens: 9000 }]
    await maybeRestoreKvCache({ id, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)
    const index = JSON.parse(indexes.get(EXT_DIR) ?? '{}')
    expect(Object.values(index.entries).some(
      (e) => (e as { conversationId: string }).conversationId === id,
    )).toBe(true)
  })

  it('usage and clear aggregate the builtin and external folders', async () => {
    wireEntry()
    const usage = await kvCacheUsage()
    // Two folders stat-ed (builtin '' + external), counts summed.
    expect(usage.totalBytes).toBe(246)
    await clearKvCache()
    const clears = backendCall.mock.calls.filter(([cmd]) => cmd === 'kv_cache_clear')
    expect(clears.map(([, args]) => (args as { dir: string }).dir)).toEqual(['', EXT_DIR])
  })

  it('dropping a conversation removes its external entry', async () => {
    const { model, port } = wireEntry()
    const id = `conv-drop-${port}`
    await saveAndFlush({ id, model, systemPrompt: 'sys', messages: longMessages })
    await dropKvCacheForConversation(id)
    const index = JSON.parse(indexes.get(EXT_DIR) ?? '{}')
    expect(Object.values(index.entries).some(
      (e) => (e as { conversationId: string }).conversationId === id,
    )).toBe(false)
    const deletes = backendCall.mock.calls.filter(([cmd]) => cmd === 'kv_cache_delete')
    expect(deletes.some(([, args]) => (args as { dir: string }).dir === EXT_DIR)).toBe(true)
  })

  it('a fingerprint mismatch invalidates instead of restoring', async () => {
    const { model, port } = wireEntry()
    const id = `conv-fp-${port}`
    // Seed an entry whose fingerprint cannot match the probed server.
    const { kvBackendKey, kvEntryKey } = await import('../../lib/kv-cache-persist')
    const backendKey = kvBackendKey('external', `http://127.0.0.1:${port}`)
    indexes.set(EXT_DIR, JSON.stringify({
      version: 1,
      entries: {
        [kvEntryKey(backendKey, id)]: {
          conversationId: id,
          filename: 'kv-ext-stale.bin',
          fingerprint: 'stale',
          messageCount: longMessages.length,
          prefixHash: prefixHashOf(longMessages),
          tokenCount: 9000,
          bytes: 1,
          savedAt: 1,
          lastUsedAt: 1,
          appVersion: '3.5.1',
        },
      },
    }))
    await maybeRestoreKvCache({ id, model, systemPrompt: 'sys', messages: longMessages })
    expect(slotActions).toHaveLength(0)
    const index = JSON.parse(indexes.get(EXT_DIR) ?? '{}')
    expect(Object.keys(index.entries)).toHaveLength(0)
  })
})
