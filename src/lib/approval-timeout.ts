/**
 * How long a desktop approval may wait before it answers itself "no".
 *
 * A tool that needs a yes parks its run on a card. Nobody at the desk meant
 * the run parked forever: from outside it looked exactly like a hang, and
 * the only way out was Stop, which also kills everything else the run was
 * doing. The wait is now bounded by a setting: after this many seconds the
 * approval is refused the same way a click on Reject refuses it, and the
 * tool result says so instead of claiming the user said no. 0 keeps the old
 * behaviour, wait as long as it takes.
 *
 * The field is optional in Settings, so an existing profile has no key at
 * all. Absent reads as the default, never as 0: "never asked" and "asked
 * for no timeout" are different answers, and only the second one is stored.
 */

/** The wait a profile that never touched the setting gets. */
export const APPROVAL_TIMEOUT_DEFAULT_S = 60
/** Largest wait the field takes: one hour. 0 (never) goes beyond it. */
export const APPROVAL_TIMEOUT_MAX_S = 3600
/** Inside this many seconds the countdown on the card turns red. */
export const APPROVAL_TIMEOUT_URGENT_S = 10

/** What the tool result and the chat say when the wait ran out. */
export const APPROVAL_TIMEOUT_TEXT = '审批超时已自动拒绝，可在设置调整'

/** The full refusal a gate hands back, for the model and the transcript. */
export const APPROVAL_TIMEOUT_REASON =
  `${APPROVAL_TIMEOUT_TEXT}。该工具未运行，不要原样重试；可询问用户，或换一种方法继续。`

/** Any stored value as whole seconds: 0 (never), or a number in range.
 *  Absent or unreadable reads as the default. */
export function normalizeApprovalTimeoutSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return APPROVAL_TIMEOUT_DEFAULT_S
  const s = Math.trunc(value)
  if (s <= 0) return 0
  return Math.min(APPROVAL_TIMEOUT_MAX_S, s)
}

/** The wait in ms for one approval, 0 = wait forever. */
export function approvalTimeoutMs(settings: { approvalTimeoutSeconds?: unknown }): number {
  return normalizeApprovalTimeoutSeconds(settings.approvalTimeoutSeconds) * 1000
}

/**
 * May the chat move the setting to `next`? Only towards a shorter wait, the
 * same stricter-only rule the permission categories follow: lengthening the
 * wait, or switching it off, is the user's own hand in Settings. A current
 * value of 0 (never) is the loosest there is, so any bound is stricter.
 */
export function approvalTimeoutStricterOrSame(next: unknown, current: unknown): boolean {
  const n = normalizeApprovalTimeoutSeconds(next)
  const c = normalizeApprovalTimeoutSeconds(current)
  if (n === 0) return c === 0
  if (c === 0) return true
  return n <= c
}

/** Whole seconds left until a deadline, never below zero. */
export function approvalSecondsLeft(deadlineAt: number, now: number): number {
  return Math.max(0, Math.ceil((deadlineAt - now) / 1000))
}

/**
 * What the model reads for a refused call, when the refusal was the clock
 * and not the user. Null for every other refusal, whose wording the caller
 * already owns. The timeout must not be reported as a user decision: the
 * model would apologise for a "no" nobody gave and stop asking.
 */
export function approvalTimeoutTextForModel(error: string | undefined): string | null {
  if (!error || !error.includes(APPROVAL_TIMEOUT_TEXT)) return null
  return error.includes('该工具未运行') ? error : APPROVAL_TIMEOUT_REASON
}
