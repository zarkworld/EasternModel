import { useState } from 'react'
import { useSettingsStore } from '../../stores/settingsStore'
import {
  APPROVAL_TIMEOUT_DEFAULT_S, APPROVAL_TIMEOUT_MAX_S, normalizeApprovalTimeoutSeconds,
} from '../../lib/approval-timeout'

/**
 * How long a tool approval may wait before it refuses itself
 * (lib/approval-timeout.ts). The field keeps what is typed until it loses
 * focus, so typing a three-digit wait does not snap on the first digit.
 * An absent key in an existing profile reads as the default here, the same
 * value the runtime uses, so the field never shows empty.
 */
export function ApprovalTimeoutSetting() {
  const stored = useSettingsStore((s) => normalizeApprovalTimeoutSeconds(s.settings.approvalTimeoutSeconds))
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <>
      <div className="flex items-center justify-between gap-3 py-1">
        <span className="text-[0.7rem] text-gray-700 dark:text-gray-400">审批超时（秒）</span>
        <input
          aria-label="审批超时（秒）"
          type="number"
          min={0}
          max={APPROVAL_TIMEOUT_MAX_S}
          value={draft ?? String(stored)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft === null) return
            const n = parseInt(draft, 10)
            // An empty field is not 0; 0 is typed on purpose and means
            // the approval waits as long as it takes.
            updateSettings({
              approvalTimeoutSeconds: Number.isFinite(n)
                ? normalizeApprovalTimeoutSeconds(n)
                : APPROVAL_TIMEOUT_DEFAULT_S,
            })
            setDraft(null)
          }}
          className="w-20 shrink-0 px-1.5 py-0.5 rounded bg-transparent border border-gray-200 dark:border-white/10 text-[0.7rem] text-right text-gray-800 dark:text-gray-200 font-mono focus:outline-none focus:border-gray-400 dark:focus:border-white/20"
        />
      </div>
      <div className="t-micro text-gray-500 dark:text-gray-500 leading-relaxed pt-0.5">
        工具等待批准超过该秒数后自动拒绝，不再无限悬空。0 表示不超时，一直等到你批准或拒绝。默认 {APPROVAL_TIMEOUT_DEFAULT_S} 秒。
      </div>
    </>
  )
}
