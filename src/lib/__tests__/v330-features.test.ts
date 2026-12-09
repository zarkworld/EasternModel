/**
 * EasternModel v3.3.0 四大核心特性单元测试：
 *  1. 国产免翻墙联网搜索增强：bocha / bing_cn 提供方、规范化与设置重置键；
 *  2. 20+ 中文实用工作模板库 + AI 一句话自动生成助手（Prompt 构造与稳健 JSON 解析）；
 *  3. 长对话轮次导航轨道（Turn Minimap）与支线追问侧栏（Side Chat）系统提示词；
 *  4. 多模型同屏并行对比 2.0（Split Chat 2–4 栏动态增删、TTFT 统计与旧 A/B 字段同步）；
 *  5. 全局设置搜索索引命中博查/Bing/中文模板库条目。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { SEARCH_PROVIDERS, normalizeSearchProvider } from '../search-providers'
import { SETTINGS_TAB_RESET_KEYS } from '../settings-reset'
import {
  CN_PERSONA_TEMPLATES,
  CN_TEMPLATE_CATEGORIES,
  ALLOWED_PERSONA_ICONS,
  buildPersonaGeneratorPrompt,
  parseGeneratedPersona,
} from '../cn-persona-templates'
import { extractChatTurns, buildSideChatSystemPrompt } from '../chat-turns'
import {
  useCompareStore,
  MAX_COMPARE_SLOTS,
  MIN_COMPARE_SLOTS,
} from '../../stores/compareStore'
import { searchSettings } from '../settings-search-index'
import type { Message } from '../../types/chat'

describe('v3.3.0 特性 1：国产免翻墙联网搜索增强', () => {
  it('SEARCH_PROVIDERS 包含 bocha 与 bing_cn，且支持精确规范化', () => {
    const ids = SEARCH_PROVIDERS.map((p) => p.id)
    expect(ids).toContain('bocha')
    expect(ids).toContain('bing_cn')
    expect(normalizeSearchProvider('bocha')).toBe('bocha')
    expect(normalizeSearchProvider('bing_cn')).toBe('bing_cn')
    expect(normalizeSearchProvider('unknown-provider')).toBe('auto')
  })

  it('SETTINGS_TAB_RESET_KEYS.agent 包含 bochaApiKey', () => {
    expect(SETTINGS_TAB_RESET_KEYS.agent).toContain('bochaApiKey')
  })
})

describe('v3.3.0 特性 2：中文实用工作模板库与 AI 一句话生成助手', () => {
  it('预置至少 20 个中文实用场景模板并覆盖全部分类', () => {
    expect(CN_PERSONA_TEMPLATES.length).toBeGreaterThanOrEqual(20)
    expect(CN_TEMPLATE_CATEGORIES).toContain('全部')
    const ids = new Set(CN_PERSONA_TEMPLATES.map((t) => t.id))
    expect(ids.size).toBe(CN_PERSONA_TEMPLATES.length)
    for (const tpl of CN_PERSONA_TEMPLATES) {
      expect(tpl.name.trim().length).toBeGreaterThan(0)
      expect(tpl.systemPrompt.trim().length).toBeGreaterThan(10)
      expect((ALLOWED_PERSONA_ICONS as readonly string[]).includes(tpl.icon)).toBe(true)
    }
  })

  it('buildPersonaGeneratorPrompt 包含用户描述与图标白名单', () => {
    const prompt = buildPersonaGeneratorPrompt('帮我写一份周报润色助手')
    expect(prompt).toContain('帮我写一份周报润色助手')
    expect(prompt).toContain('Sparkles')
    expect(prompt).toContain('systemPrompt')
  })

  it('parseGeneratedPersona 支持纯 JSON、代码围栏及 <think> 推理标签混排', () => {
    const plain = parseGeneratedPersona(
      '{"name":"周报助手","icon":"Feather","systemPrompt":"你是一个专业的周报结构化撰写助手，负责提炼重点与下周计划。"}',
    )
    expect(plain).toEqual({
      name: '周报助手',
      icon: 'Feather',
      systemPrompt: '你是一个专业的周报结构化撰写助手，负责提炼重点与下周计划。',
    })

    const fenced = parseGeneratedPersona(
      '<think>思考角色设定...</think>\n```json\n{"name":"合同审查","icon":"Shield","systemPrompt":"逐条审查违约条款与知识产权归属。"}\n```',
    )
    expect(fenced).toEqual({
      name: '合同审查',
      icon: 'Shield',
      systemPrompt: '逐条审查违约条款与知识产权归属。',
    })

    const invalidIconFallback = parseGeneratedPersona(
      '说明文字 {"name":"数据分析师","icon":"NonExistentIcon","systemPrompt":"输出清晰的SQL与结论。"} 尾部说明',
    )
    expect(invalidIconFallback).toEqual({
      name: '数据分析师',
      icon: 'Sparkles',
      systemPrompt: '输出清晰的SQL与结论。',
    })

    expect(parseGeneratedPersona('')).toBeNull()
    expect(parseGeneratedPersona('没有JSON的内容')).toBeNull()
    expect(parseGeneratedPersona('{"name":"缺少prompt"}')).toBeNull()
  })

  it('parseGeneratedPersona 兼容孤立 </think> 前缀、未转义换行与 system_prompt 别名字段', () => {
    const orphanCloseThink = parseGeneratedPersona(
      '思考过程省去开头标签……</think>\n{"name":"逆向助手","icon":"Code","systemPrompt":"专注反汇编、IDA 伪代码分析与固件解包。"}',
    )
    expect(orphanCloseThink).toEqual({
      name: '逆向助手',
      icon: 'Code',
      systemPrompt: '专注反汇编、IDA 伪代码分析与固件解包。',
    })

    const rawNewlineAndAlias = parseGeneratedPersona(
      '{"name":"协议分析","icon":"Shield","system_prompt":"第一步：识别字节序\n第二步：还原结构体"}',
    )
    expect(rawNewlineAndAlias).toEqual({
      name: '协议分析',
      icon: 'Shield',
      systemPrompt: '第一步：识别字节序\n第二步：还原结构体',
    })

    expect(parseGeneratedPersona('<think>只有未闭合思考过程没有正文')).toBeNull()
  })
})

describe('v3.3.0 特性 3：轮次导航轨道与支线追问侧栏', () => {
  it('extractChatTurns 过滤 assistant/hidden/空消息并对长标题截断', () => {
    const longText = '这是一段非常非常长的用户提问内容用来测试在导航轨道面板里自动截断省略号效果是否工作正常'
    const turns = extractChatTurns([
      { id: 'u1', role: 'user', content: '  第一轮\n  提问  ', timestamp: 100 },
      { id: 'a1', role: 'assistant', content: '助手回答', timestamp: 101 },
      { id: 'u-hidden', role: 'user', content: '隐藏系统注入', hidden: true, timestamp: 102 },
      { id: 'u-empty', role: 'user', content: '   ', timestamp: 103 },
      { id: 'u2', role: 'user', content: longText, timestamp: 104 },
    ])

    expect(turns).toHaveLength(2)
    expect(turns[0]).toEqual({ id: 'u1', index: 1, title: '第一轮 提问', timestamp: 100 })
    expect(turns[1].id).toBe('u2')
    expect(turns[1].index).toBe(2)
    expect(turns[1].title.endsWith('…')).toBe(true)
    expect(turns[1].title.length).toBeLessThanOrEqual(36)
  })

  it('buildSideChatSystemPrompt 根据 includeSnapshot 决定是否注入主对话背景并限制长度', () => {
    const msgs = [
      { role: 'user', content: '主对话问题 A' },
      { role: 'assistant', content: '主对话回答 B' },
      { role: 'user', content: '隐藏上下文', hidden: true },
    ]

    const detached = buildSideChatSystemPrompt(msgs, false)
    expect(detached).not.toContain('主对话问题 A')

    const withContext = buildSideChatSystemPrompt(msgs, true)
    expect(withContext).toContain('主对话问题 A')
    expect(withContext).toContain('主对话回答 B')
    expect(withContext).not.toContain('隐藏上下文')

    const hugeMsgs = Array.from({ length: 10 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'user' : 'assistant',
      content: `消息${idx}-` + 'X'.repeat(1500),
    }))
    const capped = buildSideChatSystemPrompt(hugeMsgs, true)
    expect(capped.length).toBeLessThan(7000)
  })
})

describe('v3.3.0 特性 4：多模型同屏并行对比 2.0 (Split Chat)', () => {
  beforeEach(() => {
    useCompareStore.getState().reset()
    useCompareStore.getState().setComparing(false)
  })

  it('支持在 MIN_COMPARE_SLOTS(2) 至 MAX_COMPARE_SLOTS(4) 间动态增删栏位', () => {
    expect(MIN_COMPARE_SLOTS).toBe(2)
    expect(MAX_COMPARE_SLOTS).toBe(4)

    const store = useCompareStore.getState()
    expect(store.slots).toHaveLength(2)

    store.addSlot('qwen2.5:7b')
    store.addSlot('deepseek-r1:8b')
    store.addSlot('should-be-ignored')
    expect(useCompareStore.getState().slots).toHaveLength(4)

    const thirdId = useCompareStore.getState().slots[2].id
    useCompareStore.getState().removeSlot(thirdId)
    expect(useCompareStore.getState().slots).toHaveLength(3)

    // 降到 2 栏后不能继续删除
    const fourthId = useCompareStore.getState().slots[2].id
    useCompareStore.getState().removeSlot(fourthId)
    expect(useCompareStore.getState().slots).toHaveLength(2)
    useCompareStore.getState().removeSlot(useCompareStore.getState().slots[0].id)
    expect(useCompareStore.getState().slots).toHaveLength(2)
  })

  it('startMultiRound / appendSlotContent / finishSlot 记录 ttftMs 并与旧 A/B 字段双向同步', () => {
    const store = useCompareStore.getState()
    const slot0 = store.slots[0].id
    const slot1 = store.slots[1].id
    store.setSlotModel(slot0, 'model-alpha')
    store.setSlotModel(slot1, 'model-beta')
    store.addSlot('model-gamma')
    const slot2 = useCompareStore.getState().slots[2].id

    const userMsg: Message = {
      id: 'u-compare-1',
      role: 'user',
      content: '比较三个模型对 Rust 所有权的解释',
      timestamp: 1000,
    }
    useCompareStore.getState().startMultiRound(userMsg)
    useCompareStore.getState().appendSlotContent(slot0, '你好')
    useCompareStore.getState().appendSlotContent(slot0, '世界')
    useCompareStore.getState().finishSlot(slot0, '你好世界', {
      tokens: 12,
      timeMs: 600,
      tokensPerSec: 20,
      ttftMs: 120,
    })
    useCompareStore.getState().finishSlot(slot2, '第三栏完成', {
      tokens: 8,
      timeMs: 400,
      tokensPerSec: 20,
      ttftMs: 95,
    })

    const next = useCompareStore.getState()
    expect(next.modelA).toBe('model-alpha')
    expect(next.modelB).toBe('model-beta')
    expect(next.statsA?.ttftMs).toBe(120)
    expect(next.messagesA[next.messagesA.length - 1]?.content).toBe('你好世界')
    expect(next.isStreamingA).toBe(false)
    expect(next.slots[2].stats?.ttftMs).toBe(95)
    expect(next.slots[2].messages[next.slots[2].messages.length - 1]?.content).toBe('第三栏完成')
  })
})

describe('v3.3.0 特性 5：全局设置搜索索引覆盖', () => {
  it('搜索「博查」「bing」「中文模板」均命中对应设置项', () => {
    const bochaHits = searchSettings('博查')
    expect(bochaHits.some((h) => h.entry.id === 'agent-web-search')).toBe(true)

    const bingHits = searchSettings('bing')
    expect(bingHits.some((h) => h.entry.id === 'agent-web-search')).toBe(true)

    const tplHits = searchSettings('中文模板')
    expect(tplHits.some((h) => h.entry.id === 'agent-personas')).toBe(true)
  })
})
