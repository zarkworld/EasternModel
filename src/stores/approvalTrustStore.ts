/**
 * "Approve once, trust this conversation" (3.5.3).
 *
 * The user asked for it plainly: in a conversation, if an approval pops up,
 * approve it once and no approval in that conversation pops up again. The
 * approval card therefore offers 批准并信任本对话 next to the ordinary
 * one-time Approve; choosing it records the conversation id here, and every
 * later approval gate for THAT conversation answers itself yes without a
 * card (lib/approval-queue.ts, stores/codexConfirmStore.ts, the voice
 * bridge). Reject and the timeout change nothing here.
 *
 * Keyed by conversation id and nothing else, on purpose:
 * - a new or switched-to conversation never inherits the trust;
 * - a copy/branch of a trusted conversation does not inherit it either
 *   (copyConversationSideState does not carry this store);
 * - deleting the conversation drops the entry (dropConversationSideState);
 * - it is persisted, so it survives a restart — and because it does, the
 *   composer shows 本对话已信任 with a one-click 撤销 while it stands
 *   (components/chat/ApprovalDialog.tsx ConversationTrustBar).
 *
 * What it never does: it answers "confirm" questions only. A tool the user
 * set to blocked is refused before any gate asks, and the self-gated cards
 * (computer control, settings changes, opening a web address, workflow
 * install) keep asking on their own surface — those are per-action safety
 * questions, not the conversation's tool approvals. The Rust approval
 * guard in position "system" likewise still asks in its system dialog;
 * trust only answers the app's own card (and, in position "on", that yes
 * is what the guard accepts, exactly like a click).
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../lib/storage-quota'
import { isRecord, prop } from '../types/json-guards'

/** The line shown wherever an approval answered itself through trust. */
export const TRUSTED_AUTO_APPROVE_LINE = '本对话已信任，自动批准'

interface ApprovalTrustState {
  /** conversationId → true. Absence is the only "not trusted". */
  trusted: Record<string, true>
  trustConversation: (conversationId: string) => void
  revokeConversation: (conversationId: string) => void
}

/** Only `true` values under non-empty string keys survive a hand edit. */
export function sanitizeTrusted(value: unknown): Record<string, true> {
  if (!isRecord(value)) return {}
  const out: Record<string, true> = {}
  for (const [key, v] of Object.entries(value)) {
    if (key && v === true) out[key] = true
  }
  return out
}

export const useApprovalTrustStore = create<ApprovalTrustState>()(
  persist(
    (set) => ({
      trusted: {},
      trustConversation: (conversationId) =>
        set((s) => {
          if (!conversationId || s.trusted[conversationId]) return s
          return { trusted: { ...s.trusted, [conversationId]: true as const } }
        }),
      revokeConversation: (conversationId) =>
        set((s) => {
          if (!s.trusted[conversationId]) return s
          const next = { ...s.trusted }
          delete next[conversationId]
          return { trusted: next }
        }),
    }),
    {
      name: 'locally-uncensored-approval-trust',
      storage: safeJSONStorage(),
      version: 1,
      migrate: (persisted) => ({
        trusted: sanitizeTrusted(prop(persisted, 'trusted')),
      }) as ApprovalTrustState,
      merge: (persisted, current) => ({
        ...current,
        trusted: sanitizeTrusted(prop(persisted, 'trusted')),
      }),
      partialize: (s) => ({ trusted: s.trusted }),
    },
  ),
)

/** Is this conversation trusted to approve its own tool calls? */
export function isConversationTrusted(conversationId: string | null | undefined): boolean {
  return !!conversationId && useApprovalTrustStore.getState().trusted[conversationId] === true
}
