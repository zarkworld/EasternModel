/**
 * 独立双栏翻译工作区（Translation Studio）状态管理 Store（v3.4.0）。
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { v4 as uuid } from 'uuid'
import { safeJSONStorage } from '../lib/storage-quota'
import type { TranslationStyleId } from '../lib/translation-studio'

export interface TranslationHistoryItem {
  id: string
  sourceLang: string
  targetLang: string
  style: TranslationStyleId
  sourceText: string
  translatedText: string
  model?: string
  secondModel?: string
  secondTranslatedText?: string
  createdAt: number
}

const MAX_TRANSLATION_HISTORY = 50

interface TranslationState {
  sourceLang: string
  targetLang: string
  style: TranslationStyleId
  glossaryText: string
  compareEnabled: boolean
  secondModel: string
  history: TranslationHistoryItem[]

  setSourceLang: (lang: string) => void
  setTargetLang: (lang: string) => void
  swapLanguages: () => void
  setStyle: (style: TranslationStyleId) => void
  setGlossaryText: (text: string) => void
  setCompareEnabled: (on: boolean) => void
  setSecondModel: (model: string) => void
  addHistory: (item: Omit<TranslationHistoryItem, 'id' | 'createdAt'>) => void
  removeHistory: (id: string) => void
  clearHistory: () => void
}

export const useTranslationStore = create<TranslationState>()(
  persist(
    (set) => ({
      sourceLang: 'auto',
      targetLang: 'zh-CN',
      style: 'general',
      glossaryText: '',
      compareEnabled: false,
      secondModel: '',
      history: [],

      setSourceLang: (sourceLang) => set({ sourceLang }),
      setTargetLang: (targetLang) => set({ targetLang }),
      swapLanguages: () =>
        set((s) => {
          if (s.sourceLang === 'auto') {
            return {
              sourceLang: s.targetLang,
              targetLang: s.targetLang === 'en' ? 'zh-CN' : 'en',
            }
          }
          return { sourceLang: s.targetLang, targetLang: s.sourceLang }
        }),
      setStyle: (style) => set({ style }),
      setGlossaryText: (glossaryText) => set({ glossaryText }),
      setCompareEnabled: (compareEnabled) => set({ compareEnabled }),
      setSecondModel: (secondModel) => set({ secondModel }),
      addHistory: (item) =>
        set((s) => {
          const entry: TranslationHistoryItem = {
            ...item,
            id: uuid(),
            createdAt: Date.now(),
          }
          return {
            history: [entry, ...s.history].slice(0, MAX_TRANSLATION_HISTORY),
          }
        }),
      removeHistory: (id) =>
        set((s) => ({ history: s.history.filter((h) => h.id !== id) })),
      clearHistory: () => set({ history: [] }),
    }),
    {
      name: 'easternmodel-translation-v1',
      storage: safeJSONStorage(),
    },
  ),
)
