/**
 * How a continued conversation's history is sent (3.5.2).
 *
 * The compaction checkpoint (lib/compact-summary.ts) already is the
 * incremental-context mechanism: a stored summary stands in for everything
 * up to its anchor, and only the tail after it goes out verbatim. This
 * module adds the user's override and nothing else — no second system.
 *
 * - 'auto' (default, absent setting): summaries apply, auto-compact may
 *   write new ones. Continuing a long task sends summary + tail.
 * - 'full': the whole stored history goes out verbatim. Stored summaries
 *   are not applied and auto-compact does not run (writing a summary that
 *   will not be applied would only cost a slow pass over the history).
 *   The records stay stored, so switching back to 'auto' resumes from
 *   them. The send-window fit still trims mechanically when the history
 *   does not fit the window at all — that is the overflow safety net, and
 *   'full' does not switch it off.
 */

export type ResumeContextMode = 'auto' | 'full'

export function resumeContextModeOf(settings: {
  resumeContextMode?: string
}): ResumeContextMode {
  return settings.resumeContextMode === 'full' ? 'full' : 'auto'
}

/** The compaction records a send applies: all of them in 'auto', none in
 *  'full' (the full history goes out instead). */
export function storedCompactionsForSend<T>(
  settings: { resumeContextMode?: string },
  records: readonly T[] | null | undefined,
): readonly T[] | undefined {
  if (resumeContextModeOf(settings) === 'full') return undefined
  return records ?? undefined
}

/** Whether auto-compact may run at all in this mode. In 'full' a new
 *  summary would never be applied, so writing one is pure cost. A manual
 *  /compact still works; its record applies once the mode is 'auto'. */
export function autoCompactAllowedInMode(settings: {
  resumeContextMode?: string
}): boolean {
  return resumeContextModeOf(settings) !== 'full'
}
