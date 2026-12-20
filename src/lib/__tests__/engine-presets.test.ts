import { describe, it, expect } from 'vitest'
import {
  applyLargeMoePreset,
  benchmarkEngineConfig,
  engineConfigSummary,
  LARGE_MOE_LLAMA_SERVER_ARGS,
} from '../engine-presets'
import { DEFAULT_SETTINGS } from '../constants'

const tuning = DEFAULT_SETTINGS.builtinEngine

describe('large-MoE small-VRAM preset', () => {
  it('writes ctx 65536 as a choice, FA on, q8_0 KV, all layers to GPU', () => {
    const next = applyLargeMoePreset(tuning)
    expect(next.ctx).toBe(65536)
    expect(next.ctxChosen).toBe(true)
    expect(next.flashAttn).toBe('on')
    expect(next.cacheTypeK).toBe('q8_0')
    expect(next.cacheTypeV).toBe('q8_0')
    expect(next.gpuLayers).toBe(-1)
  })

  it('keeps the fields the preset does not name', () => {
    const next = applyLargeMoePreset({ ...tuning, threads: 6, mlock: true })
    expect(next.threads).toBe(6)
    expect(next.mlock).toBe(true)
  })

  it('the external llama-server equivalent carries the measured offload count', () => {
    expect(LARGE_MOE_LLAMA_SERVER_ARGS).toContain('-c 65536')
    expect(LARGE_MOE_LLAMA_SERVER_ARGS).toContain('--n-cpu-moe 44')
    expect(LARGE_MOE_LLAMA_SERVER_ARGS).toContain('-ctk q8_0')
    expect(LARGE_MOE_LLAMA_SERVER_ARGS).toContain('-ctv q8_0')
    expect(LARGE_MOE_LLAMA_SERVER_ARGS).toContain('--cache-ram 2048')
  })
})

describe('benchmark engine-config fingerprint', () => {
  it('summarises ctx, KV, flash attention and gpu layers', () => {
    expect(engineConfigSummary(applyLargeMoePreset(tuning)))
      .toBe('ctx 65536 · KV q8_0/q8_0 · FA on · ngl -1')
  })

  it('a managed LU Engine run carries the tuning', () => {
    expect(benchmarkEngineConfig({
      modelName: 'openai::Qwen3.6-35B-A3B-Q4_K_M',
      managedBuiltin: true,
      tuning: applyLargeMoePreset(tuning),
    })).toBe('LU Engine · ctx 65536 · KV q8_0/q8_0 · FA on · ngl -1')
  })

  it('an external endpoint records its name, not the builtin tuning', () => {
    expect(benchmarkEngineConfig({
      modelName: 'openai::qwen3.6-35b-a3b',
      managedBuiltin: false,
      endpointName: 'llama-server 8080',
      tuning,
    })).toBe('endpoint:llama-server 8080')
    expect(benchmarkEngineConfig({
      modelName: 'openai:lmstudio-1::qwen3.6',
      managedBuiltin: true,
      endpointName: 'LM Studio',
      tuning,
    })).toBe('endpoint:LM Studio')
  })

  it('ollama and bare names record the ollama endpoint', () => {
    expect(benchmarkEngineConfig({ modelName: 'ollama::qwen3.6', managedBuiltin: false, tuning }))
      .toBe('endpoint:ollama')
    expect(benchmarkEngineConfig({ modelName: 'qwen3.6', managedBuiltin: false, tuning }))
      .toBe('endpoint:ollama')
  })
})
