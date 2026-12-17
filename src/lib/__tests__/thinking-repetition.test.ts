/**
 * Thinking repetition (lib/thinking-repetition.ts): one thought that
 * oscillates between the same plans must be caught, a long thought that
 * keeps saying new things must not, and a short thought never counts.
 *
 * Run: npx vitest run src/lib/__tests__/thinking-repetition.test.ts
 */
import { describe, it, expect } from 'vitest'
import { ThinkingRepetitionDetector } from '../thinking-repetition'

const PLAN_A = '方案甲先检查输入边界条件，再处理中间状态转换，最后核对输出格式是否完整无误。'
const PLAN_B = '方案乙先拆分处理步骤，再逐段验证中间结果，最后合并并检查整体一致性问题。'

/** A segment that occurs once: every index makes a different sentence. */
const unique = (i: number) =>
  `第${i}项检查关注变量${i}在条件${i + 100}下的变化趋势，以及它和其余各项之间的相互影响关系，` +
  `同时还要核对边界取值和异常路径下结果是否仍然成立。`

const uniques = (n: number, from = 0) => Array.from({ length: n }, (_, k) => unique(from + k)).join('\n')
const oscillate = (rounds: number) => Array.from({ length: rounds }, () => `${PLAN_A}\n${PLAN_B}`).join('\n')

describe('ThinkingRepetitionDetector', () => {
  it('a normal long thought with no repeats stays ok at any length', () => {
    const d = new ThinkingRepetitionDetector()
    const verdict = d.push(uniques(180))
    expect(verdict.chars).toBeGreaterThan(9000)
    expect(verdict.action).toBe('ok')
    expect(verdict.repeatedRatio).toBe(0)
    expect(verdict.maxRepeat).toBe(1)
  })

  it('a short thought never triggers, however repetitive', () => {
    const d = new ThinkingRepetitionDetector()
    const verdict = d.push(oscillate(20))
    expect(verdict.chars).toBeLessThan(6000)
    expect(verdict.action).toBe('ok')
  })

  it('steers past the steer length when a large share was said before', () => {
    // Sixty new segments, then forty-two of them said again: about 41%
    // of the thought is a repeat, nothing stands more than twice, and
    // the halt length is not reached, so this is a steer and not a halt.
    const d = new ThinkingRepetitionDetector()
    const verdict = d.push(`${uniques(60)}\n${uniques(42)}`)
    expect(verdict.chars).toBeGreaterThanOrEqual(6000)
    expect(verdict.chars).toBeLessThan(9000)
    expect(verdict.repeatedRatio).toBeGreaterThanOrEqual(0.4)
    expect(verdict.repeatedRatio).toBeLessThan(0.5)
    expect(verdict.maxRepeat).toBe(2)
    expect(verdict.action).toBe('steer')
    expect(verdict.reason).toContain('repeating itself')
  })

  it('halts past the halt length when half the thought was said before', () => {
    // Every segment stands three times, so the halt is the share at the
    // halt length, not the single-segment arm.
    const d = new ThinkingRepetitionDetector()
    const verdict = d.push(`${uniques(60)}\n${uniques(60)}\n${uniques(60)}`)
    expect(verdict.chars).toBeGreaterThanOrEqual(9000)
    expect(verdict.repeatedRatio).toBeGreaterThanOrEqual(0.5)
    expect(verdict.maxRepeat).toBe(3)
    expect(verdict.action).toBe('halt')
    expect(verdict.reason).toContain('kept repeating itself')
  })

  it('halts an oscillation between two plans before the halt length', () => {
    const d = new ThinkingRepetitionDetector()
    const verdict = d.push(oscillate(100))
    expect(verdict.chars).toBeGreaterThanOrEqual(6000)
    expect(verdict.chars).toBeLessThan(9000)
    expect(verdict.maxRepeat).toBeGreaterThanOrEqual(4)
    expect(verdict.action).toBe('halt')
  })

  it('counts a restatement that only changed punctuation and spacing', () => {
    const variantA = '方案甲先检查输入边界条件 再处理中间状态转换 最后核对输出格式是否完整无误！'
    const variantB = '方案乙先拆分处理步骤；再逐段验证中间结果；最后合并并检查整体一致性问题？'
    const text = Array.from({ length: 50 }, () => `${PLAN_A}\n${PLAN_B}\n${variantA}\n${variantB}`).join('\n')
    const verdict = new ThinkingRepetitionDetector().push(text)
    expect(verdict.maxRepeat).toBeGreaterThanOrEqual(4)
    expect(verdict.action).toBe('halt')
  })

  it('short repeated asides inside a long new thought do not count', () => {
    const d = new ThinkingRepetitionDetector()
    const text = Array.from({ length: 120 }, (_, i) => `好的。\n${unique(i)}`).join('\n')
    const verdict = d.push(text)
    expect(verdict.chars).toBeGreaterThanOrEqual(6000)
    expect(verdict.action).toBe('ok')
    expect(verdict.repeatedRatio).toBe(0)
  })

  it('catches the oscillation when it arrives a piece at a time, and stays halted', () => {
    const d = new ThinkingRepetitionDetector()
    const text = oscillate(120)
    const actions: string[] = []
    let verdict = d.push('')
    for (let at = 0; at < text.length; at += 53) {
      verdict = d.push(text.slice(at, at + 53))
      actions.push(verdict.action)
      if (verdict.action === 'halt') break
    }
    expect(actions[0]).toBe('ok')
    expect(verdict.action).toBe('halt')
    expect(verdict.chars).toBeLessThan(9000)
    // Halted is halted: new text after it does not reopen the turn.
    expect(d.push(uniques(20, 500)).action).toBe('halt')
  })

  it('a steer can clear again when the thought moves on to new ground', () => {
    const d = new ThinkingRepetitionDetector()
    expect(d.push(`${uniques(60)}\n${uniques(42)}`).action).toBe('steer')
    const verdict = d.push(`\n${uniques(80, 200)}`)
    expect(verdict.repeatedRatio).toBeLessThan(0.4)
    expect(verdict.action).toBe('ok')
  })
})
