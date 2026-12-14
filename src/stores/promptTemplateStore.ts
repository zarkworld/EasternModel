/**
 * 自定义 `/` 变量型 Prompt 模板 Store（v3.4.0）。
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { v4 as uuid } from 'uuid'
import { safeJSONStorage } from '../lib/storage-quota'
import type { PromptTemplateItem } from '../lib/prompt-variables'

interface PromptTemplateState {
  customTemplates: PromptTemplateItem[]

  addTemplate: (
    item: Omit<PromptTemplateItem, 'id' | 'builtIn'>,
  ) => string
  updateTemplate: (
    id: string,
    patch: Partial<Omit<PromptTemplateItem, 'id' | 'builtIn'>>,
  ) => void
  deleteTemplate: (id: string) => void
}

export const usePromptTemplateStore = create<PromptTemplateState>()(
  persist(
    (set) => ({
      customTemplates: [],

      addTemplate: (item) => {
        const id = uuid()
        const entry: PromptTemplateItem = {
          id,
          name: item.name.trim() || '自定义模板',
          category: item.category.trim() || '自定义',
          description: item.description.trim(),
          content: item.content,
          builtIn: false,
        }
        set((s) => ({
          customTemplates: [entry, ...s.customTemplates],
        }))
        return id
      },

      updateTemplate: (id, patch) =>
        set((s) => ({
          customTemplates: s.customTemplates.map((t) =>
            t.id === id ? { ...t, ...patch } : t,
          ),
        })),

      deleteTemplate: (id) =>
        set((s) => ({
          customTemplates: s.customTemplates.filter((t) => t.id !== id),
        })),
    }),
    {
      name: 'easternmodel-prompt-templates-v1',
      storage: safeJSONStorage(),
    },
  ),
)
