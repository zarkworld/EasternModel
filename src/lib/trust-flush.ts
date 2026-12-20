// Who answers already-queued approvals when global trust flips on (3.5.4).
//
// Two queues can hold a card at that moment: the main approval queue
// (lib/approval-queue.ts) and the Codex confirm queue
// (stores/codexConfirmStore.ts). The click that says 批准并信任 on either
// surface must answer BOTH, or the other surface's card pops up right
// after "stop asking". Neither module may import the other — that is a
// cycle the import gate rejects, dynamic import included — so each
// registers its flush here at load, and the trust click runs them all.
// A queue whose module never loaded is empty by definition, so a missing
// registration can never strand a waiting approval.

type TrustFlusher = () => number

const flushers = new Set<TrustFlusher>()

/** Register a queue's "answer everything queued yes" for global trust. */
export function registerTrustFlusher(fn: TrustFlusher): void {
  flushers.add(fn)
}

/** Run every registered flush except, optionally, the caller's own (it
 *  answers its head itself, as the click). Returns how many answered. */
export function flushAllForGlobalTrust(except?: TrustFlusher): number {
  let answered = 0
  for (const fn of flushers) {
    if (fn === except) continue
    try { answered += fn() } catch { /* one queue never blocks the other */ }
  }
  return answered
}
