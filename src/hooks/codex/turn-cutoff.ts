import type { PlanGap } from '../../lib/plan-reconcile'
import { isMobile } from '../../lib/device-kind'

/**
 * Ein Zug, den das Modell nicht selbst beendet hat, und der Satz dafuer.
 *
 * Fehler D, Symptom 2 (Discord 08.09.2026, Ollama, Code
 * Reiter): "the plan hangs at step 2". Laeuft ein Zug in die Token Grenze,
 * kommt er OHNE Werkzeugaufruf zurueck, und die Schleife in useCodex.ts kann
 * ihn von einem Modell, das fertig ist, nicht unterscheiden: sie faellt durch
 * `break-no-toolcalls` und der Lauf endet wortlos. Der Plan steht danach genau
 * auf dem Schritt, an dem er stand.
 *
 * Der Grund lag die ganze Zeit auf der Leitung. Ollama schickt ihn als
 * `done_reason: "length"`, `wire.ts` liest ihn aus, der regulaere Chat gibt ihn
 * als `finishReason` weiter und erklaert ihn dem Nutzer
 * (lib/answer-notes.ts). Nur der Transport des Coding Agenten warf ihn weg.
 *
 * Eigener Satz statt `emptyAnswerExplanation`: dort geht es um eine Antwort,
 * die nie geschrieben wurde, hier um einen LAUF, der auf einem benannten
 * Schritt stehenbleibt. Der offene Schritt gehoert in den Satz, denn er ist
 * das Einzige, was der Nutzer danach wieder aufgreifen kann.
 *
 * Reine Funktion, damit der Wortlaut pruefbar ist: der Rest dieser Weiche
 * steckt in einem `useCallback`, den kein Test von aussen erreicht.
 */
export function codexCutoffNote(finishReason: string | undefined, gap: PlanGap | null): string | null {
  if (finishReason === 'disconnect') {
    // Same wordless end as 'length', different cause: the stream died (idle
    // watchdog, proxy cut, no [DONE]) before the turn finished, and the
    // half-written call it was carrying was dropped rather than run
    // (dropCutOffCall below, and the providers flush nothing on disconnect).
    // Without this sentence the run just stops on its open step.
    const head = 'The connection dropped in the middle of this step, so the tool call it was writing was discarded instead of run half-finished.'
    const tail = 'Check the connection, then send "continue".'
    return gap
      ? `${head} The plan stands at ${gap.done} of ${gap.total}, still open: "${gap.next}". ${tail}`
      : `${head} ${tail}`
  }
  if (finishReason !== 'length') return null
  const head = 'The model ran out of tokens in the middle of this step, so it never sent the next tool call.'
  // The phone names the setting as its own screens do (acceptance on the small iPhone, N16).
  const tail = isMobile()
    ? 'Raise Max length in the options of this chat, or give the model a larger context, then send "continue".'
    : 'Raise Max Tokens in Settings, or give the model a larger context, then send "continue".'
  return gap
    ? `${head} The plan stands at ${gap.done} of ${gap.total}, still open: "${gap.next}". ${tail}`
    : `${head} ${tail}`
}

/**
 * The call a cut-off turn was writing when the limit hit.
 *
 * Bug hunt 01.10.2026 (A2). A turn that ends on 'length' can carry a tool call
 * whose arguments stop in the middle: a file_write with half the file, a shell
 * command without its end. Every path that builds calls repairs what it gets
 * (safeParseArgs, repairJson, a closed-off <tool_call>, the loose parser), so
 * the half call came out valid and ran: half a file on disk, reported as
 * written. Output is written in order, so only the LAST call can be the one
 * that was cut; the ones before it were finished before the model moved on.
 * The last one is dropped even when it happens to be whole, because nothing on
 * the wire says which, and one call written again costs less than half a file.
 *
 * 'disconnect' is the same cut with a different cause — idle watchdog, proxy
 * FIN without [DONE], no finish_reason ever sent — and gets the same drop.
 * The OpenAI/Anthropic providers already flush NO native calls on disconnect,
 * so this gate is what covers the calls rebuilt from the turn's own text
 * (Hermes <tool_call>, the loose recovery) and any transport that still hands
 * its accumulation over; without it those ran with truncated arguments.
 */
export function dropCutOffCall<T>(calls: T[], finishReason: string | undefined): { calls: T[]; dropped: T | null } {
  if ((finishReason !== 'length' && finishReason !== 'disconnect') || calls.length === 0) return { calls, dropped: null }
  return { calls: calls.slice(0, -1), dropped: calls[calls.length - 1] }
}

/**
 * Truncation auto-resume (3.5.8, ringo screenshot 2026-12-21): a turn that
 * ends on finish_reason "length" with NO tool call used to end the run and
 * ask the user to send "continue" by hand, even though the context had room
 * (11K/64K) and only the output cap was spent, mostly on thinking. The loop
 * now resumes by itself, bounded: at most TRUNCATION_RESUME_BUDGET resumes
 * per run, each one visible as a status block and logged. The resume round
 * runs with thinking forced off in the agent loop, so the budget goes to the
 * tool call or the answer instead of another thought. After the budget the
 * old cutoff note stands, so a model that truncates forever still stops.
 */
export const TRUNCATION_RESUME_BUDGET = 3

export function shouldResumeTruncation(
  finishReason: string | undefined,
  toolCallCount: number,
  resumesUsed: number,
): boolean {
  return finishReason === 'length' && toolCallCount === 0 && resumesUsed < TRUNCATION_RESUME_BUDGET
}

export function truncationResumeSteer(attempt: number): string {
  return `Your previous step ran out of output tokens before you sent a tool call or finished the answer (automatic resume ${attempt} of ${TRUNCATION_RESUME_BUDGET}). Do not repeat your thinking. Continue the task now: emit the next tool call directly, or write the final answer if the task is done. Keep any reasoning brief.`
}

export function truncationResumeNote(attempt: number): string {
  return `Output limit hit before a tool call was sent. Resuming automatically (${attempt} of ${TRUNCATION_RESUME_BUDGET}), thinking off for the resume round.`
}
