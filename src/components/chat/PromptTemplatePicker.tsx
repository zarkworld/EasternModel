import { useMemo, useState } from 'react'
import { FileText, Plus, Search, Send, Sparkles, Trash2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import {
  BUILTIN_PROMPT_TEMPLATES,
  extractPromptVariables,
  fillPromptTemplate,
  type PromptTemplateItem,
} from '../../lib/prompt-variables'
import { usePromptTemplateStore } from '../../stores/promptTemplateStore'

interface Props {
  open: boolean
  onClose: () => void
  onInsert: (text: string) => void
  onSendNow: (text: string) => void
}

function PromptTemplateBody({
  onClose,
  onInsert,
  onSendNow,
}: {
  onClose: () => void
  onInsert: (text: string) => void
  onSendNow: (text: string) => void
}) {
  const customTemplates = usePromptTemplateStore((s) => s.customTemplates)
  const addTemplate = usePromptTemplateStore((s) => s.addTemplate)
  const deleteTemplate = usePromptTemplateStore((s) => s.deleteTemplate)

  const allTemplates = useMemo<PromptTemplateItem[]>(
    () => [...customTemplates, ...BUILTIN_PROMPT_TEMPLATES],
    [customTemplates],
  )

  const categories = useMemo(() => {
    const set = new Set<string>(['全部'])
    for (const item of allTemplates) set.add(item.category)
    return Array.from(set)
  }, [allTemplates])

  const [category, setCategory] = useState('全部')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string>(allTemplates[0]?.id ?? '')
  const [varValues, setVarValues] = useState<Record<string, string>>({})
  const [creating, setCreating] = useState(false)

  const [newName, setNewName] = useState('')
  const [newCategory, setNewCategory] = useState('自定义')
  const [newDesc, setNewDesc] = useState('')
  const [newContent, setNewContent] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allTemplates.filter((t) => {
      if (category !== '全部' && t.category !== category) return false
      if (!q) return true
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.content.toLowerCase().includes(q)
      )
    })
  }, [allTemplates, category, search])

  const selected =
    allTemplates.find((t) => t.id === selectedId) ?? filtered[0] ?? allTemplates[0] ?? null

  const variables = useMemo(
    () => (selected ? extractPromptVariables(selected.content) : []),
    [selected],
  )

  const previewText = useMemo(() => {
    if (!selected) return ''
    return fillPromptTemplate(selected.content, varValues)
  }, [selected, varValues])

  const handleSelectTemplate = (id: string) => {
    setSelectedId(id)
    setVarValues({})
    setCreating(false)
  }

  const handleCreate = () => {
    if (!newName.trim() || !newContent.trim()) return
    const id = addTemplate({
      name: newName,
      category: newCategory,
      description: newDesc,
      content: newContent,
    })
    setSelectedId(id)
    setVarValues({})
    setNewName('')
    setNewDesc('')
    setNewContent('')
    setCreating(false)
  }

  return (
    <div className="flex flex-col sm:flex-row gap-3 h-[420px] min-h-0 text-xs">
      {/* 左侧模板列表 */}
      <div className="w-full sm:w-[230px] shrink-0 flex flex-col border-b sm:border-b-0 sm:border-r border-gray-200 dark:border-white/10 pb-2 sm:pb-0 sm:pr-3 min-h-0">
        <div className="flex items-center gap-1.5 mb-2">
          <div className="relative flex-1">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              data-autofocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索模板..."
              className="w-full pl-7 pr-2 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 text-gray-800 dark:text-gray-100 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            title="新建自定义模板"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 shrink-0"
          >
            <Plus size={12} />
            新建
          </button>
        </div>

        <div className="flex flex-wrap gap-1 mb-2">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={`px-2 py-0.5 rounded t-micro transition-colors ${
                category === c
                  ? 'bg-accent text-white'
                  : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5'
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto space-y-1 scrollbar-thin pr-0.5">
          {filtered.map((item) => {
            const active = selected?.id === item.id && !creating
            return (
              <div
                key={item.id}
                onClick={() => handleSelectTemplate(item.id)}
                className={`group rounded-lg px-2.5 py-2 cursor-pointer border transition-colors ${
                  active
                    ? 'bg-accent/10 border-accent/40 text-gray-900 dark:text-white'
                    : 'border-transparent hover:bg-gray-100/80 dark:hover:bg-white/[0.04] text-gray-700 dark:text-gray-200'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-medium truncate">{item.name}</span>
                  {!item.builtIn && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        deleteTemplate(item.id)
                      }}
                      title="删除自定义模板"
                      className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
                <p className="t-micro text-gray-500 line-clamp-1 mt-0.5">
                  {item.description || item.category}
                </p>
              </div>
            )
          })}
          {filtered.length === 0 && (
            <p className="text-center text-gray-400 py-6">没有匹配的模板</p>
          )}
        </div>
      </div>

      {/* 右侧变量填槽 / 新建模板 */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {creating ? (
          <div className="flex-1 flex flex-col gap-2 overflow-y-auto scrollbar-thin pr-1">
            <div className="text-sm font-medium text-gray-800 dark:text-gray-100">
              新建 `/` 变量模板
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="模板名称"
                className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 text-gray-800 dark:text-gray-100"
              />
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="分类（如：研发 / 办公）"
                className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 text-gray-800 dark:text-gray-100"
              />
            </div>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="简短说明（可选）"
              className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 text-gray-800 dark:text-gray-100"
            />
            <textarea
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="输入模板内容，使用 {{变量名}} 或 {{变量名:默认值}} 定义可填写参数…"
              className="flex-1 min-h-[160px] resize-none p-2.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 font-mono text-gray-800 dark:text-gray-100 focus:outline-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!newName.trim() || !newContent.trim()}
                onClick={handleCreate}
                className="px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 text-white font-medium"
              >
                保存模板
              </button>
            </div>
          </div>
        ) : !selected ? (
          <div className="flex-1 flex items-center justify-center text-gray-400">
            请从左侧选择一个模板，或点击「新建」。
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 gap-2.5">
            <div>
              <div className="flex items-center gap-1.5">
                <Sparkles size={14} className="text-accent shrink-0" />
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                  {selected.name}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 t-micro text-gray-500">
                  {selected.category}
                </span>
              </div>
              {selected.description && (
                <p className="t-micro text-gray-500 mt-0.5">{selected.description}</p>
              )}
            </div>

            {variables.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto scrollbar-thin pr-1">
                {variables.map((v) => (
                  <div key={v.name} className="space-y-0.5">
                    <label className="block t-micro text-gray-600 dark:text-gray-300">
                      {v.name}
                      {v.defaultValue ? (
                        <span className="text-gray-400 ml-1">（默认：{v.defaultValue}）</span>
                      ) : null}
                    </label>
                    <input
                      type="text"
                      value={varValues[v.name] ?? ''}
                      onChange={(e) =>
                        setVarValues((prev) => ({ ...prev, [v.name]: e.target.value }))
                      }
                      placeholder={v.defaultValue || `请输入 ${v.name}`}
                      className="w-full px-2.5 py-1 rounded-md border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 text-gray-800 dark:text-gray-100 focus:outline-none focus:border-accent"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="flex-1 min-h-0 flex flex-col">
              <div className="t-micro text-gray-500 mb-1">生成预览：</div>
              <pre className="flex-1 min-h-0 overflow-y-auto scrollbar-thin p-2.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/25 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-gray-700 dark:text-gray-200">
                {previewText}
              </pre>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1 border-t border-gray-200 dark:border-white/10">
              <button
                type="button"
                onClick={() => {
                  onInsert(previewText)
                  onClose()
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5"
              >
                <FileText size={13} />
                填入输入框
              </button>
              <button
                type="button"
                onClick={() => {
                  onSendNow(previewText)
                  onClose()
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white font-medium"
              >
                <Send size={13} />
                直接发送
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * `/` 变量型 Prompt 模板库弹窗（v3.4.0）：支持 `{{变量}}` 填槽、自定义持久化、填入与一键发送。
 */
export function PromptTemplatePicker({ open, onClose, onInsert, onSendNow }: Props) {
  return (
    <Modal open={open} onClose={onClose} title="变量 Prompt 模板库（/tpl）" maxWidth="max-w-2xl">
      <PromptTemplateBody onClose={onClose} onInsert={onInsert} onSendNow={onSendNow} />
    </Modal>
  )
}
