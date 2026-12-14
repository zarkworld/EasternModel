/**
 * 内置 AI 笔记（Notes）状态管理 Store（v3.4.0）。
 * 打通「对话回答 / 翻译 / 深度研究 -> AI 笔记 -> 知识库 RAG」工作流闭环。
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { v4 as uuid } from 'uuid'
import { safeJSONStorage } from '../lib/storage-quota'

export interface NoteItem {
  id: string
  title: string
  content: string
  folder: string
  tags: string[]
  sourceConversationId?: string
  syncedKbIds?: string[]
  createdAt: number
  updatedAt: number
}

const DEFAULT_FOLDERS = ['默认笔记', '工作纪要', '技术调研']

interface NotesState {
  notes: NoteItem[]
  folders: string[]
  activeNoteId: string | null

  createNote: (partial?: Partial<Pick<NoteItem, 'title' | 'content' | 'folder' | 'tags'>>) => string
  updateNote: (
    id: string,
    patch: Partial<Pick<NoteItem, 'title' | 'content' | 'folder' | 'tags'>>,
  ) => void
  deleteNote: (id: string) => void
  setActiveNote: (id: string | null) => void
  addFolder: (name: string) => void
  createNoteFromMessage: (
    title: string,
    content: string,
    conversationId?: string,
    folder?: string,
  ) => string
  markSyncedToKb: (noteId: string, kbId: string) => void
}

export const useNotesStore = create<NotesState>()(
  persist(
    (set, get) => ({
      notes: [],
      folders: DEFAULT_FOLDERS,
      activeNoteId: null,

      createNote: (partial) => {
        const id = uuid()
        const now = Date.now()
        const folder = partial?.folder?.trim() || get().folders[0] || '默认笔记'
        const note: NoteItem = {
          id,
          title: partial?.title?.trim() || '未命名笔记',
          content: partial?.content ?? '',
          folder,
          tags: partial?.tags ?? [],
          createdAt: now,
          updatedAt: now,
        }
        set((s) => ({
          notes: [note, ...s.notes],
          folders: s.folders.includes(folder) ? s.folders : [...s.folders, folder],
          activeNoteId: id,
        }))
        return id
      },

      updateNote: (id, patch) =>
        set((s) => ({
          notes: s.notes.map((n) =>
            n.id === id
              ? {
                  ...n,
                  ...patch,
                  updatedAt: Date.now(),
                }
              : n,
          ),
        })),

      deleteNote: (id) =>
        set((s) => {
          const remaining = s.notes.filter((n) => n.id !== id)
          const nextActive =
            s.activeNoteId === id ? (remaining[0]?.id ?? null) : s.activeNoteId
          return { notes: remaining, activeNoteId: nextActive }
        }),

      setActiveNote: (activeNoteId) => set({ activeNoteId }),

      addFolder: (name) => {
        const clean = name.trim()
        if (!clean) return
        set((s) => ({
          folders: s.folders.includes(clean) ? s.folders : [...s.folders, clean],
        }))
      },

      createNoteFromMessage: (title, content, conversationId, folder = '工作纪要') => {
        const id = uuid()
        const now = Date.now()
        const derivedTitle =
          title.trim() ||
          content
            .replace(/^#+\s*/gm, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 28) ||
          '对话摘录笔记'
        const note: NoteItem = {
          id,
          title: derivedTitle,
          content: content.trim(),
          folder,
          tags: [],
          sourceConversationId: conversationId,
          createdAt: now,
          updatedAt: now,
        }
        set((s) => ({
          notes: [note, ...s.notes],
          folders: s.folders.includes(folder) ? s.folders : [...s.folders, folder],
          activeNoteId: id,
        }))
        return id
      },

      markSyncedToKb: (noteId, kbId) =>
        set((s) => ({
          notes: s.notes.map((n) => {
            if (n.id !== noteId) return n
            const cur = n.syncedKbIds ?? []
            if (cur.includes(kbId)) return n
            return { ...n, syncedKbIds: [...cur, kbId], updatedAt: Date.now() }
          }),
        })),
    }),
    {
      name: 'easternmodel-notes-v1',
      storage: safeJSONStorage(),
    },
  ),
)
