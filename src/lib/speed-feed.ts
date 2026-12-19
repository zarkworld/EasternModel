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
 *
 * Until the first delta lands the call is in prompt processing, which on a
 * slow local model with an uncached long prompt runs for minutes with no
 * number to show (27,847 tokens ≈ 21 min, 2026-12-19). The feed marks that
 * phase in the store so the strip can say so instead of sitting empty;
 * the first real delta (or finish) clears the mark. It is a phase label,
 * never a speed value.
 */
export function speedFeed(convId: string) {
  const tracker = new LiveSpeedTracker()
  const cumulativeSeen = new Map<string, number>()
  let lastPush = 0
  let promptDone = false
  useGenerationStore.getState().setSpeed(convId, undefined)
  useGenerationStore.getState().setPromptProcessing(convId, Date.now())
  const feed = (text: string | undefined) => {
    if (!text) return
    if (!promptDone) {
      promptDone = true
      useGenerationStore.getState().setPromptProcessing(convId, undefined)
    }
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
      if (!promptDone) {
        promptDone = true
        useGenerationStore.getState().setPromptProcessing(convId, undefined)
      }
      const exact = speedFromCounts(
        counts.evalCount, counts.evalDurationMs,
        counts.promptEvalCount, counts.promptEvalDurationMs,
      )
      const speed = exact ?? tracker.finalEstimate()
      if (speed) useGenerationStore.getState().setSpeed(convId, speed)
    },
  }
}
