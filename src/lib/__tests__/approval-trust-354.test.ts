/**
 * @vitest-environment jsdom
 *
 * 3.5.4 "approve once, trust globally": the first approval shows its
 * card; 批准并信任 answers that card, everything already queued (any
 * conversation, Codex queue included), and every later approval without
 * a card — a switched-to conversation, a brand-new one, and after a
 * restart (persist). Revoking brings the card back everywhere. A plain
 * Approve approves once; Reject and timeout trust nothing; a blocked
 * tool still asks. The 3.5.3 per-conversation records do NOT upgrade
 * themselves to global trust.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  dequeueApproval,
  enqueueApproval,
  headApproval,
  resetApprovals,
  trustGloballyAndApproveQueued,
  type ApprovalEntry,
} from '../approval-queue'
import {
  isGloballyTrusted,
  sanitizeGlobalTrust,
  useApprovalTrustStore,
} from '../../stores/approvalTrustStore'
import { useCodexConfirmStore } from '../../stores/codexConfirmStore'
import { useToolAuditStore } from '../../stores/toolAuditStore'
import { ApprovalDialog, GlobalTrustBar } from '../../components/chat/ApprovalDialog'
import { useChatStore } from '../../stores/chatStore'
import type { AgentToolCall } from '../../types/agent-mode'

const call = (id: string): AgentToolCall =>
  ({ id, toolName: 'file_edit', args: {}, status: 'pending_approval', timestamp: 0 }) as AgentToolCall

const entry = (id: string, extra: Partial<ApprovalEntry> = {}): ApprovalEntry & { answered: boolean[] } => {
  const answered: boolean[] = []
  return { toolCall: call(id), resolve: (ok) => answered.push(ok), answered, ...extra }
}

beforeEach(() => {
  resetApprovals()
  useApprovalTrustStore.setState({ globalTrust: false })
  useCodexConfirmStore.setState({ pending: null, pendingDeadline: null, resolve: null, queue: [] })
  useToolAuditStore.getState().clearAll()
})

afterEach(() => cleanup())

describe('global trust in the approval queue', () => {
  it('the first approval shows its card; trusting answers it and every queue behind it', () => {
    const first = entry('tc-1')
    const second = entry('tc-2')
    const otherChat = entry('tc-2b')
    enqueueApproval('conv-a', first)
    enqueueApproval('conv-a', second)
    enqueueApproval('conv-b', otherChat)
    expect(headApproval('conv-a')?.id).toBe('tc-1')
    expect(first.answered).toEqual([])

    // The click answers the head; global trust answers the rest, in
    // every conversation.
    const head = dequeueApproval('conv-a')
    trustGloballyAndApproveQueued()
    head?.resolve(true)

    expect(first.answered).toEqual([true])
    expect(second.answered).toEqual([true])
    expect(otherChat.answered).toEqual([true])
    expect(second.autoApproved).toBe(true)
    expect(headApproval('conv-a')).toBeNull()
    expect(headApproval('conv-b')).toBeNull()
    expect(isGloballyTrusted()).toBe(true)
  })

  it('later approvals never queue a card — switched-to and brand-new conversations inherit', () => {
    useApprovalTrustStore.getState().trustGlobally()
    for (const conv of ['conv-a', 'conv-b', 'conv-brand-new']) {
      const later = entry(`tc-${conv}`)
      enqueueApproval(conv, later)
      expect(later.answered).toEqual([true])
      expect(later.autoApproved).toBe(true)
      expect(headApproval(conv)).toBeNull()
    }
  })

  it('revoking brings the card back everywhere', () => {
    const store = useApprovalTrustStore.getState()
    store.trustGlobally()
    store.revokeGlobalTrust()
    for (const conv of ['conv-a', 'conv-new']) {
      const e = entry(`tc-r-${conv}`)
      enqueueApproval(conv, e)
      expect(e.answered).toEqual([])
      expect(headApproval(conv)?.id).toBe(`tc-r-${conv}`)
    }
  })

  it('a plain approve approves once; reject and timeout trust nothing', async () => {
    const once = entry('tc-once')
    enqueueApproval('conv-a', once)
    dequeueApproval('conv-a')?.resolve(true)
    expect(once.answered).toEqual([true])
    expect(isGloballyTrusted()).toBe(false)
    const next = entry('tc-next')
    enqueueApproval('conv-a', next)
    expect(next.answered).toEqual([])
    dequeueApproval('conv-a')?.resolve(false)
    expect(isGloballyTrusted()).toBe(false)

    const timed = entry('tc-timed', { timeoutMs: 5 })
    enqueueApproval('conv-a', timed)
    await vi.waitFor(() => expect(timed.answered).toEqual([false]))
    expect(timed.timedOut).toBe(true)
    expect(isGloballyTrusted()).toBe(false)
  })

  it('a blocked tool still asks even under global trust, and stays queued when trust flips on', () => {
    const blocked = entry('tc-blocked', { neverAutoApprove: true })
    enqueueApproval('conv-a', blocked)
    trustGloballyAndApproveQueued()
    expect(blocked.answered).toEqual([])
    expect(headApproval('conv-a')?.id).toBe('tc-blocked')

    const blocked2 = entry('tc-blocked2', { neverAutoApprove: true })
    enqueueApproval('conv-new', blocked2)
    expect(blocked2.answered).toEqual([])
    expect(headApproval('conv-new')?.id).toBe('tc-blocked2')
  })

  it('an auto-approved call leaves an audit row saying why', async () => {
    useApprovalTrustStore.getState().trustGlobally()
    enqueueApproval('conv-new', entry('tc-audit'))
    await vi.waitFor(() => {
      const rows = useToolAuditStore.getState().forConversation('conv-new')
      expect(rows.some((r) =>
        r.toolName === 'approval_trust'
        && r.resultPreview === '已全局信任，自动批准')).toBe(true)
    })
  })

  it('persist sanitizing: only literal globalTrust true; 3.5.3 records do not upgrade', () => {
    expect(sanitizeGlobalTrust({ globalTrust: true })).toBe(true)
    expect(sanitizeGlobalTrust({ globalTrust: 'yes' })).toBe(false)
    expect(sanitizeGlobalTrust({ trusted: { 'conv-a': true } })).toBe(false)
    expect(sanitizeGlobalTrust(null)).toBe(false)
    expect(sanitizeGlobalTrust(['globalTrust'])).toBe(false)
    // The persist wiring itself: same storage key, version 2, partialize
    // keeps only the switch (restart retention).
    const src = readFileSync(resolve(process.cwd(), 'src/stores/approvalTrustStore.ts'), 'utf8')
    expect(src).toContain("name: 'locally-uncensored-approval-trust'")
    expect(src).toContain('version: 2')
    expect(src).toContain('partialize: (s) => ({ globalTrust: s.globalTrust })')
  })

  it('deleting a conversation does not revoke global trust (no side-state step)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/stores/chatStore.ts'), 'utf8')
    expect(src).not.toContain('revokeConversation')
    expect(src).not.toContain("from './approvalTrustStore'")
  })

  it('the voice bridge answers through global trust, blocked still refused first', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/api/voice-tool-bridge.ts'), 'utf8')
    const blockedAt = src.indexOf("if (level === 'blocked') return false")
    const trustAt = src.indexOf('if (isGloballyTrusted())')
    expect(blockedAt).toBeGreaterThan(-1)
    expect(trustAt).toBeGreaterThan(blockedAt)
  })
})

describe('global trust on the Codex card', () => {
  const req = (conv: string | undefined, id: string) => ({
    toolName: 'shell_execute',
    command: 'npm test',
    args: { command: 'npm test' },
    cloudReason: false,
    conversationId: conv,
    toolCallId: id,
  })

  it('global trust answers without the card in any conversation, even with none named', async () => {
    useApprovalTrustStore.getState().trustGlobally()
    await expect(useCodexConfirmStore.getState().ask(req('conv-new', 'c1'))).resolves.toBe(true)
    await expect(useCodexConfirmStore.getState().ask(req(undefined, 'c1b'))).resolves.toBe(true)
    expect(useCodexConfirmStore.getState().pending).toBeNull()
  })

  it('批准并信任 answers the head and the whole queue across conversations', async () => {
    const a1 = useCodexConfirmStore.getState().ask(req('conv-a', 'c2'))
    const b1 = useCodexConfirmStore.getState().ask(req('conv-b', 'c3'))
    useCodexConfirmStore.getState().answerAndTrust()
    await expect(a1).resolves.toBe(true)
    await expect(b1).resolves.toBe(true)
    expect(isGloballyTrusted()).toBe(true)
    expect(useCodexConfirmStore.getState().pending).toBeNull()
    // And a later request in a new conversation does not ask.
    await expect(useCodexConfirmStore.getState().ask(req('conv-new', 'c4'))).resolves.toBe(true)
  })

  it('trusting at the main card also flushes the queued Codex card', async () => {
    const asking = useCodexConfirmStore.getState().ask(req('conv-a', 'c5'))
    expect(useCodexConfirmStore.getState().pending?.toolCallId).toBe('c5')
    trustGloballyAndApproveQueued()
    await expect(asking).resolves.toBe(true)
    expect(useCodexConfirmStore.getState().pending).toBeNull()
  })

  it('trusting at the Codex card also flushes the main approval queue', async () => {
    const queued = entry('tc-cross')
    enqueueApproval('conv-b', queued)
    const asking = useCodexConfirmStore.getState().ask(req('conv-a', 'c6'))
    useCodexConfirmStore.getState().answerAndTrust()
    await expect(asking).resolves.toBe(true)
    await vi.waitFor(() => expect(queued.answered).toEqual([true]))
    expect(headApproval('conv-b')).toBeNull()
  })

  it('a plain Codex No trusts nothing; after revoke the card returns', async () => {
    const asking = useCodexConfirmStore.getState().ask(req('conv-a', 'c7'))
    useCodexConfirmStore.getState().answer(false)
    await expect(asking).resolves.toBe(false)
    expect(isGloballyTrusted()).toBe(false)

    const store = useApprovalTrustStore.getState()
    store.trustGlobally()
    store.revokeGlobalTrust()
    const again = useCodexConfirmStore.getState().ask(req('conv-new', 'c8'))
    expect(useCodexConfirmStore.getState().pending?.toolCallId).toBe('c8')
    useCodexConfirmStore.getState().answer(false)
    await expect(again).resolves.toBe(false)
  })
})

describe('the approval card and the global trust bar', () => {
  it('the card offers 批准并信任 next to the one-time Approve', () => {
    const onApproveTrust = vi.fn()
    const view = render(createElement(ApprovalDialog, {
      toolCall: call('tc-ui'),
      onApprove: vi.fn(),
      onReject: vi.fn(),
      onApproveTrust,
    }))
    fireEvent.click(view.getByTestId('approval-trust'))
    expect(onApproveTrust).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('approval-trust').textContent).toContain('批准并信任')
    expect(view.getByTestId('approval-trust').textContent).not.toContain('本对话')
  })

  it('without the handler (voice) the card keeps its two answers', () => {
    const view = render(createElement(ApprovalDialog, {
      toolCall: call('tc-ui2'),
      onApprove: vi.fn(),
      onReject: vi.fn(),
    }))
    expect(view.queryByTestId('approval-trust')).toBeNull()
  })

  it('the bar shows in every conversation while trusted; 撤销信任 ends it everywhere', () => {
    useChatStore.setState({ activeConversationId: 'conv-a' })
    useApprovalTrustStore.getState().trustGlobally()
    const view = render(createElement(GlobalTrustBar))
    expect(view.getByTestId('global-trust-bar').textContent).toContain('已全局信任，自动批准')
    // Switching to a brand-new conversation keeps the bar (it does not
    // read the active conversation at all).
    useChatStore.setState({ activeConversationId: 'conv-brand-new' })
    view.rerender(createElement(GlobalTrustBar))
    expect(view.getByTestId('global-trust-bar')).toBeTruthy()
    fireEvent.click(view.getByTestId('global-trust-revoke'))
    expect(isGloballyTrusted()).toBe(false)
    expect(view.queryByTestId('global-trust-bar')).toBeNull()
  })

  it('the bar stays away while trust is off', () => {
    useChatStore.setState({ activeConversationId: 'conv-z' })
    const view = render(createElement(GlobalTrustBar))
    expect(view.queryByTestId('global-trust-bar')).toBeNull()
  })
})
