import { describe, expect, it } from 'vitest'
import {
  shouldResumeTruncation, truncationResumeNote, truncationResumeSteer, TRUNCATION_RESUME_BUDGET,
} from '../turn-cutoff'
import { LOCAL_THINK_HARD_CAP, localThinkBudgetForRequest } from '../../../lib/think-budget'

// 3.5.8: screenshot 2026-12-21, 8192 out spent, no tool call sent, 11K/64K.
describe('truncation auto-resume', () => {
  it('resumes on length with no tool call, within budget', () => {
    expect(shouldResumeTruncation('length', 0, 0)).toBe(true)
    expect(shouldResumeTruncation('length', 0, TRUNCATION_RESUME_BUDGET - 1)).toBe(true)
  })
  it('stops after the budget so a truncating model cannot loop forever', () => {
    expect(shouldResumeTruncation('length', 0, TRUNCATION_RESUME_BUDGET)).toBe(false)
  })
  it('never resumes a turn that sent calls or ended cleanly', () => {
    expect(shouldResumeTruncation('length', 1, 0)).toBe(false)
    expect(shouldResumeTruncation('stop', 0, 0)).toBe(false)
    expect(shouldResumeTruncation('disconnect', 0, 0)).toBe(false)
    expect(shouldResumeTruncation(undefined, 0, 0)).toBe(false)
  })
  it('steer and note name the attempt and the cap', () => {
    expect(truncationResumeSteer(1)).toContain('automatic resume 1 of 3')
    expect(truncationResumeNote(2)).toContain('Resuming automatically (2 of 3)')
  })
})

describe('local think budget default (3.5.8)', () => {
  it('High and Medium default to 2048 on self-hosted llama.cpp', () => {
    expect(LOCAL_THINK_HARD_CAP).toBe(2048)
    expect(localThinkBudgetForRequest('llamacpp', true, 0, 'high')).toBe(2048)
    expect(localThinkBudgetForRequest('llamacpp', true, 0, 'medium')).toBe(2048)
    expect(localThinkBudgetForRequest('llamacpp', true, 0, undefined)).toBe(2048)
  })
  it('a user-set budget still wins, larger or smaller', () => {
    expect(localThinkBudgetForRequest('llamacpp', true, 8192, 'high')).toBe(8192)
    expect(localThinkBudgetForRequest('llamacpp', true, 512, 'high')).toBe(512)
  })
})
