import { useEffect, useId, useRef, useState } from 'react'
import { Copy, Check, Code2, Eye, Download, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { clampMermaidZoom, looksRenderableMermaid, sanitizeMermaidSvg } from '../../lib/markdown-mermaid'

interface MermaidBlockProps {
  code: string
}

let mermaidModPromise: Promise<typeof import('mermaid')> | null = null
function loadMermaid() {
  mermaidModPromise ??= import('mermaid')
  return mermaidModPromise
}

/**
 * 对话内 Mermaid 图表懒加载渲染组件。
 *
 * 仅在回答出现 `mermaid` 代码块时动态拉取 mermaid chunk，
 * 启用 `securityLevel: 'strict'`，支持图表/源码切换、缩放与 SVG/PNG 导出。
 */
export function MermaidBlock({ code }: MermaidBlockProps) {
  const light = useSettingsStore((s) => s.settings.theme === 'light')
  const rawId = useId()
  const renderId = `em-mmd-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const [mode, setMode] = useState<'diagram' | 'source'>('diagram')
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number>(1)
  const [copied, setCopied] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const renderable = looksRenderableMermaid(code)

  useEffect(() => {
    if (!renderable) return
    let alive = true
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const mod = await loadMermaid()
          const mermaid = mod.default
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: light ? 'default' : 'dark',
            suppressErrorRendering: true,
          })
          const uniqueId = `${renderId}-${Date.now().toString(36)}`
          const { svg: rendered } = await mermaid.render(uniqueId, code.trim())
          if (!alive) return
          setSvg(sanitizeMermaidSvg(rendered))
          setError(null)
        } catch (err) {
          if (!alive) return
          setError(err instanceof Error ? err.message : 'Mermaid 语法暂未闭合或存在错误')
        }
      })()
    }, 240)

    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [code, light, renderId, renderable])

  const activeSvg = renderable ? svg : ''
  const activeError = renderable ? error : null

  const handleCopy = () => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const handleDownloadSvg = () => {
    if (!activeSvg) return
    const blob = new Blob([activeSvg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `diagram-${Date.now()}.svg`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleDownloadPng = () => {
    if (!activeSvg) return
    const svgEl = containerRef.current?.querySelector('svg')
    const box = svgEl?.getBoundingClientRect()
    const width = Math.max(Math.round((box?.width || 800) * 2), 600)
    const height = Math.max(Math.round((box?.height || 500) * 2), 400)

    const img = new Image()
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(activeSvg)}`
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = light ? '#ffffff' : '#0f1117'
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(img, 0, 0, width, height)
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = `diagram-${Date.now()}.png`
      a.click()
    }
    img.src = svgUrl
  }

  const showDiagram = mode === 'diagram' && !!activeSvg

  return (
    <div
      data-testid="mermaid-block"
      className="relative group rounded-lg overflow-hidden my-2 border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/30"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-gray-100/80 dark:bg-white/5 border-b border-gray-200 dark:border-white/10">
        <span className="t-micro text-gray-500 dark:text-gray-400 font-mono">mermaid</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode(mode === 'diagram' ? 'source' : 'diagram')}
            className="flex items-center gap-1 t-micro text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
          >
            {mode === 'diagram' ? <><Code2 size={11} /> 源码</> : <><Eye size={11} /> 图表</>}
          </button>

          {showDiagram && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => clampMermaidZoom(z - 0.15))}
                title="缩小"
                className="p-0.5 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
              >
                <ZoomOut size={11} />
              </button>
              <span className="t-micro text-gray-500 font-mono">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => clampMermaidZoom(z + 0.15))}
                title="放大"
                className="p-0.5 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
              >
                <ZoomIn size={11} />
              </button>
              {zoom !== 1 && (
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  title="复位缩放"
                  className="p-0.5 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                >
                  <RotateCcw size={11} />
                </button>
              )}
              <button
                type="button"
                onClick={handleDownloadSvg}
                className="flex items-center gap-1 t-micro text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
              >
                <Download size={11} /> SVG
              </button>
              <button
                type="button"
                onClick={handleDownloadPng}
                className="flex items-center gap-1 t-micro text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
              >
                <Download size={11} /> PNG
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 t-micro text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
            aria-label="复制 Mermaid 源码"
          >
            {copied ? <Check size={11} /> : <Copy size={11} />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      </div>

      {showDiagram ? (
        <div
          ref={containerRef}
          className="p-4 overflow-auto max-h-[520px] flex justify-center"
        >
          <div
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
            className="transition-transform"
            dangerouslySetInnerHTML={{ __html: activeSvg }}
          />
        </div>
      ) : (
        <div className="p-3 space-y-2">
          {activeError && mode === 'diagram' && (
            <div className="t-micro text-gray-500 dark:text-gray-400">
              正在等待完整语法或无法渲染图表（已显示源码）：{activeError}
            </div>
          )}
          <pre className="text-xs font-mono text-gray-700 dark:text-gray-300 overflow-x-auto whitespace-pre-wrap">
            {code}
          </pre>
        </div>
      )}
    </div>
  )
}
