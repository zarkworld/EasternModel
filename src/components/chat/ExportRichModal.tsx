import { useMemo, useState } from 'react'
import { Image, Copy, FileText, Printer, Check, Loader2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import type { Conversation } from '../../types/chat'
import {
  copyMessagesAsImage,
  exportConversationToDocx,
  exportMessagesToPng,
  printConversationAsPdf,
} from '../../lib/chat-export-rich'

interface Props {
  open: boolean
  conversation: Conversation | null
  onClose: () => void
  onNotice: (message: string) => void
}

/**
 * 精美导出 2.0 弹窗（v3.4.0）：支持按轮次勾选、切换长图主题并导出 PNG / 复制长图 / Word .docx / 打印 PDF。
 */
export function ExportRichModal({ open, conversation, onClose, onNotice }: Props) {
  const visibleMessages = useMemo(
    () =>
      (conversation?.messages ?? []).filter(
        (m) => !m.hidden && (m.role === 'user' || m.role === 'assistant'),
      ),
    [conversation],
  )

  const [selectedIds, setSelectedIds] = useState<string[] | null>(null)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const activeSet = useMemo(() => {
    if (selectedIds === null) return new Set(visibleMessages.map((m) => m.id))
    return new Set(selectedIds)
  }, [selectedIds, visibleMessages])

  const selectedList = useMemo(
    () => visibleMessages.filter((m) => activeSet.has(m.id)).map((m) => m.id),
    [activeSet, visibleMessages],
  )

  const toggleOne = (id: string) => {
    const next = new Set(activeSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedIds(Array.from(next))
  }

  const runAction = async (kind: 'png' | 'copy' | 'docx' | 'pdf') => {
    if (!conversation || selectedList.length === 0 || busyAction) return
    setBusyAction(kind)
    setLocalError(null)
    try {
      if (kind === 'png') {
        const res = await exportMessagesToPng(conversation.title, visibleMessages, {
          theme,
          selectedIds: selectedList,
        })
        if (res.status === 'saved' && res.path) onNotice(`长图已保存至 ${res.path}`)
        else if (res.status === 'downloaded') onNotice('已开始下载长图 (.png)')
        else if (res.status === 'error') throw new Error(res.error)
        onClose()
      } else if (kind === 'copy') {
        await copyMessagesAsImage(conversation.title, visibleMessages, {
          theme,
          selectedIds: selectedList,
        })
        onNotice('已将高清长图复制到剪贴板，可直接粘贴发送！')
        onClose()
      } else if (kind === 'docx') {
        const res = await exportConversationToDocx(conversation, selectedList)
        if (res.status === 'saved' && res.path) onNotice(`Word 文档已保存至 ${res.path}`)
        else if (res.status === 'downloaded') onNotice('已开始下载 Word 文档 (.docx)')
        else if (res.status === 'error') throw new Error(res.error)
        onClose()
      } else {
        const ok = printConversationAsPdf(conversation.title, visibleMessages, selectedList)
        if (!ok) throw new Error('弹出打印预览窗口被浏览器拦截，请允许弹窗后重试。')
        onClose()
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="精美导出 2.0" maxWidth="max-w-xl">
      <div className="space-y-4">
        {/* Options row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[0.72rem]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(null)}
              className="px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10"
            >
              全选 ({visibleMessages.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10"
            >
              全不选
            </button>
            <span className="text-gray-400">已选 {selectedList.length} 条</span>
          </div>

          <div className="inline-flex items-center rounded-lg border border-gray-200 dark:border-white/10 p-0.5 bg-gray-50 dark:bg-white/[0.02]">
            {([
              { id: 'dark', label: '深色长图' },
              { id: 'light', label: '浅色长图' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id)}
                className={`px-2 py-0.5 rounded-md text-[0.66rem] transition-colors ${
                  theme === t.id
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Message selector */}
        <div className="max-h-60 overflow-y-auto scrollbar-thin rounded-xl border border-gray-200 dark:border-white/[0.08] divide-y divide-gray-100 dark:divide-white/[0.05]">
          {visibleMessages.map((m) => {
            const checked = activeSet.has(m.id)
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => toggleOne(m.id)}
                className="w-full text-left px-3 py-2 flex items-start gap-2.5 hover:bg-gray-50 dark:hover:bg-white/[0.03] transition-colors"
              >
                <span
                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    checked
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'border-gray-300 dark:border-white/20'
                  }`}
                >
                  {checked && <Check size={10} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[0.64rem] font-medium text-gray-500">
                    {m.role === 'user' ? '提问' : 'EasternModel'}
                  </div>
                  <div className="text-[0.72rem] text-gray-800 dark:text-gray-200 line-clamp-2">
                    {m.content}
                  </div>
                </div>
              </button>
            )
          })}
        </div>

        {localError && (
          <div className="text-[0.68rem] text-red-500 dark:text-red-400">{localError}</div>
        )}

        {/* Export actions */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          <button
            type="button"
            disabled={selectedList.length === 0 || !!busyAction}
            onClick={() => void runAction('png')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 text-white text-[0.72rem] font-medium hover:bg-blue-500 disabled:opacity-45 transition-colors"
          >
            {busyAction === 'png' ? <Loader2 size={13} className="animate-spin" /> : <Image size={13} />}
            <span>保存长图</span>
          </button>
          <button
            type="button"
            disabled={selectedList.length === 0 || !!busyAction}
            onClick={() => void runAction('copy')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 text-[0.72rem] text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 disabled:opacity-45 transition-colors"
          >
            {busyAction === 'copy' ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />}
            <span>复制分享图</span>
          </button>
          <button
            type="button"
            disabled={selectedList.length === 0 || !!busyAction}
            onClick={() => void runAction('docx')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 text-[0.72rem] text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 disabled:opacity-45 transition-colors"
          >
            {busyAction === 'docx' ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
            <span>导出 .docx</span>
          </button>
          <button
            type="button"
            disabled={selectedList.length === 0 || !!busyAction}
            onClick={() => void runAction('pdf')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-white/10 text-[0.72rem] text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 disabled:opacity-45 transition-colors"
          >
            <Printer size={13} />
            <span>打印 / PDF</span>
          </button>
        </div>
      </div>
    </Modal>
  )
}
