// Pending tool approvals, per conversation, at MODULE scope (G29b).
//
// Same lesson as agentLoopTimer in useAgentChat (audit A3): the chat view
// unmounts on a view switch, so anything the run needs after that point cannot
// live in a hook ref. The approval queue did, so a run that asked for approval
// after the switch pushed into the queue of the DEAD instance and told a
// component that no longer exists to show it. The remounted hook started with
// an empty queue, the user saw nothing to approve, and the run waited forever.
// G29 gave that user a Stop button back; this gives them the actual choice.
//
// Keyed by conversation because the queue outlives the view: a run continuing
// in one chat must never surface its approval in another chat the user has
// since opened.
//
// The FIFO itself is the older fix that must survive (Phase 5): parallel tool
// execution means several tools can ask in the same batch, and a single slot
// would be overwritten by the second asker, deadlocking the first.

import type { AgentToolCall } from '../types/agent-mode'
import { noteHumanApproval } from './agent-core/agent-approval'
import {
  isGloballyTrusted,
  TRUSTED_AUTO_APPROVE_LINE,
  useApprovalTrustStore,
} from '../stores/approvalTrustStore'

export interface ApprovalEntry {
  toolCall: AgentToolCall
  resolve: (approved: boolean) => void
  /** The run that asked, as its abort signal. A run's end drains only its own
   *  entries: a background sub-agent shares the conversation's queue but
   *  outlives the turn that started it. */
  owner?: AbortSignal
  /** How long this question may wait before it answers itself "no"
   *  (lib/approval-timeout.ts). Absent or 0 waits as long as it takes. The
   *  caller reads the setting, so the queue stays free of the store. */
  timeoutMs?: number
  /** Epoch ms the wait runs out, set by enqueueApproval when timeoutMs is
   *  armed. The card counts down to it. */
  deadlineAt?: number
  /** True when the clock, not a person, gave the "no". The caller reads it
   *  in its resolve to word the refusal as a timeout. */
  timedOut?: boolean
  /** True when global trust (3.5.4) answered this entry without a
   *  card. The caller reads it to word the tool row 已全局信任，自动批准. */
  autoApproved?: boolean
  /** A question trust must not answer (a blocked tool reaching the gate):
   *  it queues and asks a person exactly as before. */
  neverAutoApprove?: boolean
}

const queues = new Map<string, ApprovalEntry[]>()
const listeners = new Set<() => void>()
/** The armed timeout of an entry, kept off the entry itself so nothing
 *  serialises a timer handle into a transcript. */
const timers = new Map<ApprovalEntry, ReturnType<typeof setTimeout>>()
/** Entries whose promise already settled, so a late clock stays silent. */
const answeredEntries = new WeakSet<ApprovalEntry>()

function clearTimer(entry: ApprovalEntry) {
  const t = timers.get(entry)
  if (t !== undefined) {
    clearTimeout(t)
    timers.delete(entry)
  }
}

function notify() {
  for (const fn of listeners) fn()
}

/** Subscribe to every queue change; returns the unsubscribe function. */
export function subscribeApprovals(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** The approval a conversation is currently waiting on, if any. */
export function headApproval(convId: string | null | undefined): AgentToolCall | null {
  if (!convId) return null
  return queues.get(convId)?.[0]?.toolCall ?? null
}

/** Who answered an approval: a click at the desktop or the paired phone
 *  (shared chats, lib/remote-chats-bridge). */
export type ApprovalAnswerer = 'desktop' | 'phone'
type AnswerListener = (convId: string, toolCallId: string, approved: boolean, by: ApprovalAnswerer) => void
const answerListeners = new Set<AnswerListener>()
let answering: ApprovalAnswerer = 'desktop'

/** Hear every answer, whoever gave it; returns the unsubscribe function. */
export function subscribeApprovalAnswers(fn: AnswerListener): () => void {
  answerListeners.add(fn)
  return () => { answerListeners.delete(fn) }
}

/** The approvals a conversation waits on, oldest first. */
export function listApprovals(convId: string | null | undefined): AgentToolCall[] {
  if (!convId) return []
  return (queues.get(convId) ?? []).map((e) => e.toolCall)
}

/** When the wait for one queued approval runs out, or null when it has no
 *  deadline or is no longer waiting. The card counts down to this. */
export function approvalDeadlineFor(convId: string | null | undefined, toolCallId: string): number | null {
  if (!convId) return null
  return queues.get(convId)?.find((e) => e.toolCall.id === toolCallId)?.deadlineAt ?? null
}

/** The phone answers one approval by its tool call id, wherever it is in the
 *  queue. False when it is no longer waiting (the desktop was first). */
export function answerApproval(convId: string, toolCallId: string, approved: boolean, by: ApprovalAnswerer = 'phone'): boolean {
  const q = queues.get(convId)
  const entry = q?.find((e) => e.toolCall.id === toolCallId)
  if (!q || !entry) return false
  q.splice(q.indexOf(entry), 1)
  if (!q.length) queues.delete(convId)
  clearTimer(entry)
  notify()
  const before = answering
  answering = by
  try { entry.resolve(approved) } finally { answering = before }
  return true
}

/** The audit row of an approval trust answered (3.5.4): the tool's own row
 *  is recorded by the executor either way, this one says WHY no card showed. */
function auditAutoApprove(convId: string, entry: ApprovalEntry): void {
  void import('../stores/toolAuditStore').then(({ useToolAuditStore }) => {
    const store = useToolAuditStore.getState()
    const aid = store.record({
      convId,
      toolCallId: `approval-trust:${entry.toolCall.id}`,
      toolName: 'approval_trust',
      args: { tool: entry.toolCall.toolName },
      parentToolCallId: entry.toolCall.id,
      status: 'running',
    })
    store.complete(aid, {
      status: 'completed',
      completedAt: Date.now(),
      resultPreview: TRUSTED_AUTO_APPROVE_LINE,
    })
  }).catch(() => { /* the log is a convenience; the decision stands */ })
}

export function enqueueApproval(convId: string, entry: ApprovalEntry): void {
  // Every answer is heard once, a click or the phone's.
  const original = entry.resolve
  let answered = false
  entry.resolve = (approved: boolean) => {
    if (answered) return
    answered = true
    answeredEntries.add(entry)
    clearTimer(entry)
    // 314: a person said yes to this call; LU's approval guard in Rust may
    // take that as the answer to its own ask (lib/agent-core/agent-approval).
    if (approved) noteHumanApproval(entry.toolCall.id)
    original(approved)
    for (const fn of answerListeners) {
      try { fn(convId, entry.toolCall.id, approved, answering) } catch { /* a listener never stops the run */ }
    }
  }
  // 3.5.4: approvals were trusted globally on an earlier card (批准并信任),
  // so the question answers itself yes and no card shows — in any
  // conversation, new ones included. It still goes through the wrapped
  // resolve above — the human-yes note for the Rust guard and the answer
  // listeners (the paired phone) hear exactly what a click would have told
  // them — and it leaves an audit row saying why. A neverAutoApprove entry
  // (blocked) still queues.
  if (!entry.neverAutoApprove && isGloballyTrusted()) {
    entry.autoApproved = true
    auditAutoApprove(convId, entry)
    entry.resolve(true)
    return
  }
  const q = queues.get(convId)
  if (q) q.push(entry)
  else queues.set(convId, [entry])
  // The wait is bounded (lib/approval-timeout.ts): nobody at the desk used
  // to park the run forever, looking exactly like a hang. The clock answers
  // through the same resolve a Reject click uses, so every path downstream
  // (terminal status, audit, the phone hearing the answer) is the one that
  // already exists; `timedOut` only changes how the refusal is worded.
  if (entry.timeoutMs && entry.timeoutMs > 0) {
    entry.deadlineAt = Date.now() + entry.timeoutMs
    timers.set(entry, setTimeout(() => {
      timers.delete(entry)
      // A click or an abort already settled it; the clock stays silent.
      if (answeredEntries.has(entry)) return
      removeApproval(convId, entry)
      entry.timedOut = true
      entry.resolve(false)
    }, entry.timeoutMs))
  }
  notify()
}

/**
 * Answer every approval already queued — in EVERY conversation — yes,
 * because global trust now stands. Entries marked neverAutoApprove stay
 * queued and still ask. Returns how many were answered.
 */
export function approveAllQueuedForGlobalTrust(): number {
  let answered = 0
  for (const [convId, q] of [...queues]) {
    const yes = q.filter((e) => !e.neverAutoApprove)
    const kept = q.filter((e) => e.neverAutoApprove)
    if (kept.length) queues.set(convId, kept)
    else queues.delete(convId)
    for (const entry of yes) {
      entry.autoApproved = true
      auditAutoApprove(convId, entry)
      entry.resolve(true)
      answered++
    }
  }
  if (answered) notify()
  return answered
}

/**
 * 批准并信任 (3.5.4): flip the global switch, then answer everything
 * already queued behind cards — this conversation's, other conversations',
 * and the Codex card's queue — so nothing pops up one by one after the
 * click that said "stop asking". The Codex flush is a dynamic import:
 * stores/codexConfirmStore reaches back here the same way, and neither
 * module may cycle into the other at load.
 */
export function trustGloballyAndApproveQueued(): number {
  useApprovalTrustStore.getState().trustGlobally()
  const answered = approveAllQueuedForGlobalTrust()
  void import('../stores/codexConfirmStore')
    .then(({ approveAllCodexQueuedForGlobalTrust }) => approveAllCodexQueuedForGlobalTrust())
    .catch(() => { /* the switch stands; a queued Codex card still asks */ })
  return answered
}

/** Take the head off and hand it back, so the caller can answer it. */
export function dequeueApproval(convId: string | null | undefined): ApprovalEntry | undefined {
  if (!convId) return undefined
  const q = queues.get(convId)
  if (!q?.length) return undefined
  const entry = q.shift()
  if (!q.length) queues.delete(convId)
  notify()
  return entry
}

/**
 * Drop one specific entry, used when its run aborts. Returns true when the
 * entry was still queued, false when a click already answered it.
 */
export function removeApproval(convId: string, entry: ApprovalEntry): boolean {
  const q = queues.get(convId)
  if (!q) return false
  const idx = q.indexOf(entry)
  if (idx < 0) return false
  q.splice(idx, 1)
  if (!q.length) queues.delete(convId)
  notify()
  return true
}

/**
 * Answer waiting tools with "no". With `owner`, only that run's entries (turn
 * end); without, the whole conversation's queue (Stop).
 *
 * The turn end used to empty the whole queue (bug hunt 01.10.2026, A8), so a
 * background sub-agent still at work was told "User rejected tool call" for a
 * question the user never saw.
 */
export function drainApprovals(convId: string | null | undefined, owner?: AbortSignal): void {
  if (!convId) return
  const q = queues.get(convId)
  if (!q) return
  const drained = owner ? q.filter((e) => e.owner === owner) : q
  const kept = owner ? q.filter((e) => e.owner !== owner) : []
  if (kept.length) queues.set(convId, kept)
  else queues.delete(convId)
  for (const entry of drained) entry.resolve(false)
  notify()
}

/** Test seam only. */
export function resetApprovals(): void {
  for (const t of timers.values()) clearTimeout(t)
  timers.clear()
  queues.clear()
  listeners.clear()
  answerListeners.clear()
}
