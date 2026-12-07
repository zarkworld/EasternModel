import { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, Brain, Check, Folder, FolderOpen, Lock, Monitor, Plus, Settings2, Shield } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { BetaMark } from '../ui/BetaMark'
import { ModalActions, ModalButton } from '../ui/ModalActions'
import { AgentWorkspaceDialog } from '../chat/AgentWorkspaceDialog'
import { useDismissOnEscape } from '../../hooks/useDismissOnEscape'
import { useVoiceStore } from '../../stores/voiceStore'
import { useModelStore } from '../../stores/modelStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useComputerStore } from '../../stores/computerStore'
import { backendCall, isTauri } from '../../api/backend'
import { canUseTools } from '../../lib/tool-support'
import { isThinkingCompatible } from '../../lib/model-compatibility'
import { voiceThinkingLock } from '../../api/voice-brain'
import { newVoiceChat } from '../../api/voice-session'
import { useVoiceSessionStore } from '../../stores/voiceSessionStore'
import type { VoiceWorkScope } from '../../lib/voice/work-scope'
import type { AgentWorkspace } from '../../types/agent-workspace'

/** The honest reason the middle choice cannot be picked. */
export const SANDBOX_REASON = '暂不可用。LU 无法在隔离环境中运行命令，因此不提供。'

function folderName(path: string | undefined): string {
  if (!path) return 'folder'
  const cleaned = path.replace(/[\\/]+$/, '')
  return cleaned.split(/[\\/]/).pop() || cleaned
}

/** Where the files of a voice session live, in a few words. */
function workspaceWords(workspace: AgentWorkspace | null): string {
  return workspace?.kind === 'folder' && workspace.path ? folderName(workspace.path) : 'its own folder'
}

interface Props {
  onOpenSettings: () => void
}

/**
 * The switches of the Voice surface, in one row of equal squares next to the
 * title: settings, Agent, where the agent may work, Thinking, and the plus
 * for a new chat. Every one of them can be moved while a session runs, and
 * the session follows at once.
 */
export function VoiceControls({ onOpenSettings }: Props) {
  const agent = useVoiceStore((s) => s.loopAgent)
  const scope = useVoiceStore((s) => s.loopScope)
  const picked = useVoiceStore((s) => s.loopWorkspace)
  const confirmed = useVoiceStore((s) => s.loopComputerConfirmed)
  const thinking = useVoiceStore((s) => s.loopThinking)
  const update = useVoiceStore((s) => s.updateVoiceSettings)
  const defaultWorkspace = useSettingsStore((s) => s.settings.defaultWorkspace)
  const activeModel = useModelStore((s) => s.activeModel)
  const meta = useModelStore((s) => s.models.find((m) => m.name === s.activeModel))
  // Something to start over from: a session, or what the last one said.
  const fresh = useVoiceSessionStore((s) => s.phase === 'idle' && s.lines.length === 0 && s.tools.length === 0 && s.endNote === null)
  const running = useVoiceSessionStore((s) => s.phase === 'starting' || s.phase === 'live')

  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [folderOpen, setFolderOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  useDismissOnEscape(menuOpen, closeMenu)

  // A click anywhere else closes the menu.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || menuButton.current?.contains(target)) return
      setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])
  // The menu opens with the keyboard on its current choice.
  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [menuOpen])

  // Same question the Agent switch of the chat asks: can this model drive tools.
  const serverTools = meta && 'supportsTools' in meta ? meta.supportsTools : undefined
  const toolsPossible = activeModel ? canUseTools({ name: activeModel, supportsTools: serverTools }) : true
  const agentOn = agent && toolsPossible

  // The Think switch of the chat, with the same words.
  const thinkMode = meta && 'thinkMode' in meta ? meta.thinkMode : undefined
  const lock = voiceThinkingLock({ thinkMode, reasons: isThinkingCompatible(activeModel) })
  const canThink = thinkMode ? thinkMode === 'toggle' : isThinkingCompatible(activeModel)
  const thinkingLocked = lock === 'always' || !canThink
  const thinkingShown = lock === 'always' || (thinking && canThink)
  const thinkingTitle = lock === 'always'
    ? '此模型的思考始终开启。语音不会显示也不会朗读它。'
    : !canThink
      ? '模型不支持思考'
      : thinking
        ? '思考已开启。思考过程会显示但绝不朗读。其长度在语音设置中。'
        : '思考已关闭'

  const workspace = picked ?? defaultWorkspace ?? null
  const where = workspaceWords(workspace)
  const scopeLabel = scope === 'computer' ? 'Whole computer' : 'Workspace only'
  const scopeTitle = !agentOn
    ? '可工作的范围。请先开启代理。'
    : scope === 'computer'
      ? '可工作的范围：整台电脑。任意位置的文件与命令，以及屏幕。'
      : `Where it may work: Workspace only. Files stay in ${where}, commands ask first, no screen.`

  const choose = (next: VoiceWorkScope) => {
    setMenuOpen(false)
    menuButton.current?.focus()
    if (next === scope) return
    if (next === 'computer') {
      if (!confirmed) {
        setConfirmOpen(true)
        return
      }
      allowComputer()
      return
    }
    update({ loopScope: 'workspace' })
    // No run stays out of the file jail, and the next "Whole computer" asks again.
    if (isTauri()) void backendCall('fs_whole_computer_forget').catch(() => {})
  }
  const allowComputer = () => {
    update({ loopScope: 'computer', loopComputerConfirmed: true })
    // The screen is part of the whole computer: computer control goes on with it.
    if (!useComputerStore.getState().enabled) useComputerStore.getState().setEnabled(true)
    setConfirmOpen(false)
  }
  const onMenuKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? [])
    if (items.length === 0) return
    event.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
        : event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
    items[next].focus()
  }

  const itemCls = 'w-full flex items-start gap-2 px-2.5 py-1.5 text-left rounded-md hover:bg-gray-100 dark:hover:bg-white/[0.06] focus:outline-none focus-visible:bg-gray-100 dark:focus-visible:bg-white/[0.08]'
  const ScopeIcon = scope === 'computer' ? Monitor : Folder

  return (
    <div className="flex items-center gap-1" role="toolbar" aria-label="语音控制" data-testid="voice-controls">
      <button type="button" className="lu-control lu-control--icon" onClick={onOpenSettings} aria-label="语音设置" title="语音设置">
        <Settings2 size={12} />
      </button>

      <button
        type="button"
        className="lu-control lu-control--icon"
        onClick={() => update({ loopAgent: !agent })}
        disabled={!toolsPossible}
        aria-pressed={agentOn}
        aria-label="智能体"
        data-testid="voice-agent"
        title={!toolsPossible
          ? '代理不可用：此模型无法使用工具。'
          : agent
            ? '代理已开启。语音可使用工具：网页、文件、命令。点击切换为仅网页搜索的对话。'
            : '代理已关闭。带网页搜索的对话。点击可让语音也能使用文件与命令。'}
      >
        <Bot size={12} />
      </button>

      <div className="relative">
        <button
          ref={menuButton}
          type="button"
          className="lu-control lu-control--icon"
          onClick={() => setMenuOpen((open) => !open)}
          disabled={!agentOn}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`Where it may work: ${scopeLabel}`}
          data-testid="voice-scope"
          data-scope={scope}
          title={scopeTitle}
        >
          <ScopeIcon size={12} />
        </button>
        {menuOpen && (
          <div
            ref={menuRef}
            role="menu"
            aria-label="可用范围"
            onKeyDown={onMenuKey}
            className="absolute left-0 top-full mt-1 z-50 w-72 rounded-lg lu-elevated p-1.5"
          >
            <div className="px-2.5 pt-1 pb-1.5 t-micro text-gray-500 dark:text-gray-400">可用范围</div>
            <button type="button" role="menuitemradio" aria-checked={scope === 'workspace'} className={itemCls} onClick={() => choose('workspace')}>
              <Folder size={13} className="mt-0.5 shrink-0 text-gray-500 dark:text-gray-400" />
              <span className="flex-1 min-w-0">
                <span className="block t-control text-gray-900 dark:text-white">仅工作区</span>
                <span className="block t-micro leading-relaxed text-gray-500 dark:text-gray-400">
                  Files stay in <span className="font-mono">{where}</span>. Commands start there and ask every time. No screen.
                </span>
              </span>
              {scope === 'workspace' && <Check size={12} className="mt-0.5 shrink-0 text-gray-700 dark:text-gray-200" />}
            </button>
            <div
              role="menuitemradio"
              aria-checked={false}
              aria-disabled="true"
              title={SANDBOX_REASON}
              data-testid="voice-scope-sandbox"
              className="w-full flex items-start gap-2 px-2.5 py-1.5 rounded-md opacity-60 cursor-not-allowed"
            >
              <Shield size={13} className="mt-0.5 shrink-0 text-gray-500 dark:text-gray-400" />
              <span className="flex-1 min-w-0">
                <span className="block t-control text-gray-900 dark:text-white">沙盒</span>
                <span className="block t-micro leading-relaxed text-gray-500 dark:text-gray-400">{SANDBOX_REASON}</span>
              </span>
              <Lock size={11} className="mt-0.5 shrink-0 text-gray-500 dark:text-gray-400" />
            </div>
            <button type="button" role="menuitemradio" aria-checked={scope === 'computer'} className={itemCls} onClick={() => choose('computer')}>
              <Monitor size={13} className="mt-0.5 shrink-0 text-gray-500 dark:text-gray-400" />
              <span className="flex-1 min-w-0">
                <span className="block t-control text-gray-900 dark:text-white">整台电脑</span>
                <span className="block t-micro leading-relaxed text-gray-500 dark:text-gray-400">
                  Files and commands in any folder your permissions allow, and the screen.
                </span>
              </span>
              {scope === 'computer' && <Check size={12} className="mt-0.5 shrink-0 text-gray-700 dark:text-gray-200" />}
            </button>
            <div className="my-1 border-t border-gray-200 dark:border-white/[0.08]" />
            <button type="button" role="menuitem" className={itemCls} onClick={() => { setMenuOpen(false); setFolderOpen(true) }}>
              <FolderOpen size={13} className="mt-0.5 shrink-0 text-gray-500 dark:text-gray-400" />
              <span className="flex-1 min-w-0">
                <span className="block t-control text-gray-900 dark:text-white">选择工作区文件夹</span>
                <span className="block t-micro leading-relaxed text-gray-500 dark:text-gray-400 truncate">
                  {workspace?.kind === 'folder' && workspace.path ? workspace.path : 'Now: a folder of its own for every session.'}
                </span>
              </span>
            </button>
          </div>
        )}
      </div>

      <button
        type="button"
        className="lu-control lu-control--icon"
        onClick={() => { if (!thinkingLocked) update({ loopThinking: !thinking }) }}
        disabled={thinkingLocked}
        aria-pressed={thinkingShown}
        aria-label="思考中"
        data-testid="voice-thinking"
        title={thinkingTitle}
      >
        <Brain size={12} />
      </button>

      <button
        type="button"
        className="lu-control lu-control--icon"
        onClick={newVoiceChat}
        disabled={fresh}
        aria-label="新建聊天"
        data-testid="voice-new-chat"
        title={running
          ? '新聊天。本次会话结束并开始新会话。说过的内容仍留在聊天中。'
          : '新聊天。说过的内容仍留在聊天中。'}
      >
        <Plus size={12} />
      </button>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="允许语音控制整台电脑？" maxWidth="max-w-md" ariaLabel="整台电脑">
        <div className="space-y-2 t-body leading-relaxed text-gray-700 dark:text-gray-300">
          <p>开启后，你通过语音提出的请求不再局限于单个文件夹：</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>文件可在你能自行打开的任何文件夹中读取和修改。系统文件夹以及存放密钥和密码的文件夹始终不可访问。</li>
            <li>命令可在任意文件夹中运行，权限由你在「代理权限」中设置。</li>
            <li>The screen can be used: LU looks at it, clicks and types. Computer control is switched on for this. <BetaMark feature="computer-control" /></li>
          </ul>
          <p>
            What protects you stays as it is: LU asks before it uses an app for the first time, asks before anything that sends,
            buys or deletes, never types into a password field, keeps away from the blocked apps, and Stop ends everything at once.
          </p>
          <p className="t-micro text-gray-500 dark:text-gray-400">
            Your system asks once more in a window of its own when a voice session first takes this level after LU was started.
          </p>
        </div>
        <ModalActions>
          <ModalButton variant="quiet" onClick={() => setConfirmOpen(false)}>仅保留工作区</ModalButton>
          <ModalButton variant="primary" onClick={allowComputer}>允许访问整台电脑</ModalButton>
        </ModalActions>
      </Modal>

      {folderOpen && (
        <AgentWorkspaceDialog
          open
          conversationId="voice"
          initialWorkspace={picked}
          onChoose={(next) => { update({ loopWorkspace: next.kind === 'folder' ? next : null }); setFolderOpen(false) }}
          onClose={() => setFolderOpen(false)}
        />
      )}
    </div>
  )
}
