/**
 * Tool calls persisted mid-flight (3.5.6).
 *
 * The restart migration already rewrote workflow-progress blocks and
 * background media jobs, but an ordinary tool call left 'running' — or
 * 'pending_approval', its card gone with the window — kept its spinner
 * forever after a restart: from outside, a hang that never ends. A block
 * the migration sees was persisted by a window that no longer exists, so
 * nothing is ever going to finish it; say so honestly instead.
 *
 * Mutates in place (persist migration), both the legacy `toolCall` and the
 * `toolCalls` array, for the same reason the workflow fix does: a JSON
 * round-trip turns the two slots into separate objects and the chat
 * surface renders the singular one.
 */

import type { AgentBlock, AgentToolCall } from '../types/agent-mode'

export const STALE_TOOL_CALL_LINE = '应用在工具运行期间被关闭，因此这里没有完成。'

export function markStaleToolCallOnBlock(block: AgentBlock): boolean {
  let changed = false
  const fix = (c: AgentToolCall | undefined) => {
    if (!c || (c.status !== 'running' && c.status !== 'pending_approval')) return
    // A background job carries its own interrupted state
    // (markStaleBackgroundCallOnBlock); do not rewrite it twice.
    if (c.background) return
    c.status = 'stopped'
    if (!c.error) c.error = STALE_TOOL_CALL_LINE
    changed = true
  }
  fix(block.toolCall)
  for (const c of block.toolCalls ?? []) fix(c)
  if (changed) {
    const name = block.toolCall?.toolName ?? block.toolCalls?.[0]?.toolName ?? 'tool'
    block.content = `Stopped: ${name}`
  }
  return changed
}
