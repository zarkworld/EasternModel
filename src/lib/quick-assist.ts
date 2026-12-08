/**
 * 全局快捷唤起浮窗（Quick Ask）与系统级划词助手纯逻辑及同步启动器。
 */
import { v4 as uuid } from 'uuid'
import { backendCall, isTauri } from '../api/backend'
import { useSettingsStore } from '../stores/settingsStore'

export const DEFAULT_QUICK_ASK_SHORTCUT = 'Alt+Space'
export const DEFAULT_SELECTION_SHORTCUT = 'Alt+Q'
export const QUICK_ASK_OPEN_EVENT = 'quick-assist://open'
export const QUICK_ASK_HANDOFF_EVENT = 'quick-assist://handoff'

export interface SelectionAction {
  id: 'translate' | 'explain' | 'summarize' | 'polish'
  label: string
  promptPrefix: string
}

export const SELECTION_ACTIONS: readonly SelectionAction[] = [
  {
    id: 'translate',
    label: '翻译',
    promptPrefix: '请将以下内容自然流畅地翻译为简体中文（若原文已是中文则翻译为地道英文），直接输出译文：\n\n',
  },
  {
    id: 'explain',
    label: '解释',
    promptPrefix: '请用简洁清晰、通俗易懂的中文解释以下内容的核心含义与关键点：\n\n',
  },
  {
    id: 'summarize',
    label: '总结',
    promptPrefix: '请用 3 至 5 条精炼要点提炼以下内容的核心信息：\n\n',
  },
  {
    id: 'polish',
    label: '润色',
    promptPrefix: '请在不改变原意的前提下优化以下文本的表达，使其更清晰、专业、有条理，直接给出改写结果：\n\n',
  },
]

/** 根据划词动作与选中文本构造最终提示词。 */
export function buildSelectionPrompt(actionId: SelectionAction['id'], text: string): string {
  const action = SELECTION_ACTIONS.find((a) => a.id === actionId) ?? SELECTION_ACTIONS[0]
  return `${action.promptPrefix}${text.trim()}`
}

/** 将用户输入的逗号/换行分隔的应用黑名单规范化为字符串数组。 */
export function parseBlockedApps(raw: string | undefined | null): string[] {
  if (!raw) return []
  return raw
    .split(/[,，\n;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

export interface QuickAssistApplyResult {
  quickAskRegistered: boolean
  selectionRegistered: boolean
  warnings: string[]
}

let syncStarted = false

/** 把当前设置中的快捷助手配置下发给 Rust 全局热键管理器。 */
export async function pushQuickAssistConfig(): Promise<QuickAssistApplyResult | null> {
  if (!isTauri()) return null
  const s = useSettingsStore.getState().settings
  return backendCall<QuickAssistApplyResult>('quick_assist_configure', {
    config: {
      quickAskEnabled: !!s.quickAskEnabled,
      quickAskShortcut: (s.quickAskShortcut || DEFAULT_QUICK_ASK_SHORTCUT).trim(),
      selectionEnabled: !!s.selectionAssistEnabled,
      selectionShortcut: (s.selectionAssistShortcut || DEFAULT_SELECTION_SHORTCUT).trim(),
      blockedApps: parseBlockedApps(s.selectionBlockedApps),
    },
  })
}

/** 在主窗口启动时注册热键配置同步与悬浮窗转主窗口交接监听。 */
export function startQuickAssistSync(): void {
  if (syncStarted || !isTauri()) return
  syncStarted = true

  void pushQuickAssistConfig().catch(() => {})

  let prevKey = ''
  useSettingsStore.subscribe((state) => {
    const s = state.settings
    const nextKey = JSON.stringify([
      !!s.quickAskEnabled,
      s.quickAskShortcut ?? DEFAULT_QUICK_ASK_SHORTCUT,
      !!s.selectionAssistEnabled,
      s.selectionAssistShortcut ?? DEFAULT_SELECTION_SHORTCUT,
      s.selectionBlockedApps ?? '',
    ])
    if (nextKey === prevKey) return
    prevKey = nextKey
    void pushQuickAssistConfig().catch(() => {})
  })

  // 监听悬浮窗「在主窗口继续对话」交接事件
  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event')
      await listen<{ prompt?: string; answer?: string; model?: string | null }>(
        QUICK_ASK_HANDOFF_EVENT,
        (event) => {
          const prompt = event.payload?.prompt?.trim() ?? ''
          const answer = event.payload?.answer?.trim() ?? ''
          if (!prompt && !answer) return
          void (async () => {
            const [{ useChatStore }, { useUIStore }, { useModelStore }] = await Promise.all([
              import('../stores/chatStore'),
              import('../stores/uiStore'),
              import('../stores/modelStore'),
            ])
            const model = event.payload?.model || useModelStore.getState().activeModel || ''
            const convId = useChatStore.getState().createConversation(model, '')
            const now = Date.now()
            if (prompt) {
              useChatStore.getState().addMessage(convId, {
                id: uuid(),
                role: 'user',
                content: prompt,
                timestamp: now,
              })
            }
            if (answer) {
              useChatStore.getState().addMessage(convId, {
                id: uuid(),
                role: 'assistant',
                content: answer,
                modelId: model || undefined,
                timestamp: now + 1,
              })
            }
            useChatStore.getState().setActiveConversation(convId)
            useUIStore.getState().setView('chat')
          })()
        },
      )
    } catch {
      // 非 Tauri 环境静默忽略
    }
  })()
}
