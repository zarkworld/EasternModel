/**
 * 一键深度研究（Deep Research）纯逻辑模块（v3.4.0）。
 * 负责研究检索词规划 Prompt、思考标签/围栏剥离解析、来源规范化去重编号与报告格式化。
 */

export type ResearchDepth = 'quick' | 'standard'

export type ResearchStage =
  | 'idle'
  | 'planning'
  | 'searching'
  | 'reading'
  | 'synthesizing'
  | 'done'
  | 'error'

export interface ResearchSource {
  id: string
  index: number
  title: string
  url: string
  snippet: string
  excerpt?: string
  tier?: string
}

/** 构造深度研究检索词规划 Prompt（要求输出 3 或 5 条互补检索词 JSON 字符串数组）。 */
export function buildResearchPlanPrompt(topic: string, depth: ResearchDepth): string {
  const count = depth === 'quick' ? 3 : 5
  const clean = topic.trim()
  return [
    `你是一位资深研究策划专家。请针对以下研究主题，拆解并输出恰好 ${count} 个彼此互补、适合搜索引擎检索的关键词短语（可中英文结合）。`,
    '严格要求：只返回一个合法 JSON 字符串数组（例如 ["关键词A", "关键词B", ...]），不要包含思考过程、代码块围栏或多余说明文字。',
    '',
    `研究主题：${clean}`,
  ].join('\n')
}

/** 稳健解析模型返回的检索词列表，自动剥离 `<think>` 与代码围栏，失败时回退至主题拆词。 */
export function parseResearchQueries(
  raw: string,
  fallbackTopic: string,
  maxQueries = 5,
): string[] {
  const limit = Math.max(1, Math.min(8, maxQueries))
  const buildFallback = (): string[] => {
    const clean = fallbackTopic.trim()
    if (!clean) return []
    const parts = clean
      .split(/[，,、；;?\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
    const out: string[] = [clean]
    for (const p of parts) {
      if (!out.includes(p)) out.push(p)
      if (out.length >= limit) break
    }
    return out.slice(0, limit)
  }

  if (!raw || !raw.trim()) return buildFallback()

  let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const closeIdx = cleaned.toLowerCase().lastIndexOf('</think>')
  if (closeIdx >= 0) {
    cleaned = cleaned.slice(closeIdx + '</think>'.length).trim()
  }

  const candidates: string[] = []
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  const firstBracket = cleaned.indexOf('[')
  const lastBracket = cleaned.lastIndexOf(']')
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    candidates.push(cleaned.slice(firstBracket, lastBracket + 1))
  }
  candidates.push(cleaned)

  for (const text of candidates) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (Array.isArray(parsed)) {
        const list = parsed
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter((item) => item.length > 0)
        const deduped = Array.from(new Set(list)).slice(0, limit)
        if (deduped.length > 0) return deduped
      }
    } catch {
      // 继续尝试下一个候选
    }
  }

  return buildFallback()
}

function normalizeUrlForDedupe(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  try {
    const u = new URL(trimmed)
    u.hash = ''
    const pathname = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${u.search}`
  } catch {
    return trimmed.toLowerCase()
  }
}

export interface RawResearchHit {
  title: string
  url: string
  snippet: string
  excerpt?: string
  tier?: string
}

/** 按规范化 URL 去重并分配连续的 `[1]..[N]` 编号。 */
export function dedupeResearchSources(
  items: readonly RawResearchHit[],
  maxCount = 12,
): ResearchSource[] {
  const seen = new Set<string>()
  const out: ResearchSource[] = []
  for (const item of items) {
    const url = (item.url || '').trim()
    if (!url || !/^https?:\/\//i.test(url)) continue
    const key = normalizeUrlForDedupe(url)
    if (seen.has(key)) continue
    seen.add(key)
    const index = out.length + 1
    out.push({
      id: `src-${index}`,
      index,
      title: (item.title || '').trim() || url,
      url,
      snippet: (item.snippet || '').trim(),
      excerpt: item.excerpt?.trim() || undefined,
      tier: item.tier,
    })
    if (out.length >= maxCount) break
  }
  return out
}

/** 构造带角标引用约束与结构化章节要求的深度研究综合 Prompt。 */
export function buildResearchSynthesisPrompt(
  topic: string,
  sources: readonly ResearchSource[],
): string {
  const sourceBlocks = sources.map((s) => {
    const detail = s.excerpt ? s.excerpt.slice(0, 1800) : s.snippet
    return `[${s.index}] ${s.title}\nURL: ${s.url}\n内容摘录: ${detail || '（仅标题与链接）'}`
  })

  return [
    '你是一位严谨的深度研究分析师。请基于以下真实检索来源（含网页正文摘录），撰写一份全面、客观、信息密度高的中文深度研究报告。',
    '',
    '强制规范：',
    '1. 所有关键事实、数据、观点句尾必须使用对应的来源角标 `[1]`、`[2]` 标注（支持多个如 `[1][3]`），严禁编造未在来源中出现的 URL 或数字；',
    '2. 请严格按以下结构组织 Markdown 输出：',
    '   - `## 执行摘要`（3–5 句高度凝练的核心结论）',
    '   - `## 核心发现与事实拆解`（分小节展开关键洞察与技术/业务细节）',
    '   - `## 多维度对比与权衡`（如适用，使用 Markdown 表格对照不同方案、竞品或路径）',
    '   - `## 结论与可执行建议`',
    '   - `## 参考来源`',
    '',
    `研究主题：${topic.trim()}`,
    '',
    '已采集参考来源：',
    ...(sourceBlocks.length > 0 ? sourceBlocks : ['（未获取到外部网页，请如实说明信息受限并仅做常识性框架拆解）']),
  ].join('\n')
}

/** 格式化最终研究报告：若正文末尾未带参考来源小节且存在来源，则自动补全引用清单。 */
export function formatResearchMarkdown(
  topic: string,
  body: string,
  sources: readonly ResearchSource[],
): string {
  const cleanBody = body.trim()
  const header = cleanBody.startsWith('#') ? '' : `# 深度研究：${topic.trim()}\n\n`
  const hasRefSection = /(?:^|\n)##+\s*(?:参考来源|参考文献|References|Sources)/i.test(cleanBody)

  if (hasRefSection || sources.length === 0) {
    return `${header}${cleanBody}`.trim()
  }

  const refs = sources.map((s) => `${s.index}. [${s.title}](${s.url})`).join('\n')
  return `${header}${cleanBody}\n\n## 参考来源\n\n${refs}`.trim()
}
