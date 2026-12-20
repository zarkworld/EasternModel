// The coding agent's "may I run this" gate, as app UI instead of window.confirm.
//
// It used to be a raw `window.confirm`, which in the Tauri webview renders as an
// OS dialog: system chrome, the app origin in the title bar, the whole prompt as
// one wall of text, and no way to say "stop asking". 2026-07-24, on
// seeing it fire for the first time: "der dialog ist ja hässlich wie sau".
//
// A promise-bridge is what lets the same awaitApproval contract keep working:
// useCodex still awaits a boolean, the store parks the resolver, the dialog
// resolves it on click.

import { create } from 'zustand'
import { noteHumanApproval } from '../lib/agent-core/agent-approval'
import { APPROVAL_TIMEOUT_REASON } from '../lib/approval-timeout'
import {
  isGloballyTrusted,
  TRUSTED_AUTO_APPROVE_LINE,
  useApprovalTrustStore,
} from './approvalTrustStore'
import type { ApprovalDecision } from '../api/agents/tool-executor'
import { flushAllForGlobalTrust, registerTrustFlusher } from '../lib/trust-flush'

export interface CodexConfirmRequest {
  /** shell_execute / code_execute / shell_execute_background */
  toolName: string
  /**
   * EVERYTHING that shapes the process, rendered for a human — not just
   * `args.command`.
   *
   * It used to be the command alone, while the tool description sends the model
   * to `stdin` for anything multi-line. The card then read `python3 -` and the
   * script that is the actual code execution never appeared, so the one human
   * checkpoint in front of arbitrary local code showed the starter instead of
   * the payload. Built by renderApprovalPreview (hooks/codexShellGate).
   */
  command: string
  /** The raw args behind that preview, so a richer card can render them without
   *  re-parsing text, and so a test can assert what was offered for approval. */
  args?: Record<string, unknown>
  /** True when the CLOUD arm is the only reason we are asking, which changes
   *  both the hint we show and which setting "don't ask again" turns off. */
  cloudReason: boolean
  /** The chat that asks, when known: a shared chat forwards the question to
   *  the paired phone (lib/remote-chats-bridge). */
  conversationId?: string
  /** Where an "always allow here" rule would be kept (stores/commandRulesStore):
   *  the run's folder, or this chat's own sandbox. Absent: no such button. */
  ruleScope?: string
  /** The tool call this card asks about, when the caller knows it. A yes is
   *  then remembered for LU's approval guard (lib/agent-core/agent-approval). */
  toolCallId?: string
}

interface Waiting {
  req: CodexConfirmRequest
  resolve: (allow: ApprovalDecision) => void
  /** Epoch ms the wait runs out (lib/approval-timeout.ts), when bounded. */
  deadlineAt?: number
  timer?: ReturnType<typeof setTimeout>
}

interface CodexConfirmState {
  /** The request on the card: the oldest one still waiting. */
  pending: CodexConfirmRequest | null
  /** When the pending wait runs out, for the countdown on the card. */
  pendingDeadline: number | null
  /** Resolver of that request. Null when nothing is pending. */
  resolve: ((allow: ApprovalDecision) => void) | null
  /** Every request waiting for an answer, oldest first. */
  queue: Waiting[]
  ask: (req: CodexConfirmRequest, signal?: AbortSignal, timeoutMs?: number) => Promise<ApprovalDecision>
  /** 批准并信任 (3.5.4): approve this and trust approvals globally. */
  answerAndTrust: () => void
  answer: (allow: boolean) => void
  /** Answer one request wherever it waits (the phone). False when it no
   *  longer waits. */
  answerRequest: (req: CodexConfirmRequest, allow: boolean) => boolean
}

/** Who answered, with what (shared chats forward it to the phone,
 *  lib/remote-chats-bridge). */
type CodexAnswerListener = (req: CodexConfirmRequest, allow: boolean, by: 'desktop' | 'phone') => void
const codexAnswerListeners = new Set<CodexAnswerListener>()
export function subscribeCodexAnswers(fn: CodexAnswerListener): () => void {
  codexAnswerListeners.add(fn)
  return () => { codexAnswerListeners.delete(fn) }
}
function heard(req: CodexConfirmRequest | undefined, allow: boolean, by: 'desktop' | 'phone') {
  if (!req) return
  if (allow) noteHumanApproval(req.toolCallId)
  for (const fn of codexAnswerListeners) {
    try { fn(req, allow, by) } catch { /* a listener never stops the run */ }
  }
}

/** The card shows the head of the queue. */
const head = (queue: Waiting[]) => ({
  queue,
  pending: queue[0]?.req ?? null,
  pendingDeadline: queue[0]?.deadlineAt ?? null,
  resolve: queue[0]?.resolve ?? null,
})

/** The audit row of a Codex approval trust answered (3.5.4). */
function auditAutoApprove(req: CodexConfirmRequest): void {
  if (!req.conversationId) return
  void import('./toolAuditStore').then(({ useToolAuditStore }) => {
    const store = useToolAuditStore.getState()
    const aid = store.record({
      convId: req.conversationId!,
      toolCallId: `approval-trust:${req.toolCallId ?? req.toolName}`,
      toolName: 'approval_trust',
      args: { tool: req.toolName },
      ...(req.toolCallId ? { parentToolCallId: req.toolCallId } : {}),
      status: 'running',
    })
    store.complete(aid, {
      status: 'completed',
      completedAt: Date.now(),
      resultPreview: TRUSTED_AUTO_APPROVE_LINE,
    })
  }).catch(() => { /* the log is a convenience; the decision stands */ })
}

export const useCodexConfirmStore = create<CodexConfirmState>((set, get) => ({
  pending: null,
  pendingDeadline: null,
  resolve: null,
  queue: [],

  ask: (req, signal, timeoutMs) =>
    new Promise<ApprovalDecision>((resolve) => {
      // Audit A4: Stop while the dialog was open never resolved this promise,
      // so the run's finally never ran and the chat stayed wedged. An abort
      // answers "no" and takes the card down with it.
      if (signal?.aborted) {
        resolve(false)
        return
      }
      // 3.5.4: global trust answers without the card, in any
      // conversation. Callers refuse blocked tools before asking, so
      // trust never lifts a block.
      if (isGloballyTrusted()) {
        auditAutoApprove(req)
        heard(req, true, 'desktop')
        resolve(true)
        return
      }
      // A second request while one is open waits behind it (bug hunt
      // 01.10.2026, C4). It used to answer the OLDER one "no" and take its
      // place: a command the user never saw was refused in their name, and
      // the run went on as if they had said no. Two runs in two conversations,
      // or a run and its sub-agent, ask at the same time routinely.
      const entry: Waiting = { req, resolve }
      // The wait is bounded the same way the chat queue's is
      // (lib/approval-timeout.ts): nobody at the desk answers "no" through
      // the same resolve a No click uses, worded as a timeout.
      if (timeoutMs && timeoutMs > 0) {
        entry.deadlineAt = Date.now() + timeoutMs
        entry.timer = setTimeout(() => {
          if (!get().queue.includes(entry)) return
          set(head(get().queue.filter((w) => w !== entry)))
          resolve({ approved: false, reason: APPROVAL_TIMEOUT_REASON })
          heard(req, false, 'desktop')
        }, timeoutMs)
      }
      set(head([...get().queue, entry]))
      signal?.addEventListener(
        'abort',
        () => {
          if (entry.timer) clearTimeout(entry.timer)
          set(head(get().queue.filter((w) => w !== entry)))
          resolve(false)
        },
        { once: true },
      )
    }),

  answer: (allow) => {
    const [first, ...rest] = get().queue
    if (first?.timer) clearTimeout(first.timer)
    set(head(rest))
    first?.resolve(allow)
    heard(first?.req, allow, 'desktop')
  },

  answerAndTrust: () => {
    const [first, ...rest] = get().queue
    if (!first) return
    // 3.5.4: trust is global now — every queued request answers yes,
    // whichever conversation asked, and the main approval queue flushes
    // too (lib/trust-flush.ts registry; no import cycle either way).
    useApprovalTrustStore.getState().trustGlobally()
    for (const w of [first, ...rest]) if (w.timer) clearTimeout(w.timer)
    set(head([]))
    first.resolve(true)
    heard(first.req, true, 'desktop')
    for (const w of rest) {
      auditAutoApprove(w.req)
      w.resolve(true)
      heard(w.req, true, 'desktop')
    }
    flushAllForGlobalTrust(approveAllCodexQueuedForGlobalTrust)
  },

  answerRequest: (req, allow) => {
    const entry = get().queue.find((w) => w.req === req)
    if (!entry) return false
    if (entry.timer) clearTimeout(entry.timer)
    set(head(get().queue.filter((w) => w !== entry)))
    entry.resolve(allow)
    heard(entry.req, allow, 'phone')
    return true
  },
}))

/**
 * Global trust was switched on at another surface (the main approval
 * card): answer everything queued here yes so no Codex card pops up
 * after the click that said "stop asking" (3.5.4). Returns how many.
 */
export function approveAllCodexQueuedForGlobalTrust(): number {
  const { queue } = useCodexConfirmStore.getState()
  if (!queue.length) return 0
  for (const w of queue) if (w.timer) clearTimeout(w.timer)
  useCodexConfirmStore.setState(head([]))
  for (const w of queue) {
    auditAutoApprove(w.req)
    w.resolve(true)
    heard(w.req, true, 'desktop')
  }
  return queue.length
}

// The main approval queue flushes through the same registry when trust
// flips on at its card, and this queue when it flips on here.
registerTrustFlusher(approveAllCodexQueuedForGlobalTrust)
