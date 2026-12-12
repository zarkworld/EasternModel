/**
 * Long-conversation KV cache persistence (per conversation) — pure decisions.
 *
 * The built-in llama-server can serialize a slot's KV cache to disk
 * (`--slot-save-path` + POST /slots/{id}?action=save|restore). The VRAM
 * handoff already uses that for one transient file (api/vram-handoff.ts);
 * this module is the decision layer for keeping one file per conversation
 * across app restarts, so reopening a long chat does not re-process tens of
 * thousands of prompt tokens.
 *
 * Everything here is pure and unit-tested; the IO (Tauri commands, engine
 * status, stores) lives in api/kv-cache.ts.
 *
 * Rules (design 2026-12-11):
 * - Built-in engine only, main conversation only. Other backends skip silently.
 * - Restore is lazy: on the first send in a conversation, never on open.
 * - Any fingerprint or prefix mismatch invalidates (delete file + metadata);
 *   a failed restore is a cold start, never a user-facing error.
 * - Short conversations (< 4096 estimated tokens) are not saved.
 * - Disk cap with LRU eviction; the conversation being saved is never evicted.
 *
 * Measured size (2026-12-11, Qwen4-35B-A3B Q4_K_M + mmproj, q8_0 KV):
 * 204,267,184 bytes for 424 tokens, ~0.46 MB/token. A 30K-token conversation
 * is ~13.8 GB on disk, so the old 20 GB default held barely 1.5 long
 * conversations; the default cap is 50 GB (~3.5 such conversations). The cap
 * is an LRU ceiling, not a preallocation — disk use only grows with saved
 * conversations — and it stays editable in Settings with usage shown. The
 * 4K-token floor (~1.8 GB at this rate) stays: below it a cold re-process is
 * cheap and the file would mostly be churn.
 */

export interface KvCacheEntry {
  conversationId: string
  filename: string
  /** Model + engine-shape fingerprint at save time (see fingerprintOf). */
  fingerprint: string
  /** Messages covered by the saved cache (the prefix length). */
  messageCount: number
  /** Hash of the canonical text of those messages. */
  prefixHash: string
  /** Estimated tokens in the saved prefix (estimateTokens, not exact). */
  tokenCount: number
  bytes: number
  savedAt: number
  /** Last save or successful restore; the LRU key. */
  lastUsedAt: number
  appVersion: string
}

export interface KvCacheIndex {
  version: 1
  entries: Record<string, KvCacheEntry>
}

export const KV_CACHE_MIN_TOKENS = 4096
export const KV_CACHE_DEFAULT_MAX_GB = 50
export const KV_CACHE_SAVE_DEBOUNCE_MS = 2000

export function emptyKvCacheIndex(): KvCacheIndex {
  return { version: 1, entries: {} }
}

/** Parse an index.json body defensively: anything unusable reads as empty,
 *  because a broken index must cost the cache, never the chat. */
export function parseKvCacheIndex(raw: string | null | undefined): KvCacheIndex {
  if (!raw) return emptyKvCacheIndex()
  try {
    const parsed = JSON.parse(raw) as Partial<KvCacheIndex>
    if (!parsed || typeof parsed !== 'object' || !parsed.entries || typeof parsed.entries !== 'object') {
      return emptyKvCacheIndex()
    }
    const entries: Record<string, KvCacheEntry> = {}
    for (const [id, e] of Object.entries(parsed.entries as Record<string, unknown>)) {
      if (!e || typeof e !== 'object') continue
      const entry = e as Partial<KvCacheEntry>
      if (typeof entry.filename !== 'string' || typeof entry.fingerprint !== 'string'
        || typeof entry.prefixHash !== 'string' || typeof entry.messageCount !== 'number') continue
      entries[id] = {
        conversationId: id,
        filename: entry.filename,
        fingerprint: entry.fingerprint,
        messageCount: entry.messageCount,
        prefixHash: entry.prefixHash,
        tokenCount: typeof entry.tokenCount === 'number' ? entry.tokenCount : 0,
        bytes: typeof entry.bytes === 'number' ? entry.bytes : 0,
        savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : 0,
        lastUsedAt: typeof entry.lastUsedAt === 'number' ? entry.lastUsedAt : (entry.savedAt ?? 0),
        appVersion: typeof entry.appVersion === 'string' ? entry.appVersion : '',
      }
    }
    return { version: 1, entries }
  } catch {
    return emptyKvCacheIndex()
  }
}

/** cyrb53 — a fast non-cryptographic hash. These hashes only decide whether
 *  a cache still matches; a collision costs a wrong-prefix restore attempt,
 *  which llama-server's own prefix matching then simply does not reuse. */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

export interface KvMessageLike {
  role: string
  content: string
  notice?: string
}

/** The messages that actually reach the model, in order. App notices never
 *  reach the payload, so they must not move the prefix hash either. */
export function canonicalMessages(messages: readonly KvMessageLike[]): KvMessageLike[] {
  return messages.filter((m) => !m.notice && m.role !== 'system')
}

export function prefixHashOf(messages: readonly KvMessageLike[], count?: number): string {
  const canon = canonicalMessages(messages)
  const slice = count === undefined ? canon : canon.slice(0, count)
  return hashText(slice.map((m) => `${m.role}\u0000${m.content}`).join('\u0001'))
}

export interface KvFingerprintParts {
  /** Absolute GGUF path the engine was started with. */
  modelPath: string
  /** --ctx-size the engine runs with. */
  ctx: number | null
  cacheTypeK: string
  cacheTypeV: string
  flashAttn: string
  /** Conversation system prompt (persona changes move the prefix). */
  systemPrompt: string
  appVersion: string
}

/** Everything that makes a saved slot file meaningless when it changes:
 *  another model, another KV shape, another system prompt, another app
 *  build (the bundled llama.cpp may change the slot file format). */
export function fingerprintOf(parts: KvFingerprintParts): string {
  return hashText([
    parts.modelPath,
    String(parts.ctx ?? ''),
    parts.cacheTypeK,
    parts.cacheTypeV,
    parts.flashAttn,
    hashText(parts.systemPrompt),
    parts.appVersion,
  ].join('|'))
}

/** One file per conversation. The id is sanitized to a plain basename so it
 *  can never escape the cache folder, whatever an imported chat carries. */
export function kvCacheFilename(conversationId: string): string {
  const safe = conversationId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
  return `kv-${safe || 'chat'}.bin`
}

export function shouldSaveKvCache(opts: {
  enabled: boolean
  tokenCount: number
  minTokens?: number
}): boolean {
  return opts.enabled && opts.tokenCount >= (opts.minTokens ?? KV_CACHE_MIN_TOKENS)
}

export type KvRestoreDecision =
  | { kind: 'restore'; entry: KvCacheEntry }
  | { kind: 'invalidate'; entry: KvCacheEntry; reason: 'fingerprint' | 'prefix' | 'shorter' }
  | { kind: 'none' }

/** Decide what the first send in a conversation does with a saved cache.
 *  The current messages must still start with exactly the saved prefix:
 *  edits, regenerations, deletions and compaction all move the hash. */
export function decideKvRestore(
  entry: KvCacheEntry | undefined,
  fingerprint: string,
  messages: readonly KvMessageLike[],
): KvRestoreDecision {
  if (!entry) return { kind: 'none' }
  if (entry.fingerprint !== fingerprint) return { kind: 'invalidate', entry, reason: 'fingerprint' }
  const canon = canonicalMessages(messages)
  if (canon.length < entry.messageCount) return { kind: 'invalidate', entry, reason: 'shorter' }
  if (prefixHashOf(messages, entry.messageCount) !== entry.prefixHash) {
    return { kind: 'invalidate', entry, reason: 'prefix' }
  }
  return { kind: 'restore', entry }
}

/** LRU eviction plan: oldest lastUsedAt first until the total fits the cap.
 *  `keepId` (the conversation just saved / being opened) is never evicted,
 *  even if it alone exceeds the cap — deleting the cache you just wrote
 *  would make the feature a no-op on exactly the longest chats. */
export function planKvLruEviction(
  entries: readonly KvCacheEntry[],
  maxBytes: number,
  keepId?: string,
): KvCacheEntry[] {
  if (maxBytes <= 0) return []
  let total = entries.reduce((sum, e) => sum + Math.max(0, e.bytes), 0)
  if (total <= maxBytes) return []
  const oldestFirst = [...entries].sort((a, b) => a.lastUsedAt - b.lastUsedAt)
  const evict: KvCacheEntry[] = []
  for (const entry of oldestFirst) {
    if (total <= maxBytes) break
    if (entry.conversationId === keepId) continue
    evict.push(entry)
    total -= Math.max(0, entry.bytes)
  }
  return evict
}

export function kvCacheTotalBytes(entries: readonly KvCacheEntry[]): number {
  return entries.reduce((sum, e) => sum + Math.max(0, e.bytes), 0)
}

/** Trailing-edge debouncer with an injectable clock for tests. A second
 *  schedule inside the window replaces the first; cancel drops it. */
export function createDebouncer<T>(
  fn: (arg: T) => void,
  ms: number,
  timers: { set: (cb: () => void, ms: number) => unknown; clear: (h: unknown) => void } = {
    set: (cb, delay) => setTimeout(cb, delay),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
): { schedule: (arg: T) => void; cancel: () => void; pending: () => boolean } {
  let handle: unknown = null
  let latest: T | undefined
  return {
    schedule(arg: T) {
      latest = arg
      if (handle !== null) timers.clear(handle)
      handle = timers.set(() => {
        handle = null
        fn(latest as T)
      }, ms)
    },
    cancel() {
      if (handle !== null) timers.clear(handle)
      handle = null
    },
    pending: () => handle !== null,
  }
}
