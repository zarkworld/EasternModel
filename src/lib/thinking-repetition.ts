/**
 * A bound on one thought that starts repeating itself.
 *
 * Seen on a self-hosted local model: a single reasoning turn ran to more
 * than ten thousand characters over about seventeen minutes, switching
 * back and forth between the same plans without answering. The agent loop
 * guard only looks at whole rounds, and the periodic loop stop in
 * lib/repetition-stop.ts only sees one passage repeated back to back, so
 * an oscillation with other text in between counted nowhere. The Think
 * budget (lib/think-budget.ts) is the first bound; this is the backstop
 * for a server that ignores the budget field, or a user budget set large
 * on purpose.
 *
 * What counts: the thought is cut into paragraphs and sentences, each
 * segment is normalised (case, whitespace and punctuation dropped, so a
 * restatement that only changed its line breaks or its full stops is the
 * same segment), and two numbers are kept. The repeated share is the
 * portion of segment characters that are a second or later saying of a
 * segment already said. The largest repeat is how often the single most
 * repeated segment stands in the thought. Short segments never count: a
 * heading, a list marker or a two word aside repeated is ordinary text.
 *
 * The thresholds, in non-whitespace characters of thought:
 *
 *  - Under STEER_CHARS nothing fires, however repetitive. A short thought
 *    that restates its plan is not the failure above.
 *  - At STEER_CHARS with a repeated share of STEER_RATIO or more, the
 *    verdict is 'steer': worth logging, and the signal a future caller
 *    could use to nudge, but nothing can be injected into a generation
 *    that is already running, so the provider does not stop here.
 *  - At HALT_CHARS with a repeated share of HALT_RATIO or more, or with
 *    one segment standing MAX_REPEAT times and the steer share already
 *    met, the verdict is 'halt' and stays halted. The second arm stops a
 *    clear oscillation at the steer length instead of paying for the
 *    whole halt length first; it still needs the share, so one quoted
 *    line repeated inside a long, otherwise new thought never halts it.
 *
 * A long thought with no repeated segments never fires at any length.
 * This only ever stops a generation; it never rewrites the thought.
 */

export type ThinkingRepetitionAction = 'ok' | 'steer' | 'halt'

export interface ThinkingRepetitionVerdict {
  action: ThinkingRepetitionAction
  /** Why, in one plain sentence, for steer and halt. */
  reason?: string
  /** Non-whitespace characters of thought seen so far. */
  chars: number
  /** Share of segment characters that repeat an earlier segment, 0 to 1. */
  repeatedRatio: number
  /** How often the most repeated segment stands in the thought. */
  maxRepeat: number
}

/** Thought length where repetition starts to count at all. */
export const THINKING_REPETITION_STEER_CHARS = 6000
/** Repeated share that earns a steer at that length. */
export const THINKING_REPETITION_STEER_RATIO = 0.4
/** Thought length where a high repeated share halts the turn. */
export const THINKING_REPETITION_HALT_CHARS = 9000
/** Repeated share that halts at that length. */
export const THINKING_REPETITION_HALT_RATIO = 0.5
/** One segment standing this often, with the steer share met, also halts. */
export const THINKING_REPETITION_MAX_REPEAT = 4

/** A segment shorter than this, normalised, is never counted. */
const MIN_SEGMENT_CHARS = 12
/** New characters between two looks, so a token at a time stays cheap. */
const EVALUATE_EVERY_CHARS = 256

/** Paragraph and sentence ends, in both scripts the local models write. */
const SEGMENT_END = /[\n。！？!?；;]+/

/** One segment with case, whitespace, punctuation and symbols dropped. */
function normalizeSegment(segment: string): string {
  return segment.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

export class ThinkingRepetitionDetector {
  private text = ''
  private chars = 0
  private sinceEvaluate = 0
  private verdict: ThinkingRepetitionVerdict = { action: 'ok', chars: 0, repeatedRatio: 0, maxRepeat: 0 }
  private halted = false

  /** Feed the next piece of thinking; the verdict for the thought so far. */
  push(chunk: string): ThinkingRepetitionVerdict {
    if (!chunk) return this.verdict
    this.text += chunk
    const added = chunk.replace(/\s+/g, '').length
    this.chars += added
    this.sinceEvaluate += added
    if (this.halted) return { ...this.verdict, chars: this.chars }
    if (this.chars < THINKING_REPETITION_STEER_CHARS) {
      this.verdict = { action: 'ok', chars: this.chars, repeatedRatio: 0, maxRepeat: 0 }
      return this.verdict
    }
    // The first look at the steer length always happens, then one look
    // per EVALUATE_EVERY_CHARS, so the verdict can lag the text by at
    // most that much once it is being watched.
    if (this.verdict.chars >= THINKING_REPETITION_STEER_CHARS && this.sinceEvaluate < EVALUATE_EVERY_CHARS) {
      return { ...this.verdict, chars: this.chars }
    }
    this.sinceEvaluate = 0
    this.verdict = this.evaluate()
    this.halted = this.verdict.action === 'halt'
    return this.verdict
  }

  private evaluate(): ThinkingRepetitionVerdict {
    const counts = new Map<string, number>()
    let segmentChars = 0
    let repeatedChars = 0
    let maxRepeat = 0
    // The last piece is still being written, so it is not a segment yet.
    // A thought that ends mid-sentence simply never counts that tail.
    const segments = this.text.split(SEGMENT_END)
    segments.pop()
    for (const raw of segments) {
      // A run-on paragraph with no sentence end for hundreds of
      // characters is cut at its commas instead, or it could repeat
      // whole plans inside one segment and never be counted.
      const pieces = raw.length > 300 ? raw.split(/[，,、：:]+/) : [raw]
      for (const piece of pieces) {
        const segment = normalizeSegment(piece)
        if (segment.length < MIN_SEGMENT_CHARS) continue
        segmentChars += segment.length
        const seen = (counts.get(segment) ?? 0) + 1
        counts.set(segment, seen)
        if (seen > 1) repeatedChars += segment.length
        if (seen > maxRepeat) maxRepeat = seen
      }
    }
    const repeatedRatio = segmentChars > 0 ? repeatedChars / segmentChars : 0
    const stats = { chars: this.chars, repeatedRatio, maxRepeat }
    const share = `${Math.round(repeatedRatio * 100)}%`
    if (
      (this.chars >= THINKING_REPETITION_HALT_CHARS && repeatedRatio >= THINKING_REPETITION_HALT_RATIO) ||
      (maxRepeat >= THINKING_REPETITION_MAX_REPEAT && repeatedRatio >= THINKING_REPETITION_STEER_RATIO)
    ) {
      return {
        ...stats,
        action: 'halt',
        reason:
          `Generation stopped because the model's thinking kept repeating itself ` +
          `(${share} of it was said before, ${this.chars} characters without an answer). ` +
          `Ask again, or set a smaller Think budget.`,
      }
    }
    if (repeatedRatio >= THINKING_REPETITION_STEER_RATIO) {
      return {
        ...stats,
        action: 'steer',
        reason:
          `The model's thinking is repeating itself ` +
          `(${share} of it was said before, ${this.chars} characters so far).`,
      }
    }
    return { ...stats, action: 'ok' }
  }
}
