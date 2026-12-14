/**
 * 跨对话全局全文检索（Global Chat Full-Text Search，v3.4.0）。
 * 扫描全部会话标题与非隐藏消息正文，提取高亮上下文摘录及精确 messageId。
 */
import type { Conversation } from '../types/chat'

export interface GlobalChatSearchHit {
  conversationId: string
  conversationTitle: string
  messageId: string | null
  role: 'title' | 'user' | 'assistant'
  excerpt: string
  updatedAt: number
}

const CONTEXT_RADIUS = 40

function extractExcerpt(content: string, rawNeedle: string): string {
  const flat = content.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  const lower = flat.toLowerCase()
  const idx = lower.indexOf(rawNeedle)
  if (idx < 0) return flat.slice(0, 88)
  const start = Math.max(0, idx - CONTEXT_RADIUS)
  const end = Math.min(flat.length, idx + rawNeedle.length + CONTEXT_RADIUS)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < flat.length ? '…' : ''
  return `${prefix}${flat.slice(start, end)}${suffix}`
}

/** 跨对话搜索标题与消息正文，按匹配优先级与最近更新时间排序。 */
export function searchAllConversations(
  conversations: readonly Conversation[],
  query: string,
  limit = 20,
): GlobalChatSearchHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const hits: GlobalChatSearchHit[] = []
  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)

  for (const conv of sorted) {
    if (hits.length >= limit) break
    const titleLower = (conv.title || '').toLowerCase()
    if (titleLower.includes(needle)) {
      hits.push({
        conversationId: conv.id,
        conversationTitle: conv.title || '未命名对话',
        messageId: conv.messages.find((m) => !m.hidden)?.id ?? null,
        role: 'title',
        excerpt: `标题命中：${conv.title}`,
        updatedAt: conv.updatedAt,
      })
      if (hits.length >= limit) break
    }

    for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
      const m = conv.messages[i]
      if (m.hidden || (m.role !== 'user' && m.role !== 'assistant')) continue
      if (m.content && m.content.toLowerCase().includes(needle)) {
        hits.push({
          conversationId: conv.id,
          conversationTitle: conv.title || '未命名对话',
          messageId: m.id,
          role: m.role,
          excerpt: extractExcerpt(m.content, needle),
          updatedAt: m.timestamp ?? conv.updatedAt,
        })
        break
      }
    }
  }

  return hits.slice(0, limit)
}
