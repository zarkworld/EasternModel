import { useState } from 'react'
import { Sparkles, Keyboard, Camera } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { backendCall, isTauri } from '../../api/backend'
import { InlineToggle } from './InlineToggle'
import {
  DEFAULT_QUICK_ASK_SHORTCUT,
  DEFAULT_SCREENSHOT_SHORTCUT,
  DEFAULT_SELECTION_SHORTCUT,
  pushQuickAssistConfig,
} from '../../lib/quick-assist'

/**
 * 常规设置 → 快捷浮窗与划词助手配置面板。
 */
export function QuickAssistSettings() {
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)

  const applyNow = async () => {
    setApplying(true)
    setFeedback(null)
    try {
      const res = await pushQuickAssistConfig()
      if (!res) {
        setFeedback('仅在桌面端应用中支持全局快捷键注册。')
      } else if (res.warnings.length > 0) {
        setFeedback(res.warnings.join('；'))
      } else {
        setFeedback('全局快捷键配置已应用。')
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err))
    } finally {
      setApplying(false)
    }
  }

  const previewWindow = async () => {
    if (!isTauri()) {
      setFeedback('预览浮窗仅在桌面端应用中可用。')
      return
    }
    try {
      await backendCall('quick_assist_open', { mode: 'ask', text: '' })
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err))
    }
  }

  const previewScreenshot = async () => {
    if (!isTauri()) {
      setFeedback('截屏识图仅在桌面端应用中可用。')
      return
    }
    try {
      await backendCall('quick_assist_open_screenshot')
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-3" data-testid="quick-assist-settings">
      <p className="t-micro text-gray-500 leading-relaxed">
        在任意软件中通过全局快捷键唤起轻量提问浮窗、系统划词处理（翻译/解释/总结/润色）或框选屏幕截图识图问答（OCR/解报错/转表格/公式转 LaTeX），支持配置应用黑名单防止游戏或设计软件误触。
      </p>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium">启用全局快捷提问浮窗</div>
          <div className="t-micro text-gray-500">任意界面按下快捷键秒弹独立悬浮输入框</div>
        </div>
        <InlineToggle
          enabled={!!settings.quickAskEnabled}
          onChange={() => updateSettings({ quickAskEnabled: !settings.quickAskEnabled })}
          label={settings.quickAskEnabled ? '已开启' : '已关闭'}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium">启用系统级划词助手</div>
          <div className="t-micro text-gray-500">在浏览器、PDF、编辑器中选中文字后按划词热键直接处理</div>
        </div>
        <InlineToggle
          enabled={!!settings.selectionAssistEnabled}
          onChange={() => updateSettings({ selectionAssistEnabled: !settings.selectionAssistEnabled })}
          label={settings.selectionAssistEnabled ? '已开启' : '已关闭'}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium">启用快捷框选截屏识图（Quick Ask 2.0）</div>
          <div className="t-micro text-gray-500">按下截屏热键抓取当前画面并在浮窗中拖拽框选发给视觉大模型</div>
        </div>
        <InlineToggle
          enabled={!!settings.screenshotAssistEnabled}
          onChange={() => updateSettings({ screenshotAssistEnabled: !settings.screenshotAssistEnabled })}
          label={settings.screenshotAssistEnabled ? '已开启' : '已关闭'}
        />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <label className="t-micro text-gray-500">
          快捷浮窗热键
          <input
            type="text"
            value={settings.quickAskShortcut ?? DEFAULT_QUICK_ASK_SHORTCUT}
            onChange={(e) => updateSettings({ quickAskShortcut: e.target.value })}
            placeholder={DEFAULT_QUICK_ASK_SHORTCUT}
            className="mt-1 w-full bg-black/10 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded px-2 py-1 text-xs font-mono"
          />
        </label>

        <label className="t-micro text-gray-500">
          系统划词热键
          <input
            type="text"
            value={settings.selectionAssistShortcut ?? DEFAULT_SELECTION_SHORTCUT}
            onChange={(e) => updateSettings({ selectionAssistShortcut: e.target.value })}
            placeholder={DEFAULT_SELECTION_SHORTCUT}
            className="mt-1 w-full bg-black/10 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded px-2 py-1 text-xs font-mono"
          />
        </label>

        <label className="t-micro text-gray-500">
          截屏识图热键
          <input
            type="text"
            value={settings.screenshotAssistShortcut ?? DEFAULT_SCREENSHOT_SHORTCUT}
            onChange={(e) => updateSettings({ screenshotAssistShortcut: e.target.value })}
            placeholder={DEFAULT_SCREENSHOT_SHORTCUT}
            className="mt-1 w-full bg-black/10 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded px-2 py-1 text-xs font-mono"
          />
        </label>
      </div>

      <label className="block t-micro text-gray-500">
        划词 / 截屏应用黑名单（进程名，逗号分隔）
        <input
          type="text"
          value={settings.selectionBlockedApps ?? ''}
          onChange={(e) => updateSettings({ selectionBlockedApps: e.target.value })}
          placeholder="cs2.exe, valorant.exe, photoshop.exe"
          className="mt-1 w-full bg-black/10 dark:bg-black/30 border border-gray-200 dark:border-white/10 rounded px-2 py-1 text-xs font-mono"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => void applyNow()}
          disabled={applying}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-600/15 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300 hover:bg-blue-600/25 disabled:opacity-50"
        >
          <Keyboard size={12} /> {applying ? '正在应用…' : '应用快捷键'}
        </button>
        <button
          type="button"
          onClick={() => void previewWindow()}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/5 border border-gray-200 dark:border-white/10 text-xs text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-white/25"
        >
          <Sparkles size={12} /> 打开快捷浮窗
        </button>
        <button
          type="button"
          onClick={() => void previewScreenshot()}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/5 border border-gray-200 dark:border-white/10 text-xs text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-white/25"
        >
          <Camera size={12} /> 立即截屏识图
        </button>
      </div>

      {feedback && (
        <div className="t-micro text-gray-600 dark:text-gray-400">{feedback}</div>
      )}
    </div>
  )
}
