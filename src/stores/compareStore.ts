import { create } from 'zustand'
import type { Message, MessageError } from '../types/chat'
import { useUIStore } from './uiStore'

export interface ModelStats {
  tokens: number
  timeMs: number
  tokensPerSec: number
  /** 首字延迟（毫秒） */
  ttftMs?: number
}

export interface CompareSlot {
  id: string
  model: string
  messages: Message[]
  stats: ModelStats | null
  isStreaming: boolean
}

export const MAX_COMPARE_SLOTS = 4
export const MIN_COMPARE_SLOTS = 2

const createDefaultSlots = (): CompareSlot[] => [
  { id: 'slot-a', model: '', messages: [], stats: null, isStreaming: false },
  { id: 'slot-b', model: '', messages: [], stats: null, isStreaming: false },
]

function legacyFieldsFromSlots(slots: CompareSlot[]) {
  const a = slots[0]
  const b = slots[1]
  return {
    modelA: a?.model ?? '',
    modelB: b?.model ?? '',
    messagesA: a?.messages ?? [],
    messagesB: b?.messages ?? [],
    statsA: a?.stats ?? null,
    statsB: b?.stats ?? null,
    isStreamingA: a?.isStreaming ?? false,
    isStreamingB: b?.isStreaming ?? false,
  }
}

interface CompareState {
  isComparing: boolean
  slots: CompareSlot[]
  // 向后兼容 A/B 双栏字段（与 slots[0]、slots[1] 自动双向同步）
  modelA: string
  modelB: string
  messagesA: Message[]
  messagesB: Message[]
  statsA: ModelStats | null
  statsB: ModelStats | null
  isStreamingA: boolean
  isStreamingB: boolean

  setComparing: (on: boolean) => void
  setModelA: (name: string) => void
  setModelB: (name: string) => void
  addContentA: (content: string) => void
  addContentB: (content: string) => void
  startRound: (userMessage: Message) => void
  finishA: (content: string, stats: ModelStats | null, error?: MessageError) => void
  finishB: (content: string, stats: ModelStats | null, error?: MessageError) => void
  setStreamingA: (on: boolean) => void
  setStreamingB: (on: boolean) => void

  // 多栏（2–4 模型 Split Chat）操作
  addSlot: (model?: string) => void
  removeSlot: (slotId: string) => void
  setSlotModel: (slotId: string, model: string) => void
  startMultiRound: (userMessage: Message) => void
  appendSlotContent: (slotId: string, content: string) => void
  finishSlot: (slotId: string, content: string, stats: ModelStats | null, error?: MessageError) => void
  setSlotStreaming: (slotId: string, on: boolean) => void
  reset: () => void
}

function updateSlotAt(
  slots: CompareSlot[],
  targetIdx: number,
  updater: (slot: CompareSlot) => CompareSlot,
): CompareSlot[] {
  return slots.map((slot, idx) => (idx === targetIdx ? updater(slot) : slot))
}

function updateSlotById(
  slots: CompareSlot[],
  slotId: string,
  updater: (slot: CompareSlot) => CompareSlot,
): CompareSlot[] {
  return slots.map((slot) => (slot.id === slotId ? updater(slot) : slot))
}

function appendMessageChunk(slot: CompareSlot, content: string): CompareSlot {
  const msgs = [...slot.messages]
  const last = msgs[msgs.length - 1]
  if (last && last.role === 'assistant') {
    msgs[msgs.length - 1] = { ...last, content: last.content + content }
  }
  return { ...slot, messages: msgs }
}

function finalizeSlotMessage(
  slot: CompareSlot,
  content: string,
  stats: ModelStats | null,
  error?: MessageError,
): CompareSlot {
  const msgs = [...slot.messages]
  const last = msgs[msgs.length - 1]
  if (last && last.role === 'assistant') {
    msgs[msgs.length - 1] = error ? { ...last, content, error } : { ...last, content }
  }
  return { ...slot, messages: msgs, stats, isStreaming: false }
}

export const useCompareStore = create<CompareState>()((set) => {
  const initialSlots = createDefaultSlots()
  return {
    isComparing: false,
    slots: initialSlots,
    ...legacyFieldsFromSlots(initialSlots),

    setComparing: (on) => set({ isComparing: on }),

    setModelA: (name) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 0, (slot) => ({ ...slot, model: name }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    setModelB: (name) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 1, (slot) => ({ ...slot, model: name }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    addContentA: (content) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 0, (slot) => appendMessageChunk(slot, content))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    addContentB: (content) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 1, (slot) => appendMessageChunk(slot, content))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    startRound: (userMessage) =>
      set((s) => {
        const now = Date.now()
        const slots = s.slots.map((slot, idx) => ({
          ...slot,
          messages: [
            ...slot.messages,
            userMessage,
            { id: `${slot.id}-${now}-${idx}`, role: 'assistant' as const, content: '', timestamp: now },
          ],
          stats: null,
          isStreaming: Boolean(slot.model.trim()),
        }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    finishA: (content, stats, error) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 0, (slot) => finalizeSlotMessage(slot, content, stats, error))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    finishB: (content, stats, error) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 1, (slot) => finalizeSlotMessage(slot, content, stats, error))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    setStreamingA: (on) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 0, (slot) => ({ ...slot, isStreaming: on }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    setStreamingB: (on) =>
      set((s) => {
        const slots = updateSlotAt(s.slots, 1, (slot) => ({ ...slot, isStreaming: on }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    addSlot: (model = '') =>
      set((s) => {
        if (s.slots.length >= MAX_COMPARE_SLOTS) return s
        const id = `slot-${Date.now().toString(36)}-${s.slots.length}`
        const slots: CompareSlot[] = [
          ...s.slots,
          { id, model, messages: [], stats: null, isStreaming: false },
        ]
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    removeSlot: (slotId) =>
      set((s) => {
        if (s.slots.length <= MIN_COMPARE_SLOTS) return s
        const slots = s.slots.filter((slot) => slot.id !== slotId)
        if (slots.length === s.slots.length) return s
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    setSlotModel: (slotId, model) =>
      set((s) => {
        const slots = updateSlotById(s.slots, slotId, (slot) => ({ ...slot, model }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    startMultiRound: (userMessage) =>
      set((s) => {
        const now = Date.now()
        const slots = s.slots.map((slot, idx) => ({
          ...slot,
          messages: [
            ...slot.messages,
            userMessage,
            { id: `${slot.id}-${now}-${idx}`, role: 'assistant' as const, content: '', timestamp: now },
          ],
          stats: null,
          isStreaming: Boolean(slot.model.trim()),
        }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    appendSlotContent: (slotId, content) =>
      set((s) => {
        const slots = updateSlotById(s.slots, slotId, (slot) => appendMessageChunk(slot, content))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    finishSlot: (slotId, content, stats, error) =>
      set((s) => {
        const slots = updateSlotById(s.slots, slotId, (slot) => finalizeSlotMessage(slot, content, stats, error))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    setSlotStreaming: (slotId, on) =>
      set((s) => {
        const slots = updateSlotById(s.slots, slotId, (slot) => ({ ...slot, isStreaming: on }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),

    reset: () =>
      set((s) => {
        const slots = s.slots.map((slot) => ({
          ...slot,
          messages: [],
          stats: null,
          isStreaming: false,
        }))
        return { slots, ...legacyFieldsFromSlots(slots) }
      }),
  }
})

/**
 * „Compare" einschalten. Das ist kein View, sondern ein Flag PLUS ein Wechsel
 * nach Chat — die A/B-Spalten übernehmen den Chatbereich.
 */
export function openCompare(): void {
  useCompareStore.getState().setComparing(true)
  useUIStore.getState().setView('chat')
}
