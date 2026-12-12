/**
 * Generation speed: exact from server timings, estimated while streaming.
 * Run: npx vitest run src/lib/__tests__/generation-speed.test.ts
 */
import { describe, expect, it } from 'vitest'
import { LiveSpeedTracker, formatTokPerSec, speedFromCounts } from '../generation-speed'
import { addCallUsage, requestUsageLine } from '../request-usage'

describe('speedFromCounts', () => {
  it('computes exact tok/s from llama.cpp-style counts', () => {
    // Measured on the owner's RX 580: 64 tokens in 11930.918 ms.
    const speed = speedFromCounts(64, 11930.918, 85, 9663.837)
    expect(speed?.estimated).toBe(false)
    expect(speed?.tokPerSec).toBeCloseTo(5.36, 1)
    expect(speed?.promptTokPerSec).toBeCloseTo(8.8, 1)
    expect(speed?.generationMs).toBe(11930.918)
  })

  it('returns undefined when counts or duration are missing', () => {
    expect(speedFromCounts(undefined, 1000)).toBeUndefined()
    expect(speedFromCounts(10, undefined)).toBeUndefined()
    expect(speedFromCounts(0, 1000)).toBeUndefined()
    expect(speedFromCounts(10, 0)).toBeUndefined()
  })

  it('omits prompt speed without prompt timings', () => {
    expect(speedFromCounts(10, 1000)?.promptTokPerSec).toBeUndefined()
  })
})

describe('formatTokPerSec', () => {
  it('keeps one decimal under 100, whole numbers above', () => {
    expect(formatTokPerSec(5.28)).toBe('5.3')
    expect(formatTokPerSec(99.96)).toBe('100.0')
    expect(formatTokPerSec(123.4)).toBe('123')
    expect(formatTokPerSec(0)).toBe('0')
  })
})

describe('LiveSpeedTracker', () => {
  it('estimates from streamed text and marks it estimated', () => {
    const tracker = new LiveSpeedTracker()
    // ~40 estimated tokens over 4 seconds of steady streaming.
    for (let i = 0; i <= 4; i++) tracker.feed('word '.repeat(8), i * 1000)
    const rate = tracker.rate(4000)
    expect(rate?.estimated).toBe(true)
    expect(rate!.tokPerSec).toBeGreaterThan(0)
    const final = tracker.finalEstimate(4000)
    expect(final?.estimated).toBe(true)
    expect(final?.generationMs).toBe(4000)
  })

  it('says nothing before enough tokens or time', () => {
    const tracker = new LiveSpeedTracker()
    tracker.feed('hi', 0)
    expect(tracker.rate(100)).toBeUndefined()
    expect(tracker.finalEstimate(100)).toBeUndefined()
    expect(new LiveSpeedTracker().rate()).toBeUndefined()
  })
})

describe('request usage speed line', () => {
  it('sums durations over calls and shows weighted tok/s', () => {
    let sum = addCallUsage(undefined, {
      promptEvalCount: 85, evalCount: 64, evalDurationMs: 12000, promptEvalDurationMs: 10000,
    })
    sum = addCallUsage(sum, { promptEvalCount: 100, evalCount: 36, evalDurationMs: 8000 })
    expect(sum?.generationMs).toBe(20000)
    const line = requestUsageLine(sum)
    expect(line?.text).toContain('5.0 tok/s')
    expect(line?.title).toContain('prompt 处理 8.5 tok/s')
  })

  it('shows no speed without reported durations', () => {
    const sum = addCallUsage(undefined, { promptEvalCount: 10, evalCount: 5 })
    expect(requestUsageLine(sum)?.text).not.toContain('tok/s')
  })
})
