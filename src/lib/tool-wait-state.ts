/**
 * What a tool call that has not finished is waiting on, in words.
 *
 * A running call used to show a spinner and, after a few seconds, a count.
 * That says time passes, not what for: a `computer_task` sitting on a
 * screen, a `web_research` sitting on the network and a call sitting on an
 * approval card all looked the same, and from outside all three looked
 * stuck. The kind is read off the tool name and the status alone, so the
 * row can name the wait without the executor reporting progress it does
 * not have.
 */

import type { ToolCallStatus } from '../types/agent-mode'

export type ToolWaitKind = 'approval' | 'screen' | 'network' | 'running'

export const TOOL_WAIT_LABEL: Record<ToolWaitKind, string> = {
  approval: '等审批',
  screen: '等屏幕操作',
  network: '等网络',
  running: '执行中',
}

/** Past this many seconds a wait stops reading as work and says so. */
export const TOOL_LONG_WAIT_S = 120

/**
 * The wait one call is in. An approval outranks the tool's own kind: a web
 * tool parked on its card is waiting for a person, not for the network,
 * and that is the one wait the reader can end.
 */
export function toolWaitKind(
  toolName: string,
  status: ToolCallStatus,
  opts: { waitsOnApproval?: boolean } = {},
): ToolWaitKind {
  if (status === 'pending_approval' || opts.waitsOnApproval) return 'approval'
  if (toolName.startsWith('computer_')) return 'screen'
  if (toolName.startsWith('web_') || toolName.startsWith('browser_')) return 'network'
  return 'running'
}

/** Whole seconds a call has been going, never below zero. */
export function toolElapsedSeconds(sinceMs: number, nowMs: number): number {
  if (!Number.isFinite(sinceMs) || !Number.isFinite(nowMs)) return 0
  return Math.max(0, Math.floor((nowMs - sinceMs) / 1000))
}

/** The elapsed count as the row shows it: `12s`, then `2m 05s`. */
export function formatToolElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

/**
 * The line under a call that has waited too long, or null while the wait
 * is still ordinary. It names the two honest possibilities and the way
 * out; it never claims the call is dead, because from here nobody knows.
 */
export function toolLongWaitText(seconds: number): string | null {
  if (seconds <= TOOL_LONG_WAIT_S) return null
  return `已等待 ${Math.floor(seconds / 60)} 分钟，可能在等确认或已卡住，可停止`
}
