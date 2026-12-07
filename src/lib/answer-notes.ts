// One source of truth for what the UI says when an assistant turn did NOT end
// on the model's own terms. Both the single-model path and the group path go
// through here so the wording never drifts (2026-08-08: a length-cut in a
// group turn used to show a generic "didn't return a visible answer", with no
// hint that the token budget ran out; and a cut answer carried no marker at all,
// while the benchmark screen has always flagged cut-offs).

import { isMobile } from './device-kind'
import { MODEL_SWITCH_FINISH } from './model-switch-stop'
import { AGENT_LOOP_STOP_SENTENCE, AGENT_RUN_LIMIT_SENTENCE, CLOUD_AGENT_LOOP, CLOUD_AGENT_RUN_LIMIT } from './agent-core/cloud-agent-stop'

/** Short badge label for a turn the model did not finish on its own terms.
 *  null for a clean stop, so the caller renders nothing. */
/** Written into an answer that ended on a broken stream before any text. The phone replaces it for a model on the device, where no network is involved. */
export const DISCONNECT_WITHOUT_ANSWER = '模型回答完成前连接中断。请检查网络后重试。'

export function truncationNotice(finishReason?: string): string | null {
  if (finishReason === 'length') return 'Cut off at the length limit'
  if (finishReason === 'disconnect') return 'Connection dropped before the end'
  if (finishReason === MODEL_SWITCH_FINISH) return 'Stopped because you switched to another model'
  // LU Cloud ended the agent run (agent-core/cloud-agent-stop.ts).
  if (finishReason === CLOUD_AGENT_LOOP) return 'Agent stopped because it kept repeating the same steps'
  if (finishReason === CLOUD_AGENT_RUN_LIMIT) return 'Agent stopped at the step limit of one run'
  return null
}

/** Explanation to place in an assistant bubble that produced no visible answer.
 *  `captured` = some reasoning was kept; `keepThinking` = Thinking is on. */
// The phone names the setting as its own screens do: "Max length", in the options of the chat
// (acceptance on the small iPhone, N16: the hint named a setting the app does not have).
export function emptyAnswerExplanation(opts: {
  finishReason?: string
  captured: boolean
  keepThinking: boolean
}): string {
  const { finishReason, captured, keepThinking } = opts
  if (finishReason === 'length') {
    return captured
      ? '模型把全部 token 预算用在思考上，始终没有写出回答。请重试（推理不确定），或对这个问题关闭「思考」。'
      : `The model hit its token limit before writing an answer. Try again, or ${isMobile() ? 'raise Max length in the options of this chat' : 'raise Max Tokens in Settings'}.`
  }
  if (finishReason === MODEL_SWITCH_FINISH) {
    return '因你在本回答写出前切换到其他模型而停止。重新发送消息即可由当前选中的模型回答。'
  }
  if (finishReason === CLOUD_AGENT_LOOP) return AGENT_LOOP_STOP_SENTENCE
  if (finishReason === CLOUD_AGENT_RUN_LIMIT) return AGENT_RUN_LIMIT_SENTENCE
  if (finishReason === 'disconnect') {
    return DISCONNECT_WITHOUT_ANSWER
  }
  return captured && keepThinking
    ? '模型思考完毕但始终没有写出回答。请重试，或对这个问题关闭「思考」。'
    : "I didn't return a visible answer that time, please try again."
}
