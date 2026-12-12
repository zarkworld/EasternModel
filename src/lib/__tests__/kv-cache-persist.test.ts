import { describe, it, expect, vi } from 'vitest'
import {
  canonicalMessages,
  createDebouncer,
  decideKvRestore,
  fingerprintOf,
  kvCacheFilename,
  parseKvCacheIndex,
  planKvLruEviction,
  prefixHashOf,
  shouldSaveKvCache,
  KV_CACHE_DEFAULT_MAX_GB,
  KV_CACHE_MIN_TOKENS,
  type KvCacheEntry,
} from '../kv-cache-persist'

const msgs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `message ${i}`,
  }))

function entry(over: Partial<KvCacheEntry> = {}): KvCacheEntry {
  const messages = msgs(10)
  return {
    conversationId: 'c1',
    filename: 'kv-c1.bin',
    fingerprint: 'fp1',
    messageCount: 10,
    prefixHash: prefixHashOf(messages),
    tokenCount: 20000,
    bytes: 100,
    savedAt: 1000,
    lastUsedAt: 1000,
    appVersion: '3.3.1',
    ...over,
  }
}

describe('kv-cache-persist: restore decision (lazy, first send)', () => {
  it('restores when fingerprint and prefix still match, even with new messages appended', () => {
    const decision = decideKvRestore(entry(), 'fp1', [...msgs(10), { role: 'user', content: 'next' }])
    expect(decision.kind).toBe('restore')
  })

  it('no entry means no restore and no invalidation', () => {
    expect(decideKvRestore(undefined, 'fp1', msgs(10)).kind).toBe('none')
  })

  it('fingerprint change (model/ctx/system prompt) invalidates', () => {
    const decision = decideKvRestore(entry(), 'fp2', msgs(10))
    expect(decision).toMatchObject({ kind: 'invalidate', reason: 'fingerprint' })
  })

  it('edited/regenerated history invalidates via prefix hash', () => {
    const edited = msgs(10)
    edited[3] = { role: 'assistant', content: 'rewritten' }
    expect(decideKvRestore(entry(), 'fp1', edited)).toMatchObject({ kind: 'invalidate', reason: 'prefix' })
  })

  it('compaction/deletion shortening the history invalidates', () => {
    expect(decideKvRestore(entry(), 'fp1', msgs(4))).toMatchObject({ kind: 'invalidate', reason: 'shorter' })
  })

  it('app notices and system rows do not move the prefix', () => {
    const withNotice = [
      { role: 'system', content: 'sys' },
      ...msgs(10),
      { role: 'system', content: 'Compacted', notice: 'info' },
    ]
    expect(canonicalMessages(withNotice)).toHaveLength(10)
    expect(decideKvRestore(entry(), 'fp1', withNotice).kind).toBe('restore')
  })
})

describe('kv-cache-persist: fingerprint', () => {
  const base = {
    modelPath: 'E:\\LocModel\\model.gguf',
    ctx: 65536,
    cacheTypeK: 'q8_0',
    cacheTypeV: 'q8_0',
    flashAttn: 'on',
    systemPrompt: 'be helpful',
    appVersion: '3.3.1',
  }
  it('is stable for identical parts and moves with every part', () => {
    expect(fingerprintOf(base)).toBe(fingerprintOf({ ...base }))
    expect(fingerprintOf({ ...base, modelPath: 'E:\\LocModel\\other.gguf' })).not.toBe(fingerprintOf(base))
    expect(fingerprintOf({ ...base, ctx: 32768 })).not.toBe(fingerprintOf(base))
    expect(fingerprintOf({ ...base, cacheTypeV: 'f16' })).not.toBe(fingerprintOf(base))
    expect(fingerprintOf({ ...base, systemPrompt: 'be terse' })).not.toBe(fingerprintOf(base))
    expect(fingerprintOf({ ...base, appVersion: '3.4.0' })).not.toBe(fingerprintOf(base))
  })
})

describe('kv-cache-persist: save gate and filename', () => {
  it('short conversations are not saved; the switch wins over size', () => {
    expect(shouldSaveKvCache({ enabled: true, tokenCount: 4095 })).toBe(false)
    expect(shouldSaveKvCache({ enabled: true, tokenCount: 4096 })).toBe(true)
    expect(shouldSaveKvCache({ enabled: false, tokenCount: 100000 })).toBe(false)
  })

  it('filename is a plain basename whatever the id carries', () => {
    expect(kvCacheFilename('abc-123')).toBe('kv-abc-123.bin')
    expect(kvCacheFilename('../../etc/passwd')).toBe('kv-______etc_passwd.bin')
    expect(kvCacheFilename('')).toBe('kv-chat.bin')
  })
})

describe('kv-cache-persist: LRU eviction', () => {
  const entries = [
    entry({ conversationId: 'old', bytes: 60, lastUsedAt: 1 }),
    entry({ conversationId: 'mid', bytes: 60, lastUsedAt: 2 }),
    entry({ conversationId: 'new', bytes: 60, lastUsedAt: 3 }),
  ]
  it('evicts oldest first until the total fits', () => {
    expect(planKvLruEviction(entries, 120).map((e) => e.conversationId)).toEqual(['old'])
    expect(planKvLruEviction(entries, 60).map((e) => e.conversationId)).toEqual(['old', 'mid'])
    expect(planKvLruEviction(entries, 180)).toEqual([])
  })

  it('never evicts the kept conversation, even alone over the cap', () => {
    const evict = planKvLruEviction(entries, 10, 'old')
    expect(evict.map((e) => e.conversationId)).toEqual(['mid', 'new'])
  })
})

describe('kv-cache-persist: index parsing', () => {
  it('broken or foreign JSON reads as an empty index', () => {
    expect(parseKvCacheIndex(null).entries).toEqual({})
    expect(parseKvCacheIndex('not json').entries).toEqual({})
    expect(parseKvCacheIndex('{"entries":{"x":{"filename":1}}}').entries).toEqual({})
  })

  it('round-trips a valid entry and backfills lastUsedAt', () => {
    const raw = JSON.stringify({ version: 1, entries: { c1: { ...entry(), lastUsedAt: undefined } } })
    const parsed = parseKvCacheIndex(raw)
    expect(parsed.entries.c1.filename).toBe('kv-c1.bin')
    expect(parsed.entries.c1.lastUsedAt).toBe(1000)
  })
})

describe('kv-cache-persist: save debouncer', () => {
  it('coalesces rapid schedules into one trailing call with the latest arg', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const debouncer = createDebouncer(fn, 2000)
    debouncer.schedule('a')
    vi.advanceTimersByTime(1000)
    debouncer.schedule('b')
    vi.advanceTimersByTime(1999)
    expect(fn).not.toHaveBeenCalled()
    expect(debouncer.pending()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('b')
    expect(debouncer.pending()).toBe(false)
    vi.useRealTimers()
  })

  it('cancel drops the pending save (conversation deleted)', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const debouncer = createDebouncer(fn, 2000)
    debouncer.schedule('a')
    debouncer.cancel()
    vi.advanceTimersByTime(5000)
    expect(fn).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})

describe('kv-cache-persist: calibrated defaults (measured 2026-12-11)', () => {
  // 35B + mmproj, q8_0 KV: 204,267,184 bytes / 424 tokens ~ 0.46 MB/token.
  const BYTES_PER_TOKEN = 204_267_184 / 424
  it('default cap holds several 30K-token conversations, not 1.5', () => {
    expect(KV_CACHE_DEFAULT_MAX_GB).toBe(50)
    const oneLongChatGb = (30_000 * BYTES_PER_TOKEN) / 1024 ** 3
    expect(oneLongChatGb).toBeGreaterThan(12)
    expect(oneLongChatGb).toBeLessThan(15)
    expect(KV_CACHE_DEFAULT_MAX_GB / oneLongChatGb).toBeGreaterThan(3)
  })
  it('short-conversation floor stays at 4K tokens (~1.8 GB at the measured rate)', () => {
    expect(KV_CACHE_MIN_TOKENS).toBe(4096)
    const floorGb = (KV_CACHE_MIN_TOKENS * BYTES_PER_TOKEN) / 1024 ** 3
    expect(floorGb).toBeGreaterThan(1.5)
    expect(floorGb).toBeLessThan(2.2)
  })
})
