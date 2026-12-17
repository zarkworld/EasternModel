// @vitest-environment jsdom
/**
 * The context panel keeps the three usage numbers on separate lines:
 * current window occupancy, this conversation's cumulative processed
 * tokens, and the prompt-cache share. A reported 0% cache hit shows as
 * 0%; a backend that never reported cache says so instead.
 *
 * Run: npx vitest run src/components/chat/__tests__/usage-three-lines.test.tsx
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { ContextBreakdownPanel } from '../ContextBreakdownPanel'
import { useChatStore } from '../../../stores/chatStore'
import { useContextBreakdownStore } from '../../../stores/contextBreakdownStore'
import type { Message } from '../../../types/chat'

let convId = ''
beforeEach(() => {
  useContextBreakdownStore.setState({ byConv: {}, systemByConv: {} })
  convId = useChatStore.getState().createConversation('qwen', '')
  useChatStore.getState().setActiveConversation(convId)
})
afterEach(() => cleanup())

const answer = (id: string, requestUsage?: Message['requestUsage']): Message => ({
  id, role: 'assistant', content: 'Hi', timestamp: 1, modelId: 'ollama::qwen', requestUsage,
})
const add = (m: Message) => useChatStore.getState().addMessage(convId, m)
const panel = () => render(<ContextBreakdownPanel window={32768} modelWindow={32768} agent={false} />)

describe('the three usage lines', () => {
  it('occupancy, conversation total with coverage, and cache share', () => {
    add(answer('a1', { inputTokens: 20_000, outputTokens: 300, calls: 1, cachedTokens: 0, cachedReported: true }))
    add(answer('a2', { inputTokens: 22_000, outputTokens: 300, calls: 2, cachedTokens: 19_800, cachedReported: true }))
    add(answer('a3')) // no report: coverage must be labelled
    panel()
    expect(screen.getByTestId('usage-occupancy').textContent).toContain('当前上下文占用')
    expect(screen.getByTestId('context-breakdown-total').textContent).toMatch(/\/ 32K · \d+%$/)
    const total = screen.getByTestId('usage-conversation-total')
    expect(total.textContent).toContain('本对话累计处理')
    expect(total.textContent).toContain('入 42K')
    expect(total.textContent).toContain('出 600')
    expect(total.textContent).toContain('3 次调用')
    expect(total.textContent).toContain('2/3 条有报告')
    const cache = screen.getByTestId('usage-cache')
    expect(cache.textContent).toContain('缓存命中')
    // 19,800 of the 42,000 cache-reported input tokens.
    expect(cache.textContent).toContain('47%')
    expect(cache.textContent).toContain('19.8K / 42K 入')
  })

  it('a reported zero cache hit shows 0%, not silence', () => {
    add(answer('a1', { inputTokens: 1000, outputTokens: 10, calls: 1, cachedTokens: 0, cachedReported: true }))
    panel()
    expect(screen.getByTestId('usage-cache').textContent).toContain('0%')
    expect(screen.getByTestId('usage-cache').textContent).not.toContain('后端未报告')
  })

  it('no cache report at all says the backend did not report', () => {
    add(answer('a1', { inputTokens: 1000, outputTokens: 10, calls: 1 }))
    panel()
    expect(screen.getByTestId('usage-cache').textContent).toContain('后端未报告')
    expect(screen.getByTestId('usage-conversation-total').textContent).toContain('入 1,000')
  })

  it('an empty conversation still shows all three lines, honestly empty', () => {
    panel()
    expect(screen.getByTestId('usage-occupancy')).toBeTruthy()
    expect(screen.getByTestId('usage-conversation-total').textContent).toContain('暂无后端报告')
    expect(screen.getByTestId('usage-cache').textContent).toContain('后端未报告')
  })

  it('row labels are Chinese, free space is 剩余 not 免费', () => {
    panel()
    const root = screen.getByTestId('context-breakdown')
    for (const label of ['系统提示', '工具', '项目文件', '记忆', '对话', '工具结果', '剩余']) {
      expect(within(root).getByText(label)).toBeTruthy()
    }
    expect(within(root).queryByText('免费')).toBeNull()
    expect(within(root).queryByText('System prompt')).toBeNull()
  })
})
