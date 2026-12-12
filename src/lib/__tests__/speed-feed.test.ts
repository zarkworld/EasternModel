/**
 * speedFeed: the wiring Agent/Code mode was missing (2026-12-13) — a long
 * agent run generated for minutes and the status strip showed no tok/s
 * because nothing fed generationStore.speeds on those surfaces.
 * Run: npx vitest run src/lib/__tests__/speed-feed.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { speedFeed } from '../speed-feed'
import { useGenerationStore } from '../../stores/generationStore'

const CONV = 'speed-feed-test-conv'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  useGenerationStore.setState({ speeds: {} })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('speedFeed', () => {
  it('clears the previous turn speed at start', () => {
    useGenerationStore.getState().setSpeed(CONV, { tokPerSec: 9.9, estimated: false })
    speedFeed(CONV)
    expect(useGenerationStore.getState().speeds[CONV]).toBeUndefined()
  })

  it('publishes a live estimate from cumulative agent callbacks', () => {
    const speed = speedFeed(CONV)
    // Agent live painters receive cumulative text, not deltas.
    let full = ''
    for (let i = 0; i < 5; i++) {
      full += 'word '.repeat(8)
      speed.feedCumulative('content', full)
      vi.advanceTimersByTime(1000)
    }
    const live = useGenerationStore.getState().speeds[CONV]
    expect(live?.estimated).toBe(true)
    expect(live!.tokPerSec).toBeGreaterThan(0)
  })

  it('does not double-count cumulative text fed twice', () => {
    const speed = speedFeed(CONV)
    const full = 'word '.repeat(40)
    speed.feedCumulative('content', full)
    vi.advanceTimersByTime(1000)
    speed.feedCumulative('content', full)
    vi.advanceTimersByTime(1000)
    speed.finish({})
    const final = useGenerationStore.getState().speeds[CONV]
    // ~40 tokens over ~2 s, not ~80.
    expect(final!.tokPerSec).toBeLessThan(30)
  })

  it('settles on the exact server value at finish', () => {
    const speed = speedFeed(CONV)
    speed.feedCumulative('thinking', 'word '.repeat(40))
    speed.finish({
      evalCount: 64,
      evalDurationMs: 11930.918,
      promptEvalCount: 85,
      promptEvalDurationMs: 9663.837,
    })
    const settled = useGenerationStore.getState().speeds[CONV]
    expect(settled?.estimated).toBe(false)
    expect(settled?.tokPerSec).toBeCloseTo(5.36, 1)
    expect(settled?.promptTokPerSec).toBeCloseTo(8.8, 1)
  })

  it('falls back to the final estimate without server timings', () => {
    const speed = speedFeed(CONV)
    speed.feed('word '.repeat(40))
    vi.advanceTimersByTime(4000)
    speed.finish({ evalCount: 40 })
    const settled = useGenerationStore.getState().speeds[CONV]
    expect(settled?.estimated).toBe(true)
    expect(settled!.tokPerSec).toBeGreaterThan(0)
  })
})
