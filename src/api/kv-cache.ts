/**
 * Per-conversation KV cache persistence — orchestration.
 *
 * Pure decisions live in lib/kv-cache-persist.ts; this module wires them to
 * the stores, the engine status and the Rust commands (kv_slot_action for
 * save/restore, kv_cache_* for the files and index.json).
 *
 * Scope (v1): built-in engine only, main conversation only. Ollama / LM
 * Studio / cloud / external llama-server never participate and never error.
 * Sub-agent runs do not save; the save hook is the main turn's
 * generating flag going false.
 *
 * Every failure here is silent by design: a cache that cannot save or
 * restore costs exactly the cold-start prompt processing it was meant to
 * skip, and nothing else.
 */

import { backendCall } from './backend'
import { bundledEngineStatus } from './engine'
import { isManagedBuiltinSlot } from './builtin-ensure'
import { useSettingsStore } from '../stores/settingsStore'
import { useGenerationStore } from '../stores/generationStore'
import { builtinModelMatches } from '../lib/builtin-model-identity'
import { estimateTokens } from '../lib/token-estimate'
import { APP_VERSION } from '../lib/app-version'
import { log } from '../lib/logger'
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
  KV_CACHE_SAVE_DEBOUNCE_MS,
  type KvCacheEntry,
  type KvCacheIndex,
  type KvMessageLike,
} from '../lib/kv-cache-persist'

export interface KvConversationSnapshot {
  id: string
  model: string
  systemPrompt: string
  messages: KvMessageLike[]
  group?: boolean
}

interface KvCacheStat {
  dir: string
  totalBytes: number
  files: { name: string; bytes: number }[]
}

let indexCache: KvCacheIndex | null = null
let indexDir = ''
/** The conversation whose cache the engine slot currently holds (saved or
 *  restored by us). Consecutive sends in it skip the restore; switching
 *  away and back restores again. */
let slotOwner: string | null = null
const saveDebouncers = new Map<string, ReturnType<typeof createDebouncer<KvConversationSnapshot>>>()

function settings() {
  return useSettingsStore.getState().settings
}

function cacheDir(): string {
  return settings().kvCacheDir ?? ''
}

async function loadIndex(): Promise<KvCacheIndex> {
  const dir = cacheDir()
  if (indexCache && indexDir === dir) return indexCache
  const raw = await backendCall<string | null>('kv_cache_index_read', { dir }).catch(() => null)
  indexCache = parseKvCacheIndex(raw)
  indexDir = dir
  return indexCache
}

async function storeIndex(index: KvCacheIndex): Promise<void> {
  indexCache = index
  indexDir = cacheDir()
  await backendCall('kv_cache_index_write', {
    dir: cacheDir(),
    content: JSON.stringify(index),
  }).catch(() => {})
}

async function deleteFiles(filenames: string[]): Promise<void> {
  if (filenames.length === 0) return
  await backendCall('kv_cache_delete', { dir: cacheDir(), filenames }).catch(() => {})
}

/** The engine facts a fingerprint needs, or null when this conversation is
 *  not on the built-in engine (the silent-skip case). */
async function builtinFacts(model: string): Promise<{
  port: number
  fingerprint: (systemPrompt: string) => string
} | null> {
  if (!isManagedBuiltinSlot()) return null
  const status = await bundledEngineStatus().catch(() => null)
  if (!status?.running || !status.model_path) return null
  if (!builtinModelMatches(status.model_path, model)) return null
  const tuning = settings().builtinEngine
  return {
    port: status.port,
    fingerprint: (systemPrompt: string) => fingerprintOf({
      modelPath: status.model_path as string,
      ctx: status.ctx ?? null,
      cacheTypeK: tuning?.cacheTypeK ?? 'f16',
      cacheTypeV: tuning?.cacheTypeV ?? 'f16',
      flashAttn: tuning?.flashAttn ?? 'auto',
      systemPrompt,
      appVersion: APP_VERSION,
    }),
  }
}

function tokenEstimate(messages: KvMessageLike[]): number {
  return canonicalMessages(messages).reduce((sum, m) => sum + estimateTokens(m.content), 0)
}

/**
 * Lazy restore, called on the first send in a conversation (never on open).
 * Awaited by the send path so the prompt that follows can reuse the cache;
 * bounded by the Rust side's own timeout and silent on every failure.
 */
export async function maybeRestoreKvCache(snapshot: KvConversationSnapshot): Promise<void> {
  try {
    if (!settings().kvCachePersistEnabled || snapshot.group) return
    if (slotOwner === snapshot.id) return
    const index = await loadIndex()
    const entry = index.entries[snapshot.id]
    if (!entry) return
    const facts = await builtinFacts(snapshot.model)
    if (!facts) return
    const decision = decideKvRestore(entry, facts.fingerprint(snapshot.systemPrompt), snapshot.messages)
    if (decision.kind === 'none') return
    if (decision.kind === 'invalidate') {
      log.info('kv_cache.invalidated', { conversationId: snapshot.id, reason: decision.reason })
      delete index.entries[snapshot.id]
      await deleteFiles([entry.filename])
      await storeIndex(index)
      return
    }
    const reply = await backendCall<{ ok?: boolean; skipped?: string }>('kv_slot_action', {
      port: facts.port,
      action: 'restore',
      filename: entry.filename,
    }).catch(() => null)
    if (reply?.ok) {
      slotOwner = snapshot.id
      entry.lastUsedAt = Date.now()
      await storeIndex(index)
      log.info('kv_cache.restored', { conversationId: snapshot.id, tokens: entry.tokenCount })
    } else {
      // 400/501 (missing/corrupt/incompatible file, older engine) or a
      // legacy multimodal skip: cold start, never an error shown to the
      // user, and the entry goes so the next send does not retry it.
      log.info('kv_cache.restore_failed', { conversationId: snapshot.id, skipped: reply?.skipped ?? null })
      delete index.entries[snapshot.id]
      await deleteFiles([entry.filename])
      await storeIndex(index)
    }
  } catch {
    // Silent by design.
  }
}

async function saveKvCacheNow(snapshot: KvConversationSnapshot): Promise<void> {
  try {
    if (!settings().kvCachePersistEnabled || snapshot.group) return
    const tokens = tokenEstimate(snapshot.messages)
    if (!shouldSaveKvCache({ enabled: true, tokenCount: tokens })) return
    if (useGenerationStore.getState().generating[snapshot.id]) return
    const facts = await builtinFacts(snapshot.model)
    if (!facts) return
    const filename = kvCacheFilename(snapshot.id)
    const reply = await backendCall<{ ok?: boolean; skipped?: string }>('kv_slot_action', {
      port: facts.port,
      action: 'save',
      filename,
    }).catch(() => null)
    if (!reply?.ok) {
      log.info('kv_cache.save_failed', { conversationId: snapshot.id, skipped: reply?.skipped ?? null })
      return
    }
    slotOwner = snapshot.id
    const stat = await backendCall<KvCacheStat>('kv_cache_stat', { dir: cacheDir() }).catch(() => null)
    const bytes = stat?.files.find((f) => f.name === filename)?.bytes ?? 0
    const canon = canonicalMessages(snapshot.messages)
    const index = await loadIndex()
    const now = Date.now()
    index.entries[snapshot.id] = {
      conversationId: snapshot.id,
      filename,
      fingerprint: facts.fingerprint(snapshot.systemPrompt),
      messageCount: canon.length,
      prefixHash: prefixHashOf(snapshot.messages),
      tokenCount: tokens,
      bytes,
      savedAt: now,
      lastUsedAt: now,
      appVersion: APP_VERSION,
    }
    // LRU past the cap; the conversation just saved is never evicted.
    const maxBytes = Math.max(0, settings().kvCacheMaxGb) * 1024 ** 3
    const evict = planKvLruEviction(Object.values(index.entries), maxBytes, snapshot.id)
    for (const entry of evict) delete index.entries[entry.conversationId]
    await deleteFiles(evict.map((e) => e.filename))
    await storeIndex(index)
    log.info('kv_cache.saved', { conversationId: snapshot.id, tokens, bytes, evicted: evict.length })
  } catch {
    // Silent by design.
  }
}

/** Debounced save after a turn (2 s): rapid follow-ups coalesce, and the
 *  write never blocks the UI. */
export function scheduleKvCacheSave(snapshot: KvConversationSnapshot): void {
  let debouncer = saveDebouncers.get(snapshot.id)
  if (!debouncer) {
    debouncer = createDebouncer<KvConversationSnapshot>((s) => { void saveKvCacheNow(s) }, KV_CACHE_SAVE_DEBOUNCE_MS)
    saveDebouncers.set(snapshot.id, debouncer)
  }
  debouncer.schedule(snapshot)
}

/** Deleting a conversation deletes its cache file and index entry — the
 *  .bin holds conversation state and is treated like conversation data. */
export async function dropKvCacheForConversation(conversationId: string): Promise<void> {
  try {
    saveDebouncers.get(conversationId)?.cancel()
    if (slotOwner === conversationId) slotOwner = null
    const index = await loadIndex()
    const entry = index.entries[conversationId]
    if (entry) {
      delete index.entries[conversationId]
      await deleteFiles([entry.filename])
      await storeIndex(index)
    } else {
      // No index entry (index lost, older build): still try the file.
      await deleteFiles([kvCacheFilename(conversationId)])
    }
  } catch {
    // Silent by design.
  }
}

export async function kvCacheUsage(): Promise<{ dir: string; totalBytes: number; count: number }> {
  const stat = await backendCall<KvCacheStat>('kv_cache_stat', { dir: cacheDir() }).catch(() => null)
  const index = await loadIndex().catch(() => null)
  return {
    dir: stat?.dir ?? '',
    totalBytes: stat?.totalBytes ?? 0,
    count: index ? Object.keys(index.entries).length : 0,
  }
}

export async function clearKvCache(): Promise<void> {
  indexCache = { version: 1, entries: {} }
  slotOwner = null
  await backendCall('kv_cache_clear', { dir: cacheDir() }).catch(() => {})
}

export function cachedConversationIds(index: KvCacheIndex): Set<string> {
  return new Set(Object.keys(index.entries))
}

export type { KvCacheEntry }

/**
 * Save hook: a main turn finishing (generating true → false) schedules the
 * debounced save. The snapshot reader is injected so this module does not
 * import the chat store (which imports the delete hook back).
 */
let persistenceStarted = false
export function startKvCachePersistence(
  snapshotOf: (conversationId: string) => KvConversationSnapshot | null,
): void {
  if (persistenceStarted) return
  persistenceStarted = true
  let previous: Record<string, boolean> = {}
  useGenerationStore.subscribe((state) => {
    const generating = state.generating
    for (const [id, was] of Object.entries(previous)) {
      if (was && !generating[id]) {
        const snapshot = snapshotOf(id)
        if (snapshot) scheduleKvCacheSave(snapshot)
      }
    }
    previous = { ...generating }
  })
}
