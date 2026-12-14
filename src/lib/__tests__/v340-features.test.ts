/**
 * EasternModel v3.4.0 七大增量特性单元测试：
 *  1. P0-1 一键深度研究（检索词规划、思考标签剥离解析、URL 去重、参考来源格式化）；
 *  2. P0-2 独立双栏翻译（术语表解析、Prompt 构造、语种互换与历史上限）；
 *  3. P0-3 精美导出 2.0（纯前端 Store-ZIP Word .docx 二进制结构校验、排版 HTML XSS 转义）；
 *  4. P0-4 内置 AI 笔记（笔记 CRUD、从消息建笔记、同步知识库标记）；
 *  5. P1-1 项目文件夹（默认模型/人设/知识库预设）与跨对话全文检索；
 *  6. P1-2 知识库文本写入/同名覆盖去重与 URL 非法校验；
 *  7. P1-3 `/` 变量型 Prompt 模板提取与填槽、自定义模板持久化。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildResearchPlanPrompt,
  dedupeResearchSources,
  formatResearchMarkdown,
  parseResearchQueries,
} from '../deep-research'
import {
  buildTranslationPrompt,
  parseGlossary,
  TRANSLATION_LANGUAGES,
  TRANSLATION_STYLES,
} from '../translation-studio'
import { useTranslationStore } from '../../stores/translationStore'
import { buildDocxBytes, buildPrintableHtml } from '../chat-export-rich'
import { useNotesStore } from '../../stores/notesStore'
import { useFolderStore } from '../../stores/folderStore'
import { searchAllConversations } from '../global-chat-search'
import { useKnowledgeBaseStore } from '../../stores/knowledgeBaseStore'
import {
  BUILTIN_PROMPT_TEMPLATES,
  extractPromptVariables,
  fillPromptTemplate,
} from '../prompt-variables'
import { usePromptTemplateStore } from '../../stores/promptTemplateStore'
import { searchSettings } from '../settings-search-index'
import type { Conversation } from '../../types/chat'

describe('v3.4.0 P0-1：一键深度研究', () => {
  it('buildResearchPlanPrompt 按研究深度生成 3 或 5 条规划要求', () => {
    expect(buildResearchPlanPrompt('Rust 异步运行时对比', 'quick')).toContain('3')
    expect(buildResearchPlanPrompt('Rust 异步运行时对比', 'standard')).toContain('5')
  })

  it('parseResearchQueries 自动剥离 <think> 与代码块围栏并在失败时回退拆词', () => {
    const raw =
      '<think>内部推理过程</think>\n```json\n["Tokio 架构原理", "monoio io_uring", "Tokio 架构原理"]\n```'
    expect(parseResearchQueries(raw, '默认主题', 5)).toEqual([
      'Tokio 架构原理',
      'monoio io_uring',
    ])

    const fallback = parseResearchQueries('无法解析的乱码输出', '本地大模型，隐私安全，离线部署', 3)
    expect(fallback.length).toBeGreaterThanOrEqual(2)
    expect(fallback[0]).toContain('本地大模型')
  })

  it('dedupeResearchSources 按规范 URL 去重并分配连续角标', () => {
    const deduped = dedupeResearchSources([
      { title: 'A1', url: 'https://Example.com/docs/#sec1', snippet: 's1' },
      { title: 'A2', url: 'https://example.com/docs', snippet: 's2' },
      { title: 'Invalid', url: 'javascript:alert(1)', snippet: 'bad' },
      { title: 'B', url: 'https://rust-lang.org/', snippet: 's3' },
    ])
    expect(deduped).toHaveLength(2)
    expect(deduped[0].index).toBe(1)
    expect(deduped[1].index).toBe(2)

    const formatted = formatResearchMarkdown('测试调研', '结论见 [1]。', deduped)
    expect(formatted).toContain('# 深度研究：测试调研')
    expect(formatted).toContain('## 参考来源')
    expect(formatted).toContain('1. [A1](https://Example.com/docs/#sec1)')
  })
})

describe('v3.4.0 P0-2：独立双栏翻译工作区', () => {
  beforeEach(() => {
    useTranslationStore.setState({
      sourceLang: 'auto',
      targetLang: 'zh-CN',
      style: 'general',
      glossaryText: '',
      compareEnabled: false,
      secondModel: '',
      history: [],
    })
  })

  it('解析多种分隔符术语表并注入翻译 Prompt', () => {
    expect(TRANSLATION_LANGUAGES.length).toBeGreaterThanOrEqual(10)
    expect(TRANSLATION_STYLES.length).toBe(5)
    const glossary = parseGlossary('# 注释行\nToken = 词元\nLatency -> 延迟\nRAG：检索增强生成')
    expect(glossary).toEqual([
      { source: 'Token', target: '词元' },
      { source: 'Latency', target: '延迟' },
      { source: 'RAG', target: '检索增强生成' },
    ])
    const prompt = buildTranslationPrompt({
      text: 'Low latency RAG',
      sourceLang: 'en',
      targetLang: 'zh-CN',
      style: 'technical',
      glossary,
    })
    expect(prompt).toContain('English')
    expect(prompt).toContain('简体中文')
    expect(prompt).toContain('Token => 词元')
  })

  it('translationStore 语种互换与历史限制正常生效', () => {
    const store = useTranslationStore.getState()
    store.swapLanguages()
    expect(useTranslationStore.getState().sourceLang).toBe('zh-CN')
    expect(useTranslationStore.getState().targetLang).toBe('en')

    for (let i = 0; i < 55; i += 1) {
      useTranslationStore.getState().addHistory({
        sourceLang: 'en',
        targetLang: 'zh-CN',
        style: 'general',
        sourceText: `src-${i}`,
        translatedText: `dst-${i}`,
      })
    }
    expect(useTranslationStore.getState().history.length).toBe(50)
  })
})

describe('v3.4.0 P0-3：精美导出 2.0（纯前端 docx 与排版 HTML）', () => {
  it('buildDocxBytes 生成含 PK 魔数及 word/document.xml 的标准 Store-ZIP', () => {
    const bytes = buildDocxBytes('季度汇报', [
      { id: '1', role: 'user', content: '总结一下亮点', timestamp: 1 },
      { id: '2', role: 'assistant', content: '已完成 & 上线 <测试>', timestamp: 2 },
    ])
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    expect(bytes[2]).toBe(0x03)
    expect(bytes[3]).toBe(0x04)

    const ascii = new TextDecoder().decode(bytes)
    expect(ascii).toContain('[Content_Types].xml')
    expect(ascii).toContain('word/document.xml')
    expect(ascii).toContain('已完成 &amp; 上线 &lt;测试&gt;')
  })

  it('buildPrintableHtml 支持按消息 ID 筛选并转义 HTML 注入', () => {
    const html = buildPrintableHtml(
      '测试<script>alert(1)</script>',
      [
        { id: 'm1', role: 'user', content: '保留这段' },
        { id: 'm2', role: 'assistant', content: '过滤这段' },
      ],
      ['m1'],
    )
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('保留这段')
    expect(html).not.toContain('过滤这段')
  })
})

describe('v3.4.0 P0-4 & P1-2：内置 AI 笔记与知识库文本/URL 入库', () => {
  beforeEach(() => {
    useNotesStore.setState({
      notes: [],
      folders: ['默认笔记', '工作纪要'],
      activeNoteId: null,
    })
    useKnowledgeBaseStore.setState({
      bases: [],
      chunkCache: {},
      mountedByConversation: {},
    })
  })

  it('notesStore 支持从消息生成笔记、同步入库并同步覆盖同路径文档', async () => {
    const noteId = useNotesStore.getState().createNoteFromMessage(
      '',
      '# Redis 缓存击穿\n\n使用互斥锁与逻辑过期策略解决热点失效问题。',
      'conv-1',
    )
    const note = useNotesStore.getState().notes.find((n) => n.id === noteId)
    expect(note?.title).toContain('Redis 缓存击穿')

    const kbId = useKnowledgeBaseStore.getState().createBase('架构笔记')
    const first = await useKnowledgeBaseStore.getState().addTextDocumentToBase(kbId, {
      name: 'Redis.md',
      content: note!.content,
      relativePath: `notes/${noteId}.md`,
    })
    expect(first.replaced).toBe(false)
    expect(first.chunks).toBeGreaterThanOrEqual(1)

    const second = await useKnowledgeBaseStore.getState().addTextDocumentToBase(kbId, {
      name: 'Redis.md',
      content: `${note!.content}\n补充布隆过滤器前置拦截方案。`,
      relativePath: `notes/${noteId}.md`,
    })
    expect(second.replaced).toBe(true)
    const kb = useKnowledgeBaseStore.getState().bases.find((b) => b.id === kbId)
    expect(kb?.documents).toHaveLength(1)

    useNotesStore.getState().markSyncedToKb(noteId, kbId)
    expect(useNotesStore.getState().notes[0].syncedKbIds).toContain(kbId)
  })

  it('importUrlToBase 拒绝非 http(s) URL 并可在设置搜索中检索', async () => {
    const kbId = useKnowledgeBaseStore.getState().createBase('网页库')
    await expect(useKnowledgeBaseStore.getState().importUrlToBase(kbId, 'ftp://bad.host')).rejects.toThrow()
    expect(searchSettings('网页入库').some((h) => h.entry.id === 'agent-knowledge-base')).toBe(true)
  })
})

describe('v3.4.0 P1-1 & P1-3：项目文件夹、跨对话全文检索与变量 Prompt 模板', () => {
  it('folderStore 管理项目预设字段', () => {
    useFolderStore.setState({ folders: [], activeFolderId: null })
    const fid = useFolderStore.getState().createFolder('核心后端项目', {
      defaultModel: 'openai::qwen3',
      defaultPersonaId: 'p1',
      defaultKbIds: ['kb-a'],
    })
    const created = useFolderStore.getState().folders.find((f) => f.id === fid)
    expect(created?.defaultModel).toBe('openai::qwen3')
    expect(created?.defaultKbIds).toEqual(['kb-a'])
  })

  it('searchAllConversations 跨对话检索并返回精确 messageId 与摘要', () => {
    const convs: Conversation[] = [
      {
        id: 'c1',
        title: '分布式事务方案',
        model: 'm1',
        systemPrompt: '',
        createdAt: 100,
        updatedAt: 200,
        messages: [
          { id: 'm1', role: 'user', content: 'Seata AT 与 TCC 怎么选？', timestamp: 150 },
          { id: 'm2', role: 'assistant', content: 'TCC 吞吐更高但需要业务入侵实现 Try/Confirm/Cancel。', timestamp: 180 },
        ],
      },
      {
        id: 'c2',
        title: '闲聊',
        model: 'm1',
        systemPrompt: '',
        createdAt: 50,
        updatedAt: 60,
        messages: [{ id: 'm3', role: 'user', content: '你好', timestamp: 55 }],
      },
    ]
    const hits = searchAllConversations(convs, 'confirm')
    expect(hits).toHaveLength(1)
    expect(hits[0].conversationId).toBe('c1')
    expect(hits[0].messageId).toBe('m2')
    expect(hits[0].excerpt).toContain('Confirm')
  })

  it('extractPromptVariables 与 fillPromptTemplate 正确处理默认值并支持自定义模板', () => {
    expect(BUILTIN_PROMPT_TEMPLATES.length).toBeGreaterThanOrEqual(5)
    const raw = '使用{{语言:TypeScript}}优化{{模块}}，关注{{语言}}类型安全'
    const vars = extractPromptVariables(raw)
    expect(vars).toEqual([
      { name: '语言', defaultValue: 'TypeScript' },
      { name: '模块', defaultValue: '' },
    ])
    expect(fillPromptTemplate(raw, { 模块: '路由中间件' })).toBe(
      '使用TypeScript优化路由中间件，关注TypeScript类型安全',
    )

    usePromptTemplateStore.setState({ customTemplates: [] })
    const tid = usePromptTemplateStore.getState().addTemplate({
      name: '个人周报',
      category: '办公',
      description: '测试自定义',
      content: '本周完成：{{事项}}',
    })
    expect(usePromptTemplateStore.getState().customTemplates.some((t) => t.id === tid)).toBe(true)
  })
})
