/**
 * EasternModel v3.1.9 五大新特性单元测试：
 *  1. 本地 API Anthropic `/v1/messages` 兼容基址、Claude Code 命令生成与 Magnitude 端口登记；
 *  2. Magnitude 本地引擎端点识别与中文状态格式化；
 *  3. Mermaid 语言识别、流式可渲染判定、SVG 二次消毒与缩放边界；
 *  4. 快捷浮窗窗口标签路由、划词动作提示词构造与应用黑名单解析；
 *  5. WebDAV 加密同步快照序列化/兼容解析与 MCP 精选市场/JSON 批量导入解析；
 *  6. 新设置字段重置列表与全局设置搜索索引覆盖校验。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  BELEGTE_PORTS,
  anthropicBaseUrl,
  claudeCodeEnvSnippet,
  clientAnleitung,
} from '../local-api'
import {
  MAGNITUDE_DEFAULT_URL,
  isMagnitudeEndpoint,
  formatMagnitudeStatus,
} from '../magnitude-backend'
import {
  isMermaidLanguage,
  looksRenderableMermaid,
  sanitizeMermaidSvg,
  clampMermaidZoom,
} from '../markdown-mermaid'
import {
  SELECTION_ACTIONS,
  buildSelectionPrompt,
  parseBlockedApps,
} from '../quick-assist'
import { hostWindowFrom, QUICK_ASK_WINDOW_LABEL } from '../host-window'
import {
  WEBDAV_PRESETS,
  buildWebDavSnapshot,
  parseWebDavSnapshot,
} from '../webdav-sync'
import {
  MCP_CATALOG,
  catalogItemToServerFields,
  parseMcpServersJson,
} from '../mcp-catalog'
import { SETTINGS_TAB_RESET_KEYS } from '../settings-reset'
import { searchSettings } from '../settings-search-index'
import type { Conversation } from '../../types/chat'

describe('v3.1.9: Anthropic /v1/messages 本地 API 与 Claude Code 辅助', () => {
  it('BELEGTE_PORTS 登记了 Magnitude 默认端口 10100', () => {
    expect(BELEGTE_PORTS[10100]).toBe('Magnitude')
  })

  it('anthropicBaseUrl 自动剥离 /v1 并保留主机与端口', () => {
    expect(anthropicBaseUrl(8129, false)).toBe('http://127.0.0.1:8129')
    expect(anthropicBaseUrl(8129, true, '192.168.1.25')).toBe('http://192.168.1.25:8129')
  })

  it('claudeCodeEnvSnippet 生成 PowerShell 与 Bash 启动命令', () => {
    const pwsh = claudeCodeEnvSnippet('http://127.0.0.1:8129', 'lu_tok', 'lu/qwen3', 'pwsh')
    expect(pwsh).toContain('$env:ANTHROPIC_BASE_URL="http://127.0.0.1:8129"')
    expect(pwsh).toContain('$env:ANTHROPIC_AUTH_TOKEN="lu_tok"')
    expect(pwsh).toContain('claude --model "lu/qwen3"')

    const bash = claudeCodeEnvSnippet('http://127.0.0.1:8129', 'lu_tok', 'magnitude/llama', 'bash')
    expect(bash).toContain('export ANTHROPIC_BASE_URL="http://127.0.0.1:8129"')
    expect(bash).toContain('export ANTHROPIC_AUTH_TOKEN="lu_tok"')
    expect(bash).toContain('claude --model "magnitude/llama"')
  })

  it('clientAnleitung 包含 Claude Code / Anthropic Messages API 指南且保持首项为 SillyTavern', () => {
    const sections = clientAnleitung('http://127.0.0.1:8129/v1')
    expect(sections[0]?.titel).toBe('SillyTavern')
    const anth = sections.find((s) => s.titel.includes('Claude Code'))
    expect(anth).toBeDefined()
    expect(anth?.schritte.join('\n')).toContain('ANTHROPIC_BASE_URL: http://127.0.0.1:8129')
  })

  it('LocalApiSettings.tsx 与 local-api.ts 非注释代码中无破折号（— / –）', () => {
    const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
    for (const rel of ['../local-api.ts', '../../components/settings/LocalApiSettings.tsx']) {
      const code = stripComments(readFileSync(resolve(__dirname, rel), 'utf8'))
      expect(code, rel).not.toMatch(/[\u2013\u2014]/)
    }
  })
})

describe('v3.1.9: Magnitude 本地推理引擎辅助', () => {
  it('准确识别 Magnitude 默认端点与自定义主机 /inference/v1 端点', () => {
    expect(isMagnitudeEndpoint(MAGNITUDE_DEFAULT_URL)).toBe(true)
    expect(isMagnitudeEndpoint('http://192.168.1.8:10100/inference/v1/')).toBe(true)
    expect(isMagnitudeEndpoint('http://127.0.0.1:11434/v1')).toBe(false)
    expect(isMagnitudeEndpoint('')).toBe(false)
  })

  it('将不同探测状态映射为准确中文状态文案', () => {
    expect(formatMagnitudeStatus(null)).toBe('尚未检测')
    expect(formatMagnitudeStatus({
      cliPresent: true,
      running: true,
      baseUrl: MAGNITUDE_DEFAULT_URL,
      modelsCount: 3,
    })).toBe('运行中（已发现 3 个模型）')
    expect(formatMagnitudeStatus({
      cliPresent: true,
      running: true,
      baseUrl: MAGNITUDE_DEFAULT_URL,
      modelsCount: 0,
    })).toBe('运行中（等待加载模型）')
    expect(formatMagnitudeStatus({
      cliPresent: true,
      running: false,
      baseUrl: MAGNITUDE_DEFAULT_URL,
      modelsCount: 0,
    })).toBe('已安装 CLI，服务未启动')
    expect(formatMagnitudeStatus({
      cliPresent: false,
      running: false,
      baseUrl: MAGNITUDE_DEFAULT_URL,
      modelsCount: 0,
    })).toBe('未检测到本地安装')
  })
})

describe('v3.1.9: Mermaid 流程图渲染与安全消毒', () => {
  it('仅识别 mermaid / mmd 代码块语言', () => {
    expect(isMermaidLanguage('mermaid')).toBe(true)
    expect(isMermaidLanguage('MMD')).toBe(true)
    expect(isMermaidLanguage('typescript')).toBe(false)
    expect(isMermaidLanguage(undefined)).toBe(false)
  })

  it('在流式输出未成形前延缓解析，成形后放行渲染', () => {
    expect(looksRenderableMermaid('graph')).toBe(false)
    expect(looksRenderableMermaid('hello world from model')).toBe(false)
    expect(looksRenderableMermaid('flowchart TD\n  A[Start] --> B[End]')).toBe(true)
    expect(looksRenderableMermaid('sequenceDiagram\n  Alice->>Bob: Hi')).toBe(true)
  })

  it('sanitizeMermaidSvg 移除 script、内联事件和 javascript: 协议', () => {
    const dirty = '<svg onclick="alert(1)"><script>evil()</script><a href="javascript:alert(2)">ok</a></svg>'
    const clean = sanitizeMermaidSvg(dirty)
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('onclick=')
    expect(clean).not.toContain('javascript:')
    expect(clean).toContain('<svg')
  })

  it('clampMermaidZoom 将缩放倍率限制在 0.5 到 2.5 之间', () => {
    expect(clampMermaidZoom(0.1)).toBe(0.5)
    expect(clampMermaidZoom(1.234)).toBe(1.23)
    expect(clampMermaidZoom(9)).toBe(2.5)
  })
})

describe('v3.1.9: 快捷浮窗与系统划词助手', () => {
  it('hostWindowFrom 准确识别 quick-ask 独立浮窗标签', () => {
    expect(hostWindowFrom(QUICK_ASK_WINDOW_LABEL)).toBe('quick-ask')
    expect(hostWindowFrom('main')).toBe('main')
    expect(hostWindowFrom('onboarding')).toBe('onboarding')
    expect(hostWindowFrom(null)).toBe('browser')
  })

  it('提供 4 项划词动作并构造带前缀的完整提示词', () => {
    expect(SELECTION_ACTIONS.map((a) => a.id)).toEqual(['translate', 'explain', 'summarize', 'polish'])
    const prompt = buildSelectionPrompt('translate', '  Local first AI  ')
    expect(prompt).toContain('翻译')
    expect(prompt.endsWith('Local first AI')).toBe(true)
  })

  it('parseBlockedApps 支持英文逗号、中文逗号、分号与换行分隔', () => {
    expect(parseBlockedApps('cs2.exe, valorant.exe，photoshop.exe;\nobs64.exe')).toEqual([
      'cs2.exe',
      'valorant.exe',
      'photoshop.exe',
      'obs64.exe',
    ])
    expect(parseBlockedApps('')).toEqual([])
  })
})

describe('v3.1.9: WebDAV 加密同步与 MCP 精选市场', () => {
  it('WebDAV 快照可正确往返序列化并兼容缺省字段', () => {
    expect(WEBDAV_PRESETS.some((p) => p.id === 'jianguoyun')).toBe(true)
    const convs: Conversation[] = [
      {
        id: 'c1',
        title: '测试对话',
        model: 'lu/qwen',
        systemPrompt: '',
        messages: [],
        createdAt: 1,
        updatedAt: 2,
      },
    ]
    const raw = buildWebDavSnapshot(convs, [
      { id: 'm1', name: 'fs', transport: 'stdio', command: 'npx', args: ['-y', 'pkg'], enabled: true },
    ])
    const parsed = parseWebDavSnapshot(raw)
    expect(parsed.conversations).toHaveLength(1)
    expect(parsed.conversations[0]?.id).toBe('c1')
    expect(parsed.mcpServers).toHaveLength(1)
    expect(parsed.mcpServers[0]?.name).toBe('fs')

    const legacy = parseWebDavSnapshot(JSON.stringify({ conversations: convs }))
    expect(legacy.conversations).toHaveLength(1)
    expect(legacy.mcpServers).toEqual([])
  })

  it('MCP 市场包含 10 个精选模板且可转换为服务器配置', () => {
    expect(MCP_CATALOG.length).toBeGreaterThanOrEqual(10)
    const httpTemplate = MCP_CATALOG.find((i) => i.transport === 'http')
    expect(httpTemplate).toBeDefined()
    const httpFields = catalogItemToServerFields(httpTemplate!)
    expect(httpFields.transport).toBe('http')
    expect(httpFields.url).toContain('https://')

    const stdioTemplate = MCP_CATALOG.find((i) => i.id === 'filesystem')
    const stdioFields = catalogItemToServerFields(stdioTemplate!)
    expect(stdioFields.command).toBe('npx')
    expect(stdioFields.args.length).toBeGreaterThan(0)
  })

  it('parseMcpServersJson 支持标准 mcpServers 包装与平铺对象并拒绝无效输入', () => {
    const wrapped = JSON.stringify({
      mcpServers: {
        fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users'] },
        docs: { url: 'https://mcp.example.com/mcp' },
      },
    })
    const res = parseMcpServersJson(wrapped)
    expect(res).toHaveLength(2)
    expect(res[0]).toMatchObject({ name: 'fs', transport: 'stdio', command: 'npx' })
    expect(res[1]).toMatchObject({ name: 'docs', transport: 'http', url: 'https://mcp.example.com/mcp' })

    expect(() => parseMcpServersJson('{invalid')).toThrow()
    expect(() => parseMcpServersJson('{}')).toThrow()
  })
})

describe('v3.1.9: 设置重置键与全局搜索索引覆盖', () => {
  it('通用标签重置列表包含新增 8 个快捷浮窗与 WebDAV 字段', () => {
    const keys = SETTINGS_TAB_RESET_KEYS.general
    for (const k of [
      'quickAskEnabled',
      'quickAskShortcut',
      'selectionAssistEnabled',
      'selectionAssistShortcut',
      'selectionBlockedApps',
      'webdavUrl',
      'webdavUsername',
      'webdavRemotePath',
    ] as const) {
      expect(keys, `general reset 缺少 ${k}`).toContain(k)
    }
  })

  it('全局设置搜索可准确命中新特性', () => {
    expect(searchSettings('webdav')[0]?.entry.id).toBe('general-webdav')
    expect(searchSettings('划词助手')[0]?.entry.id).toBe('general-quick-assist')
    expect(searchSettings('claude code')[0]?.entry.id).toBe('local-api-anthropic')
    expect(searchSettings('magnitude')[0]?.entry.id).toBe('backends-magnitude')
    expect(searchSettings('mcp 市场')[0]?.entry.id).toBe('agent-mcp-market')
  })
})
