/**
 * 跨对话持久知识库（Knowledge Base 2.0）状态管理 Store。
 *
 * 独立于单对话 `ragStore`：
 * - 允许用户建立多个命名知识库，导入多格式文件或绑定本地目录一键增量同步；
 * - 任意对话可勾选挂载多个知识库，支持纯 BM25 / 向量 / 混合 RRF 与可选 Reranker 精排；
 * - Reranker API 密钥仅存系统密钥库（`kb-rerank-api-key`），绝不落盘 localStorage。
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { v4 as uuid } from 'uuid'
import { backendCall, isTauri, secretParkGet, secretParkSet } from '../api/backend'
import { chunkText, extractText, generateEmbeddings } from '../api/rag'
import { safeJSONStorage } from '../lib/storage-quota'
import { kbDeleteChunks, kbLoadChunks, kbSaveChunks } from '../lib/kbDB'
import {
  hybridSearchKnowledgeBases,
  type KbChunk,
  type KbSearchHit,
  type KbSearchMode,
} from '../lib/kb-hybrid-search'
import { useRAGStore } from './ragStore'

export const KB_RERANK_KEY_ACCOUNT = 'kb-rerank-api-key'

export interface KbDocumentMeta {
  id: string
  name: string
  relativePath?: string
  sourceUrl?: string
  size: number
  chunkCount: number
  hasVectors: boolean
  mtimeMs?: number
  addedAt: number
}

export interface KnowledgeBase {
  id: string
  name: string
  description: string
  folderPath?: string
  searchMode: KbSearchMode
  documents: KbDocumentMeta[]
  createdAt: number
  updatedAt: number
}

export interface KbRerankConfig {
  enabled: boolean
  endpoint: string
  model: string
  topN: number
}

interface ScannedFolderFile {
  relativePath: string
  name: string
  size: number
  mtimeMs: number
  content: string
}

export const RERANK_PRESETS = [
  {
    id: 'siliconflow',
    name: '硅基流动 BGE-Reranker',
    endpoint: 'https://api.siliconflow.cn/v1/rerank',
    model: 'BAAI/bge-reranker-v2-m3',
  },
  {
    id: 'jina',
    name: 'Jina Reranker v2',
    endpoint: 'https://api.jina.ai/v1/rerank',
    model: 'jina-reranker-v2-base-multilingual',
  },
  {
    id: 'local',
    name: '本地兼容 Rerank (127.0.0.1)',
    endpoint: 'http://127.0.0.1:8080/v1/rerank',
    model: 'bge-reranker-v2-m3',
  },
] as const

interface KnowledgeBaseState {
  bases: KnowledgeBase[]
  /** 按 conversationId 记录已挂载的知识库 ID 列表。 */
  mountedByConversation: Record<string, string[]>
  rerankConfig: KbRerankConfig
  /** 内存缓存的按 kbId 分块列表（持久化载体在 IndexedDB `easternmodel-kb-v1`）。 */
  chunkCache: Record<string, KbChunk[]>
  lastHits: KbSearchHit[]

  createBase: (name: string, description?: string, folderPath?: string) => string
  updateBase: (kbId: string, patch: Partial<Pick<KnowledgeBase, 'name' | 'description' | 'folderPath' | 'searchMode'>>) => void
  deleteBase: (kbId: string) => Promise<void>
  setRerankConfig: (patch: Partial<KbRerankConfig>) => void
  toggleMountForConversation: (conversationId: string, kbId: string) => void
  getMountedBases: (conversationId: string) => KnowledgeBase[]
  addFilesToBase: (kbId: string, files: File[]) => Promise<{ added: number; chunks: number; withVectors: boolean }>
  addTextDocumentToBase: (
    kbId: string,
    doc: { name: string; content: string; relativePath?: string; sourceUrl?: string },
  ) => Promise<{ docId: string; chunks: number; withVectors: boolean; replaced: boolean }>
  importUrlToBase: (
    kbId: string,
    url: string,
  ) => Promise<{ title: string; docId: string; chunks: number; withVectors: boolean }>
  syncFolderToBase: (kbId: string, folderPath?: string) => Promise<{ scanned: number; updated: number; skipped: number }>
  removeDocumentFromBase: (kbId: string, docId: string) => Promise<void>
  searchMountedBases: (conversationId: string, query: string, topK?: number) => Promise<KbSearchHit[]>
}

async function tryEmbedTexts(texts: string[]): Promise<number[][] | null> {
  if (texts.length === 0) return null
  try {
    const model = useRAGStore.getState().embeddingModel || 'nomic-embed-text'
    const vecs = await generateEmbeddings(texts, model, { purpose: 'background' })
    return Array.isArray(vecs) && vecs.length === texts.length ? vecs : null
  } catch {
    // 嵌入服务未启动或未下载嵌入模型时，不阻止导入，自动保留纯 BM25 秒查能力
    return null
  }
}

export async function loadKbRerankApiKey(): Promise<string> {
  if (!isTauri()) return ''
  return (await secretParkGet(KB_RERANK_KEY_ACCOUNT).catch(() => null)) ?? ''
}

export async function saveKbRerankApiKey(apiKey: string): Promise<void> {
  if (!isTauri()) return
  await secretParkSet(KB_RERANK_KEY_ACCOUNT, apiKey.trim())
}

export const useKnowledgeBaseStore = create<KnowledgeBaseState>()(
  persist(
    (set, get) => ({
      bases: [],
      mountedByConversation: {},
      rerankConfig: {
        enabled: false,
        endpoint: 'https://api.siliconflow.cn/v1/rerank',
        model: 'BAAI/bge-reranker-v2-m3',
        topN: 6,
      },
      chunkCache: {},
      lastHits: [],

      createBase: (name, description = '', folderPath) => {
        const id = uuid()
        const now = Date.now()
        const kb: KnowledgeBase = {
          id,
          name: name.trim() || '新建知识库',
          description: description.trim(),
          folderPath: folderPath?.trim() || undefined,
          searchMode: 'hybrid',
          documents: [],
          createdAt: now,
          updatedAt: now,
        }
        set((s) => ({ bases: [kb, ...s.bases] }))
        return id
      },

      updateBase: (kbId, patch) => {
        set((s) => ({
          bases: s.bases.map((b) =>
            b.id === kbId ? { ...b, ...patch, updatedAt: Date.now() } : b,
          ),
        }))
      },

      deleteBase: async (kbId) => {
        await kbDeleteChunks(kbId).catch(() => {})
        set((s) => {
          const nextMounted: Record<string, string[]> = {}
          for (const [cid, list] of Object.entries(s.mountedByConversation)) {
            const filtered = list.filter((id) => id !== kbId)
            if (filtered.length > 0) nextMounted[cid] = filtered
          }
          const nextCache = { ...s.chunkCache }
          delete nextCache[kbId]
          return {
            bases: s.bases.filter((b) => b.id !== kbId),
            mountedByConversation: nextMounted,
            chunkCache: nextCache,
          }
        })
      },

      setRerankConfig: (patch) => {
        set((s) => ({ rerankConfig: { ...s.rerankConfig, ...patch } }))
      },

      toggleMountForConversation: (conversationId, kbId) => {
        set((s) => {
          const cur = s.mountedByConversation[conversationId] ?? []
          const next = cur.includes(kbId) ? cur.filter((id) => id !== kbId) : [...cur, kbId]
          return {
            mountedByConversation: {
              ...s.mountedByConversation,
              [conversationId]: next,
            },
          }
        })
      },

      getMountedBases: (conversationId) => {
        const ids = get().mountedByConversation[conversationId] ?? []
        if (ids.length === 0) return []
        const idSet = new Set(ids)
        return get().bases.filter((b) => idSet.has(b.id))
      },

      addFilesToBase: async (kbId, files) => {
        const kb = get().bases.find((b) => b.id === kbId)
        if (!kb) throw new Error('知识库不存在。')

        const existingChunks = get().chunkCache[kbId] ?? (await kbLoadChunks(kbId))
        let nextChunks = [...existingChunks]
        const nextDocs = [...kb.documents]
        let added = 0
        let totalNewChunks = 0
        let anyVectors = false

        for (const file of files) {
          const text = await extractText(file)
          const pieces = chunkText(text, 600, 100)
          if (pieces.length === 0) continue

          const vectors = await tryEmbedTexts(pieces)
          const docId = uuid()
          const created: KbChunk[] = pieces.map((content, idx) => ({
            id: `${docId}:${idx}`,
            kbId,
            kbName: kb.name,
            docId,
            docName: file.name,
            index: idx,
            content,
            embedding: vectors?.[idx],
          }))
          if (vectors) anyVectors = true
          nextChunks = [...nextChunks, ...created]
          nextDocs.push({
            id: docId,
            name: file.name,
            size: file.size,
            chunkCount: created.length,
            hasVectors: !!vectors,
            mtimeMs: file.lastModified || Date.now(),
            addedAt: Date.now(),
          })
          added += 1
          totalNewChunks += created.length
        }

        await kbSaveChunks(kbId, nextChunks)
        set((s) => ({
          chunkCache: { ...s.chunkCache, [kbId]: nextChunks },
          bases: s.bases.map((b) =>
            b.id === kbId ? { ...b, documents: nextDocs, updatedAt: Date.now() } : b,
          ),
        }))
        return { added, chunks: totalNewChunks, withVectors: anyVectors }
      },

      addTextDocumentToBase: async (kbId, doc) => {
        const kb = get().bases.find((b) => b.id === kbId)
        if (!kb) throw new Error('知识库不存在。')
        const content = doc.content.trim()
        if (!content) throw new Error('文档内容为空，无法建立索引。')

        const pieces = chunkText(content, 600, 100)
        if (pieces.length === 0) throw new Error('未能切分出有效文本片段。')

        const existingChunks = get().chunkCache[kbId] ?? (await kbLoadChunks(kbId))
        let nextChunks = [...existingChunks]
        const nextDocs = [...kb.documents]
        let replaced = false

        const prevDoc = nextDocs.find((d) => {
          if (doc.relativePath && d.relativePath === doc.relativePath) return true
          if (doc.sourceUrl && d.sourceUrl === doc.sourceUrl) return true
          return false
        })
        if (prevDoc) {
          replaced = true
          nextChunks = nextChunks.filter((c) => c.docId !== prevDoc.id)
          const idx = nextDocs.findIndex((d) => d.id === prevDoc.id)
          if (idx >= 0) nextDocs.splice(idx, 1)
        }

        const vectors = await tryEmbedTexts(pieces)
        const docId = uuid()
        const displayName = doc.name.trim() || '未命名文档.md'
        const created: KbChunk[] = pieces.map((piece, idx) => ({
          id: `${docId}:${idx}`,
          kbId,
          kbName: kb.name,
          docId,
          docName: displayName,
          index: idx,
          content: piece,
          embedding: vectors?.[idx],
        }))

        nextChunks = [...nextChunks, ...created]
        nextDocs.push({
          id: docId,
          name: displayName,
          relativePath: doc.relativePath,
          sourceUrl: doc.sourceUrl,
          size: new TextEncoder().encode(content).length,
          chunkCount: created.length,
          hasVectors: !!vectors,
          mtimeMs: Date.now(),
          addedAt: Date.now(),
        })

        await kbSaveChunks(kbId, nextChunks)
        set((s) => ({
          chunkCache: { ...s.chunkCache, [kbId]: nextChunks },
          bases: s.bases.map((b) =>
            b.id === kbId ? { ...b, documents: nextDocs, updatedAt: Date.now() } : b,
          ),
        }))

        return { docId, chunks: created.length, withVectors: !!vectors, replaced }
      },

      importUrlToBase: async (kbId, rawUrl) => {
        const cleanUrl = rawUrl.trim()
        if (!/^https?:\/\/\S+/i.test(cleanUrl)) {
          throw new Error('请输入以 http:// 或 https:// 开头的有效网页地址。')
        }
        if (!isTauri()) {
          throw new Error('网页抓取入库需要在桌面端应用中使用。')
        }
        const { useSettingsStore } = await import('./settingsStore')
        const rawUa = (useSettingsStore.getState().settings.searchUserAgent || '').trim()
        const fetched = await backendCall<{
          url: string
          status: number
          title?: string
          text?: string
          notText?: string
        }>('web_fetch', {
          url: cleanUrl,
          userAgent: rawUa || undefined,
        })
        if (fetched.status < 200 || fetched.status >= 300) {
          throw new Error(`抓取失败（HTTP ${fetched.status}）：${cleanUrl}`)
        }
        const text = (fetched.text || '').trim()
        if (!text) {
          throw new Error(fetched.notText || '该网页未提取到可索引正文文本。')
        }
        const title = (fetched.title || '').trim() || cleanUrl
        const fullDoc = `# ${title}\n来源：${cleanUrl}\n\n${text}`
        const res = await get().addTextDocumentToBase(kbId, {
          name: title,
          content: fullDoc,
          sourceUrl: cleanUrl,
        })
        return {
          title,
          docId: res.docId,
          chunks: res.chunks,
          withVectors: res.withVectors,
        }
      },

      syncFolderToBase: async (kbId, overridePath) => {
        const kb = get().bases.find((b) => b.id === kbId)
        if (!kb) throw new Error('知识库不存在。')
        const target = (overridePath ?? kb.folderPath ?? '').trim()
        if (!target) throw new Error('请先为该知识库绑定本地文件夹路径。')
        if (!isTauri()) throw new Error('本地文件夹同步仅在桌面端可用。')

        const scanned = await backendCall<ScannedFolderFile[]>('kb_scan_folder', {
          folderPath: target,
          maxFiles: 120,
        })

        const existingChunks = get().chunkCache[kbId] ?? (await kbLoadChunks(kbId))
        const existingByRel = new Map(
          kb.documents.filter((d) => d.relativePath).map((d) => [d.relativePath!, d]),
        )

        let nextChunks = [...existingChunks]
        const nextDocs = [...kb.documents]
        let updated = 0
        let skipped = 0

        for (const f of scanned) {
          const prev = existingByRel.get(f.relativePath)
          if (prev && prev.mtimeMs === f.mtimeMs && prev.size === f.size) {
            skipped += 1
            continue
          }
          if (prev) {
            nextChunks = nextChunks.filter((c) => c.docId !== prev.id)
            const idx = nextDocs.findIndex((d) => d.id === prev.id)
            if (idx >= 0) nextDocs.splice(idx, 1)
          }

          const pieces = chunkText(f.content, 600, 100)
          if (pieces.length === 0) continue

          const vectors = await tryEmbedTexts(pieces)
          const docId = uuid()
          const created: KbChunk[] = pieces.map((content, idx) => ({
            id: `${docId}:${idx}`,
            kbId,
            kbName: kb.name,
            docId,
            docName: f.relativePath,
            index: idx,
            content,
            embedding: vectors?.[idx],
          }))
          nextChunks = [...nextChunks, ...created]
          nextDocs.push({
            id: docId,
            name: f.name,
            relativePath: f.relativePath,
            size: f.size,
            chunkCount: created.length,
            hasVectors: !!vectors,
            mtimeMs: f.mtimeMs,
            addedAt: Date.now(),
          })
          updated += 1
        }

        await kbSaveChunks(kbId, nextChunks)
        set((s) => ({
          chunkCache: { ...s.chunkCache, [kbId]: nextChunks },
          bases: s.bases.map((b) =>
            b.id === kbId
              ? { ...b, folderPath: target, documents: nextDocs, updatedAt: Date.now() }
              : b,
          ),
        }))
        return { scanned: scanned.length, updated, skipped }
      },

      removeDocumentFromBase: async (kbId, docId) => {
        const existingChunks = get().chunkCache[kbId] ?? (await kbLoadChunks(kbId))
        const nextChunks = existingChunks.filter((c) => c.docId !== docId)
        await kbSaveChunks(kbId, nextChunks)
        set((s) => ({
          chunkCache: { ...s.chunkCache, [kbId]: nextChunks },
          bases: s.bases.map((b) =>
            b.id === kbId
              ? { ...b, documents: b.documents.filter((d) => d.id !== docId), updatedAt: Date.now() }
              : b,
          ),
        }))
      },

      searchMountedBases: async (conversationId, query, topK = 6) => {
        const mounted = get().getMountedBases(conversationId)
        if (mounted.length === 0 || !query.trim()) return []

        const allChunks: KbChunk[] = []
        let needVector = false
        let effectiveMode: KbSearchMode = 'bm25'

        for (const kb of mounted) {
          let list = get().chunkCache[kb.id]
          if (!list) {
            list = await kbLoadChunks(kb.id)
            set((s) => ({ chunkCache: { ...s.chunkCache, [kb.id]: list } }))
          }
          // 同步最新知识库名称，避免改名后分块标题陈旧
          for (const c of list) {
            allChunks.push(c.kbName === kb.name ? c : { ...c, kbName: kb.name })
          }
          if (kb.searchMode !== 'bm25' && kb.documents.some((d) => d.hasVectors)) {
            needVector = true
          }
          if (kb.searchMode === 'hybrid') effectiveMode = 'hybrid'
          else if (kb.searchMode === 'vector' && effectiveMode !== 'hybrid') effectiveMode = 'vector'
        }

        if (allChunks.length === 0) return []

        let queryEmbedding: number[] | null = null
        if (needVector) {
          const vecs = await tryEmbedTexts([query])
          queryEmbedding = vecs?.[0] ?? null
        }

        const rerankCfg = get().rerankConfig
        const rerankKey = rerankCfg.enabled ? await loadKbRerankApiKey() : ''

        const hits = await hybridSearchKnowledgeBases(query, allChunks, {
          mode: effectiveMode,
          topK,
          queryEmbedding,
          rerank: rerankCfg.enabled
            ? {
                enabled: true,
                endpoint: rerankCfg.endpoint,
                apiKey: rerankKey,
                model: rerankCfg.model,
                topN: rerankCfg.topN,
              }
            : null,
        })
        set({ lastHits: hits })
        return hits
      },
    }),
    {
      name: 'lu-knowledge-bases',
      storage: safeJSONStorage(),
      partialize: (s) => ({
        bases: s.bases,
        mountedByConversation: s.mountedByConversation,
        rerankConfig: s.rerankConfig,
      }),
    },
  ),
)
