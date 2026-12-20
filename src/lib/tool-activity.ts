/**
 * Progress heartbeats for the tools that have no wall-clock cap (3.5.6).
 *
 * `delegate_task` and `run_workflow` run nested loops with their own
 * termination, so tool-timeout.ts gives them no practical cap — a hung
 * nested loop then held the parent run forever, with Stop the only way
 * out. The watchdog there needs to tell "still working" from "wedged"
 * without inventing a deadline a slow local model would trip: a 26K-token
 * prompt on an 8 GB card legitimately produces no tool progress for
 * minutes. So the nested loops beat here — every sub-agent iteration and
 * tool completion, every workflow step — and only a long silence with no
 * beat at all counts as no progress.
 *
 * Beats are per tool kind, not per call: a sibling's activity can mask a
 * wedged call (a missed hang, recovered by Stop as before), but it can
 * never kill a call that is merely slow, which is the failure that would
 * lose real work.
 */

const lastBeat = new Map<string, number>()

export function beatToolActivity(kind: string, now: number = Date.now()): void {
  lastBeat.set(kind, now)
}

/** When this kind last showed progress; undefined = never since app start. */
export function lastToolActivity(kind: string): number | undefined {
  return lastBeat.get(kind)
}

/** Test seam. */
export function resetToolActivity(): void {
  lastBeat.clear()
}
