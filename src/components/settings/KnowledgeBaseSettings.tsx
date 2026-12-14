import { useEffect, useRef, useState } from 'react'
import {
  Database,
  Plus,
  Trash2,
  FolderSync,
  Upload,
  Sparkles,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
} from 'lucide-react'
import { backendCall, isTauri } from '../../api/backend'
import {
  RERANK_PRESETS,
  loadKbRerankApiKey,
  saveKbRerankApiKey,
  useKnowledgeBaseStore,
} from '../../stores/knowledgeBaseStore'
import type { KbSearchMode } from '../../lib/kb-hybrid-search'
import { InlineToggle } from './InlineToggle'

const ACCEPT_KB_FILES = '.pdf,.docx,.md,.markdown,.txt,.csv,.tsv,.json,.yaml,.yml,.toml,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.sql,.html'

const MODE_LABELS: Record<KbSearchMode, string> = {
  hybrid: '混合 (BM25 + 向量)',
  bm25: '纯 BM25 (免嵌入模型)',
  vector: '纯向量语义',
}

/**
 * 跨对话持久知识库（Knowledge Base 2.0）管理面板。
 * 支持多主题知识库、多格式文件导入、本地文件夹增量同步、BM25/向量混合模式切换及 Reranker 精排配置。
 */
export function KnowledgeBaseSettings() {
  const {
    bases,
    rerankConfig,
    createBase,
    updateBase,
    deleteBase,
    setRerankConfig,
    addFilesToBase,
    importUrlToBase,
    syncFolderToBase,
    removeDocumentFromBase,
  } = useKnowledgeBaseStore()

  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [urlOpenKbId, setUrlOpenKbId] = useState<string | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [isErr, setIsErr] = useState(false)
  const [rerankKey, setRerankKey] = useState('')
  const [showRerank, setShowRerank] = useState(false)
  const fileTargetRef = useRef<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void loadKbRerankApiKey().then((k) => {
      if (k) setRerankKey(k)
    })
  }, [])

  const showOk = (msg: string) => {
    setIsErr(false)
    setNotice(msg)
  }
  const showErr = (err: unknown) => {
    setIsErr(true)
    setNotice(err instanceof Error ? err.message : String(err))
  }

  const handleCreate = () => {
    const trimmed = newName.trim()
    if (!trimmed) return
    createBase(trimmed, newDesc)
    setNewName('')
    setNewDesc('')
    showOk(`已创建知识库「${trimmed}」，可在任意对话的文档面板中一键挂载。`)
  }

  const handlePickFiles = (kbId: string) => {
    fileTargetRef.current = kbId
    fileInputRef.current?.click()
  }

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const kbId = fileTargetRef.current
    const list = e.target.files ? Array.from(e.target.files) : []
    e.target.value = ''
    if (!kbId || list.length === 0) return

    setBusyId(kbId)
    setNotice(null)
    try {
      const res = await addFilesToBase(kbId, list)
      showOk(
        `已导入 ${res.added} 个文档（共 ${res.chunks} 个片段${res.withVectors ? '，含向量 + BM25 双索引' : '，已建立 BM25 索引'}）。`,
      )
    } catch (err) {
      showErr(err)
    } finally {
      setBusyId(null)
    }
  }

  const handlePickFolderAndSync = async (kbId: string, existingFolder?: string) => {
    if (!isTauri()) {
      showErr('本地文件夹同步仅在桌面端应用中可用。')
      return
    }
    setBusyId(kbId)
    setNotice(null)
    try {
      let folder = existingFolder
      if (!folder) {
        const picked = await backendCall<string | null>('pick_folder')
        if (!picked) return
        folder = picked
      }
      const res = await syncFolderToBase(kbId, folder)
      showOk(
        `目录同步完成：扫描 ${res.scanned} 个文本/代码文件，新增或更新 ${res.updated} 个，跳过未变更 ${res.skipped} 个。`,
      )
    } catch (err) {
      showErr(err)
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveRerankKey = async () => {
    try {
      await saveKbRerankApiKey(rerankKey)
      showOk('Reranker API 密钥已安全写入系统密钥库。')
    } catch (err) {
      showErr(err)
    }
  }

  return (
    <div className="space-y-3" data-testid="knowledge-base-settings">
      <p className="t-micro text-gray-500 leading-relaxed">
        创建可跨对话复用的持久知识库，支持绑定本地笔记/代码目录自动增量索引；检索采用中英文 BM25 + 向量 RRF 混合排序（未装嵌入模型也可直接 BM25 秒查），并可选接 Reranker 精排。
      </p>

      {/* 新建知识库 */}
      <div className="rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.02] p-2.5 space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate()
            }}
            placeholder="知识库名称（如：产品文档 / Rust 笔记）"
            className="px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
          />
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="简介（可选）"
            className="px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
          />
        </div>
        <button
          type="button"
          onClick={handleCreate}
          disabled={!newName.trim()}
          data-testid="kb-create-btn"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-600/15 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-300 hover:bg-blue-600/25 disabled:opacity-40"
        >
          <Plus size={12} /> 新建知识库
        </button>
      </div>

      {/* 知识库列表 */}
      {bases.length === 0 ? (
        <div className="t-micro text-gray-500 py-1">
          还没有持久化知识库。新建后导入文档或绑定本地目录，即可在任意聊天窗口挂载使用。
        </div>
      ) : (
        <div className="space-y-2">
          {bases.map((kb) => {
            const busy = busyId === kb.id
            const totalChunks = kb.documents.reduce((acc, d) => acc + d.chunkCount, 0)
            return (
              <div
                key={kb.id}
                className="rounded-lg border border-gray-200 dark:border-white/10 bg-white/70 dark:bg-white/[0.02] p-2.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Database size={12} className="text-blue-400 shrink-0" />
                      <span className="text-xs font-medium text-gray-800 dark:text-gray-200 truncate">
                        {kb.name}
                      </span>
                      <span className="t-micro text-gray-500">
                        {kb.documents.length} 篇 · {totalChunks} 片段
                      </span>
                    </div>
                    {kb.description && (
                      <p className="t-micro text-gray-500 mt-0.5">{kb.description}</p>
                    )}
                    {kb.folderPath && (
                      <p className="t-micro font-mono text-gray-500 truncate mt-0.5" title={kb.folderPath}>
                        同步目录：{kb.folderPath}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteBase(kb.id)}
                    className="p-1 rounded text-gray-500 hover:text-red-400"
                    title="删除知识库"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                {/* 检索模式 + 动作按钮 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label="检索模式"
                    value={kb.searchMode}
                    onChange={(e) => updateBase(kb.id, { searchMode: e.target.value as KbSearchMode })}
                    className="px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 t-micro text-gray-700 dark:text-gray-300"
                  >
                    {(Object.keys(MODE_LABELS) as KbSearchMode[]).map((m) => (
                      <option key={m} value={m}>
                        {MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handlePickFiles(kb.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-gray-200 dark:border-white/10 t-micro text-gray-700 dark:text-gray-300 hover:border-blue-400/40 disabled:opacity-40"
                  >
                    {busy ? <Loader2 size={10} className="animate-spin" /> : <Upload size={10} />}
                    导入文件
                  </button>

                  {isTauri() && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePickFolderAndSync(kb.id, kb.folderPath)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-gray-200 dark:border-white/10 t-micro text-gray-700 dark:text-gray-300 hover:border-blue-400/40 disabled:opacity-40"
                      >
                        {kb.folderPath ? <FolderSync size={10} /> : <FolderOpen size={10} />}
                        {kb.folderPath ? '增量同步目录' : '绑定并同步目录'}
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setUrlOpenKbId((cur) => (cur === kb.id ? null : kb.id))
                          setUrlInput('')
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-gray-200 dark:border-white/10 t-micro text-gray-700 dark:text-gray-300 hover:border-blue-400/40 disabled:opacity-40"
                      >
                        <Globe size={10} />
                        导入网页 URL
                      </button>
                    </>
                  )}
                </div>

                {urlOpenKbId === kb.id && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="url"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && urlInput.trim() && !busy) {
                          setBusyId(kb.id)
                          void importUrlToBase(kb.id, urlInput)
                            .then((res) => {
                              showOk(
                                `网页已抓取入库：「${res.title}」（${res.chunks} 片段${res.withVectors ? ' · 含语义向量' : ''}）`,
                              )
                              setUrlInput('')
                              setUrlOpenKbId(null)
                            })
                            .catch((err) => showErr(err))
                            .finally(() => setBusyId(null))
                        }
                      }}
                      placeholder="https://example.com/docs/..."
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !urlInput.trim()}
                      onClick={() => {
                        setBusyId(kb.id)
                        void importUrlToBase(kb.id, urlInput)
                          .then((res) => {
                            showOk(
                              `网页已抓取入库：「${res.title}」（${res.chunks} 片段${res.withVectors ? ' · 含语义向量' : ''}）`,
                            )
                            setUrlInput('')
                            setUrlOpenKbId(null)
                          })
                          .catch((err) => showErr(err))
                          .finally(() => setBusyId(null))
                      }}
                      className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white t-micro shrink-0"
                    >
                      抓取入库
                    </button>
                  </div>
                )}

                {kb.documents.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1 pt-1 border-t border-gray-200/70 dark:border-white/5">
                    {kb.documents.map((doc) => (
                      <div key={doc.id} className="flex items-center justify-between gap-2 t-micro text-gray-500">
                        <span className="flex items-center gap-1 min-w-0 truncate">
                          <FileText size={10} className="shrink-0" />
                          <span className="truncate" title={doc.sourceUrl ?? doc.relativePath ?? doc.name}>
                            {doc.sourceUrl ? `[网页] ${doc.name}` : (doc.relativePath ?? doc.name)}
                          </span>
                          <span className="shrink-0 text-gray-400">
                            ({doc.chunkCount}段{doc.hasVectors ? '·向量' : '·BM25'})
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void removeDocumentFromBase(kb.id, doc.id)}
                          className="text-gray-500 hover:text-red-400 shrink-0"
                          title="移除文档"
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Reranker 精排配置 */}
      <div className="pt-2 border-t border-gray-200 dark:border-white/10 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowRerank((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
          >
            <Sparkles size={12} className="text-blue-400" />
            Reranker 重排模型配置（可选精排）
          </button>
          <InlineToggle
            enabled={rerankConfig.enabled}
            onChange={() => setRerankConfig({ enabled: !rerankConfig.enabled })}
            label={rerankConfig.enabled ? '已启用' : '已关闭'}
          />
        </div>

        {(showRerank || rerankConfig.enabled) && (
          <div className="space-y-2 rounded-lg border border-gray-200 dark:border-white/10 bg-black/5 dark:bg-black/25 p-2.5">
            <div className="flex flex-wrap gap-1">
              {RERANK_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setRerankConfig({ endpoint: p.endpoint, model: p.model })}
                  className="px-1.5 py-0.5 rounded t-micro bg-white/5 border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                >
                  {p.name}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={rerankConfig.endpoint}
              onChange={(e) => setRerankConfig({ endpoint: e.target.value })}
              placeholder="Rerank API 地址（如 https://api.siliconflow.cn/v1/rerank）"
              className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={rerankConfig.model}
                onChange={(e) => setRerankConfig({ model: e.target.value })}
                placeholder="重排模型名（如 BAAI/bge-reranker-v2-m3）"
                className="w-full px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs font-mono"
              />
              <div className="flex gap-1">
                <input
                  type="password"
                  autoComplete="off"
                  value={rerankKey}
                  onChange={(e) => setRerankKey(e.target.value)}
                  placeholder="API Key（本地服务可留空）"
                  className="flex-1 min-w-0 px-2 py-1 rounded bg-black/5 dark:bg-black/30 border border-gray-200 dark:border-white/10 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveRerankKey()}
                  className="px-2 py-1 rounded border border-gray-200 dark:border-white/10 t-micro text-gray-700 dark:text-gray-300 hover:border-blue-400/40 shrink-0"
                >
                  存密钥
                </button>
              </div>
            </div>
            <p className="t-micro text-gray-500">
              Rerank API 密钥仅存于系统密钥库；若重排服务不可达将自动平滑回退至本地 RRF 融合排序。
            </p>
          </div>
        )}
      </div>

      {notice && (
        <div className={`t-micro leading-snug ${isErr ? 'text-red-500 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
          {notice}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPT_KB_FILES}
        onChange={(e) => void handleFilesSelected(e)}
        className="hidden"
      />
    </div>
  )
}
