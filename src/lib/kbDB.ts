/**
 * 知识库 2.0 专用 IndexedDB 存储（独立数据库 `easternmodel-kb-v1`，与旧 `ragDB` 零冲突）。
 * 在无 IndexedDB 的 Node 测试环境下自动退化为进程内 Map，方便单元测试。
 */
import type { KbChunk } from './kb-hybrid-search'

const DB_NAME = 'easternmodel-kb-v1'
const DB_VERSION = 1
const STORE_NAME = 'chunks_by_kb'

const memoryFallback = new Map<string, KbChunk[]>()

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('打开知识库 IndexedDB 失败'))
  })
}

export async function kbLoadChunks(kbId: string): Promise<KbChunk[]> {
  if (!hasIndexedDb()) {
    return memoryFallback.get(kbId) ?? []
  }
  const db = await openDb()
  try {
    return await new Promise<KbChunk[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(kbId)
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as KbChunk[]) : [])
      req.onerror = () => reject(req.error ?? new Error('读取知识库分块失败'))
    })
  } finally {
    db.close()
  }
}

export async function kbSaveChunks(kbId: string, chunks: KbChunk[]): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.set(kbId, chunks)
    return
  }
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(chunks, kbId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('写入知识库分块失败'))
    })
  } finally {
    db.close()
  }
}

export async function kbDeleteChunks(kbId: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.delete(kbId)
    return
  }
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(kbId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('删除知识库分块失败'))
    })
  } finally {
    db.close()
  }
}
