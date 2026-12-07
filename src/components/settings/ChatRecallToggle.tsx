import { useSettingsStore } from '../../stores/settingsStore'
import { useEmbedLane } from '../../hooks/useEmbedLane'
import { laneIsOnThisMachine } from '../../api/embed-availability'
import { InlineToggle } from './InlineToggle'
import { HINWEIS_TEXT } from '../../lib/hinweis'

/**
 * B33: the switch for recall in long chats, under Auto-compact. Off by
 * default. Without a local embedder it cannot be switched on and says why;
 * a stored "on" then simply does nothing (the runner asks the lane again).
 */
export function ChatRecallToggle() {
  const on = useSettingsStore((s) => s.settings.chatRecall === true)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const lane = useEmbedLane(true)
  const usable = lane !== null && laneIsOnThisMachine(lane.lane)
  const why = lane === null
    ? '正在检查本地嵌入模型…'
    : lane.lane === 'ollama-remote'
      ? '你的 Ollama 运行在另一台电脑上。「回忆」只在本机运行，因此保持关闭。'
      : lane.lane === 'none'
        ? '需要本地嵌入模型（nomic-embed-text）。请从文档聊天中安装。'
        : ''

  return (
    <div data-testid="chat-recall-setting" data-usable={usable ? 'yes' : 'no'}>
      <InlineToggle
        label="回忆更早的消息"
        enabled={on && usable}
        onChange={() => { if (usable || on) updateSettings({ chatRecall: !on }) }}
      />
      <div className="t-micro text-gray-500 dark:text-gray-500 leading-relaxed pt-0.5">
        After a compaction, the messages the summary stands for are indexed on this computer. With each new message, the few that relate to it most are sent along word for word, so details the summary dropped are not lost.
        {why && <span className={`block pt-0.5 ${HINWEIS_TEXT.ruhig}`}>{why}</span>}
      </div>
    </div>
  )
}
