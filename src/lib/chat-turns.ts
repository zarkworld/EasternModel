/**
 * 长对话轮次导航轨道（Turn Minimap）与支线追问（Side Chat）纯逻辑模块（v3.3.0）。
 */

export interface ChatTurnAnchor {
  id: string
  index: number
  title: string
  timestamp: number
}

export interface TurnMessageLike {
  id: string
  role: string
  content: string
  hidden?: boolean
  timestamp: number
}

/** 从消息序列中提取非隐藏的用户提问轮次，用于右侧快速定位轨道。 */
export function extractChatTurns(messages: readonly TurnMessageLike[]): ChatTurnAnchor[] {
  const turns: ChatTurnAnchor[] = []
  let idx = 0
  for (const m of messages) {
    if (m.hidden || m.role !== 'user') continue
    const singleLine = (m.content || '').replace(/\s+/g, ' ').trim()
    if (!singleLine) continue
    idx += 1
    const title = singleLine.length > 36 ? `${singleLine.slice(0, 35)}…` : singleLine
    turns.push({
      id: m.id,
      index: idx,
      title,
      timestamp: m.timestamp,
    })
  }
  return turns
}

const MAX_SNAPSHOT_MESSAGES = 6
const MAX_SNAPSHOT_CHARS = 6000

/**
 * 构造支线追问的 System Prompt：
 * - `includeSnapshot === false`：完全独立会话，不携带主对话内容；
 * - `includeSnapshot === true`：截取最近几轮有效消息作为只读参考背景，不改动主线程。
 */
export function buildSideChatSystemPrompt(
  mainMessages: readonly Pick<TurnMessageLike, 'role' | 'content' | 'hidden'>[],
  includeSnapshot: boolean,
): string {
  const base =
    '你是 EasternModel 支线追问助手（Side Chat）。请直接、简洁地回答用户的临时疑问、概念解释、代码片段检查或翻译问题；回答内容不会写入主对话历史。'

  if (!includeSnapshot) {
    return base
  }

  const relevant = mainMessages
    .filter((m) => !m.hidden && (m.role === 'user' || m.role === 'assistant') && m.content.trim())
    .slice(-MAX_SNAPSHOT_MESSAGES)

  if (relevant.length === 0) {
    return base
  }

  let used = 0
  const lines: string[] = []
  for (const msg of relevant) {
    const speaker = msg.role === 'user' ? '用户' : '助手'
    const text = msg.content.trim()
    const clipped = text.length > 1200 ? `${text.slice(0, 1200)}…` : text
    if (used + clipped.length > MAX_SNAPSHOT_CHARS) break
    used += clipped.length
    lines.push(`[${speaker}] ${clipped}`)
  }

  if (lines.length === 0) {
    return base
  }

  return `${base}\n\n以下是当前主对话的最近上下文快照（仅供只读参考，如无关联可忽略）：\n---\n${lines.join('\n\n')}\n---`
}
