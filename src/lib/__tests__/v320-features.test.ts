/**
 * EasternModel v3.2.0 三大 P0 特性单元测试：
 *  1. P0-1：跨对话知识库 2.0 中英双语分词、BM25 零嵌入检索、RRF 融合与引用上下文构造；
 *  2. P0-3（下）：OpenAI /v1/responses 代码片段、Codex CLI 接入指引及零破折号守卫；
 *  3. P0-3（上）：Quick Ask 2.0 截屏识图 5 项动作与框选归一化纯逻辑；
 *  4. P0-2：IM 零公网远程桥接白名单解析、配置载荷构造与重置键完整性；
 *  5. 全局设置搜索索引覆盖全部 4 项新增能力。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  tokenizeBilingual,
  bm25RankChunks,
  vectorRankChunks,
  fuseRrf,
  hybridSearchKnowledgeBases,
  buildKnowledgeBaseSuffix,
  type KbChunk,
} from '../kb-hybrid-search'
import {
  responsesCurlSnippet,
  codexCliEnvSnippet,
  clientAnleitung,
} from '../local-api'
import {
  DEFAULT_SCREENSHOT_SHORTCUT,
  SCREENSHOT_ACTIONS,
  buildScreenshotPrompt,
  normalizeCropRect,
} from '../quick-assist'
import {
  parseAllowList,
  resolveDefaultBridgeBaseUrl,
  buildImBridgePayload,
} from '../im-bridge'
import { DEFAULT_SETTINGS } from '../constants'
import { SETTINGS_TAB_RESET_KEYS } from '../settings-reset'
import { searchSettings } from '../settings-search-index'

const ROOT = resolve(__dirname, '../../..')

const SAMPLE_CHUNKS: KbChunk[] = [
  {
    id: 'c1',
    kbId: 'kb-arch',
    kbName: '架构文档',
    docId: 'd1',
    docName: 'hybrid-search.md',
    index: 0,
    content: '跨对话知识库 2.0 使用双语 BM25 与 RRF 混合检索算法，并支持 SiliconFlow Reranker 精排。',
    embedding: [0.9, 0.1, 0.0],
  },
  {
    id: 'c2',
    kbId: 'kb-arch',
    kbName: '架构文档',
    docId: 'd2',
    docName: 'im-bridge.md',
    index: 0,
    content: 'IM 远程桥接支持 Telegram、飞书与 Discord 零公网出站长轮询接入本地大模型。',
    embedding: [0.1, 0.9, 0.0],
  },
  {
    id: 'c3',
    kbId: 'kb-code',
    kbName: '源码库',
    docId: 'd3',
    docName: 'gateway.rs',
    index: 0,
    content: 'fn handleOpenAiResponses() translates POST /v1/responses SSE events for Codex CLI.',
    embedding: [0.0, 0.1, 0.9],
  },
]

describe('P0-1 跨对话知识库 2.0 混合检索与上下文构造', () => {
  it('tokenizeBilingual 正确拆分中文字词 bigram 与英文驼峰/下划线标识符', () => {
    const tokens = tokenizeBilingual('跨对话知识库 handleOpenAiResponses snake_case_fn')
    expect(tokens).toContain('知识')
    expect(tokens).toContain('识库')
    expect(tokens).toContain('handleopenairesponses')
    expect(tokens).toContain('handle')
    expect(tokens).toContain('responses')
    expect(tokens).toContain('snake')
    expect(tokens).toContain('case')
  })

  it('bm25RankChunks 在无嵌入模型场景下可精准命中中文与代码片段', () => {
    const zhHits = bm25RankChunks('RRF 混合检索 Reranker', SAMPLE_CHUNKS, 3)
    expect(zhHits.length).toBeGreaterThan(0)
    expect(zhHits[0].chunk.id).toBe('c1')
    expect(zhHits[0].source).toBe('bm25')

    const codeHits = bm25RankChunks('handleOpenAiResponses Codex', SAMPLE_CHUNKS, 3)
    expect(codeHits.length).toBeGreaterThan(0)
    expect(codeHits[0].chunk.id).toBe('c3')
  })

  it('fuseRrf 与 hybridSearchKnowledgeBases 正确融合双路召回并构造引用后缀', async () => {
    const bm25 = bm25RankChunks('飞书 Telegram 远程桥接', SAMPLE_CHUNKS, 3)
    const vec = vectorRankChunks([0.1, 0.95, 0.0], SAMPLE_CHUNKS, 3)
    const fused = fuseRrf(bm25, vec, 2)
    expect(fused[0].chunk.id).toBe('c2')
    expect(fused[0].source).toBe('hybrid')

    const hybridHits = await hybridSearchKnowledgeBases('飞书 Telegram', SAMPLE_CHUNKS, {
      mode: 'hybrid',
      topK: 2,
      queryEmbedding: [0.1, 0.95, 0.0],
    })
    expect(hybridHits[0].chunk.docName).toBe('im-bridge.md')

    const suffix = buildKnowledgeBaseSuffix(hybridHits.slice(0, 1))
    expect(suffix).toContain('架构文档 / im-bridge.md')
    expect(suffix).toContain('Telegram')
  })
})

describe('P0-3 OpenAI /v1/responses 网关与 Quick Ask 2.0 截屏识图', () => {
  it('生成 /v1/responses 与 Codex CLI 命令并保持 SillyTavern 首位且零破折号', () => {
    const curl = responsesCurlSnippet('http://127.0.0.1:18731/v1', 'tok_test', 'lu/qwen3')
    expect(curl).toContain('/v1/responses')
    expect(curl).toContain('"input":')

    const pwsh = codexCliEnvSnippet('http://127.0.0.1:18731/v1', 'tok_test', 'lu/qwen3', 'pwsh')
    expect(pwsh).toContain('$env:OPENAI_BASE_URL=')
    expect(pwsh).toContain('codex --model')

    const bash = codexCliEnvSnippet('http://127.0.0.1:18731/v1', 'tok_test', 'lu/qwen3', 'bash')
    expect(bash).toContain('export OPENAI_BASE_URL=')

    const guide = clientAnleitung('http://127.0.0.1:18731/v1')
    expect(guide[0].titel).toBe('SillyTavern')
    expect(guide.some((g) => g.titel.includes('/v1/responses'))).toBe(true)

    const settingsSrc = readFileSync(
      resolve(ROOT, 'src/components/settings/ImBridgeSettings.tsx'),
      'utf8',
    )
    expect(settingsSrc).not.toMatch(/[\u2014\u2013]/)
  })

  it('截屏识图内置 5 项视觉动作且 normalizeCropRect 正确裁剪与过滤过小选区', () => {
    expect(DEFAULT_SCREENSHOT_SHORTCUT).toBe('Alt+S')
    expect(SCREENSHOT_ACTIONS).toHaveLength(5)
    expect(buildScreenshotPrompt('ocr', '保留表格格式')).toContain('保留表格格式')
    expect(buildScreenshotPrompt('to_latex')).toContain('LaTeX')

    expect(normalizeCropRect(0.8, 0.7, 0.2, 0.1)).toEqual({
      x: 0.2,
      y: 0.1,
      width: 0.6000000000000001,
      height: 0.6,
    })
    expect(normalizeCropRect(0.5, 0.5, 0.51, 0.51)).toBeNull()
  })
})

describe('P0-2 IM 机器人零公网远程桥接与全局设置索引', () => {
  it('parseAllowList 与 buildImBridgePayload 规范解析白名单并组装默认端口', () => {
    expect(parseAllowList('1001, alice; bob，1001\n charlie')).toEqual([
      '1001',
      'alice',
      'bob',
      'charlie',
    ])
    expect(resolveDefaultBridgeBaseUrl(19999)).toBe('http://127.0.0.1:19999/v1')
    expect(resolveDefaultBridgeBaseUrl(0)).toBe('http://127.0.0.1:18731/v1')

    const payload = buildImBridgePayload({
      localApiPort: 18731,
      model: 'lu/qwen3',
      telegramEnabled: true,
      telegramAllowedUsers: '12345, tester',
      feishuEnabled: true,
      feishuAppId: 'cli_demo',
      feishuChatIds: 'oc_1, oc_2',
      discordEnabled: false,
      secrets: {
        telegramToken: 'tg_secret ',
        discordToken: '',
        feishuAppSecret: ' fs_secret',
        feishuWebhookUrl: '',
        backendApiKey: 'local_key',
      },
    })
    expect(payload.backendBaseUrl).toBe('http://127.0.0.1:18731/v1')
    expect(payload.telegramToken).toBe('tg_secret')
    expect(payload.feishuAppSecret).toBe('fs_secret')
    expect(payload.feishuChatIds).toEqual(['oc_1', 'oc_2'])
    expect(payload.telegramAllowedUsers).toEqual(['12345', 'tester'])
  })

  it('新配置字段已登记默认设置与各标签页重置列表，且全局搜索命中全部新能力', () => {
    expect(DEFAULT_SETTINGS.screenshotAssistEnabled).toBe(false)
    expect(DEFAULT_SETTINGS.screenshotAssistShortcut).toBe('Alt+S')
    expect(SETTINGS_TAB_RESET_KEYS.general).toContain('screenshotAssistEnabled')
    expect(SETTINGS_TAB_RESET_KEYS.general).toContain('screenshotAssistShortcut')
    expect(SETTINGS_TAB_RESET_KEYS['voice-remote']).toContain('imTelegramEnabled')
    expect(SETTINGS_TAB_RESET_KEYS['voice-remote']).toContain('imFeishuAppId')
    expect(SETTINGS_TAB_RESET_KEYS['voice-remote']).toContain('imDiscordAllowedChannels')

    expect(searchSettings('知识库').some((m) => m.entry.sectionTitle === '知识库')).toBe(true)
    expect(searchSettings('rerank').some((m) => m.entry.sectionTitle === '知识库')).toBe(true)
    expect(searchSettings('截屏识图').some((m) => m.entry.sectionTitle === '快捷浮窗与划词助手')).toBe(true)
    expect(searchSettings('responses').some((m) => m.entry.sectionTitle === '本地 API')).toBe(true)
    expect(searchSettings('飞书').some((m) => m.entry.sectionTitle === 'IM 远程桥接')).toBe(true)
    expect(searchSettings('telegram').some((m) => m.entry.sectionTitle === 'IM 远程桥接')).toBe(true)
  })
})
