/**
 * @vitest-environment jsdom
 *
 * CA U1: a call that is still going shows its seconds. It also names what
 * it waits on, and speaks up once the wait is long, so a screen task or a
 * network call no longer reads as stuck from outside.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { ToolCallBlock } from '../ToolCallBlock'

afterEach(() => { cleanup(); vi.useRealTimers() })

describe('a running tool row (CA U1)', () => {
  it('counts the seconds and names the wait', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const tc = { id: 't', toolName: 'shell_execute', args: { command: 'npm install' }, status: 'running', timestamp: 10_000, startedAt: 10_000 }
    const v = render(<ToolCallBlock toolCall={tc as never} />)
    expect(v.getByTestId('tool-wait-state').textContent).toBe('执行中 · 0s')
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(v.getByTestId('tool-wait-state').textContent).toBe('执行中 · 5s')
    expect(v.queryByTestId('tool-long-wait')).toBeNull()
  })

  it('a screen task and a network call name their waits', () => {
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    const screen = { id: 's', toolName: 'computer_task', args: {}, status: 'running', timestamp: 90_000 }
    const v = render(<ToolCallBlock toolCall={screen as never} />)
    expect(v.getByTestId('tool-wait-state').textContent).toBe('等屏幕操作 · 10s')
    cleanup()
    const web = { id: 'w', toolName: 'web_research', args: {}, status: 'running', timestamp: 40_000 }
    const v2 = render(<ToolCallBlock toolCall={web as never} />)
    expect(v2.getByTestId('tool-wait-state').textContent).toBe('等网络 · 1m 00s')
  })

  it('a call waiting on approval says so, and a long wait speaks up', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const tc = { id: 'p', toolName: 'file_write', args: {}, status: 'pending_approval', timestamp: 1_000_000 - 180_000 }
    const v = render(<ToolCallBlock toolCall={tc as never} />)
    expect(v.getByTestId('tool-wait-state').textContent).toBe('等审批 · 3m 00s')
    expect(v.getByTestId('tool-long-wait').textContent).toContain('已等待 3 分钟，可能在等确认或已卡住，可停止')
  })
})
