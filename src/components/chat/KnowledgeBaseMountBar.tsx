import { Database, Settings2, Check } from 'lucide-react'
import { useKnowledgeBaseStore } from '../../stores/knowledgeBaseStore'
import { useUIStore } from '../../stores/uiStore'

interface KnowledgeBaseMountBarProps {
  conversationId: string
}

/**
 * 挂在对话「文档聊天」面板顶部的跨对话知识库选择器。
 * 任意对话可一键勾选一个或多个持久知识库（支持 BM25 + 向量混合检索与 Reranker）。
 */
export function KnowledgeBaseMountBar({ conversationId }: KnowledgeBaseMountBarProps) {
  const bases = useKnowledgeBaseStore((s) => s.bases)
  const mountedIds = useKnowledgeBaseStore((s) => s.mountedByConversation[conversationId] ?? [])
  const toggleMount = useKnowledgeBaseStore((s) => s.toggleMountForConversation)
  const openSettingsAt = useUIStore((s) => s.openSettingsAt)

  return (
    <div
      data-testid="kb-mount-bar"
      className="px-3 py-2 border-b border-gray-200 dark:border-white/5 bg-gray-50/60 dark:bg-white/[0.02] space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 t-micro font-medium text-gray-700 dark:text-gray-300">
          <Database size={11} className="text-blue-400" />
          跨对话知识库 ({mountedIds.length}/{bases.length})
        </span>
        <button
          type="button"
          onClick={() => openSettingsAt({ tab: 'agent' })}
          className="inline-flex items-center gap-1 t-micro text-blue-500 dark:text-blue-400 hover:underline"
          title="前往设置管理持久知识库与文件夹同步"
        >
          <Settings2 size={10} /> 管理
        </button>
      </div>

      {bases.length === 0 ? (
        <p className="t-micro text-gray-500 leading-snug">
          暂无知识库。点击「管理」创建主题库并导入文档或同步本地目录。
        </p>
      ) : (
        <div className="flex flex-wrap gap-1">
          {bases.map((kb) => {
            const mounted = mountedIds.includes(kb.id)
            return (
              <button
                key={kb.id}
                type="button"
                onClick={() => toggleMount(conversationId, kb.id)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full t-micro border transition-colors ${
                  mounted
                    ? 'bg-blue-600/20 border-blue-500/40 text-blue-700 dark:text-blue-300'
                    : 'bg-white/5 border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-400 hover:border-gray-400 dark:hover:border-white/20'
                }`}
                title={`${kb.name}（${kb.documents.length} 篇文档，模式：${kb.searchMode}）`}
              >
                {mounted && <Check size={9} />}
                <span className="max-w-[140px] truncate">{kb.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
