/**
 * Per-conversation KV cache persistence — orchestration.
 *
 * Pure decisions live in lib/kv-cache-persist.ts; this module wires them to
 * the stores, the engine status and the Rust commands (kv_slot_action for
 * save/restore, kv_cache_* for the files and index.json).
 *
 * Scope: the built-in engine, plus (3.5.2) an external llama.cpp server on
 * loopback whose --slot-save-path folder the user declared in Settings
 * (kvCacheExternalDir). Main conversation only. Ollama / LM Studio /
 * KoboldCpp / cloud / a LAN server never participate and never error.
 * Sub-agent runs do not save; the save hook is the main turn's
 * generating flag going false.
 *
 * The external server is not ours: its slot may be busy with another
 * client, its KV quantization is invisible to /props, and its folder is
 * only what the user declared. Every guard therefore fails towards a
 * silent cold start — a cache that cannot save or restore costs exactly
 * the prompt processing it was meant to skip, and nothing else. Nothing
 * here ever pretends a save or restore happened when it did not.
 */

import { backendCall, localFetch } from './backend'
import { bundledEngineStatus } from './engine'
import { isManagedBuiltinSlot } from './builtin-ensure'
import { useSettingsStore } from '../stores/settingsStore'
import { useGenerationStore } from '../stores/generationStore'
import { useProviderStore } from '../stores/providerStore'
import { openaiEntryOfModel } from './providers/model-name'
import { isCompatProviderId } from './providers/compat-id'
import { isKoboldVersion } from '../lib/local-effort'
import { builtinModelMatches } from '../lib/builtin-model-identity'
import { estimateTokens } from '../lib/token-estimate'
import { APP_VERSION } from '../lib/app-version'
import { log } from '../lib/logger'
import {
  canonicalMessages,
  createDebouncer,
  decideKvRestore,
  externalKvDirCandidates,
  externalFingerprintOf,
  fingerprintOf,
  kvBackendKey,
  kvCacheFilename,
  kvCacheFilenameFor,
  kvEntryKey,
  parseExternalLlamaProps,
  parseKvCacheIndex,
  planKvLruEviction,
  prefixHashOf,
  shouldSaveExternalSlot,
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
  /** The history contains images. External save/restore skips those in v1
   *  (a text history on an mmproj server is measured working; an image
   *  history's slot restore is not). The built-in path is unchanged. */
  hasImages?: boolean
}

interface KvCacheStat {
  dir: string
  totalBytes: number
  files: { name: string; bytes: number }[]
}

/** One index per folder: the built-in folder and the declared external
 *  folder each carry their own index.json and their own entries. */
const indexCache = new Map<string, KvCacheIndex>()
/** backendKey -> the conversation whose cache that backend's slot
 *  currently holds (saved or restored by us). Consecutive sends in it
 *  skip the restore; switching away and back restores again. */
const slotOwners = new Map<string, string>()
const saveDebouncers = new Map<string, ReturnType<typeof createDebouncer<KvConversationSnapshot>>>()

function settings() {
  return useSettingsStore.getState().settings
}

function builtinDir(): string {
  return settings().kvCacheDir ?? ''
}

function externalDir(): string {
  return (settings().kvCacheExternalDir ?? '').trim()
}

/** The auto-detected external slot folder, once a probe found one (3.5.6).
 *  In memory only: the Settings panel shows it, the toggle
 *  (kvCacheExternalAuto) switches detection off, and a folder declared by
 *  hand always wins over it. */
let detectedExternalDir = ''

function externalAutoEnabled(): boolean {
  return settings().kvCacheExternalAuto !== false
}

/** The folder external persistence uses: declared by hand, else detected. */
function effectiveExternalDir(): string {
  return externalDir() || (externalAutoEnabled() ? detectedExternalDir : '')
}

/** Every folder that may hold entries, deduplicated. The external folder
 *  counts only while declared; clearing the setting orphans its files
 *  until it is declared again (the settings text says so). */
function knownDirs(): string[] {
  const dirs = [builtinDir()]
  const ext = effectiveExternalDir()
  if (ext && ext !== builtinDir()) dirs.push(ext)
  return dirs
}

async function loadIndex(dir: string): Promise<KvCacheIndex> {
  const cached = indexCache.get(dir)
  if (cached) return cached
  const raw = await backendCall<string | null>('kv_cache_index_read', { dir }).catch(() => null)
  const index = parseKvCacheIndex(raw)
  indexCache.set(dir, index)
  return index
}

async function storeIndex(index: KvCacheIndex, dir: string): Promise<void> {
  indexCache.set(dir, index)
  await backendCall('kv_cache_index_write', {
    dir,
    content: JSON.stringify(index),
  }).catch(() => {})
}

async function deleteFiles(filenames: string[], dir: string): Promise<void> {
  if (filenames.length === 0) return
  await backendCall('kv_cache_delete', { dir, filenames }).catch(() => {})
}

interface KvFacts {
  kind: 'builtin' | 'external'
  backendKey: string
  port: number
  /** The folder this backend's files and index live in. */
  dir: string
  /** External --api-key, forwarded to the Rust bridge. Never set for the
   *  built-in engine, whose key the Rust side owns. */
  apiKey?: string
  /** Normalized external origin (probe + /slots), external only. */
  origin?: string
  fingerprint: (systemPrompt: string) => string
}

/** The built-in engine facts, or null when this conversation is not on it. */
async function builtinFacts(model: string): Promise<KvFacts | null> {
  if (!isManagedBuiltinSlot()) return null
  const status = await bundledEngineStatus().catch(() => null)
  if (!status?.running || !status.model_path) return null
  if (!builtinModelMatches(status.model_path, model)) return null
  const tuning = settings().builtinEngine
  return {
    kind: 'builtin',
    backendKey: kvBackendKey('builtin'),
    port: status.port,
    dir: builtinDir(),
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

/** The provider config serving `model`, when it is one an external
 *  llama.cpp could sit behind: an additional OpenAI-compatible entry, a
 *  compat slot, or the openai slot when the app does not manage it. */
function externalConfigOf(model: string): { baseUrl: string; apiKey: string } | null {
  const state = useProviderStore.getState()
  const entryId = openaiEntryOfModel(model)
  if (entryId) {
    const entry = state.openaiEntries.find((e) => e.entryId === entryId)
    if (!entry?.enabled) return null
    return { baseUrl: entry.baseUrl, apiKey: state.getOpenAIEntryApiKey(entryId) }
  }
  const head = model.split('::')[0]
  if (isCompatProviderId(head)) {
    const config = state.providers[head]
    if (!config?.enabled) return null
    return { baseUrl: config.baseUrl, apiKey: state.getProviderApiKey(head) }
  }
  if (head === 'openai' && !isManagedBuiltinSlot()) {
    const config = state.providers.openai
    if (!config?.enabled || config.managed) return null
    return { baseUrl: config.baseUrl, apiKey: state.getProviderApiKey('openai') }
  }
  return null
}

/** Loopback http origin + port of a configured base URL, or null. A LAN
 *  server's slot files live on that machine; stat/delete/LRU here could
 *  not reach them, so v1 is loopback only. */
function loopbackOrigin(baseUrl: string): { origin: string; port: number } | null {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') return null
  const port = Number(url.port)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  // localhost and 127.0.0.1 are the same server; one origin spelling keeps
  // the backend namespace (and the fingerprint) stable across both.
  return { origin: `http://127.0.0.1:${port}`, port }
}

interface ProbeResult {
  props: ReturnType<typeof parseExternalLlamaProps>
  at: number
}
const probeCache = new Map<string, ProbeResult>()

/** Is the server at `origin` an external llama.cpp, and what shape?
 *  KoboldCpp answers /props too and is excluded first. Cached per origin:
 *  a minute for a yes, ten seconds for a no, so a server that is not
 *  llama.cpp is not re-probed on every send and a restarted one is
 *  re-read soon enough. */
async function probeExternal(origin: string, apiKey: string) {
  const cached = probeCache.get(origin)
  const ttl = cached?.props ? 60_000 : 10_000
  if (cached && Date.now() - cached.at < ttl) return cached.props
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined
  let props: ReturnType<typeof parseExternalLlamaProps> = null
  try {
    const kobold = await localFetch(`${origin}/api/extra/version`, { headers, timeoutMs: 2000 })
      .then((r) => (r.ok ? r.json().catch(() => null) : null))
      .catch(() => null)
    if (!isKoboldVersion(kobold)) {
      const body = await localFetch(`${origin}/props`, { headers, timeoutMs: 2000 })
        .then((r) => (r.ok ? r.json().catch(() => null) : null))
        .catch(() => null)
      props = parseExternalLlamaProps(body)
    }
  } catch {
    props = null
  }
  probeCache.set(origin, { props, at: Date.now() })
  return props
}

/**
 * Auto-detect the external slot folder beside the served model file
 * (3.5.6): the first candidate that already exists on this machine.
 * Existence is asked of Rust without creating anything (kv_dir_exists);
 * a folder the user made for --slot-save-path is the evidence, and if the
 * server was started without that flag its slot saves simply fail
 * silently, exactly as a wrong hand-declared folder does today.
 */
async function detectExternalDir(modelPath: string): Promise<string> {
  for (const candidate of externalKvDirCandidates(modelPath)) {
    const exists = await backendCall<boolean>('kv_dir_exists', { path: candidate }).catch(() => false)
    if (exists) return candidate
  }
  return ''
}

/** What the Settings panel shows as the detected folder for `model`, or
 *  '' when nothing was detected (or detection is off / a folder is
 *  declared by hand, which needs no detection). Probes the same way the
 *  save/restore path does, so the panel and the behaviour agree. */
export async function detectExternalKvDirForModel(model: string): Promise<string> {
  if (externalDir() || !externalAutoEnabled() || !model) return ''
  const config = externalConfigOf(model)
  if (!config) return ''
  const loop = loopbackOrigin(config.baseUrl)
  if (!loop) return ''
  const props = await probeExternal(loop.origin, config.apiKey)
  if (!props) return ''
  detectedExternalDir = await detectExternalDir(props.modelPath)
  return detectedExternalDir
}

/** The external llama.cpp facts for `model`, or null (the silent skip). */
async function externalFacts(model: string): Promise<KvFacts | null> {
  // No declared folder and detection off: do not even probe the server.
  if (!effectiveExternalDir() && !externalAutoEnabled()) return null
  const config = externalConfigOf(model)
  if (!config) return null
  const loop = loopbackOrigin(config.baseUrl)
  if (!loop) return null
  const props = await probeExternal(loop.origin, config.apiKey)
  if (!props) return null
  let dir = effectiveExternalDir()
  if (!dir && externalAutoEnabled()) {
    detectedExternalDir = await detectExternalDir(props.modelPath)
    dir = detectedExternalDir
  }
  if (!dir) return null
  return {
    kind: 'external',
    backendKey: kvBackendKey('external', loop.origin),
    port: loop.port,
    dir,
    apiKey: config.apiKey || undefined,
    origin: loop.origin,
    fingerprint: (systemPrompt: string) => externalFingerprintOf({
      origin: loop.origin,
      modelPath: props.modelPath,
      buildInfo: props.buildInfo,
      ctx: props.ctx,
      totalSlots: props.totalSlots,
      vision: props.vision,
      systemPrompt,
    }),
  }
}

/** Whichever backend serves this conversation: built-in first (it is the
 *  app's own engine), then a declared external llama.cpp. */
async function kvFacts(model: string): Promise<KvFacts | null> {
  return (await builtinFacts(model)) ?? externalFacts(model)
}

/** External slot state: is anything generating, and how many prompt
 *  tokens does the fullest slot hold? Null when /slots does not answer —
 *  the caller then treats the slot as unknown, not as free. */
async function externalSlotState(facts: KvFacts): Promise<{
  anyProcessing: boolean
  slotPromptTokens: number | null
} | null> {
  if (!facts.origin) return null
  const headers = facts.apiKey ? { Authorization: `Bearer ${facts.apiKey}` } : undefined
  const body = await localFetch(`${facts.origin}/slots`, { headers, timeoutMs: 2000 })
    .then((r) => (r.ok ? r.json().catch(() => null) : null))
    .catch(() => null)
  if (!Array.isArray(body)) return null
  let anyProcessing = false
  let slotPromptTokens: number | null = null
  for (const slot of body as Array<Record<string, unknown>>) {
    if (slot?.is_processing === true) anyProcessing = true
    const n = slot?.n_prompt_tokens
    if (typeof n === 'number' && Number.isFinite(n)) {
      slotPromptTokens = Math.max(slotPromptTokens ?? 0, n)
    }
  }
  return { anyProcessing, slotPromptTokens }
}

function tokenEstimate(messages: KvMessageLike[]): number {
  return canonicalMessages(messages).reduce((sum, m) => sum + estimateTokens(m.content), 0)
}

interface SlotReply {
  ok?: boolean
  status?: number
  skipped?: string
}

function slotAction(facts: KvFacts, action: 'save' | 'restore', filename: string): Promise<SlotReply | null> {
  return backendCall<SlotReply>('kv_slot_action', {
    port: facts.port,
    action,
    filename,
    ...(facts.apiKey ? { apiKey: facts.apiKey } : {}),
  }).catch(() => null)
}

/**
 * Lazy restore, called on the first send in a conversation (never on open).
 * Awaited by the send path so the prompt that follows can reuse the cache;
 * bounded by the Rust side's own timeout and silent on every failure.
 */
export async function maybeRestoreKvCache(snapshot: KvConversationSnapshot): Promise<void> {
  try {
    if (!settings().kvCachePersistEnabled || snapshot.group) return
    // Cheap path first: no entry for this conversation in any known folder
    // means no engine status call and no /props probe on this send.
    let known = false
    for (const dir of knownDirs()) {
      const index = await loadIndex(dir)
      if (Object.values(index.entries).some((e) => e.conversationId === snapshot.id)) {
        known = true
        break
      }
    }
    if (!known) return
    const facts = await kvFacts(snapshot.model)
    if (!facts) return
    if (slotOwners.get(facts.backendKey) === snapshot.id) return
    // An image history on an external server: not saved, not restored (v1).
    if (facts.kind === 'external' && snapshot.hasImages) return
    const index = await loadIndex(facts.dir)
    const key = kvEntryKey(facts.backendKey, snapshot.id)
    const entry = index.entries[key]
    if (!entry) return
    const decision = decideKvRestore(entry, facts.fingerprint(snapshot.systemPrompt), snapshot.messages)
    if (decision.kind === 'none') return
    if (decision.kind === 'invalidate') {
      log.info('kv_cache.invalidated', { conversationId: snapshot.id, reason: decision.reason, backend: facts.kind })
      delete index.entries[key]
      await deleteFiles([entry.filename], facts.dir)
      await storeIndex(index, facts.dir)
      return
    }
    if (facts.kind === 'external') {
      // Somebody else is generating on that server: do not take their
      // slot, and do not delete the entry — busy is transient, the next
      // send tries again. An unanswering /slots reads the same way.
      const slots = await externalSlotState(facts)
      if (!slots || slots.anyProcessing) {
        log.info('kv_cache.restore_skipped_busy', { conversationId: snapshot.id })
        return
      }
    }
    const reply = await slotAction(facts, 'restore', entry.filename)
    if (reply?.ok) {
      slotOwners.set(facts.backendKey, snapshot.id)
      entry.lastUsedAt = Date.now()
      await storeIndex(index, facts.dir)
      log.info('kv_cache.restored', { conversationId: snapshot.id, tokens: entry.tokenCount, backend: facts.kind })
    } else {
      // 400/501 (missing/corrupt/incompatible file, older engine, no
      // --slot-save-path, a KV quantization the fingerprint cannot see)
      // or 401 (the declared key is wrong): cold start, never an error
      // shown to the user, and the entry goes so the next send does not
      // retry it.
      log.info('kv_cache.restore_failed', {
        conversationId: snapshot.id,
        skipped: reply?.skipped ?? null,
        status: reply?.status ?? null,
        backend: facts.kind,
      })
      delete index.entries[key]
      await deleteFiles([entry.filename], facts.dir)
      await storeIndex(index, facts.dir)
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
    const facts = await kvFacts(snapshot.model)
    if (!facts) return
    if (facts.kind === 'external') {
      if (snapshot.hasImages) return
      // The slot is not ours: busy, or holding something that is not this
      // conversation, skips this save silently (lib/kv-cache-persist.ts).
      const slots = await externalSlotState(facts)
      if (!slots || !shouldSaveExternalSlot({
        anyProcessing: slots.anyProcessing,
        slotPromptTokens: slots.slotPromptTokens,
        estimatedTokens: tokens,
      })) {
        log.info('kv_cache.save_skipped_slot', { conversationId: snapshot.id })
        return
      }
    }
    const filename = kvCacheFilenameFor(facts.backendKey, snapshot.id)
    const reply = await slotAction(facts, 'save', filename)
    if (!reply?.ok) {
      log.info('kv_cache.save_failed', {
        conversationId: snapshot.id,
        skipped: reply?.skipped ?? null,
        status: reply?.status ?? null,
        backend: facts.kind,
      })
      return
    }
    slotOwners.set(facts.backendKey, snapshot.id)
    const stat = await backendCall<KvCacheStat>('kv_cache_stat', { dir: facts.dir }).catch(() => null)
    const bytes = stat?.files.find((f) => f.name === filename)?.bytes ?? 0
    const canon = canonicalMessages(snapshot.messages)
    const index = await loadIndex(facts.dir)
    const now = Date.now()
    const key = kvEntryKey(facts.backendKey, snapshot.id)
    index.entries[key] = {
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
    // LRU past the cap; the entry just saved is never evicted. The plan
    // keys on conversationId, so it is handed entry keys as ids.
    const maxBytes = Math.max(0, settings().kvCacheMaxGb) * 1024 ** 3
    const keyed = Object.entries(index.entries).map(([entryKey, entry]) => ({
      ...entry,
      conversationId: entryKey,
    }))
    const evict = planKvLruEviction(keyed, maxBytes, key)
    for (const entry of evict) delete index.entries[entry.conversationId]
    await deleteFiles(evict.map((e) => e.filename), facts.dir)
    await storeIndex(index, facts.dir)
    log.info('kv_cache.saved', { conversationId: snapshot.id, tokens, bytes, evicted: evict.length, backend: facts.kind })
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

/** Deleting a conversation deletes its cache files and index entries in
 *  every known folder — the .bin holds conversation state and is treated
 *  like conversation data. An external file whose index entry is already
 *  gone cannot be named from here (its name carries the origin hash);
 *  clearing the cache in Settings removes it. */
export async function dropKvCacheForConversation(conversationId: string): Promise<void> {
  try {
    saveDebouncers.get(conversationId)?.cancel()
    for (const [backendKey, owner] of slotOwners) {
      if (owner === conversationId) slotOwners.delete(backendKey)
    }
    for (const dir of knownDirs()) {
      const index = await loadIndex(dir)
      const keys = Object.entries(index.entries)
        .filter(([key, entry]) => key === conversationId || entry.conversationId === conversationId)
        .map(([key]) => key)
      if (keys.length > 0) {
        const files = keys.map((key) => index.entries[key].filename)
        for (const key of keys) delete index.entries[key]
        await deleteFiles(files, dir)
        await storeIndex(index, dir)
      } else if (dir === builtinDir()) {
        // No index entry (index lost, older build): still try the file.
        await deleteFiles([kvCacheFilename(conversationId)], dir)
      }
    }
  } catch {
    // Silent by design.
  }
}

export async function kvCacheUsage(): Promise<{ dir: string; totalBytes: number; count: number }> {
  let totalBytes = 0
  let count = 0
  let dir = ''
  for (const known of knownDirs()) {
    const stat = await backendCall<KvCacheStat>('kv_cache_stat', { dir: known }).catch(() => null)
    const index = await loadIndex(known).catch(() => null)
    if (!dir) dir = stat?.dir ?? ''
    totalBytes += stat?.totalBytes ?? 0
    count += index ? Object.keys(index.entries).length : 0
  }
  return { dir, totalBytes, count }
}

export async function clearKvCache(): Promise<void> {
  slotOwners.clear()
  for (const dir of knownDirs()) {
    indexCache.set(dir, { version: 1, entries: {} })
    await backendCall('kv_cache_clear', { dir }).catch(() => {})
  }
}

export function cachedConversationIds(index: KvCacheIndex): Set<string> {
  return new Set(Object.values(index.entries).map((entry) => entry.conversationId))
}

export type { KvCacheEntry }

/** Test seam: the module-level caches (index, slot owners, probes). */
export function resetKvCacheStateForTests(): void {
  detectedExternalDir = ''
  indexCache.clear()
  slotOwners.clear()
  probeCache.clear()
  saveDebouncers.clear()
}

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
