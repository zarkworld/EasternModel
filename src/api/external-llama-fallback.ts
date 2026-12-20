/**
 * 3.5.5: the LU Engine slot is switched off, but a healthy external
 * llama.cpp serving the SAME model is configured elsewhere (an additional
 * OpenAI-compatible entry, a compat slot, or the backend the engine pushed
 * out of the slot). Routing there beats the dead end the screenshot showed:
 * agent error + auto-compaction summary failure while 127.0.0.1:8080 sat
 * healthy. The route is announced in the standing status row, never silent.
 *
 * Identity is verified, not assumed: llama-server answers with whatever it
 * loaded whatever the request's `model` field says, so a candidate only
 * wins when its /props model_path names the requested model. KoboldCpp
 * answers /props too and is excluded first, same as api/kv-cache.ts.
 */

import { localFetch, isPrivateOrLanHost, hostnameOf } from './backend'
import { useProviderStore, deobfuscate } from '../stores/providerStore'
import { useLuEngineSwitchStore } from '../stores/luEngineSwitchStore'
import { parseExternalLlamaProps } from '../lib/kv-cache-persist'
import { isKoboldVersion } from '../lib/local-effort'
import { builtinModelMatches, bareBuiltinModelName } from '../lib/builtin-model-identity'
import { serverRoot } from './providers/context-probe'
import type { ProviderConfig } from './providers/types'
import { log } from '../lib/logger'

export interface LuFallback {
  config: ProviderConfig
  /** Server-reported loaded context (n_ctx), null when /props omitted it. */
  ctx: number | null
}

/** Enabled local/LAN OpenAI-compatible configs that could be an external
 *  llama.cpp: additional entries, compat slots, and the displaced backend
 *  the engine pushed out (unless the user disabled that one by hand). The
 *  managed slot itself is never a candidate. */
export function fallbackCandidates(): ProviderConfig[] {
  const state = useProviderStore.getState()
  const out: ProviderConfig[] = []
  for (const cfg of state.getEnabledProviders()) {
    if (cfg.managed === true) continue
    if (cfg.id === 'openai' && !cfg.entryId) continue // the slot itself
    if (cfg.id === 'ollama' || cfg.id === 'anthropic' || cfg.id === 'lu-cloud') continue
    if (cfg.isLocal !== true && !isPrivateOrLanHost(hostnameOf(cfg.baseUrl))) continue
    // getEnabledProviders deobfuscates by slot id; an entry carries its own
    // key under its entryId.
    out.push(cfg.entryId ? { ...cfg, apiKey: state.getOpenAIEntryApiKey(cfg.entryId) } : cfg)
  }
  const displaced = state.providers.openai?.displaced
  if (
    displaced && displaced.managed !== true && displaced.disabledByUser !== true &&
    (displaced.isLocal === true || isPrivateOrLanHost(hostnameOf(displaced.baseUrl))) &&
    !out.some((c) => c.baseUrl.replace(/\/+$/, '') === displaced.baseUrl.replace(/\/+$/, ''))
  ) {
    out.push({
      id: 'openai',
      name: displaced.name,
      enabled: true,
      baseUrl: displaced.baseUrl,
      apiKey: displaced.apiKey ? deobfuscate(displaced.apiKey) : '',
      isLocal: displaced.isLocal,
    })
  }
  return out
}

interface ProbeHit { modelPath: string; ctx: number | null }
const probeCache = new Map<string, { hit: ProbeHit | null; at: number }>()

/** Test-only: forget probe answers so unit tests stay isolated. */
export function __resetLuFallbackForTests(): void {
  probeCache.clear()
  announcedKey = ''
}

async function probeCandidate(cfg: ProviderConfig): Promise<ProbeHit | null> {
  const root = serverRoot(cfg.baseUrl)
  const cached = probeCache.get(root)
  const ttl = cached?.hit ? 60_000 : 10_000
  if (cached && Date.now() - cached.at < ttl) return cached.hit
  const headers = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : undefined
  let hit: ProbeHit | null = null
  try {
    const kobold = await localFetch(`${root}/api/extra/version`, { headers, timeoutMs: 2000 })
      .then((r) => (r.ok ? r.json().catch(() => null) : null))
      .catch(() => null)
    if (!isKoboldVersion(kobold)) {
      const body = await localFetch(`${root}/props`, { headers, timeoutMs: 2000 })
        .then((r) => (r.ok ? r.json().catch(() => null) : null))
        .catch(() => null)
      const props = parseExternalLlamaProps(body)
      if (props) hit = { modelPath: props.modelPath, ctx: props.ctx }
    }
  } catch {
    hit = null
  }
  probeCache.set(root, { hit, at: Date.now() })
  return hit
}

let announcedKey = ''

/**
 * The external llama.cpp that may take a send aimed at the switched-off
 * LU Engine, or null when none is configured, healthy and holding the
 * requested model. Announces the reroute once per (backend, model) so the
 * status row says where the message actually went.
 */
export async function findExternalLlamaFallback(model: string): Promise<LuFallback | null> {
  const bare = bareBuiltinModelName(model)
  for (const cfg of fallbackCandidates()) {
    const hit = await probeCandidate(cfg)
    if (!hit) continue
    if (!builtinModelMatches(hit.modelPath, bare)) continue
    const key = `${cfg.baseUrl}|${bare}`
    if (announcedKey !== key) {
      announcedKey = key
      const where = cfg.baseUrl.replace(/\/+$/, '')
      useLuEngineSwitchStore.getState().announce(
        `LU Engine is off, so this went to the external llama.cpp at ${where} instead.`,
        'info',
      )
      log.info('[lu-fallback] rerouted to external llama.cpp', { baseUrl: where, model: bare })
    }
    return { config: cfg, ctx: hit.ctx }
  }
  return null
}
