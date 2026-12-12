import { LiveSpeedTracker, speedFromCounts } from './generation-speed'
import { useGenerationStore } from '../stores/generationStore'

/**
 * Live generation speed for the status strip (components/chat/
 * GenerationSpeed.tsx): a throttled client-side estimate while deltas
 * stream, replaced on the done chunk by the exact server-reported value
 * (llama.cpp timings / Ollama durations) or, where the backend reports
 * none, by the final estimate. Clears the previous turn's number at start.
 *
 * Shared by every surface that streams a model turn — plain chat, group
 * chat, Agent mode and Code mode. Agent/Code were missing this wiring
 * (2026-12-13): their runs generated for minutes with no readout because
 * nothing ever fed generationStore.speeds.
 *
 * One feed per model call: an agent run makes many calls, and each new
 * feed clears the last call's number and starts its own estimate, so the
 * strip always shows the call that is generating right now.
 */
export function speedFeed(convId: string) {
  const tracker = new LiveSpeedTracker()
  const cumulativeSeen = new Map<string, number>()
  let lastPush = 0
  useGenerationStore.getState().setSpeed(convId, undefined)
  const feed = (text: string | undefined) => {
    if (!text) return
    tracker.feed(text)
    const now = Date.now()
    if (now - lastPush < 250) return
    const rate = tracker.rate(now)
    if (rate) {
      lastPush = now
      useGenerationStore.getState().setSpeed(convId, rate)
    }
  }
  return {
    feed,
    /**
     * For callbacks that receive the CUMULATIVE text (the agent/code live
     * painters): feed only the growth since the last call on this channel.
     * A retry that restarts the text from scratch resets the channel
     * instead of feeding a negative or duplicated delta.
     */
    feedCumulative(channel: string, full: string | undefined) {
      if (!full) return
      const seen = cumulativeSeen.get(channel) ?? 0
      if (full.length < seen) {
        cumulativeSeen.set(channel, full.length)
        return
      }
      cumulativeSeen.set(channel, full.length)
      if (full.length > seen) feed(full.slice(seen))
    },
    finish(counts: {
      evalCount?: number
      evalDurationMs?: number
      promptEvalCount?: number
      promptEvalDurationMs?: number
    }) {
      const exact = speedFromCounts(
        counts.evalCount, counts.evalDurationMs,
        counts.promptEvalCount, counts.promptEvalDurationMs,
      )
      const speed = exact ?? tracker.finalEstimate()
      if (speed) useGenerationStore.getState().setSpeed(convId, speed)
    },
  }
}
