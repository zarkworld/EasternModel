/**
 * MCP 精选扩展市场模板库与 `mcpServers` JSON 批量导入解析器。
 *
 * 兼容 Claude Desktop / Cursor / Cherry Studio 标准的 `{"mcpServers": {...}}` 格式，
 * 同时内置高频本地 stdio 与远程 Streamable HTTP 模板，降低普通用户接入 MCP 门槛。
 */
import type { MCPServerConfig, MCPTransport } from '../api/mcp/types'

export type MCPCatalogCategory = 'local' | 'dev' | 'web' | 'remote'

export interface MCPCatalogItem {
  id: string
  name: string
  category: MCPCatalogCategory
  description: string
  transport: MCPTransport
  command: string
  args: string[]
  url?: string
  requiresHint?: string
}

export const MCP_CATALOG: readonly MCPCatalogItem[] = [
  {
    id: 'filesystem',
    name: 'Filesystem 文件系统',
    category: 'local',
    description: '安全读写指定本地目录中的文档、笔记与代码文件。',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users'],
    requiresHint: '添加后可将最后一个路径参数修改为你的目标目录。',
  },
  {
    id: 'fetch',
    name: 'Fetch 网页抓取',
    category: 'web',
    description: '读取指定网页正文并转为干净 Markdown 供大模型分析。',
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    requiresHint: '需本机已安装 uv / Python，或换用 npx 版本。',
  },
  {
    id: 'memory',
    name: 'Memory 知识图谱',
    category: 'local',
    description: '基于本地知识图谱持久化记录跨对话实体与偏好。',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking 深度思考',
    category: 'local',
    description: '为复杂规划与多步推理提供结构化分步反思工具。',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
  },
  {
    id: 'git',
    name: 'Git 仓库助手',
    category: 'dev',
    description: '读取本地 Git 提交历史、分支状态与代码 Diff。',
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-git'],
  },
  {
    id: 'sqlite',
    name: 'SQLite 本地数据库',
    category: 'dev',
    description: '直接对本地 `.db` SQLite 数据库执行安全查询与表结构探索。',
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-sqlite', '--db-path', './data.db'],
    requiresHint: '添加后请将 --db-path 修改为真实 SQLite 文件路径。',
  },
  {
    id: 'playwright',
    name: 'Playwright 浏览器自动化',
    category: 'web',
    description: '驱动无头或可视浏览器打开页面、点击交互与截图验收。',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
  },
  {
    id: 'context7',
    name: 'Context7 实时开发文档',
    category: 'dev',
    description: '即时检索 React / Rust / Tauri 等框架的最新官方文档与示例。',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp@latest'],
  },
  {
    id: 'time',
    name: 'Time 时区与时间',
    category: 'local',
    description: '提供精确当前时间获取与全球时区换算能力。',
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-time'],
  },
  {
    id: 'remote-http-template',
    name: '远程 Streamable HTTP MCP',
    category: 'remote',
    description: '连接免本地环境的远程云端 MCP 服务（支持 Bearer Token 与自定义请求头）。',
    transport: 'http',
    command: '',
    args: [],
    url: 'https://your-mcp-server.example/mcp',
    requiresHint: '填入真实 HTTPS 端点与可选 Token 即可连接。',
  },
]

export interface ParsedImportedMCPServer {
  name: string
  transport: MCPTransport
  command: string
  args: string[]
  url?: string
  env?: Record<string, string>
}

/**
 * 解析标准 Claude Desktop / Cursor / Cherry Studio 的 `mcpServers` JSON 配置。
 *
 * 支持两种形态：
 * 1. `{ "mcpServers": { "name": { "command": "npx", "args": [...] } } }`
 * 2. 直接粘贴单个或多个 `{ "name": { "url": "https://..." } }` 对象。
 */
export function parseMcpServersJson(raw: string): ParsedImportedMCPServer[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('JSON 语法无效，请检查括号与引号是否完整。')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请粘贴对象形式的 MCP JSON 配置（如 {"mcpServers": {...}}）。')
  }

  const root = parsed as Record<string, unknown>
  const mapObj =
    root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : root

  const out: ParsedImportedMCPServer[] = []
  for (const [name, entry] of Object.entries(mapObj)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const e = entry as Record<string, unknown>
    const url = typeof e.url === 'string' && /^https?:\/\//i.test(e.url.trim()) ? e.url.trim() : undefined
    const command = typeof e.command === 'string' ? e.command.trim() : ''
    const args = Array.isArray(e.args) ? e.args.filter((x): x is string => typeof x === 'string') : []
    const env =
      e.env && typeof e.env === 'object' && !Array.isArray(e.env)
        ? Object.fromEntries(
            Object.entries(e.env as Record<string, unknown>).filter(
              (kv): kv is [string, string] => typeof kv[1] === 'string',
            ),
          )
        : undefined

    if (url) {
      out.push({ name: name.trim() || 'Remote MCP', transport: 'http', command: '', args: [], url })
    } else if (command) {
      out.push({ name: name.trim() || command, transport: 'stdio', command, args, env })
    }
  }

  if (out.length === 0) {
    throw new Error('未在 JSON 中找到有效的 command 或 url MCP 服务条目。')
  }
  return out
}

/** 将目录条目转成新增服务器配置对象（不含 id，由调用方生成 UUID）。 */
export function catalogItemToServerFields(
  item: MCPCatalogItem,
): Omit<MCPServerConfig, 'id'> {
  return {
    name: item.name,
    transport: item.transport,
    url: item.transport === 'http' ? item.url : undefined,
    command: item.transport === 'stdio' ? item.command : '',
    args: item.transport === 'stdio' ? [...item.args] : [],
    enabled: true,
  }
}
