/**
 * "Approve once, trust globally" (3.5.4; per-conversation in 3.5.3).
 *
 * The user asked for it plainly, twice: approve an approval once and no
 * approval pops up again — and a NEW conversation inherits it too
 * (2026-12-20: 审批只审批一次、以后所有审批不弹，且新对话也可继承).
 * The approval card therefore offers 批准并信任 next to the ordinary
 * one-time Approve; choosing it flips this one global switch, and every
 * later approval gate answers itself yes without a card — in this
 * conversation, a switched-to one, a brand-new one, and after a restart
 * (lib/approval-queue.ts, stores/codexConfirmStore.ts, the voice bridge).
 * Reject and the timeout change nothing here. The composer shows
 * 已全局信任，自动批准 with a one-click 撤销 while it stands, in every
 * conversation (components/chat/ApprovalDialog.tsx GlobalTrustBar);
 * revoking restores card-by-card asking everywhere.
 *
 * Migration from 3.5.3: the old persisted shape was
 * `trusted: Record<conversationId, true>`. Those records are NOT upgraded
 * to global trust — the user trusted those conversations, never the whole
 * app, so the switch starts off and the first 批准并信任 click turns it
 * on. The old key is dropped on the next persist write (version 2).
 *
 * What it never does: it answers "confirm" questions only. A tool the user
 * set to blocked is refused before any gate asks (or queues with
 * neverAutoApprove), and the self-gated cards (computer control, settings
 * changes, opening a web address, workflow install) keep asking on their
 * own surface — those are per-action safety questions, not tool
 * approvals. The Rust approval guard in position "system" likewise still
 * asks in its system dialog; trust only answers the app's own card (and,
 * in position "on", that yes is what the guard accepts, exactly like a
 * click).
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../lib/storage-quota'
import { prop } from '../types/json-guards'

/** The line shown wherever an approval answered itself through trust. */
export const TRUSTED_AUTO_APPROVE_LINE = '已全局信任，自动批准'

interface ApprovalTrustState {
  /** The one global switch. False is the only "not trusted". */
  globalTrust: boolean
  trustGlobally: () => void
  revokeGlobalTrust: () => void
}

/** Only a literal `true` survives a hand edit — and the 3.5.3 per-
 *  conversation `trusted` record deliberately does not count. */
export function sanitizeGlobalTrust(persisted: unknown): boolean {
  return prop(persisted, 'globalTrust') === true
}

export const useApprovalTrustStore = create<ApprovalTrustState>()(
  persist(
    (set) => ({
      globalTrust: false,
      trustGlobally: () =>
        set((s) => (s.globalTrust ? s : { globalTrust: true })),
      revokeGlobalTrust: () =>
        set((s) => (s.globalTrust ? { globalTrust: false } : s)),
    }),
    {
      name: 'locally-uncensored-approval-trust',
      storage: safeJSONStorage(),
      version: 2,
      migrate: (persisted) => ({
        globalTrust: sanitizeGlobalTrust(persisted),
      }) as ApprovalTrustState,
      merge: (persisted, current) => ({
        ...current,
        globalTrust: sanitizeGlobalTrust(persisted),
      }),
      partialize: (s) => ({ globalTrust: s.globalTrust }),
    },
  ),
)

/** Has the user trusted approvals globally (every conversation, new ones
 *  included, across restarts)? */
export function isGloballyTrusted(): boolean {
  return useApprovalTrustStore.getState().globalTrust === true
}
