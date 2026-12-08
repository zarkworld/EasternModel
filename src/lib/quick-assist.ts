/**
 * 全局快捷唤起浮窗（Quick Ask）与系统级划词助手纯逻辑及同步启动器。
 */
import { v4 as uuid } from 'uuid'
import { backendCall, isTauri } from '../api/backend'
import { useSettingsStore } from '../stores/settingsStore'

export const DEFAULT_QUICK_ASK_SHORTCUT = 'Alt+Space'
export const DEFAULT_SELECTION_SHORTCUT = 'Alt+Q'
export const DEFAULT_SCREENSHOT_SHORTCUT = 'Alt+S'
export const QUICK_ASK_OPEN_EVENT = 'quick-assist://open'
export const QUICK_ASK_HANDOFF_EVENT = 'quick-assist://handoff'

export interface ScreenshotAction {
  id: 'ocr' | 'translate_img' | 'debug_err' | 'to_table' | 'to_latex'
  label: string
  prompt: string
}

export const SCREENSHOT_ACTIONS: readonly ScreenshotAction[] = [
  {
    id: 'ocr',
    label: 'OCR 提取文字',
    prompt: '请完整、准确地识别并提取这张截图中的全部文字内容，保持原有段落与层级结构，直接输出结果。',
  },
  {
    id: 'translate_img',
    label: '翻译图中内容',
    prompt: '请识别这张截图中的文字并自然流畅地翻译为简体中文（若原文为中文则译为地道英文），直接给出译文。',
  },
  {
    id: 'debug_err',
    label: '解释报错 / 界面',
    prompt: '请分析这张截图中的报错信息、代码或界面状态，指出核心原因并给出可执行的排查与修复步骤。',
  },
  {
    id: 'to_table',
    label: '转 Markdown 表格',
    prompt: '请把这张截图中的结构化数据、表格或清单精准整理为标准 Markdown 表格，保留全部数值与表头。',
  },
  {
    id: 'to_latex',
    label: '公式转 LaTeX',
    prompt: '请精准识别这张截图中的数学公式或推导步骤，以标准 LaTeX 格式输出并简要说明各符号含义。',
  },
]

/** 根据视觉快捷动作构造截屏识图提示词。 */
export function buildScreenshotPrompt(actionId: ScreenshotAction['id'], extraQuestion?: string): string {
  const action = SCREENSHOT_ACTIONS.find((a) => a.id === actionId) ?? SCREENSHOT_ACTIONS[0]
  const extra = extraQuestion?.trim()
  return extra ? `${action.prompt}\n\n补充要求：${extra}` : action.prompt
}

export interface NormalizedCropRect {
  x: number
  y: number
  width: number
  height: number
}

/** 将起止坐标规范化为 [0, 1] 比例矩形；若选区过小（< 2%）返回 null 表示使用整图。 */
export function normalizeCropRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): NormalizedCropRect | null {
  const x1 = Math.min(1, Math.max(0, Math.min(startX, endX)))
  const y1 = Math.min(1, Math.max(0, Math.min(startY, endY)))
  const x2 = Math.min(1, Math.max(0, Math.max(startX, endX)))
  const y2 = Math.min(1, Math.max(0, Math.max(startY, endY)))
  const width = x2 - x1
  const height = y2 - y1
  if (width < 0.02 || height < 0.02) return null
  return { x: x1, y: y1, width, height }
}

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
  screenshotRegistered: boolean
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
      screenshotEnabled: !!s.screenshotAssistEnabled,
      screenshotShortcut: (s.screenshotAssistShortcut || DEFAULT_SCREENSHOT_SHORTCUT).trim(),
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
      !!s.screenshotAssistEnabled,
      s.screenshotAssistShortcut ?? DEFAULT_SCREENSHOT_SHORTCUT,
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
