import { useCallback, useEffect, useRef, useState } from 'react'
import { Send, Square, Copy, Check, ArrowUpRight, X, Sparkles, Camera, Crop, RotateCcw } from 'lucide-react'
import { backendCall } from '../../api/backend'
import { getProviderForModel } from '../../api/providers'
import { useModelStore } from '../../stores/modelStore'
import { useProviderStore } from '../../stores/providerStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { MarkdownRenderer } from '../chat/MarkdownRenderer'
import {
  QUICK_ASK_OPEN_EVENT,
  SCREENSHOT_ACTIONS,
  SELECTION_ACTIONS,
  buildScreenshotPrompt,
  buildSelectionPrompt,
  normalizeCropRect,
  type NormalizedCropRect,
  type ScreenshotAction,
  type SelectionAction,
} from '../../lib/quick-assist'

interface OpenPayload {
  mode?: 'ask' | 'selection' | 'screenshot'
  text?: string
  imageBase64?: string | null
}

/** 根据归一化框选区域在离屏 Canvas 上裁剪出高清局部 PNG Base64。 */
function cropPngBase64(fullBase64: string, rect: NormalizedCropRect): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const sx = Math.round(rect.x * img.naturalWidth)
      const sy = Math.round(rect.y * img.naturalHeight)
      const sw = Math.max(8, Math.round(rect.width * img.naturalWidth))
      const sh = Math.max(8, Math.round(rect.height * img.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = sw
      canvas.height = sh
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('无法初始化图像裁剪画布'))
        return
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
      const dataUrl = canvas.toDataURL('image/png')
      resolve(dataUrl.replace(/^data:image\/png;base64,/, ''))
    }
    img.onerror = () => reject(new Error('加载截图预览失败'))
    img.src = `data:image/png;base64,${fullBase64}`
  })
}

/**
 * 独立轻量全局悬浮窗（`quick-ask`）2.0。
 *
 * 支持三大场景：
 * 1. 全局快速提问（Alt+Space）
 * 2. 系统级划词助手（Alt+Q：翻译/解释/总结/润色）
 * 3. 快捷框选截屏识图（Alt+S：鼠标拖拽框选局部画面 + OCR/翻译/解报错/转表格/公式转 LaTeX）
 */
export function QuickAskWindow() {
  const selectedModel = useModelStore((s) => s.activeModel)
  const theme = useSettingsStore((s) => s.settings.theme)

  const [mode, setMode] = useState<'ask' | 'selection' | 'screenshot'>('ask')
  const [selectedText, setSelectedText] = useState('')
  const [fullScreenB64, setFullScreenB64] = useState<string | null>(null)
  const [croppedB64, setCroppedB64] = useState<string | null>(null)
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null)
  const [dragRect, setDragRect] = useState<NormalizedCropRect | null>(null)
  const [capturing, setCapturing] = useState(false)

  const [input, setInput] = useState('')
  const [lastPrompt, setLastPrompt] = useState('')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [copied, setCopied] = useState(false)

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const imgBoxRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  const activeImageB64 = croppedB64 ?? fullScreenB64

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme !== 'light')
    document.documentElement.classList.toggle('light', theme === 'light')
  }, [theme])

  useEffect(() => {
    void useProviderStore.getState().hydrateProviderKeys().catch(() => {})
    setTimeout(() => inputRef.current?.focus(), 60)
  }, [])

  const hideWindow = useCallback(() => {
    abortRef.current?.abort()
    void backendCall('quick_assist_hide').catch(() => {})
  }, [])

  // Esc 快速关闭悬浮窗
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        hideWindow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hideWindow])

  // 监听 Rust 发来的唤起、划词或截屏载荷
  useEffect(() => {
    let unlisten: (() => void) | null = null
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        unlisten = await listen<OpenPayload>(QUICK_ASK_OPEN_EVENT, (event) => {
          const rawMode = event.payload?.mode
          const nextMode = rawMode === 'selection' || rawMode === 'screenshot' ? rawMode : 'ask'
          const nextText = (event.payload?.text || '').trim()
          const nextImg = event.payload?.imageBase64 || null
          setMode(nextMode)
          setSelectedText(nextText)
          setFullScreenB64(nextImg)
          setCroppedB64(null)
          setDragStart(null)
          setDragRect(null)
          setError(null)
          if (nextMode !== 'selection') {
            setInput('')
          }
          setTimeout(() => inputRef.current?.focus(), 40)
        })
      } catch {
        // 浏览器调试环境静默
      }
    })()
    return () => { unlisten?.() }
  }, [])

  const handleCaptureNow = async () => {
    if (capturing) return
    setCapturing(true)
    setError(null)
    try {
      const b64 = await backendCall<string>('quick_assist_capture_screen')
      setMode('screenshot')
      setFullScreenB64(b64)
      setCroppedB64(null)
      setDragRect(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCapturing(false)
    }
  }

  const relativePoint = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = imgBoxRef.current?.getBoundingClientRect()
    if (!box || box.width === 0 || box.height === 0) return { x: 0, y: 0 }
    return {
      x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
    }
  }

  const handleCropMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!fullScreenB64 || croppedB64) return
    const pt = relativePoint(e)
    setDragStart(pt)
    setDragRect(null)
  }

  const handleCropMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStart) return
    const pt = relativePoint(e)
    setDragRect(normalizeCropRect(dragStart.x, dragStart.y, pt.x, pt.y))
  }

  const handleCropMouseUp = () => {
    if (!dragStart) return
    const rect = dragRect
    setDragStart(null)
    if (rect && fullScreenB64) {
      void cropPngBase64(fullScreenB64, rect)
        .then((cropped) => {
          setCroppedB64(cropped)
          setDragRect(null)
        })
        .catch((err) => setError(err instanceof Error ? err.message : String(err)))
    }
  }

  const runPrompt = useCallback(async (promptText: string, imageB64?: string | null) => {
    const cleaned = promptText.trim()
    if (!cleaned || streaming) return
    const model = useModelStore.getState().activeModel
    if (!model) {
      setError('尚未选择可用模型，请先在主窗口选择一个本地或云端模型。')
      return
    }

    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    setLastPrompt(cleaned)
    setAnswer('')
    setError(null)
    setStreaming(true)

    try {
      const { provider, modelId } = getProviderForModel(model)
      const images = imageB64 ? [{ data: imageB64, mimeType: 'image/png' }] : undefined
      let acc = ''
      for await (const chunk of provider.chatStream(
        modelId,
        [{ role: 'user', content: cleaned, ...(images ? { images } : {}) }],
        {
          temperature: useSettingsStore.getState().settings.temperature,
          signal: ctrl.signal,
        },
      )) {
        if (chunk.content) {
          acc += chunk.content
          setAnswer(acc)
        }
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setStreaming(false)
    }
  }, [streaming])

  const handleSubmit = () => {
    if (activeImageB64) {
      const q = input.trim() || '请详细描述并解读这张截图里的核心内容。'
      void runPrompt(q, activeImageB64)
      return
    }
    const combined = mode === 'selection' && selectedText && input.trim()
      ? `${input.trim()}\n\n参考选中内容：\n${selectedText}`
      : (input.trim() || selectedText)
    if (!combined) return
    void runPrompt(combined, null)
  }

  const handleQuickAction = (actionId: SelectionAction['id']) => {
    const source = selectedText || input.trim()
    if (!source) return
    void runPrompt(buildSelectionPrompt(actionId, source), null)
  }

  const handleScreenshotAction = (actionId: ScreenshotAction['id']) => {
    if (!activeImageB64) return
    void runPrompt(buildScreenshotPrompt(actionId, input), activeImageB64)
  }

  const handleCopy = () => {
    if (!answer) return
    void navigator.clipboard.writeText(answer)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const handleHandoff = () => {
    void backendCall('quick_assist_handoff_to_main', {
      prompt: lastPrompt || input || selectedText || '截图识图问答',
      answer,
      model: selectedModel || null,
    }).catch(() => {})
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0c0e14] text-gray-100 border border-white/15 rounded-xl overflow-hidden select-none">
      {/* 顶部可拖拽标题栏 */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between px-3.5 py-2.5 bg-white/[0.03] border-b border-white/10"
      >
        <div className="flex items-center gap-2 min-w-0" data-tauri-drag-region>
          <Sparkles size={13} className="text-blue-400 shrink-0" />
          <span className="text-xs font-medium text-white truncate">
            {mode === 'screenshot' ? '截屏识图助手' : mode === 'selection' ? '划词助手' : '快速提问'}
          </span>
          {selectedModel && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/8 text-gray-400 font-mono truncate max-w-[230px]">
              {selectedModel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCaptureNow()}
            disabled={capturing || streaming}
            className="px-2 py-1 rounded text-[11px] text-gray-300 hover:text-white hover:bg-white/10 inline-flex items-center gap-1 disabled:opacity-40"
            title="抓取当前桌面进行框选识图"
          >
            <Camera size={12} /> {capturing ? '截屏中…' : '截屏识图'}
          </button>
          <button
            type="button"
            onClick={hideWindow}
            className="p-1 rounded text-gray-400 hover:text-white hover:bg-white/10"
            title="关闭 (Esc)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* 截屏预览 + 鼠标拖拽框选区域 + 5 个视觉快捷动作 */}
      {activeImageB64 && (
        <div className="px-3.5 pt-2.5 pb-2.5 border-b border-white/8 bg-white/[0.015] space-y-2">
          <div className="flex items-center justify-between text-[11px] text-gray-400">
            <span className="inline-flex items-center gap-1">
              <Crop size={11} className="text-blue-400" />
              {croppedB64 ? '已截取局部选区（可直接点击下方动作提问）' : '在预览图上按住鼠标拖动即可框选局部区域，或直接分析全图'}
            </span>
            <div className="flex items-center gap-2">
              {croppedB64 && (
                <button
                  type="button"
                  onClick={() => setCroppedB64(null)}
                  className="inline-flex items-center gap-0.5 text-blue-300 hover:text-blue-200"
                >
                  <RotateCcw size={10} /> 重选整屏
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setFullScreenB64(null)
                  setCroppedB64(null)
                  setMode('ask')
                }}
                className="text-gray-400 hover:text-white"
              >
                清除截图
              </button>
            </div>
          </div>

          <div
            ref={imgBoxRef}
            onMouseDown={handleCropMouseDown}
            onMouseMove={handleCropMouseMove}
            onMouseUp={handleCropMouseUp}
            onMouseLeave={handleCropMouseUp}
            className={`relative mx-auto max-h-[168px] w-fit overflow-hidden rounded border border-white/15 bg-black/50 ${
              croppedB64 ? '' : 'cursor-crosshair'
            }`}
          >
            <img
              src={`data:image/png;base64,${activeImageB64}`}
              alt="屏幕截图预览"
              draggable={false}
              className="block max-h-[168px] max-w-full object-contain pointer-events-none"
            />
            {dragRect && (
              <div
                style={{
                  left: `${dragRect.x * 100}%`,
                  top: `${dragRect.y * 100}%`,
                  width: `${dragRect.width * 100}%`,
                  height: `${dragRect.height * 100}%`,
                }}
                className="absolute border-2 border-blue-400 bg-blue-500/20 pointer-events-none"
              />
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SCREENSHOT_ACTIONS.map((act) => (
              <button
                key={act.id}
                type="button"
                disabled={streaming}
                onClick={() => handleScreenshotAction(act.id)}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-500/15 border border-blue-400/25 text-blue-200 hover:bg-blue-500/25 disabled:opacity-40 transition-colors"
              >
                {act.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 划词引用预览 + 快捷动作栏 */}
      {!activeImageB64 && selectedText && (
        <div className="px-3.5 pt-2.5 space-y-2 border-b border-white/8 pb-2.5 bg-white/[0.015]">
          <div className="text-[11px] text-gray-400 line-clamp-2 select-text bg-black/30 rounded px-2.5 py-1.5 border border-white/8">
            {selectedText}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SELECTION_ACTIONS.map((act) => (
              <button
                key={act.id}
                type="button"
                disabled={streaming}
                onClick={() => handleQuickAction(act.id)}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-500/15 border border-blue-400/25 text-blue-200 hover:bg-blue-500/25 disabled:opacity-40 transition-colors"
              >
                {act.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 回答展示区 */}
      <div className="flex-1 overflow-y-auto px-4 py-3 select-text text-sm">
        {error && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg p-2.5 mb-2">
            {error}
          </div>
        )}
        {answer ? (
          <MarkdownRenderer content={answer} />
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-gray-500 text-center px-4">
            {activeImageB64
              ? '拖动框选感兴趣区域后点击上方识图动作，或在下方输入自定义视觉提问并按 Enter（需选择支持视觉的模型，如 Qwen-VL / Gemma 4 / Claude / GPT）。'
              : selectedText
                ? '点击上方快捷动作，或在下方输入追问并按 Enter 发送。'
                : '输入任意问题并按 Enter 发送，点击右上角「截屏识图」可随时框选屏幕问答，按 Esc 隐藏浮窗。'}
          </div>
        )}
      </div>

      {/* 底部输入与动作栏 */}
      <div className="p-3 border-t border-white/10 bg-white/[0.02] space-y-2">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSubmit()
              }
            }}
            placeholder={
              activeImageB64
                ? '针对这张截图提问（留空直接按 Enter 解读全图）…'
                : selectedText
                  ? '针对选中内容提问（Enter 发送）…'
                  : '向本地大模型快速提问（Enter 发送）…'
            }
            className="flex-1 resize-none rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-xs text-gray-100 placeholder-gray-500 focus:border-blue-400/50 outline-none select-text"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="h-9 px-3 rounded-lg bg-red-600/80 hover:bg-red-600 text-white text-xs flex items-center gap-1"
            >
              <Square size={12} /> 停止
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs flex items-center gap-1"
            >
              <Send size={12} /> 发送
            </button>
          )}
        </div>

        {(answer || lastPrompt) && (
          <div className="flex items-center justify-between text-[11px] text-gray-400">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!answer}
              className="flex items-center gap-1 hover:text-white disabled:opacity-40"
            >
              {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
              {copied ? '已复制答案' : '复制答案'}
            </button>
            <button
              type="button"
              onClick={handleHandoff}
              className="flex items-center gap-1 text-blue-300 hover:text-blue-200"
            >
              在主窗口继续对话 <ArrowUpRight size={12} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
