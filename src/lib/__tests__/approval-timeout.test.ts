import { describe, it, expect } from 'vitest'
import {
  APPROVAL_TIMEOUT_DEFAULT_S,
  APPROVAL_TIMEOUT_MAX_S,
  APPROVAL_TIMEOUT_REASON,
  APPROVAL_TIMEOUT_TEXT,
  approvalSecondsLeft,
  approvalTimeoutMs,
  approvalTimeoutStricterOrSame,
  approvalTimeoutTextForModel,
  normalizeApprovalTimeoutSeconds,
} from '../approval-timeout'

describe('approval timeout setting', () => {
  it('reads an absent key as the default, never as no timeout', () => {
    // An existing profile has no key; only a stored 0 means "wait forever".
    expect(normalizeApprovalTimeoutSeconds(undefined)).toBe(APPROVAL_TIMEOUT_DEFAULT_S)
    expect(normalizeApprovalTimeoutSeconds(null)).toBe(APPROVAL_TIMEOUT_DEFAULT_S)
    expect(normalizeApprovalTimeoutSeconds('60')).toBe(APPROVAL_TIMEOUT_DEFAULT_S)
    expect(normalizeApprovalTimeoutSeconds(Number.NaN)).toBe(APPROVAL_TIMEOUT_DEFAULT_S)
    expect(approvalTimeoutMs({})).toBe(APPROVAL_TIMEOUT_DEFAULT_S * 1000)
  })

  it('keeps 0 as never and clamps the rest into range', () => {
    expect(normalizeApprovalTimeoutSeconds(0)).toBe(0)
    expect(normalizeApprovalTimeoutSeconds(-5)).toBe(0)
    expect(normalizeApprovalTimeoutSeconds(30)).toBe(30)
    expect(normalizeApprovalTimeoutSeconds(30.9)).toBe(30)
    expect(normalizeApprovalTimeoutSeconds(99_999)).toBe(APPROVAL_TIMEOUT_MAX_S)
    expect(approvalTimeoutMs({ approvalTimeoutSeconds: 0 })).toBe(0)
  })

  it('only lets the chat shorten the wait', () => {
    expect(approvalTimeoutStricterOrSame(30, 60)).toBe(true)
    expect(approvalTimeoutStricterOrSame(60, 60)).toBe(true)
    expect(approvalTimeoutStricterOrSame(120, 60)).toBe(false)
    // Switching the timeout off is loosening, even from the default.
    expect(approvalTimeoutStricterOrSame(0, 60)).toBe(false)
    expect(approvalTimeoutStricterOrSame(0, 0)).toBe(true)
    // From never, any bound is stricter; from absent (the default) it is not.
    expect(approvalTimeoutStricterOrSame(3600, 0)).toBe(true)
    expect(approvalTimeoutStricterOrSame(3600, undefined)).toBe(false)
  })

  it('counts the seconds left on the card', () => {
    expect(approvalSecondsLeft(61_000, 1_000)).toBe(60)
    expect(approvalSecondsLeft(61_000, 60_500)).toBe(1)
    expect(approvalSecondsLeft(61_000, 62_000)).toBe(0)
  })

  it('tells the model the clock refused, not the user', () => {
    expect(approvalTimeoutTextForModel(APPROVAL_TIMEOUT_REASON)).toBe(APPROVAL_TIMEOUT_REASON)
    expect(approvalTimeoutTextForModel(APPROVAL_TIMEOUT_TEXT)).toBe(APPROVAL_TIMEOUT_REASON)
    expect(approvalTimeoutTextForModel('User rejected tool call')).toBeNull()
    expect(approvalTimeoutTextForModel(undefined)).toBeNull()
  })
})
