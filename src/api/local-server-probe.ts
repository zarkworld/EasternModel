/**
 * Which local server sits behind an OpenAI-compatible base URL, asked from
 * the UI side (3.5.6).
 *
 * The provider has placed its own slot since issue 176
 * (openai-provider.ts `localEffortServer`), but the composer's Think budget
 * field never asked: SamplingControls called thinkBudgetSupport without a
 * localServer, so a self-hosted llama.cpp — which really receives
 * `thinking_budget_tokens` plus the 4096 hard cap on every request — showed
 * the field disabled as "Not supported by this backend". This probe gives
 * the field the same answer the request path already acts on.
 *
 * Order matters, exactly as in the provider: KoboldCpp answers a
 * llama.cpp-style /props too, so its version endpoint is asked first, then
 * LM Studio's model list, then /props places llama.cpp.
 */

import { localFetch } from './backend'
import { serverRoot } from './providers/context-probe'
import {
  isKoboldVersion, isLmStudioV1Models, isLlamaCppProps, type LocalEffortServer,
} from '../lib/local-effort'

export type FetchJson = (url: string) => Promise<unknown>

/** The classification itself, fetch injected so tests need no server. */
export async function classifyLocalServer(baseUrl: string, fetchJson: FetchJson): Promise<LocalEffortServer> {
  const root = serverRoot(baseUrl)
  if (isKoboldVersion(await fetchJson(`${root}/api/extra/version`).catch(() => null))) return 'kobold'
  if (isLmStudioV1Models(await fetchJson(`${root}/api/v1/models`).catch(() => null))) return 'lmstudio'
  if (isLlamaCppProps(await fetchJson(`${root}/props`).catch(() => null))) return 'llamacpp'
  return 'unknown'
}

const CACHE_MS = 5 * 60_000
const cache = new Map<string, { at: number; server: LocalEffortServer }>()

/** Cached probe for UI surfaces; a dead server answers 'unknown' and is
 *  asked again after the cache window, never on every render. */
export async function probeLocalServer(baseUrl: string, apiKey?: string): Promise<LocalEffortServer> {
  const hit = cache.get(baseUrl)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.server
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined
  const server = await classifyLocalServer(baseUrl, async (url) => {
    const r = await localFetch(url, { headers, timeoutMs: 2000 })
    return r.ok ? r.json().catch(() => null) : null
  }).catch(() => 'unknown' as const)
  cache.set(baseUrl, { at: Date.now(), server })
  return server
}
