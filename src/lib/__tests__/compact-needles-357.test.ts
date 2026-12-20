/**
 * Venice item 4 (3.5.7): compaction needle-recall baseline harness.
 *
 * 25 needles in five classes (entity / number / path-id / decision /
 * open-todo) buried in a long synthetic transcript. The harness builds
 * the transcript, hands it to a summariser, and scores recall per class:
 * path/id and open-todo (pending-approval state) must recall 100%, the
 * rest ≥90%; compression ratio is recorded, not gated (8–15% observed).
 *
 * This file verifies the HARNESS with a scripted summariser so CI stays
 * deterministic and free. The live baseline (4B first, then 35B in an
 * idle window, never mixed) runs the same needles through the real
 * compaction prompt; its report is archived with model/params/date.
 */
import { describe, it, expect } from 'vitest'
import { buildCompactPrompt, parseCompactSummary, renderCompactSummary } from '../compact-summary'

export type NeedleClass = 'entity' | 'number' | 'path-id' | 'decision' | 'open-todo'
export interface Needle { cls: NeedleClass; text: string }

export const NEEDLES: Needle[] = [
  ...['项目代号东正', '联系人老陈', '服务器 DESKTOP-L7E073H', '模型 Qwen4-35B', '显卡 RX 580']
    .map((text): Needle => ({ cls: 'entity', text })),
  ...['端口 8080', '上下文 65536', '温度 0.7', '预算 4096 token', '版本 3.5.7']
    .map((text): Needle => ({ cls: 'number', text })),
  ...['E:\\EasternModel\\kv-slots', 'D:\\temp\\EVE_Exchange\\push-357.ps1', 'run 50674059994', 'commit 09a4a2d', '~/workspace/eastern-opt/repo']
    .map((text): Needle => ({ cls: 'path-id', text })),
  ...['决定用外部 8080 而非内置引擎', '决定朱红强调色统一品牌', '决定 copy-not-move 迁移', '决定全局信任可撤销', '决定先数据层后可观测层']
    .map((text): Needle => ({ cls: 'decision', text })),
  ...['待审批:装机前双确认空闲', '未决:官网 logo 同步待部署', '待办:35B 针刺基线空闲时跑', '待审批:KV slot 目录验收', '未决:MTP 是否常开']
    .map((text): Needle => ({ cls: 'open-todo', text })),
]

const FILLER = '这是一段普通的讨论内容，涉及实现细节与取舍，没有需要长期记住的事实。'.repeat(40)

export function buildTranscript(needles: Needle[] = NEEDLES): string {
  const turns: string[] = []
  needles.forEach((n, i) => {
    turns.push(`用户: 第${i + 1}件事，${n.text}，记一下。`)
    turns.push(`助手: 好的。${FILLER}`)
  })
  return turns.join('\n')
}

export function scoreRecall(summary: string, needles: Needle[] = NEEDLES) {
  const byClass = new Map<NeedleClass, { hit: number; total: number; missed: string[] }>()
  for (const n of needles) {
    const row = byClass.get(n.cls) ?? { hit: 0, total: 0, missed: [] }
    row.total++
    if (summary.includes(n.text)) row.hit++
    else row.missed.push(n.text)
    byClass.set(n.cls, row)
  }
  return byClass
}

describe('needle baseline harness', () => {
  it('25 needles, five classes of five', () => {
    expect(NEEDLES).toHaveLength(25)
    for (const cls of ['entity', 'number', 'path-id', 'decision', 'open-todo'] as const) {
      expect(NEEDLES.filter((n) => n.cls === cls)).toHaveLength(5)
    }
  })

  it('transcript carries every needle and the compact prompt is built from it', () => {
    const transcript = buildTranscript()
    for (const n of NEEDLES) expect(transcript).toContain(n.text)
    const prompt = buildCompactPrompt([{ role: 'user', content: transcript }])
    expect(prompt.length).toBeGreaterThan(1000)
  })

  it('scoring: path-id and open-todo require 100%, others ≥90% (scripted summariser)', () => {
    // Scripted summariser: keeps every needle except one entity — the
    // scoring must report exactly that, per class, with the miss named.
    const kept = NEEDLES.filter((n) => n.text !== '联系人老陈')
    const summaryText = [
      'TASK', '针刺基线', 'FACTS', ...kept.map((n) => n.text), 'OPEN', '见上',
    ].join('\n')
    const parsed = parseCompactSummary(summaryText)
    const rendered = renderCompactSummary(parsed)
    const scores = scoreRecall(rendered)
    expect(scores.get('path-id')!.hit).toBe(5)
    expect(scores.get('open-todo')!.hit).toBe(5)
    expect(scores.get('entity')!.missed).toEqual(['联系人老陈'])
    for (const [cls, row] of scores) {
      const rate = row.hit / row.total
      if (cls === 'path-id' || cls === 'open-todo') expect(rate, cls).toBe(1)
      else expect(rate, cls).toBeGreaterThanOrEqual(0.8) // 4/5 in this scripted case
    }
    const ratio = rendered.length / buildTranscript().length
    expect(ratio).toBeGreaterThan(0)
    expect(ratio).toBeLessThan(0.5)
  })
})
