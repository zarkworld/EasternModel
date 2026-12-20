/**
 * @vitest-environment jsdom
 *
 * 3.5.3 "approve once, trust this conversation": the first approval in a
 * conversation shows its card; 批准并信任本对话 answers that card and
 * every later approval in the SAME conversation without a card; another
 * conversation never inherits it; revoking brings the card back; a plain
 * Reject (or a timeout) trusts nothing; a blocked tool still asks.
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
  trustConversationAndApproveQueued,
  type ApprovalEntry,
} from '../approval-queue'
import {
  isConversationTrusted,
  sanitizeTrusted,
  useApprovalTrustStore,
} from '../../stores/approvalTrustStore'
import { useCodexConfirmStore } from '../../stores/codexConfirmStore'
import { useToolAuditStore } from '../../stores/toolAuditStore'
import { ApprovalDialog, ConversationTrustBar } from '../../components/chat/ApprovalDialog'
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
  useApprovalTrustStore.setState({ trusted: {} })
  useCodexConfirmStore.setState({ pending: null, pendingDeadline: null, resolve: null, queue: [] })
  useToolAuditStore.getState().clearAll()
})

afterEach(() => cleanup())

describe('conversation trust in the approval queue', () => {
  it('the first approval shows its card; trusting answers it and the queue behind it', () => {
    const first = entry('tc-1')
    const second = entry('tc-2')
    enqueueApproval('conv-a', first)
    enqueueApproval('conv-a', second)
    expect(headApproval('conv-a')?.id).toBe('tc-1')
    expect(first.answered).toEqual([])

    // The click answers the head; trust answers what queued behind it.
    const head = dequeueApproval('conv-a')
    trustConversationAndApproveQueued('conv-a')
    head?.resolve(true)

    expect(first.answered).toEqual([true])
    expect(second.answered).toEqual([true])
    expect(second.autoApproved).toBe(true)
    expect(headApproval('conv-a')).toBeNull()
    expect(isConversationTrusted('conv-a')).toBe(true)
  })

  it('later approvals in the trusted conversation never queue a card', () => {
    useApprovalTrustStore.getState().trustConversation('conv-a')
    const later = entry('tc-3')
    enqueueApproval('conv-a', later)
    expect(later.answered).toEqual([true])
    expect(later.autoApproved).toBe(true)
    expect(headApproval('conv-a')).toBeNull()
  })

  it('another conversation does not inherit the trust', () => {
    useApprovalTrustStore.getState().trustConversation('conv-a')
    const other = entry('tc-4')
    enqueueApproval('conv-b', other)
    expect(other.answered).toEqual([])
    expect(headApproval('conv-b')?.id).toBe('tc-4')
    expect(isConversationTrusted('conv-b')).toBe(false)
  })

  it('revoking brings the card back', () => {
    const store = useApprovalTrustStore.getState()
    store.trustConversation('conv-a')
    store.revokeConversation('conv-a')
    const e = entry('tc-5')
    enqueueApproval('conv-a', e)
    expect(e.answered).toEqual([])
    expect(headApproval('conv-a')?.id).toBe('tc-5')
  })

  it('a plain reject trusts nothing, and neither does a timeout', async () => {
    const rejected = entry('tc-6')
    enqueueApproval('conv-a', rejected)
    dequeueApproval('conv-a')?.resolve(false)
    expect(rejected.answered).toEqual([false])
    expect(isConversationTrusted('conv-a')).toBe(false)

    const timed = entry('tc-7', { timeoutMs: 5 })
    enqueueApproval('conv-a', timed)
    await vi.waitFor(() => expect(timed.answered).toEqual([false]))
    expect(timed.timedOut).toBe(true)
    expect(isConversationTrusted('conv-a')).toBe(false)
  })

  it('a blocked tool still asks even in a trusted conversation', () => {
    useApprovalTrustStore.getState().trustConversation('conv-a')
    const blocked = entry('tc-8', { neverAutoApprove: true })
    enqueueApproval('conv-a', blocked)
    expect(blocked.answered).toEqual([])
    expect(headApproval('conv-a')?.id).toBe('tc-8')
  })

  it('an auto-approved call leaves an audit row saying why', async () => {
    useApprovalTrustStore.getState().trustConversation('conv-a')
    enqueueApproval('conv-a', entry('tc-9'))
    await vi.waitFor(() => {
      const rows = useToolAuditStore.getState().forConversation('conv-a')
      expect(rows.some((r) =>
        r.toolName === 'approval_trust'
        && r.resultPreview === '本对话已信任，自动批准')).toBe(true)
    })
  })

  it('deleting the conversation drops its trust (wired in dropConversationSideState)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/stores/chatStore.ts'), 'utf8')
    expect(src).toContain("['approval-trust', () => useApprovalTrustStore.getState().revokeConversation(id)]")
    // And a copy does not carry it: copyConversationSideState never names it.
    const copy = src.slice(src.indexOf('export function copyConversationSideState'))
    expect(copy.slice(0, copy.indexOf('\n}\n'))).not.toContain('approvalTrust')
  })

  it('persisted trust is sanitized: only true under a real id survives', () => {
    expect(sanitizeTrusted({ a: true, b: false, c: 'yes', '': true })).toEqual({ a: true })
    expect(sanitizeTrusted(null)).toEqual({})
    expect(sanitizeTrusted(['a'])).toEqual({})
  })
})

describe('conversation trust on the Codex card', () => {
  const req = (conv: string, id: string) => ({
    toolName: 'shell_execute',
    command: 'npm test',
    args: { command: 'npm test' },
    cloudReason: false,
    conversationId: conv,
    toolCallId: id,
  })

  it('a trusted conversation answers without the card; another still asks', async () => {
    useApprovalTrustStore.getState().trustConversation('conv-a')
    await expect(useCodexConfirmStore.getState().ask(req('conv-a', 'c1'))).resolves.toBe(true)
    expect(useCodexConfirmStore.getState().pending).toBeNull()

    const asking = useCodexConfirmStore.getState().ask(req('conv-b', 'c2'))
    expect(useCodexConfirmStore.getState().pending?.toolCallId).toBe('c2')
    useCodexConfirmStore.getState().answer(false)
    await expect(asking).resolves.toBe(false)
    expect(isConversationTrusted('conv-b')).toBe(false)
  })

  it('批准并信任本对话 answers the head and same-chat queue, keeps other chats waiting', async () => {
    const a1 = useCodexConfirmStore.getState().ask(req('conv-a', 'c3'))
    const a2 = useCodexConfirmStore.getState().ask(req('conv-a', 'c4'))
    const b1 = useCodexConfirmStore.getState().ask(req('conv-b', 'c5'))
    useCodexConfirmStore.getState().answerAndTrust()
    await expect(a1).resolves.toBe(true)
    await expect(a2).resolves.toBe(true)
    expect(isConversationTrusted('conv-a')).toBe(true)
    expect(useCodexConfirmStore.getState().pending?.toolCallId).toBe('c5')
    useCodexConfirmStore.getState().answer(false)
    await expect(b1).resolves.toBe(false)
  })
})

describe('the approval card and the trust bar', () => {
  it('the card offers 批准并信任本对话 next to the one-time Approve', () => {
    const onApproveTrust = vi.fn()
    const view = render(createElement(ApprovalDialog, {
      toolCall: call('tc-ui'),
      onApprove: vi.fn(),
      onReject: vi.fn(),
      onApproveTrust,
    }))
    fireEvent.click(view.getByTestId('approval-trust'))
    expect(onApproveTrust).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('approval-trust').textContent).toContain('批准并信任本对话')
  })

  it('without the handler (voice) the card keeps its two answers', () => {
    const view = render(createElement(ApprovalDialog, {
      toolCall: call('tc-ui2'),
      onApprove: vi.fn(),
      onReject: vi.fn(),
    }))
    expect(view.queryByTestId('approval-trust')).toBeNull()
  })

  it('the trust bar shows while trusted and 撤销信任 ends it', () => {
    useChatStore.setState({ activeConversationId: 'conv-a' })
    useApprovalTrustStore.getState().trustConversation('conv-a')
    const view = render(createElement(ConversationTrustBar))
    expect(view.getByTestId('conversation-trust-bar').textContent).toContain('本对话已信任，自动批准')
    fireEvent.click(view.getByTestId('conversation-trust-revoke'))
    expect(isConversationTrusted('conv-a')).toBe(false)
    expect(view.queryByTestId('conversation-trust-bar')).toBeNull()
  })

  it('the trust bar stays away for an untrusted conversation', () => {
    useChatStore.setState({ activeConversationId: 'conv-z' })
    const view = render(createElement(ConversationTrustBar))
    expect(view.queryByTestId('conversation-trust-bar')).toBeNull()
  })
})
