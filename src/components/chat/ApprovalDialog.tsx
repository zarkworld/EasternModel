import { motion, AnimatePresence } from 'framer-motion'
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AgentToolCall } from '../../types/agent-mode'
import { MOTION_S } from '../ui/motion'
import { askingWord } from '../status/run-status'
import { toolRegistry } from '../../api/mcp/tool-registry'
import { approvalDeadlineFor, subscribeApprovals } from '../../lib/approval-queue'
import { APPROVAL_TIMEOUT_URGENT_S, approvalSecondsLeft } from '../../lib/approval-timeout'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { useChatStore } from '../../stores/chatStore'
import { TRUSTED_AUTO_APPROVE_LINE, useApprovalTrustStore } from '../../stores/approvalTrustStore'

interface Props {
  toolCall: AgentToolCall
  onApprove: () => void
  onReject: () => void
  /** 批准并信任本对话 (3.5.3): approve this call and every later approval
   *  in this conversation without a card. Absent on surfaces that do not
   *  offer it (voice). */
  onApproveTrust?: () => void
  /**
   * A surface that is not the chat says who asks, as a whole sentence in
   * place of "Approve" and the words after it (Voice: "Voice wants to change
   * a file. Nothing happens until you answer.").
   */
  question?: string
}

/**
 * Inline tool-call approval strip rendered directly above the ChatInput.
 *
 * History: this used to be a centred modal with a colour-coded amber/green/red
 * palette and a dimmed backdrop. Per user feedback ("ohne Farben, kleiner,
 * sauberer, professioneller. eventuell in den chat einarbeiten") it is now a
 * compact monochrome row that sits inline in the chat instead of pulling
 * focus into a modal — readable at a glance, dismissible without breaking
 * flow.
 *
 * Keyboard shortcuts (Enter approves, Escape rejects) are NOT bound here.
 * ChatView owns that layer so the shortcuts also work while the inline
 * buttons on the tool block are off screen; a second listener here would
 * answer TWO queued approvals on one keypress, silently approving a tool the
 * user never saw. Args expand inline via the chevron button if the user wants
 * to inspect what the agent is about to run.
 *
 * What is about to happen stands in words ("change a file"), from the same
 * table as the run status. The tool's own name read like a debug line here
 * ("APPROVE file_write"); it is the tooltip of the words, and the tool block
 * in the transcript still carries it.
 */
/**
 * The seconds left before this approval refuses itself
 * (lib/approval-timeout.ts), counting down on the card so the deadline is
 * never a surprise. Quiet grey until the last seconds, then red — the two
 * tones lib/hinweis.ts allows. With no deadline (the setting is 0, or a
 * surface that does not bound its wait) it renders nothing.
 *
 * The deadline comes from the queue entry for `toolCallId`, unless the
 * caller hands one in (the Code tab's card, whose queue is its own store).
 */
export function ApprovalCountdown({ toolCallId, deadlineAt: given }: {
  toolCallId?: string
  deadlineAt?: number | null
}) {
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const [queued, setQueued] = useState<number | null>(() =>
    toolCallId ? approvalDeadlineFor(activeConversationId, toolCallId) : null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!toolCallId || given !== undefined) return
    const sync = () => setQueued(approvalDeadlineFor(activeConversationId, toolCallId))
    sync()
    return subscribeApprovals(sync)
  }, [toolCallId, given, activeConversationId])

  const deadlineAt = given !== undefined ? given : queued
  useEffect(() => {
    if (!deadlineAt) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [deadlineAt])

  if (!deadlineAt) return null
  const left = approvalSecondsLeft(deadlineAt, now)
  if (left <= 0 && now - deadlineAt > 2000) return null
  const urgent = left <= APPROVAL_TIMEOUT_URGENT_S
  return (
    <span
      data-testid="approval-countdown"
      className={`shrink-0 t-micro tabular-nums ${urgent ? `${HINWEIS_TEXT.fehler} font-medium` : HINWEIS_TEXT.ruhig}`}
    >
      {left}s 后自动拒绝
    </span>
  )
}

export function ApprovalDialog({ toolCall, onApprove, onReject, onApproveTrust, question }: Props) {
  const [argsOpen, setArgsOpen] = useState(false)
  // A tool of an external MCP server says whose it is: "use Notes: search"
  // instead of the generic "use a tool" (M1).
  const shownName = toolRegistry.displayName(toolCall.toolName)
  const asking = shownName === toolCall.toolName ? askingWord(toolCall.toolName) : `use ${shownName}`

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={toolCall.id}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        transition={{ duration: MOTION_S.fast }}
        className="mb-1.5 rounded-md border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.025] overflow-hidden"
      >
        <div className="flex items-center gap-2 px-2.5 py-1.5">
          {question ? (
            <span data-testid="approval-what" title={shownName} className="t-micro leading-snug text-gray-700 dark:text-gray-300 flex-1 min-w-0 break-words">
              {question}
            </span>
          ) : (
            <>
              <span className="text-[0.55rem] uppercase tracking-wider text-gray-500 dark:text-gray-500 font-medium">
                Approve
              </span>
              <span data-testid="approval-what" title={shownName} className="t-micro text-gray-700 dark:text-gray-300 font-medium truncate flex-1 min-w-0">
                {asking}
              </span>
            </>
          )}
          <button
            onClick={() => setArgsOpen((v) => !v)}
            title={argsOpen ? '隐藏参数' : '显示参数'}
            className="shrink-0 p-0.5 rounded text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            <ChevronDown
              size={11}
              className={'transition-transform ' + (argsOpen ? 'rotate-180' : '')}
            />
          </button>
          <ApprovalCountdown toolCallId={toolCall.id} />
          <div className="shrink-0 flex items-center gap-1 ml-1">
            <button
              onClick={onReject}
              className="px-2 py-0.5 rounded t-micro text-gray-600 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/5 border border-gray-200 dark:border-white/10 transition-colors"
            >
              Reject
            </button>
            <button
              onClick={onApprove}
              className="px-2 py-0.5 rounded t-micro text-gray-800 dark:text-gray-100 bg-gray-100 dark:bg-white/10 hover:bg-gray-200 dark:hover:bg-white/15 border border-gray-300 dark:border-white/15 transition-colors font-medium"
            >
              Approve
            </button>
            {onApproveTrust && (
              <button
                onClick={onApproveTrust}
                data-testid="approval-trust"
                title="批准这次，此后本对话的所有审批自动批准，不再弹出。只对本对话有效，可在输入框上方撤销。"
                className="px-2 py-0.5 rounded t-micro text-gray-800 dark:text-gray-100 hover:bg-black/5 dark:hover:bg-white/5 border border-gray-300 dark:border-white/15 transition-colors"
              >
                批准并信任本对话
              </button>
            )}
          </div>
          <span className="hidden sm:inline shrink-0 text-[0.5rem] text-gray-400 dark:text-gray-600 font-mono ml-1">
            ⏎ / Esc
          </span>
        </div>

        <AnimatePresence>
          {argsOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: MOTION_S.base }}
              className="overflow-hidden border-t border-gray-200 dark:border-white/[0.06]"
            >
              <pre className="text-[0.55rem] leading-relaxed text-gray-600 dark:text-gray-400 px-2.5 py-1.5 max-h-[180px] overflow-auto scrollbar-thin whitespace-pre-wrap break-words">
                {`${shownName}\n${JSON.stringify(toolCall.args, null, 2)}`}
              </pre>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </AnimatePresence>
  )
}

/**
 * The standing sign of conversation trust (3.5.3): while the active
 * conversation is trusted, this line sits above the composer saying
 * approvals answer themselves, with the one-click 撤销 that ends it.
 * Trust is persisted across restarts, so it must never be invisible.
 * Monochrome like the approval card; no amber.
 */
export function ConversationTrustBar() {
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const trusted = useApprovalTrustStore((s) =>
    !!activeConversationId && s.trusted[activeConversationId] === true)
  const revoke = useApprovalTrustStore((s) => s.revokeConversation)
  if (!trusted || !activeConversationId) return null
  return (
    <div
      data-testid="conversation-trust-bar"
      className="mb-1.5 flex items-center gap-2 rounded-md border border-gray-200 dark:border-white/[0.08] bg-gray-50 dark:bg-white/[0.025] px-2.5 py-1.5"
    >
      <span className="t-micro text-gray-700 dark:text-gray-300 flex-1 min-w-0">
        {TRUSTED_AUTO_APPROVE_LINE}（只对本对话有效）
      </span>
      <button
        onClick={() => revoke(activeConversationId)}
        data-testid="conversation-trust-revoke"
        title="撤销后，本对话的审批恢复逐次弹出"
        className="shrink-0 px-2 py-0.5 rounded t-micro text-gray-600 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/5 border border-gray-200 dark:border-white/10 transition-colors"
      >
        撤销信任
      </button>
    </div>
  )
}
