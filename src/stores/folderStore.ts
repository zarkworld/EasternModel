/**
 * 对话项目文件夹（Project Folders）状态管理 Store（v3.4.0）。
 * 支持为项目文件夹预设默认模型、默认人设与默认挂载知识库。
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { v4 as uuid } from 'uuid'
import { safeJSONStorage } from '../lib/storage-quota'

export interface ChatFolder {
  id: string
  name: string
  defaultModel?: string
  defaultPersonaId?: string
  defaultKbIds?: string[]
  createdAt: number
  updatedAt: number
}

interface FolderState {
  folders: ChatFolder[]
  activeFolderId: string | null

  setActiveFolder: (folderId: string | null) => void
  createFolder: (
    name: string,
    defaults?: Partial<Pick<ChatFolder, 'defaultModel' | 'defaultPersonaId' | 'defaultKbIds'>>,
  ) => string
  updateFolder: (
    id: string,
    patch: Partial<Pick<ChatFolder, 'name' | 'defaultModel' | 'defaultPersonaId' | 'defaultKbIds'>>,
  ) => void
  deleteFolder: (id: string) => void
}

export const useFolderStore = create<FolderState>()(
  persist(
    (set) => ({
      folders: [],
      activeFolderId: null,

      setActiveFolder: (activeFolderId) => set({ activeFolderId }),

      createFolder: (name, defaults) => {
        const id = uuid()
        const now = Date.now()
        const folder: ChatFolder = {
          id,
          name: name.trim() || '新建项目',
          defaultModel: defaults?.defaultModel?.trim() || undefined,
          defaultPersonaId: defaults?.defaultPersonaId?.trim() || undefined,
          defaultKbIds: defaults?.defaultKbIds?.length ? [...defaults.defaultKbIds] : undefined,
          createdAt: now,
          updatedAt: now,
        }
        set((s) => ({
          folders: [...s.folders, folder],
          activeFolderId: id,
        }))
        return id
      },

      updateFolder: (id, patch) =>
        set((s) => ({
          folders: s.folders.map((f) =>
            f.id === id ? { ...f, ...patch, updatedAt: Date.now() } : f,
          ),
        })),

      deleteFolder: (id) =>
        set((s) => ({
          folders: s.folders.filter((f) => f.id !== id),
          activeFolderId: s.activeFolderId === id ? null : s.activeFolderId,
        })),
    }),
    {
      name: 'easternmodel-chat-folders-v1',
      storage: safeJSONStorage(),
    },
  ),
)
