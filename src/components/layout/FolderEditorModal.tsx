import { useState } from 'react'
import { FolderPlus, Trash2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { useFolderStore, type ChatFolder } from '../../stores/folderStore'
import { useModelStore } from '../../stores/modelStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useKnowledgeBaseStore } from '../../stores/knowledgeBaseStore'
import { displayModelName } from '../../api/providers/model-name'

interface Props {
  open: boolean
  folder: ChatFolder | null
  onClose: () => void
}

function FolderEditorForm({
  folder,
  onClose,
}: {
  folder: ChatFolder | null
  onClose: () => void
}) {
  const models = useModelStore((s) => s.models)
  const personas = useSettingsStore((s) => s.personas)
  const bases = useKnowledgeBaseStore((s) => s.bases)
  const createFolder = useFolderStore((s) => s.createFolder)
  const updateFolder = useFolderStore((s) => s.updateFolder)
  const deleteFolder = useFolderStore((s) => s.deleteFolder)

  const [name, setName] = useState(folder?.name ?? '')
  const [defaultModel, setDefaultModel] = useState(folder?.defaultModel ?? '')
  const [defaultPersonaId, setDefaultPersonaId] = useState(folder?.defaultPersonaId ?? '')
  const [defaultKbIds, setDefaultKbIds] = useState<string[]>(folder?.defaultKbIds ?? [])

  const toggleKb = (kbId: string) => {
    setDefaultKbIds((prev) =>
      prev.includes(kbId) ? prev.filter((id) => id !== kbId) : [...prev, kbId],
    )
  }

  const handleSave = () => {
    const cleanName = name.trim()
    if (!cleanName) return
    const payload = {
      defaultModel: defaultModel.trim() || undefined,
      defaultPersonaId: defaultPersonaId.trim() || undefined,
      defaultKbIds: defaultKbIds.length > 0 ? defaultKbIds : undefined,
    }
    if (folder) {
      updateFolder(folder.id, { name: cleanName, ...payload })
    } else {
      createFolder(cleanName, payload)
    }
    onClose()
  }

  const handleDelete = () => {
    if (!folder) return
    deleteFolder(folder.id)
    onClose()
  }

  return (
    <div className="space-y-3 text-xs">
      <div>
        <label className="block text-gray-600 dark:text-gray-300 mb-1">项目名称</label>
        <input
          type="text"
          data-autofocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSave()}
          placeholder="例如：Rust 服务端重构 / 英文论文精读"
          className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-black/20 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-500"
        />
      </div>

      <div>
        <label className="block text-gray-600 dark:text-gray-300 mb-1">
          默认模型（新建项目对话时自动切换）
        </label>
        <select
          value={defaultModel}
          onChange={(e) => setDefaultModel(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-lu-surface text-gray-900 dark:text-gray-100 focus:outline-none"
        >
          <option value="">跟随当前全局模型</option>
          {models.map((m) => (
            <option key={m.name} value={m.name}>
              {displayModelName(m.name)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-gray-600 dark:text-gray-300 mb-1">默认助手人设</label>
        <select
          value={defaultPersonaId}
          onChange={(e) => setDefaultPersonaId(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-lu-surface text-gray-900 dark:text-gray-100 focus:outline-none"
        >
          <option value="">无预设人设（跟随全局设定）</option>
          {personas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-gray-600 dark:text-gray-300 mb-1">
          默认挂载知识库（可多选）
        </label>
        {bases.length === 0 ? (
          <p className="t-micro text-gray-400">
            暂无知识库，可前往「设置 → 知识库」创建。
          </p>
        ) : (
          <div className="max-h-28 overflow-y-auto space-y-1 p-2 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/20 scrollbar-thin">
            {bases.map((kb) => {
              const checked = defaultKbIds.includes(kb.id)
              return (
                <label
                  key={kb.id}
                  className="flex items-center gap-2 cursor-pointer text-gray-700 dark:text-gray-200"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleKb(kb.id)}
                    className="rounded border-gray-300 text-blue-600"
                  />
                  <span className="truncate">{kb.name}</span>
                  <span className="t-micro text-gray-400 ml-auto shrink-0">
                    {kb.documents.length} 篇
                  </span>
                </label>
              )
            })}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-gray-200 dark:border-white/10">
        {folder ? (
          <button
            type="button"
            onClick={handleDelete}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-red-500 hover:bg-red-500/10 transition-colors"
          >
            <Trash2 size={14} />
            删除项目
          </button>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!name.trim()}
            onClick={handleSave}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 text-white font-medium"
          >
            <FolderPlus size={14} />
            {folder ? '保存修改' : '创建项目'}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 项目文件夹新建与预设编辑弹窗（v3.4.0）。
 */
export function FolderEditorModal({ open, folder, onClose }: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={folder ? `编辑项目：${folder.name}` : '新建项目文件夹'}
      maxWidth="max-w-md"
    >
      <FolderEditorForm key={folder?.id ?? 'new'} folder={folder} onClose={onClose} />
    </Modal>
  )
}
