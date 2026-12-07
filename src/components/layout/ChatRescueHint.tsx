import { useEffect, useState } from 'react'
import { useChatStore } from '../../stores/chatStore'
import { isTauri } from '../../api/backend'
import {
  restorableChatIds, restoreChatsFromBackup, decideRescueHint, rememberDismissed,
} from '../../lib/chat-rescue'
import { installDeletionNote } from '../../lib/chat-deletion-note'

/** After the restore at launch has had its turn (it may reload the window). */
const LOOK_AFTER_MS = 4000

/**
 * The hint at launch (3.0.10): the backup files hold chats the chat list does
 * not. It only says so; the chats come back when the user presses Restore.
 * See lib/chat-rescue.ts for when it shows.
 */
export function ChatRescueHint() {
  const importConversations = useChatStore((s) => s.importConversations)
  // A chat that leaves the list from here on was deleted on purpose: the restore does not offer it back (C46).
  // The shell mounts this once for the whole session.
  useEffect(() => { installDeletionNote() }, [])
  const [offered, setOffered] = useState<string[]>([])
  const count = offered.length
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    if (!isTauri()) return
    let gone = false
    const look = async () => {
      await new Promise<void>((resolve) => {
        if (useChatStore.persist.hasHydrated()) resolve()
        else useChatStore.persist.onFinishHydration(() => resolve())
      })
      await new Promise((r) => setTimeout(r, LOOK_AFTER_MS))
      if (gone) return
      const live = () => useChatStore.getState().conversations
      const ids = await restorableChatIds(live)
      const storage = typeof localStorage !== 'undefined' ? localStorage : null
      if (!gone && decideRescueHint(live().length, ids, storage)) setOffered(ids)
    }
    look().catch(() => { /* no hint is the old behaviour */ })
    return () => { gone = true }
  }, [])

  if (count === 0 && !done) return null

  const dismiss = () => {
    // A26: for these chats, until one goes missing that was not among them.
    rememberDismissed(typeof localStorage !== 'undefined' ? localStorage : null, offered)
    setOffered([])
    setDone(null)
  }

  const restore = async () => {
    setBusy(true)
    try {
      const added = await restoreChatsFromBackup(() => useChatStore.getState().conversations, importConversations)
      setOffered([])
      setDone(`已从备份恢复 ${added} 个聊天。`)
    } catch (err) {
      setDone(err instanceof Error ? err.message:'无法读取备份。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="chat-rescue-hint" className="mx-2 mt-2 flex items-start gap-2 rounded-lg border border-gray-300 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2">
      <p role="status" className="flex-1 t-micro leading-snug text-gray-700 dark:text-gray-200">
        {done ?? `你的备份中有 ${count} 个聊天不在聊天列表中。是否恢复？这里已有的聊天保持原样。`}
      </p>
      {!done && (
        <button
          onClick={() => void restore()}
          disabled={busy}
          className="shrink-0 t-micro font-medium text-gray-900 dark:text-white hover:underline disabled:opacity-50"
        >
          {busy ? '正在恢复…' : '恢复'}
        </button>
      )}
      <button
        onClick={dismiss}
        className="shrink-0 t-micro text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
      >
        {done ? '关闭' : '忽略'}
      </button>
    </div>
  )
}
