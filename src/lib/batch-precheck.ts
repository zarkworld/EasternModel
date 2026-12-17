/**
 * Bulk-task precheck (improvement item 9).
 *
 * Measured failure: one sentence — 「爬取全部作品+逐部磁力」 — and the agent
 * started straight into per-item work, 33 minutes with zero output. Plan mode
 * and the step guardrail bound how long a run may go; neither asks how BIG
 * the job is before it starts. This module only recognises the shape of such
 * an instruction (a scope word over a collection: 全部/每个/逐个/all/every …
 * + 列表/链接/文件/list/files …). The caller injects the precheck note into
 * the agent system prompt for that turn: inventory read-only first (count +
 * sample), report magnitude and estimated time/tokens, let the user pick
 * 全量/抽样/分批, checkpoint to disk per stage. No modal, no block — a false
 * positive costs one inventory pass, a false negative costs the 33 minutes.
 *
 * Pure and dependency-free so the send path and the tests share one reading.
 */

export interface BulkTaskDetection {
  isBulk: boolean
  /** The words that fired, in text order, de-duplicated. Empty when clean. */
  signals: string[]
  /** The precheck instruction for the agent. '' when not bulk. */
  estimateHint: string
}

/** Scope words: the instruction quantifies over a whole collection. */
const SCOPE_ZH = ['全部', '所有', '每个', '每一', '逐个', '逐一', '逐部', '逐条', '批量', '全量', '整批', '挨个', '一个个']
const SCOPE_EN = /\b(all|every|each|bulk|batch)\b/gi

/** Per-item words are strong on their own: they name the loop itself. */
const PER_ITEM_ZH = ['逐个', '逐一', '逐部', '逐条', '挨个', '一个个', '批量']
const PER_ITEM_EN = /\b(for each|one by one|item by item)\b/gi

/** Collection words: what the scope ranges over. */
const OBJECT_ZH = ['列表', '清单', '编号', '链接', '文件', '作品', '条目', '磁力', '目录', '文件夹', '页面', '视频', '图片', '记录', '帖子', '章节']
const OBJECT_EN = /\b(lists?|links?|files?|items?|entries|urls?|videos?|works?|catalog(?:ue)?|folders?|pages?|records?|posts?|chapters?)\b/gi

/** An explicit large count over a collection is bulk even without a scope word. */
const COUNT_RE = /(\d{2,})\s*(个|条|部|份|篇|files?|items?|links?|entries|videos?|posts?)/gi
const COUNT_BULK_MIN = 20

/** "把这个文件全部读完" quantifies over one thing, not a collection. */
const SINGULAR_ZH = /(这个|这一个|单个|这一[个条部篇])/

function hitsIn(text: string, words: readonly string[]): string[] {
  return words.filter((w) => text.includes(w))
}

function regexHits(text: string, re: RegExp): string[] {
  return [...text.matchAll(re)].map((m) => m[0].toLowerCase())
}

export function detectBulkTask(text: string): BulkTaskDetection {
  const t = (text ?? '').trim()
  if (!t) return { isBulk: false, signals: [], estimateHint: '' }

  const scope = [...hitsIn(t, SCOPE_ZH), ...regexHits(t, SCOPE_EN)]
  const perItem = [...hitsIn(t, PER_ITEM_ZH), ...regexHits(t, PER_ITEM_EN)]
  const objects = [...hitsIn(t, OBJECT_ZH), ...regexHits(t, OBJECT_EN)]
  const counts = [...t.matchAll(COUNT_RE)]
    .filter((m) => parseInt(m[1], 10) >= COUNT_BULK_MIN)
    .map((m) => m[0])

  // Only a lone 全部/全量 over a demonstrative is the singular reading
  // (「这个文件全部读完」). 「这个文件夹里所有文件」 names a container and a
  // collection inside it — that is the bulk shape, demonstrative or not.
  const singular = SINGULAR_ZH.test(t) && perItem.length === 0
    && scope.every((s) => s === '全部' || s === '全量')
  const isBulk = !singular && (
    (scope.length > 0 && objects.length > 0)
    || (perItem.length > 0 && objects.length > 0)
    || (counts.length > 0 && objects.length > 0)
  )

  if (!isBulk) return { isBulk: false, signals: [], estimateHint: '' }

  const signals = [...new Set([...scope, ...perItem, ...objects, ...counts])]
  const estimateHint =
    `本任务疑似批量（信号：${signals.join('、')}）：先做只读盘点（计数与抽样），` +
    '向用户报告量级（预计条目数、token 与耗时）并确认范围（全量/抽样/分批）后再批量执行；' +
    '每阶段落盘 checkpoint 文件。未确认量级前不要逐条全量开工。'
  return { isBulk, signals, estimateHint }
}

/** The one line the agent send path appends, or null when nothing fired. */
export function bulkPrecheckNote(text: string): string | null {
  const d = detectBulkTask(text)
  return d.isBulk ? d.estimateHint : null
}
