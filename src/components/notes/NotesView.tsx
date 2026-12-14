import { useMemo, useRef, useState } from 'react'
import {
  FileText,
  Plus,
  Search,
  Trash2,
  Sparkles,
  Square,
  Database,
  Download,
  FolderPlus,
  Eye,
  Edit3,
  Columns,
  Check,
} from 'lucide-react'
import { getProviderForModel } from '../../api/providers'
import { useModelStore } from '../../stores/modelStore'
import { useNotesStore } from '../../stores/notesStore'
import { useKnowledgeBaseStore } from '../../stores/knowledgeBaseStore'
import { MarkdownRenderer } from '../chat/MarkdownRenderer'
import { exportConversationToDocx } from '../../lib/chat-export-rich'
import { saveOrShare, saveSucceeded } from '../../lib/save-or-share'

type NoteMode = 'edit' | 'preview' | 'split'
type NoteAiAction = 'title' | 'polish' | 'expand' | 'summary'

const AI_ACTION_PROMPTS: Record<NoteAiAction, (title: string, content: string) => string> = {
  title: (_title, content) =>
    `请根据以下笔记正文，生成一个简短、准确、有信息量的中文标题（不超过 18 个字，不要加引号、书名号或多余解释，只输出标题本身）：\n\n${content.slice(0, 3000)}`,
  polish: (title, content) =>
    `请帮我润色以下笔记内容，使其表达更清晰、专业、结构更紧凑，保持 Markdown 格式和原意不变，直接输出润色后的 Markdown 正文：\n\n标题：${title}\n\n${content}`,
  expand: (title, content) =>
    `请围绕以下笔记要点进行条理化扩写，补充清晰的步骤、关键注意点或示例，使用 Markdown 排版，直接输出扩写后的完整正文：\n\n标题：${title}\n\n${content}`,
  summary: (title, content) =>
    `请为以下笔记提炼一份结构化的「核心摘要与待办清单」（Markdown 格式，包含 3~5 条要点与可执行项）：\n\n标题：${title}\n\n${content}`,
}

/**
 * 内置 AI 笔记工作台（Notes Studio，v3.4.0）。
 * 支持 Markdown 编辑/预览、AI 拟标题/润色/扩写/摘要、以及一键同步进知识库。
 */
export function NotesView() {
  const {
    notes,
    folders,
    activeNoteId,
    createNote,
    updateNote,
    deleteNote,
    setActiveNote,
    addFolder,
    markSyncedToKb,
  } = useNotesStore()

  const activeModel = useModelStore((s) => s.activeModel)
  const models = useModelStore((s) => s.models)
  const bases = useKnowledgeBaseStore((s) => s.bases)
  const addTextDocumentToBase = useKnowledgeBaseStore((s) => s.addTextDocumentToBase)

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedFolder, setSelectedFolder] = useState<string>('全部')
  const [newFolderInput, setNewFolderInput] = useState('')
  const [addingFolder, setAddingFolder] = useState(false)
  const [viewMode, setViewMode] = useState<NoteMode>('split')

  const [aiRunning, setAiRunning] = useState<NoteAiAction | null>(null)
  const [selectedKbId, setSelectedKbId] = useState<string>('')
  const [syncingKb, setSyncingKb] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  const abortRef = useRef<AbortController | null>(null)

  const effectiveKbId = selectedKbId && bases.some((b) => b.id === selectedKbId)
    ? selectedKbId
    : (bases[0]?.id ?? '')

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return notes
      .filter((n) => {
        if (selectedFolder !== '全部' && n.folder !== selectedFolder) return false
        if (!q) return true
        return (
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          n.folder.toLowerCase().includes(q)
        )
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }, [notes, searchQuery, selectedFolder])

  const activeNote =
    notes.find((n) => n.id === activeNoteId) ?? filteredNotes[0] ?? notes[0] ?? null

  const showNotice = (ok: boolean, text: string) => {
    setNotice({ ok, text })
    window.setTimeout(() => setNotice((cur) => (cur?.text === text ? null : cur)), 2800)
  }

  const handleStopAi = () => {
    abortRef.current?.abort()
    setAiRunning(null)
  }

  const handleRunAi = async (action: NoteAiAction) => {
    if (!activeNote || aiRunning) return
    if (!activeNote.content.trim()) {
      showNotice(false, '笔记正文为空，请先输入内容后再调用 AI 辅助。')
      return
    }
    const modelName = (activeModel || models[0]?.name || '').trim()
    if (!modelName) {
      showNotice(false, '请先选择一个可用模型。')
      return
    }

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setAiRunning(action)
    const targetId = activeNote.id
    const originalTitle = activeNote.title
    const originalContent = activeNote.content
    const prompt = AI_ACTION_PROMPTS[action](originalTitle, originalContent)

    try {
      const { provider, modelId } = getProviderForModel(modelName)
      let acc = ''
      for await (const chunk of provider.chatStream(
        modelId,
        [{ role: 'user', content: prompt }],
        { temperature: action === 'title' ? 0.3 : 0.5, maxTokens: 2800, thinking: false, signal: ctrl.signal },
      )) {
        if (chunk.content) {
          acc += chunk.content
          if (action === 'polish' || action === 'expand') {
            updateNote(targetId, { content: acc })
          }
        }
      }
      if (ctrl.signal.aborted) return
      const clean = acc.trim()
      if (!clean) return
      if (action === 'title') {
        const nextTitle = clean.replace(/^["'“”《》#*\s]+|["'“”《》\s]+$/g, '').slice(0, 48)
        if (nextTitle) updateNote(targetId, { title: nextTitle })
        showNotice(true, '已生成并应用新标题。')
      } else if (action === 'summary') {
        const block = `> **AI 核心摘要**\n>\n${clean
          .split(/\r?\n/)
          .map((l) => `> ${l}`)
          .join('\n')}\n\n---\n\n${originalContent}`
        updateNote(targetId, { content: block })
        showNotice(true, '已在笔记顶部插入 AI 核心摘要。')
      } else {
        showNotice(true, action === 'polish' ? '已完成 AI 润色。' : '已完成 AI 扩写。')
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        showNotice(false, err instanceof Error ? err.message : 'AI 处理失败。')
      }
    } finally {
      setAiRunning(null)
    }
  }

  const handleSyncToKb = async () => {
    if (!activeNote || syncingKb) return
    if (!effectiveKbId) {
      showNotice(false, '暂无可用知识库，请先前往「设置 → 知识库」创建一个知识库。')
      return
    }
    if (!activeNote.content.trim()) {
      showNotice(false, '笔记内容为空，无法同步入库。')
      return
    }
    setSyncingKb(true)
    try {
      const safeName = (activeNote.title.trim() || '未命名笔记').replace(/[\\/:*?"<>|]/g, '_')
      const res = await addTextDocumentToBase(effectiveKbId, {
        name: `${safeName}.md`,
        content: `# ${activeNote.title}\n\n${activeNote.content}`,
        relativePath: `notes/${activeNote.id}.md`,
      })
      markSyncedToKb(activeNote.id, effectiveKbId)
      const kbName = bases.find((b) => b.id === effectiveKbId)?.name ?? '知识库'
      showNotice(
        true,
        `${res.replaced ? '已更新同步' : '已同步入库'}到「${kbName}」（${res.chunks} 个片段${res.withVectors ? ' · 含语义向量' : ''}）。`,
      )
    } catch (err) {
      showNotice(false, err instanceof Error ? err.message : '同步知识库失败。')
    } finally {
      setSyncingKb(false)
    }
  }

  const handleExportMd = async () => {
    if (!activeNote) return
    const md = `# ${activeNote.title}\n\n${activeNote.content}\n`
    const stem = (activeNote.title.trim() || 'note').replace(/[\\/:*?"<>|]/g, '_')
    const res = await saveOrShare(
      {
        filename: `${stem}.md`,
        mime: 'text/markdown;charset=utf-8',
        bytes: new TextEncoder().encode(md),
      },
      { extension: 'md', extLabel: 'Markdown 笔记', anchorOnDialogFailure: true },
    )
    if (saveSucceeded(res)) {
      showNotice(true, '已导出 Markdown 文件。')
    } else if (res.status === 'error') {
      showNotice(false, res.error)
    }
  }

  const handleExportDocx = async () => {
    if (!activeNote) return
    const res = await exportConversationToDocx({
      title: activeNote.title,
      messages: [
        {
          id: activeNote.id,
          role: 'assistant',
          content: activeNote.content,
          timestamp: activeNote.updatedAt,
        },
      ],
    })
    if (saveSucceeded(res)) {
      showNotice(true, '已导出 Word (.docx) 文档。')
    } else if (res.status === 'error') {
      showNotice(false, res.error)
    }
  }

  const handleCreateFolder = () => {
    const clean = newFolderInput.trim()
    if (!clean) return
    addFolder(clean)
    setSelectedFolder(clean)
    setNewFolderInput('')
    setAddingFolder(false)
  }

  return (
    <div className="h-full flex bg-white dark:bg-lu-canvas overflow-hidden">
      {/* 左侧栏：搜索 + 文件夹筛选 + 笔记列表 */}
      <aside className="w-[270px] shrink-0 h-full border-r border-gray-200 dark:border-white/[0.06] flex flex-col bg-gray-50/70 dark:bg-lu-surface/40">
        <div className="p-3 border-b border-gray-200 dark:border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-gray-800 dark:text-gray-100">
              <FileText className="w-4 h-4 text-accent" />
              <span>AI 笔记</span>
              <span className="text-[11px] font-normal text-gray-400">({notes.length})</span>
            </div>
            <button
              type="button"
              onClick={() =>
                createNote({
                  folder: selectedFolder !== '全部' ? selectedFolder : undefined,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-accent hover:bg-accent-hover text-white text-[11px] font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新建
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索笔记标题或正文..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-lu-canvas text-[12px] text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </div>

          {/* 文件夹过滤芯片 */}
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {['全部', ...folders].map((folder) => {
              const active = selectedFolder === folder
              return (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setSelectedFolder(folder)}
                  className={`px-2 py-0.5 rounded-md text-[11px] transition-colors ${
                    active
                      ? 'bg-accent/15 text-accent font-medium border border-accent/30'
                      : 'text-gray-500 dark:text-gray-400 hover:bg-gray-200/60 dark:hover:bg-white/[0.06] border border-transparent'
                  }`}
                >
                  {folder}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setAddingFolder((v) => !v)}
              title="新建文件夹"
              className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-200/60 dark:hover:bg-white/[0.06]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {addingFolder && (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={newFolderInput}
                onChange={(e) => setNewFolderInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
                placeholder="输入新分类名"
                className="flex-1 min-w-0 px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-lu-canvas text-[11px] text-gray-800 dark:text-gray-100 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCreateFolder}
                className="px-2 py-1 rounded bg-accent text-white text-[11px]"
              >
                添加
              </button>
            </div>
          )}
        </div>

        {/* 笔记列表 */}
        <div className="flex-1 overflow-y-auto scrollbar-thin p-2 space-y-1">
          {filteredNotes.length === 0 ? (
            <div className="text-center py-10 px-3 text-[12px] text-gray-400 dark:text-gray-500">
              {notes.length === 0
                ? '还没有笔记，点击上方「新建」或从聊天回答点击「存为笔记」开始积累。'
                : '当前筛选条件下没有匹配的笔记。'}
            </div>
          ) : (
            filteredNotes.map((note) => {
              const selected = activeNote?.id === note.id
              const syncedCount = note.syncedKbIds?.length ?? 0
              return (
                <div
                  key={note.id}
                  onClick={() => setActiveNote(note.id)}
                  className={`group rounded-lg px-2.5 py-2 cursor-pointer transition-colors border ${
                    selected
                      ? 'bg-white dark:bg-lu-canvas border-accent/40 shadow-sm'
                      : 'border-transparent hover:bg-white/70 dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="text-[12.5px] font-medium text-gray-800 dark:text-gray-100 truncate">
                      {note.title || '未命名笔记'}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        deleteNote(note.id)
                      }}
                      title="删除笔记"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-gray-400 hover:text-red-500 transition-opacity"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-2 mt-0.5 leading-relaxed">
                    {note.content.trim() || '空白笔记...'}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-1.5 text-[10px] text-gray-400">
                    <span>{note.folder}</span>
                    {syncedCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                        <Check className="w-2.5 h-2.5" />
                        已入库
                      </span>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </aside>

      {/* 右侧编辑与预览区 */}
      <section className="flex-1 min-w-0 h-full flex flex-col">
        {!activeNote ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FileText className="w-10 h-10 text-gray-300 dark:text-gray-600 mb-3" />
            <h2 className="text-[15px] font-medium text-gray-800 dark:text-gray-100">
              打造可检索的个人 AI 知识笔记
            </h2>
            <p className="text-[12px] text-gray-500 dark:text-gray-400 mt-1 max-w-md">
              在这里整理深度研究报告、双栏翻译摘录和日常灵感，随时用 AI 润色/扩写/摘要，并一键同步进 RAG 知识库。
            </p>
            <button
              type="button"
              onClick={() => createNote()}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium transition-colors"
            >
              <Plus className="w-4 h-4" />
              创建第一篇笔记
            </button>
          </div>
        ) : (
          <>
            {/* 顶部标题 + 视图模式 + 导出栏 */}
            <div className="shrink-0 px-4 py-2.5 border-b border-gray-200 dark:border-white/[0.06] flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={activeNote.title}
                onChange={(e) => updateNote(activeNote.id, { title: e.target.value })}
                placeholder="输入笔记标题..."
                className="flex-1 min-w-[180px] bg-transparent text-[15px] font-semibold text-gray-900 dark:text-gray-100 focus:outline-none"
              />

              <select
                value={activeNote.folder}
                onChange={(e) => updateNote(activeNote.id, { folder: e.target.value })}
                className="px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-lu-surface text-[11.5px] text-gray-700 dark:text-gray-200 focus:outline-none"
              >
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>

              <div className="flex items-center rounded-lg border border-gray-200 dark:border-white/10 p-0.5 bg-gray-50 dark:bg-lu-surface">
                {(
                  [
                    { id: 'edit', label: '编辑', icon: Edit3 },
                    { id: 'split', label: '分栏', icon: Columns },
                    { id: 'preview', label: '预览', icon: Eye },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon
                  const active = viewMode === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setViewMode(item.id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] transition-colors ${
                        active
                          ? 'bg-white dark:bg-lu-canvas text-gray-900 dark:text-gray-100 shadow-sm'
                          : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {item.label}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                onClick={() => void handleExportMd()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 text-[11px] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.06]"
              >
                <Download className="w-3 h-3" />
                .md
              </button>
              <button
                type="button"
                onClick={() => void handleExportDocx()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 text-[11px] text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.06]"
              >
                <Download className="w-3 h-3" />
                Word
              </button>
            </div>

            {/* AI 工具栏 + 知识库同步条 */}
            <div className="shrink-0 px-4 py-2 border-b border-gray-200 dark:border-white/[0.06] bg-gray-50/60 dark:bg-lu-surface/30 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400 mr-1">
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                  AI 辅助：
                </span>
                {(
                  [
                    { id: 'title', label: '拟标题' },
                    { id: 'polish', label: '润色正文' },
                    { id: 'expand', label: '条理扩写' },
                    { id: 'summary', label: '插入摘要' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={!!aiRunning}
                    onClick={() => void handleRunAi(btn.id)}
                    className="px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-lu-surface text-[11px] text-gray-700 dark:text-gray-200 hover:border-accent/50 disabled:opacity-50 transition-colors"
                  >
                    {aiRunning === btn.id ? '生成中...' : btn.label}
                  </button>
                ))}
                {aiRunning && (
                  <button
                    type="button"
                    onClick={handleStopAi}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-red-500/10 text-red-600 dark:text-red-400 text-[11px]"
                  >
                    <Square className="w-3 h-3" />
                    停止
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {bases.length > 0 ? (
                  <>
                    <select
                      value={effectiveKbId}
                      onChange={(e) => setSelectedKbId(e.target.value)}
                      className="max-w-[160px] px-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-lu-surface text-[11px] text-gray-700 dark:text-gray-200"
                    >
                      {bases.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={syncingKb}
                      onClick={() => void handleSyncToKb()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-medium transition-colors"
                    >
                      <Database className="w-3 h-3" />
                      {syncingKb ? '同步中...' : '同步进知识库'}
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-gray-400">
                    在「设置 → 知识库」创建知识库后即可一键同步入库
                  </span>
                )}
              </div>
            </div>

            {notice && (
              <div
                className={`shrink-0 px-4 py-1.5 text-[11.5px] border-b ${
                  notice.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                    : 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/20'
                }`}
              >
                {notice.text}
              </div>
            )}

            {/* 编辑与预览主体 */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
              {(viewMode === 'edit' || viewMode === 'split') && (
                <textarea
                  value={activeNote.content}
                  onChange={(e) => updateNote(activeNote.id, { content: e.target.value })}
                  placeholder="在此书写 Markdown 笔记..."
                  className={`${
                    viewMode === 'split' ? 'w-1/2 border-r border-gray-200 dark:border-white/[0.06]' : 'w-full'
                  } h-full resize-none p-5 bg-transparent text-[13.5px] leading-7 font-mono text-gray-800 dark:text-gray-100 focus:outline-none scrollbar-thin`}
                />
              )}
              {(viewMode === 'preview' || viewMode === 'split') && (
                <div
                  className={`${
                    viewMode === 'split' ? 'w-1/2' : 'w-full'
                  } h-full overflow-y-auto p-5 scrollbar-thin text-[14px]`}
                >
                  {activeNote.content.trim() ? (
                    <MarkdownRenderer content={activeNote.content} />
                  ) : (
                    <div className="text-gray-400 text-[13px]">暂无正文可预览。</div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
