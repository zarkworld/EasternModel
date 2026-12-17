import { describe, it, expect } from 'vitest'
import {
  TOOL_LONG_WAIT_S,
  TOOL_WAIT_LABEL,
  formatToolElapsed,
  toolElapsedSeconds,
  toolLongWaitText,
  toolWaitKind,
} from '../tool-wait-state'

describe('what a tool call is waiting on', () => {
  it('names the wait by tool family', () => {
    expect(toolWaitKind('computer_task', 'running')).toBe('screen')
    expect(toolWaitKind('computer_use', 'running')).toBe('screen')
    expect(toolWaitKind('web_research', 'running')).toBe('network')
    expect(toolWaitKind('web_fetch', 'running')).toBe('network')
    expect(toolWaitKind('browser_open', 'running')).toBe('network')
    expect(toolWaitKind('shell_execute', 'running')).toBe('running')
    expect(toolWaitKind('file_write', 'running')).toBe('running')
  })

  it('an approval outranks the tool family', () => {
    // A web tool parked on its card waits for a person, not the network.
    expect(toolWaitKind('web_fetch', 'pending_approval')).toBe('approval')
    expect(toolWaitKind('computer_task', 'running', { waitsOnApproval: true })).toBe('approval')
    expect(TOOL_WAIT_LABEL.approval).toBe('等审批')
    expect(TOOL_WAIT_LABEL.screen).toBe('等屏幕操作')
    expect(TOOL_WAIT_LABEL.network).toBe('等网络')
    expect(TOOL_WAIT_LABEL.running).toBe('执行中')
  })

  it('counts and formats the elapsed seconds', () => {
    expect(toolElapsedSeconds(1_000, 13_400)).toBe(12)
    expect(toolElapsedSeconds(5_000, 1_000)).toBe(0)
    expect(toolElapsedSeconds(Number.NaN, 1_000)).toBe(0)
    expect(formatToolElapsed(0)).toBe('0s')
    expect(formatToolElapsed(59)).toBe('59s')
    expect(formatToolElapsed(60)).toBe('1m 00s')
    expect(formatToolElapsed(125)).toBe('2m 05s')
  })

  it('only speaks up once the wait is long', () => {
    expect(toolLongWaitText(TOOL_LONG_WAIT_S)).toBeNull()
    expect(toolLongWaitText(TOOL_LONG_WAIT_S + 1)).toBe('已等待 2 分钟，可能在等确认或已卡住，可停止')
    expect(toolLongWaitText(605)).toBe('已等待 10 分钟，可能在等确认或已卡住，可停止')
  })
})
