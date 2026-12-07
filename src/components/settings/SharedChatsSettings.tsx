import { Smartphone, X } from 'lucide-react'
import { useChatStore } from '../../stores/chatStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useUIStore } from '../../stores/uiStore'
import { SHARED_CHATS_PHONE_NOTE_LONG } from '../chat/shared-chats-note'

/** The id and title of every shared chat, as a stable string so a streaming
 *  answer does not repaint this list. */
function sharedKey(s: ReturnType<typeof useChatStore.getState>): string {
  return JSON.stringify(s.conversations.filter((c) => c.remoteShared).map((c) => [c.id, c.title]))
}

/**
 * Shared chats in the Remote settings (CHATS-V1.md): whether new chats are
 * shared with the paired phones, and the list "Shared with your phone" with
 * a way to end it per chat.
 */
export function SharedChatsSettings() {
  const shareNew = useSettingsStore((s) => !!s.settings.shareNewChatsWithPhone)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const key = useChatStore(sharedKey)
  const shared = JSON.parse(key) as [string, string][]
  return (
    <div className="space-y-2" data-testid="shared-chats-settings">
      <div className="flex items-center gap-1.5">
        <Smartphone size={12} className="text-gray-500" />
        <span className="t-micro font-medium text-gray-400">已与手机共享</span>
      </div>
      <p className="t-micro text-gray-500 dark:text-gray-600" data-testid="shared-chats-phone-note">{SHARED_CHATS_PHONE_NOTE_LONG}</p>
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={shareNew}
          onChange={(e) => updateSettings({ shareNewChatsWithPhone: e.target.checked })}
          className="mt-0.5"
          aria-label="与已配对手机共享新聊天"
        />
        <span>
          <span className="t-micro text-gray-700 dark:text-gray-300 block">与已配对手机共享新聊天</span>
          <span className="t-micro text-gray-500 dark:text-gray-600 block">共享聊天运行在这台电脑上。手机可以显示它、向它写入，并在手机的权限范围内批准其工具。</span>
        </span>
      </label>
      {shared.length === 0 ? (
        <p className="t-micro text-gray-500 dark:text-gray-600">尚未共享任何聊天。在聊天中使用「在手机上继续」，或在聊天列表中打开其菜单。</p>
      ) : (
        <ul className="space-y-1">
          {shared.map(([id, title]) => (
            <li key={id} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { useChatStore.getState().setActiveConversation(id); useUIStore.getState().setView('chat') }}
                className="flex-1 min-w-0 text-left t-micro text-gray-700 dark:text-gray-300 truncate hover:underline"
                title={title}
              >
                {title || '未命名聊天'}
              </button>
              <button
                type="button"
                onClick={() => useChatStore.getState().setRemoteShared(id, false)}
                className="flex items-center gap-1 t-micro text-gray-500 hover:text-red-500"
                aria-label={`Stop sharing ${title || 'this chat'} with your phone`}
              >
                <X size={11} /> Stop sharing
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
