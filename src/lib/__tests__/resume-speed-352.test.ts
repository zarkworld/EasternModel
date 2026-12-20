/**
 * 3.5.2 "continuing a task is slow": the pure decisions behind the five
 * changes — per-model Small-Model Mode, the slow-local compact cap, the
 * full-history send mode, the external llama.cpp KV namespace/guards, and
 * the uncached prompt rate those read.
 */
import { describe, it, expect } from 'vitest'
import { effectiveSmallModelMode, smallModelModePinned } from '../agent-profile'
import { resolveCompactThreshold, slowLocalCompactCap } from '../compact-trigger'
import {
  autoCompactAllowedInMode,
  resumeContextModeOf,
  storedCompactionsForSend,
} from '../resume-context'
import {
  externalFingerprintOf,
  kvBackendKey,
  kvCacheFilename,
  kvCacheFilenameFor,
  kvEntryKey,
  parseExternalLlamaProps,
  parseKvCacheIndex,
  shouldSaveExternalSlot,
  type KvExternalFingerprintParts,
} from '../kv-cache-persist'
import { addCallUsage, lastPromptTokPerSec } from '../request-usage'
import type { Message } from '../../types/chat'

describe('effectiveSmallModelMode: derived per model, read-only', () => {
  it('a known local model of 8B and under runs lean even with the switch off', () => {
    expect(effectiveSmallModelMode({ manual: false, local: true, modelName: 'qwen3:8b' })).toBe(true)
    expect(effectiveSmallModelMode({ manual: false, local: true, modelName: 'llama3.2:3b' })).toBe(true)
    expect(effectiveSmallModelMode({ manual: false, local: true, modelName: 'mystery', parameterSize: '8.0B' })).toBe(true)
  })

  it('a known local model over 8B does not, even with the switch left on', () => {
    // The 35B-A3B case: total parameters decide, not the active experts.
    expect(effectiveSmallModelMode({ manual: true, local: true, modelName: 'openai::Qwen4-35B-A3B-Uncensored' })).toBe(false)
    expect(effectiveSmallModelMode({ manual: true, local: true, modelName: 'qwen3:9b' })).toBe(false)
  })

  it('cloud and unknown-size local models follow the manual switch', () => {
    expect(effectiveSmallModelMode({ manual: true, local: false, modelName: 'gpt-5' })).toBe(true)
    expect(effectiveSmallModelMode({ manual: false, local: false, modelName: 'gpt-5' })).toBe(false)
    expect(effectiveSmallModelMode({ manual: true, local: true, modelName: 'mystery-model' })).toBe(true)
    expect(effectiveSmallModelMode({ manual: false, local: true, modelName: 'mystery-model' })).toBe(false)
  })

  it('pinned is the derived value only when size decides (the toggles disable then)', () => {
    expect(smallModelModePinned({ local: true, modelName: 'qwen3:4b' })).toBe(true)
    expect(smallModelModePinned({ local: true, modelName: 'qwen3:32b' })).toBe(false)
    expect(smallModelModePinned({ local: false, modelName: 'qwen3:4b' })).toBeNull()
    expect(smallModelModePinned({ local: true, modelName: 'mystery' })).toBeNull()
  })
})

describe('slow-local compact cap', () => {
  const adaptive = { autoCompact: true, autoCompactThreshold: 0 }

  it('caps the adaptive threshold at 0.75 under 50 tok/s and 0.70 under 25', () => {
    expect(resolveCompactThreshold(adaptive, 65536, 65536, { local: true, promptTokPerSec: 40 })).toBe(0.75)
    expect(resolveCompactThreshold(adaptive, 65536, 65536, { local: true, promptTokPerSec: 12 })).toBe(0.7)
    expect(resolveCompactThreshold(adaptive, 131072, 131072, { local: true, promptTokPerSec: 49 })).toBe(0.75)
  })

  it('a fast local model and an unmeasured one keep the window-fitted threshold', () => {
    expect(resolveCompactThreshold(adaptive, 65536, 65536, { local: true, promptTokPerSec: 400 })).toBe(0.85)
    expect(resolveCompactThreshold(adaptive, 65536, 65536, { local: true })).toBe(0.85)
    expect(resolveCompactThreshold(adaptive, 65536, 65536)).toBe(0.85)
  })

  it('cloud never moves, however slow the reported rate', () => {
    expect(resolveCompactThreshold(adaptive, 65536, 65536, { local: false, promptTokPerSec: 5 })).toBe(0.85)
    expect(slowLocalCompactCap({ local: false, promptTokPerSec: 5 })).toBeNull()
  })

  it('a fixed user threshold is not capped by speed (only the window ceiling applies)', () => {
    expect(resolveCompactThreshold(
      { autoCompact: true, autoCompactThreshold: 0.9 }, 65536, 65536,
      { local: true, promptTokPerSec: 5 },
    )).toBe(0.9)
  })

  it('the cap never raises a small window threshold', () => {
    // 16K adaptive is 0.74; the 0.75 cap must not lift it.
    expect(resolveCompactThreshold(adaptive, 16384, 16384, { local: true, promptTokPerSec: 40 })).toBe(0.74)
  })
})

describe('resume context mode', () => {
  const records = [{ summary: 's', upToMessageId: 'm1' }]

  it('absent or unknown reads as auto; summaries apply', () => {
    expect(resumeContextModeOf({})).toBe('auto')
    expect(resumeContextModeOf({ resumeContextMode: 'bogus' })).toBe('auto')
    expect(storedCompactionsForSend({}, records)).toBe(records)
    expect(autoCompactAllowedInMode({})).toBe(true)
  })

  it('full applies no summary and pauses auto-compact; records stay stored', () => {
    expect(resumeContextModeOf({ resumeContextMode: 'full' })).toBe('full')
    expect(storedCompactionsForSend({ resumeContextMode: 'full' }, records)).toBeUndefined()
    expect(autoCompactAllowedInMode({ resumeContextMode: 'full' })).toBe(false)
    expect(records).toHaveLength(1)
  })
})

describe('external llama.cpp KV: fingerprint, namespace, props, guard', () => {
  const parts: KvExternalFingerprintParts = {
    origin: 'http://127.0.0.1:8080',
    modelPath: 'E:\\LocModel\\Qwen4-35B-A3B.gguf',
    buildInfo: 'b13019-abcdef',
    ctx: 65536,
    totalSlots: 1,
    vision: true,
    systemPrompt: 'you are helpful',
  }

  it('every fingerprint field moves the fingerprint', () => {
    const base = externalFingerprintOf(parts)
    const variants: Array<Partial<KvExternalFingerprintParts>> = [
      { origin: 'http://127.0.0.1:8081' },
      { modelPath: 'other.gguf' },
      { buildInfo: 'b13520-123456' },
      { ctx: 32768 },
      { ctx: null },
      { totalSlots: 4 },
      { vision: false },
      { systemPrompt: 'another persona' },
    ]
    for (const v of variants) {
      expect(externalFingerprintOf({ ...parts, ...v })).not.toBe(base)
    }
    expect(externalFingerprintOf(parts)).toBe(base)
  })

  it('namespaces keep builtin and external entries apart; builtin names are unchanged', () => {
    const ext = kvBackendKey('external', 'http://127.0.0.1:8080')
    expect(kvBackendKey('builtin')).toBe('builtin')
    expect(kvEntryKey('builtin', 'c1')).toBe('c1')
    expect(kvEntryKey(ext, 'c1')).toBe(`${ext}:c1`)
    expect(kvCacheFilenameFor('builtin', 'c1')).toBe(kvCacheFilename('c1'))
    expect(kvCacheFilenameFor(ext, 'c1')).toMatch(/^kv-ext-[0-9a-f]{12}-c1\.bin$/)
    // Another external server is another namespace.
    expect(kvBackendKey('external', 'http://127.0.0.1:8081')).not.toBe(ext)
  })

  it('parseKvCacheIndex keeps the entry conversationId over the namespaced key', () => {
    const index = parseKvCacheIndex(JSON.stringify({
      version: 1,
      entries: {
        'ext-abc:c1': {
          conversationId: 'c1', filename: 'kv-ext-abc-c1.bin', fingerprint: 'f',
          prefixHash: 'p', messageCount: 3,
        },
        c2: { filename: 'kv-c2.bin', fingerprint: 'f', prefixHash: 'p', messageCount: 3 },
      },
    }))
    expect(index.entries['ext-abc:c1'].conversationId).toBe('c1')
    expect(index.entries.c2.conversationId).toBe('c2')
  })

  it('parses llama.cpp /props and refuses shapes that are not it', () => {
    const props = parseExternalLlamaProps({
      chat_template: '{{ messages }}',
      model_path: '/models/qwen.gguf',
      build_info: 'b13019-x',
      total_slots: 1,
      modalities: { vision: true, audio: false },
      default_generation_settings: { n_ctx: 65536 },
    })
    expect(props).toEqual({
      modelPath: '/models/qwen.gguf', buildInfo: 'b13019-x',
      ctx: 65536, totalSlots: 1, vision: true,
    })
    // No template (LM Studio shape), no model path, junk.
    expect(parseExternalLlamaProps({ model_path: '/m.gguf' })).toBeNull()
    expect(parseExternalLlamaProps({ chat_template: 'x' })).toBeNull()
    expect(parseExternalLlamaProps(null)).toBeNull()
    expect(parseExternalLlamaProps('llama')).toBeNull()
  })

  it('the save guard refuses a busy slot or a foreign conversation', () => {
    expect(shouldSaveExternalSlot({ anyProcessing: true, slotPromptTokens: 20000, estimatedTokens: 20000 })).toBe(false)
    expect(shouldSaveExternalSlot({ anyProcessing: false, slotPromptTokens: 20000, estimatedTokens: 20000 })).toBe(true)
    // Slot holds far less than this conversation: somebody else's state.
    expect(shouldSaveExternalSlot({ anyProcessing: false, slotPromptTokens: 500, estimatedTokens: 20000 })).toBe(false)
    // Far more than the estimate plus the system/tools allowance.
    expect(shouldSaveExternalSlot({ anyProcessing: false, slotPromptTokens: 90000, estimatedTokens: 20000 })).toBe(false)
    // System prompt + tool catalogue ride on top of the estimate.
    expect(shouldSaveExternalSlot({ anyProcessing: false, slotPromptTokens: 27000, estimatedTokens: 20000 })).toBe(true)
    // Old server without the field: the old behaviour.
    expect(shouldSaveExternalSlot({ anyProcessing: false, slotPromptTokens: null, estimatedTokens: 20000 })).toBe(true)
  })
})

describe('prompt rate counts uncached tokens only', () => {
  it('a big cache hit does not inflate the timed prompt tokens', () => {
    const usage = addCallUsage(undefined, {
      promptEvalCount: 22000,
      cachedPromptCount: 21176,
      promptEvalDurationMs: 20000,
      evalCount: 100,
      evalDurationMs: 10000,
    })
    // 824 uncached tokens over 20 s, not 22000 over 20 s.
    expect(usage?.promptTokensTimed).toBe(824)
    const messages = [{ requestUsage: usage }] as unknown as Message[]
    expect(lastPromptTokPerSec(messages)).toBeCloseTo(41.2, 1)
  })

  it('without a reported cache count the whole input stands', () => {
    const usage = addCallUsage(undefined, {
      promptEvalCount: 1000, promptEvalDurationMs: 10000, evalCount: 10, evalDurationMs: 1000,
    })
    expect(usage?.promptTokensTimed).toBe(1000)
  })

  it('lastPromptTokPerSec reads the newest reported answer', () => {
    const messages = [
      { requestUsage: { inputTokens: 1, outputTokens: 1, calls: 1, promptMs: 1000, promptTokensTimed: 500 } },
      { requestUsage: { inputTokens: 1, outputTokens: 1, calls: 1 } },
      { requestUsage: { inputTokens: 1, outputTokens: 1, calls: 1, promptMs: 2000, promptTokensTimed: 100 } },
    ] as unknown as Message[]
    expect(lastPromptTokPerSec(messages)).toBe(50)
    expect(lastPromptTokPerSec([])).toBeUndefined()
  })
})
