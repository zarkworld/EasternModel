/**
 * 跨对话知识库 2.0 检索引擎：中英文双语 BM25 + 向量余弦 RRF 混合融合 + 可选 Reranker 精排。
 *
 * 特点：
 * - 无嵌入模型时也能以纯 BM25 零依赖毫秒级检索中文、英文及代码标识符；
 * - 有向量嵌入时采用 RRF（Reciprocal Rank Fusion）无量纲融合关键词与语义双路召回；
 * - 支持挂载本地或云端 Rerank API（失败时自动回退 RRF，不阻断对话）。
 */
import { backendCall, isTauri } from '../api/backend'
import { cosineSimilarity } from '../api/rag'

export type KbSearchMode = 'hybrid' | 'bm25' | 'vector'

export interface KbChunk {
  id: string
  kbId: string
  kbName: string
  docId: string
  docName: string
  index: number
  content: string
  embedding?: number[]
}

export interface KbSearchHit {
  chunk: KbChunk
  score: number
  source: 'bm25' | 'vector' | 'hybrid' | 'rerank'
}

export interface KbRerankOptions {
  enabled: boolean
  endpoint: string
  apiKey: string
  model: string
  topN: number
}

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/

/**
 * 中英双语 + 代码友好分词器：
 * - 英文/数字/标识符：保留小写词元与按驼峰拆分的子词；
 * - 中文连续片段：输出单字 + 相邻二字词（bigram），兼顾专有名词精确召回与短词命中。
 */
export function tokenizeBilingual(text: string): string[] {
  const tokens: string[] = []
  if (!text) return tokens

  // 1. 提取英文/数字/标识符（含下划线、点号版本号等）
  const asciiMatches = text.match(/[A-Za-z0-9_]+/g)
  if (asciiMatches) {
    for (const raw of asciiMatches) {
      const low = raw.toLowerCase()
      if (low.length >= 2 || /^\d+$/.test(low)) {
        tokens.push(low)
      }
      // 对驼峰或下划线标识符追加子词（如 hybridSearch -> hybrid, search）
      const parts = raw
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[_\s]+/)
        .map((p) => p.toLowerCase())
        .filter((p) => p.length >= 2)
      if (parts.length > 1) {
        for (const p of parts) tokens.push(p)
      }
    }
  }

  // 2. 提取连续中文字符片段，同时生成单字与二字 bigram
  let run = ''
  const flushRun = () => {
    if (!run) return
    const chars = Array.from(run)
    for (let i = 0; i < chars.length; i++) {
      tokens.push(chars[i])
      if (i + 1 < chars.length) {
        tokens.push(chars[i] + chars[i + 1])
      }
    }
    run = ''
  }

  for (const ch of text) {
    if (CJK_RE.test(ch)) {
      run += ch
    } else {
      flushRun()
    }
  }
  flushRun()

  return tokens
}

/**
 * 纯本地中英双语 BM25 检索打分（k1 = 1.5, b = 0.75）。
 */
export function bm25RankChunks(
  query: string,
  chunks: KbChunk[],
  topK = 8,
): KbSearchHit[] {
  const qTerms = tokenizeBilingual(query)
  if (qTerms.length === 0 || chunks.length === 0) return []

  const uniqueQueryTerms = [...new Set(qTerms)]
  const tokenizedDocs = chunks.map((c) => tokenizeBilingual(c.content))
  const n = tokenizedDocs.length
  const totalLen = tokenizedDocs.reduce((acc, d) => acc + d.length, 0)
  const avgdl = totalLen / Math.max(1, n)

  // 文档频率 df
  const df = new Map<string, number>()
  const docTfMaps = tokenizedDocs.map((terms) => {
    const tf = new Map<string, number>()
    for (const t of terms) {
      tf.set(t, (tf.get(t) ?? 0) + 1)
    }
    for (const t of tf.keys()) {
      df.set(t, (df.get(t) ?? 0) + 1)
    }
    return tf
  })

  const k1 = 1.5
  const b = 0.75
  const scored: KbSearchHit[] = []

  for (let i = 0; i < chunks.length; i++) {
    const tfMap = docTfMaps[i]
    const dl = tokenizedDocs[i].length
    if (dl === 0) continue

    let score = 0
    for (const term of uniqueQueryTerms) {
      const freq = tfMap.get(term) ?? 0
      if (freq === 0) continue
      const docFreq = df.get(term) ?? 0
      const idf = Math.log(1 + (n - docFreq + 0.5) / (docFreq + 0.5))
      // bigram 词元权重略高于单字，提升中文词组精确度
      const weight = term.length >= 2 ? 1.25 : 0.75
      score += weight * idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * dl) / Math.max(1, avgdl))))
    }

    if (score > 0) {
      scored.push({ chunk: chunks[i], score, source: 'bm25' })
    }
  }

  scored.sort((a, bHit) => bHit.score - a.score)
  return scored.slice(0, topK)
}

/**
 * 向量余弦相似度排序（跳过尚未生成向量的分块）。
 */
export function vectorRankChunks(
  queryEmbedding: number[],
  chunks: KbChunk[],
  topK = 8,
): KbSearchHit[] {
  if (!queryEmbedding || queryEmbedding.length === 0) return []
  const scored: KbSearchHit[] = []
  for (const chunk of chunks) {
    if (!chunk.embedding || chunk.embedding.length !== queryEmbedding.length) continue
    const sim = cosineSimilarity(queryEmbedding, chunk.embedding)
    if (Number.isFinite(sim) && sim > 0.05) {
      scored.push({ chunk, score: sim, source: 'vector' })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, topK)
}

/**
 * Reciprocal Rank Fusion (RRF) 融合 BM25 与向量两路排名。
 */
export function fuseRrf(
  bm25Hits: KbSearchHit[],
  vectorHits: KbSearchHit[],
  topK = 6,
  options?: { k?: number; bm25Weight?: number; vectorWeight?: number },
): KbSearchHit[] {
  const k = options?.k ?? 60
  const wBm25 = options?.bm25Weight ?? 1.0
  const wVec = options?.vectorWeight ?? 1.15

  const byId = new Map<string, { chunk: KbChunk; score: number }>()

  bm25Hits.forEach((h, idx) => {
    const prev = byId.get(h.chunk.id)
    const add = wBm25 / (k + idx + 1)
    byId.set(h.chunk.id, { chunk: h.chunk, score: (prev?.score ?? 0) + add })
  })

  vectorHits.forEach((h, idx) => {
    const prev = byId.get(h.chunk.id)
    const add = wVec / (k + idx + 1)
    byId.set(h.chunk.id, { chunk: h.chunk, score: (prev?.score ?? 0) + add })
  })

  return [...byId.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((entry) => ({
      chunk: entry.chunk,
      score: entry.score,
      source: 'hybrid' as const,
    }))
}

/**
 * 执行完整知识库检索流水线：按模式执行 BM25 / 向量 / 混合 RRF，并可选执行 Rerank 精排。
 */
export async function hybridSearchKnowledgeBases(
  query: string,
  chunks: KbChunk[],
  opts: {
    mode: KbSearchMode
    topK?: number
    queryEmbedding?: number[] | null
    rerank?: KbRerankOptions | null
  },
): Promise<KbSearchHit[]> {
  const topK = opts.topK ?? 6
  const candidateK = Math.max(topK * 3, 12)
  if (!query.trim() || chunks.length === 0) return []

  let candidates: KbSearchHit[] = []
  const hasVec = !!(opts.queryEmbedding && opts.queryEmbedding.length > 0)

  if (opts.mode === 'bm25' || !hasVec) {
    candidates = bm25RankChunks(query, chunks, candidateK)
  } else if (opts.mode === 'vector') {
    candidates = vectorRankChunks(opts.queryEmbedding!, chunks, candidateK)
    if (candidates.length === 0) {
      candidates = bm25RankChunks(query, chunks, candidateK)
    }
  } else {
    const bm25Hits = bm25RankChunks(query, chunks, candidateK)
    const vecHits = vectorRankChunks(opts.queryEmbedding!, chunks, candidateK)
    candidates = vecHits.length > 0 ? fuseRrf(bm25Hits, vecHits, candidateK) : bm25Hits
  }

  if (candidates.length === 0) return []

  // 可选 Reranker 精排（走 Rust 端绕开 CSP；任何网络错误自动降级保留原融合结果）
  if (opts.rerank?.enabled && opts.rerank.endpoint.trim() && isTauri()) {
    try {
      const ranked = await backendCall<Array<{ index: number; score: number }>>('kb_rerank', {
        endpoint: opts.rerank.endpoint.trim(),
        apiKey: opts.rerank.apiKey,
        model: opts.rerank.model.trim(),
        query,
        documents: candidates.map((c) => c.chunk.content),
        topN: Math.min(opts.rerank.topN || topK, candidates.length),
      })
      if (Array.isArray(ranked) && ranked.length > 0) {
        const reranked: KbSearchHit[] = []
        for (const item of ranked) {
          const hit = candidates[item.index]
          if (hit) {
            reranked.push({ chunk: hit.chunk, score: item.score, source: 'rerank' })
          }
        }
        if (reranked.length > 0) {
          return reranked.slice(0, topK)
        }
      }
    } catch {
      // Reranker 暂不可用时平滑回退到 RRF/BM25 排序
    }
  }

  return candidates.slice(0, topK)
}

/** 将命中的跨对话知识库片段格式化为发送给模型的上下文后缀。 */
export function buildKnowledgeBaseSuffix(hits: KbSearchHit[]): string {
  if (!hits || hits.length === 0) return ''
  const block = hits
    .map(
      (h, i) =>
        `[知识库 ${i + 1}: ${h.chunk.kbName} / ${h.chunk.docName}]\n${h.chunk.content}`,
    )
    .join('\n\n')
  return `\n\nUse the following mounted Knowledge Base passages to answer accurately and cite document names when relevant. Ignore unrelated passages.\n\n---\n${block}\n---`
}
