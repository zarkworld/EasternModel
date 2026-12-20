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
 * Rules (design 2026-12-11, external llama.cpp added 3.5.2):
 * - Built-in engine, or an external llama.cpp server on loopback whose
 *   --slot-save-path folder the user declared in Settings
 *   (kvCacheExternalDir). Main conversation only; other backends skip
 *   silently. An mmproj (vision part) on the external server is not a
 *   blocker for text histories — measured working — but a history that
 *   contains images is not saved/restored externally in v1.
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
        // External entries are keyed by backend namespace + conversation
        // (kvEntryKey); the real conversation id rides in the entry and
        // wins over the key name. Built-in entries predate the field
        // being load-bearing and fall back to the key.
        conversationId: typeof entry.conversationId === 'string' && entry.conversationId
          ? entry.conversationId
          : id,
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

// ── External llama.cpp (3.5.2) ─────────────────────────────────────────────
//
// The same per-conversation files, against a llama-server the app does not
// manage. What differs: the server's shape is probed from /props instead
// of known from the engine status, the slot folder is the user's declared
// --slot-save-path, and entries live in a backend namespace so switching a
// conversation between the built-in engine and an external server never
// overwrites or deletes the other side's cache.

export interface KvExternalFingerprintParts {
  /** Normalized origin, e.g. http://127.0.0.1:8080 (localhost folded). */
  origin: string
  /** /props model_path (the server's own word for what it loaded). */
  modelPath: string
  /** /props build_info: a llama.cpp upgrade invalidates, like appVersion
   *  does for the built-in engine. */
  buildInfo: string
  /** /props default_generation_settings.n_ctx, per slot. */
  ctx: number | null
  /** /props total_slots: -np changes how the context is divided. */
  totalSlots: number | null
  /** /props modalities.vision: an mmproj is loaded. Text histories save
   *  and restore with it (measured); the flag still belongs in the
   *  fingerprint, because the slot file's shape is the server's. */
  vision: boolean
  systemPrompt: string
}

export function externalFingerprintOf(parts: KvExternalFingerprintParts): string {
  return hashText([
    'external',
    parts.origin,
    parts.modelPath,
    parts.buildInfo,
    String(parts.ctx ?? ''),
    String(parts.totalSlots ?? ''),
    parts.vision ? 'vision' : 'text',
    hashText(parts.systemPrompt),
  ].join('|'))
}

/** Backend namespace of an entry. Built-in keeps the bare conversation id
 *  as its key (existing indexes stay valid); an external server keys by a
 *  hash of its origin, so two external servers do not collide either. */
export function kvBackendKey(kind: 'builtin' | 'external', origin = ''): string {
  return kind === 'builtin' ? 'builtin' : `ext-${hashText(origin).slice(0, 12)}`
}

export function kvEntryKey(backendKey: string, conversationId: string): string {
  return backendKey === 'builtin' ? conversationId : `${backendKey}:${conversationId}`
}

/** File name for an entry. Still a plain `kv-<safe>.bin` basename, which
 *  is what the Rust side accepts (valid_kv_cache_filename). */
export function kvCacheFilenameFor(backendKey: string, conversationId: string): string {
  if (backendKey === 'builtin') return kvCacheFilename(conversationId)
  const safe = conversationId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60)
  return `kv-${backendKey}-${safe || 'chat'}.bin`
}

export interface ExternalLlamaProps {
  modelPath: string
  buildInfo: string
  ctx: number | null
  totalSlots: number | null
  vision: boolean
}

const propOf = (body: unknown, key: string): unknown =>
  body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined
const stringProp = (body: unknown, key: string): string => {
  const v = propOf(body, key)
  return typeof v === 'string' ? v : ''
}
const numberProp = (body: unknown, key: string): number | null => {
  const v = propOf(body, key)
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * Is this /props answer an external llama.cpp server, and what shape is
 * it? A chat template is the tell (lib/local-effort.ts isLlamaCppProps);
 * without a model_path there is nothing to fingerprint, so that is null
 * too. KoboldCpp also answers /props — the caller excludes it first via
 * /api/extra/version. Pure parsing; the IO lives in api/kv-cache.ts.
 */
export function parseExternalLlamaProps(body: unknown): ExternalLlamaProps | null {
  if (!stringProp(body, 'chat_template')) return null
  const modelPath = stringProp(body, 'model_path')
  if (!modelPath) return null
  const modalities = propOf(body, 'modalities')
  const defaults = propOf(body, 'default_generation_settings')
  return {
    modelPath,
    buildInfo: stringProp(body, 'build_info'),
    ctx: numberProp(defaults, 'n_ctx'),
    totalSlots: numberProp(body, 'total_slots'),
    vision: propOf(modalities, 'vision') === true,
  }
}

/**
 * Save guard for an external slot the app does not own. Another client (or
 * a sub-agent run) may be generating on it, or the slot may hold a
 * different conversation entirely; saving then would write somebody
 * else's state under this conversation's name. Busy, or a slot token
 * count far from this conversation's estimate, skips the save silently —
 * the next turn tries again. A server whose /slots reports no token count
 * falls back to the old behaviour (save), as the built-in path does.
 */
export function shouldSaveExternalSlot(opts: {
  anyProcessing: boolean
  slotPromptTokens: number | null
  estimatedTokens: number
}): boolean {
  if (opts.anyProcessing) return false
  if (opts.slotPromptTokens === null) return true
  const est = Math.max(1, opts.estimatedTokens)
  // +8192: the estimate counts the stored messages, not the system prompt
  // and tool catalogue the payload also carried into the slot.
  return opts.slotPromptTokens >= est * 0.5
    && opts.slotPromptTokens <= est * 2 + 8192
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

/**
 * Where an external llama-server's --slot-save-path folder most plausibly
 * is, given the model file it serves (3.5.6 auto-detection): beside the
 * model, under the two names this app and its docs use. The server API
 * does not report the path, so detection is: a candidate folder that
 * already exists on this machine, next to the very model the loopback
 * server loaded. If the server was started without --slot-save-path (or
 * with another folder), slot saves fail silently as they always have —
 * detection never pretends a save happened.
 */
export function externalKvDirCandidates(modelPath: string): string[] {
  const path = (modelPath ?? '').trim()
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  if (cut <= 0) return []
  const dir = path.slice(0, cut)
  const sep = path[cut]
  return [`${dir}${sep}kv-slots`, `${dir}${sep}kv-cache`]
}
