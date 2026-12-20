/**
 * One-click engine presets + the benchmark config fingerprint (item 10).
 *
 * The built-in engine plans VRAM automatically (expert layers of a MoE model
 * offload to CPU/RAM on their own), but nothing offered the known-good shape
 * for a big MoE on a small card in one click, and the defaults (ctx 8192,
 * f16 KV) are the wrong starting point for it: the context is the first wall
 * an agent run hits, and f16 KV at 64K costs roughly twice the memory q8_0
 * does for near-identical output. The preset below is the measured shape
 * from an 8 GB card + 32 GB RAM box running a 35B-A3B-class MoE.
 *
 * Pure functions only; BuiltinEngineSettings renders the buttons and
 * useBenchmark stamps the fingerprint.
 */

import type { BuiltinEngineTuning } from '../types/settings'

/** 大 MoE + 小显存：64K ctx (a choice, so ctxChosen), flash attention on
 *  (quantized V cache requires it), q8_0 KV both sides, all layers offered
 *  to the GPU — the engine's own planner offloads the expert layers that do
 *  not fit to CPU/RAM. */
export const LARGE_MOE_SMALL_VRAM_PRESET: Partial<BuiltinEngineTuning> = {
  ctx: 65536,
  ctxChosen: true,
  flashAttn: 'on',
  cacheTypeK: 'q8_0',
  cacheTypeV: 'q8_0',
  gpuLayers: -1,
}

export function applyLargeMoePreset(tuning: BuiltinEngineTuning): BuiltinEngineTuning {
  return { ...tuning, ...LARGE_MOE_SMALL_VRAM_PRESET }
}

/**
 * The same shape as external llama-server arguments, for a standalone
 * service the app does not manage. `--n-cpu-moe 44` is the expert-offload
 * count measured on the 8 GB / 32 GB box (36/30 OOM there, 44 is canonical);
 * the built-in engine derives its own equivalent, so the preset above does
 * not carry the number. `--cache-ram 2048` caps llama-server's 8 GiB prompt
 * cache in RAM, which on that box is what filled the rest of the 32 GB.
 */
export const LARGE_MOE_LLAMA_SERVER_ARGS =
  '-c 65536 -ngl 99 --n-cpu-moe 44 -fa on -ctk q8_0 -ctv q8_0 --cache-reuse 256 --cache-ram 2048'

/** Short fingerprint of the tuning a benchmark run actually used. */
export function engineConfigSummary(tuning: BuiltinEngineTuning): string {
  return `ctx ${tuning.ctx} · KV ${tuning.cacheTypeK}/${tuning.cacheTypeV} · FA ${tuning.flashAttn} · ngl ${tuning.gpuLayers}`
}

export interface BenchmarkEngineConfigInput {
  /** Stored model name, provider-prefixed (`openai::…`, `ollama::…`, bare). */
  modelName: string
  /** The openai slot is the app-managed LU Engine (ProviderConfig.managed). */
  managedBuiltin: boolean
  /** Display name of the serving endpoint, when the caller knows it. */
  endpointName?: string | null
  tuning: BuiltinEngineTuning
}

/**
 * What a benchmark result records as its engine configuration. A run on the
 * built-in engine carries the tuning summary — the same model at ctx 8192
 * f16 and at ctx 65536 q8_0 is two different measurements and the board
 * groups them apart. Any other backend records its endpoint name instead:
 * its tuning lives outside the app, but which door the tokens came through
 * is still part of the result.
 */
export function benchmarkEngineConfig(input: BenchmarkEngineConfigInput): string {
  const { modelName, managedBuiltin, endpointName, tuning } = input
  const sep = modelName.indexOf('::')
  const prefix = sep > 0 ? modelName.slice(0, sep) : 'ollama'
  if (prefix === 'openai' && managedBuiltin) {
    return `LU Engine · ${engineConfigSummary(tuning)}`
  }
  const endpoint = (endpointName ?? '').trim() || prefix
  return `endpoint:${endpoint}`
}
