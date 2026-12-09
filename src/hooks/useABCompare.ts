/**
 * Split Chat / 多模型并行对比 Hook：将同一问题并发发送至 2–4 个模型，
 * 统计每个模型的首字延迟（TTFT）、生成速率（tok/s）与总耗时。
 */

import { sendWindowFor } from '../lib/send-window'
import { useCallback, useRef } from 'react'
import { useCompareStore } from '../stores/compareStore'
import { useSettingsStore } from '../stores/settingsStore'
import { getProviderForModel, getProviderIdFromModel } from '../api/providers'
import { getChatWindowTokens } from '../lib/context-compaction'
import { applySendBudget, chatBudgetApplies, chatBudgetHysteresis, sharedChatSendBudget } from '../lib/chat-send-budget'
import { sendsToALanBackend } from '../lib/lan-openai-slot'
import { buildChatSystemPrompt } from '../lib/system-prompt'
import { v4 as uuid } from 'uuid'
import type { ChatMessage } from '../api/providers/types'
import type { Message, MessageError } from '../types/chat'
import { createThinkStreamSplitter } from '../lib/hermes-stream'
import { settleThinking } from '../lib/thinking-stripper'
import { isThinkingCompatible } from '../lib/model-compatibility'
import { buildSamplingRequest } from '../lib/sampling'
import { runInLane } from '../lib/run-slot'
import { laneOf, currentLaneFacts } from '../lib/run-lane-of-model'
import { useGenerationStore } from '../stores/generationStore'
import { messageErrorFor } from '../lib/message-error'
import { syncOllamaHealthFromError } from '../lib/sync-ollama-health'

export const COMPARE_LANE_ID = 'lib:ab-compare'

export function compareFailureOf(
  err: unknown,
  signal: AbortSignal,
  model: string,
  answerSoFar: string,
): MessageError | null {
  if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return null
  syncOllamaHealthFromError(err)
  return messageErrorFor(err, { cloud: getProviderIdFromModel(model) === 'lu-cloud' }, answerSoFar)
}

export function useABCompare() {
  const abortsRef = useRef<Map<string, AbortController>>(new Map())

  const sendCompare = useCallback(async (text: string) => {
    const cleanText = text.trim()
    const { slots } = useCompareStore.getState()
    const activeSlots = slots.filter((s) => s.model.trim().length > 0)
    if (activeSlots.length < 2 || !cleanText) return

    const settings = useSettingsStore.getState().settings
    const userMessage: Message = {
      id: uuid(),
      role: 'user',
      content: cleanText,
      timestamp: Date.now(),
    }

    useCompareStore.getState().startMultiRound(userMessage)

    const thinkOptFor = (model: string): boolean | undefined =>
      isThinkingCompatible(model) ? settings.thinkingEnabled === true : undefined

    const activeModels = activeSlots.map((s) => s.model)
    const budget = sharedChatSendBudget(
      await Promise.all(
        activeModels.map(async (m) => {
          const providerId = getProviderIdFromModel(m)
          return {
            providerId,
            modelWindow: chatBudgetApplies(providerId, settings.contextDecay)
              ? await getChatWindowTokens(m)
              : 0,
            sendWindowTokens: sendWindowFor(settings, m),
            contextDecay: settings.contextDecay,
            localBackend: sendsToALanBackend(providerId, m),
            answerTokens: settings.maxTokens,
          }
        }),
      ),
    )

    const hysteresis = activeModels.some((m) => {
      const id = getProviderIdFromModel(m)
      return chatBudgetHysteresis({ providerId: id, localBackend: sendsToALanBackend(id, m) })
    })

    const opts = {
      ...buildSamplingRequest(settings),
      topK: settings.topK,
      window: 'chat' as const,
    }

    abortsRef.current.clear()

    const streamSlot = async (slotId: string, model: string, prevHistory: Message[]) => {
      const chatMessages: ChatMessage[] = [{ role: 'system', content: buildChatSystemPrompt({}) }]
      for (const m of prevHistory.slice(0, -1)) {
        if (m.role === 'user' || m.role === 'assistant') {
          chatMessages.push({ role: m.role, content: m.content })
        }
      }
      const sendMessages = applySendBudget(chatMessages, budget, { hysteresis, notice: 'chat' }).messages

      const ctrl = new AbortController()
      abortsRef.current.set(slotId, ctrl)

      const startTime = Date.now()
      let ttftMs: number | undefined
      let fullContent = ''
      let tokenCount = 0
      const splitter = createThinkStreamSplitter()
      const show = (part: { prose: string }) => {
        if (!part.prose) return
        if (ttftMs === undefined) {
          ttftMs = Date.now() - startTime
        }
        fullContent += part.prose
        useCompareStore.getState().appendSlotContent(slotId, part.prose)
      }

      let failure: MessageError | null = null
      try {
        const { provider, modelId } = getProviderForModel(model)
        const stream = provider.chatStream(modelId, sendMessages, {
          ...opts,
          thinking: thinkOptFor(model),
          signal: ctrl.signal,
        })
        for await (const chunk of stream) {
          if (chunk.content) {
            tokenCount++
            show(splitter.feed(chunk.content))
          }
        }
        show(splitter.flush())
      } catch (err) {
        failure = compareFailureOf(err, ctrl.signal, model, fullContent)
      }

      fullContent = settleThinking(fullContent, '', false).content
      const elapsed = Date.now() - startTime
      if (failure) {
        useCompareStore
          .getState()
          .finishSlot(slotId, fullContent, null, { ...failure, at: Math.min(failure.at, fullContent.length) })
        return
      }
      useCompareStore.getState().finishSlot(slotId, fullContent, {
        tokens: tokenCount,
        timeMs: elapsed,
        tokensPerSec: elapsed > 0 ? (tokenCount / elapsed) * 1000 : 0,
        ttftMs,
      })
    }

    const facts = currentLaneFacts()
    const currentSlots = useCompareStore.getState().slots.filter((s) => s.model.trim().length > 0)
    const localSlots = currentSlots.filter((s) => laneOf(s.model, facts) === 'local')
    const cloudSlots = currentSlots.filter((s) => laneOf(s.model, facts) !== 'local')
    const lane = localSlots.length > 0 ? 'local' : 'cloud'

    await runInLane(
      {
        conversationId: COMPARE_LANE_ID,
        lane,
        abort: () => {
          for (const ctrl of abortsRef.current.values()) ctrl.abort()
        },
      },
      async () => {
        // 本机单卡槽模型串行轮流执行防止显存抖动，云端及外部端点并发竞速
        const runLocalSequentially = async () => {
          for (const s of localSlots) {
            await streamSlot(s.id, s.model, s.messages)
          }
        }
        const cloudTasks = cloudSlots.map((s) => streamSlot(s.id, s.model, s.messages))
        await Promise.all([runLocalSequentially(), ...cloudTasks])
      },
    )
  }, [])

  const stopCompare = useCallback(() => {
    for (const ctrl of abortsRef.current.values()) {
      ctrl.abort()
    }
    useGenerationStore.getState().abortConversation(COMPARE_LANE_ID)
    const { slots, setSlotStreaming } = useCompareStore.getState()
    for (const s of slots) {
      if (s.isStreaming) setSlotStreaming(s.id, false)
    }
  }, [])

  return { sendCompare, stopCompare }
}
