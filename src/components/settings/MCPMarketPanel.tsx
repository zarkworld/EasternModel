import { useState } from 'react'
import { v4 as uuid } from 'uuid'
import { Store, FileJson, Plus, Check, X } from 'lucide-react'
import { useMCPStore } from '../../stores/mcpStore'
import {
  MCP_CATALOG,
  catalogItemToServerFields,
  parseMcpServersJson,
  type MCPCatalogCategory,
  type MCPCatalogItem,
} from '../../lib/mcp-catalog'

const CATEGORY_LABELS: Record<'all' | MCPCatalogCategory, string> = {
  all: '全部',
  local: '本地工具',
  dev: '开发协作',
  web: '网页浏览',
  remote: '远程 HTTP',
}

/**
 * MCP 精选扩展市场与 `mcpServers` JSON 快速批量导入面板。
 */
export function MCPMarketPanel() {
  const servers = useMCPStore((s) => s.servers)
  const addServer = useMCPStore((s) => s.addServer)

  const [tab, setTab] = useState<'none' | 'market' | 'json'>('none')
  const [cat, setCat] = useState<'all' | MCPCatalogCategory>('all')
  const [jsonInput, setJsonInput] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [isErr, setIsErr] = useState(false)

  const existingNames = new Set(servers.map((s) => s.name))
  const filtered = cat === 'all' ? MCP_CATALOG : MCP_CATALOG.filter((item) => item.category === cat)

  const handleInstall = (item: MCPCatalogItem) => {
    if (existingNames.has(item.name)) return
    addServer({
      id: uuid(),
      ...catalogItemToServerFields(item),
    })
    setIsErr(false)
    setNotice(`已添加「${item.name}」${item.requiresHint ? `（提示：${item.requiresHint}）` : '，请点击列表中的连接按钮启用。'}`)
  }

  const handleImportJson = () => {
    try {
      const parsed = parseMcpServersJson(jsonInput)
      const seen = new Set(servers.map((s) => s.name))
      let added = 0
      for (const item of parsed) {
        if (seen.has(item.name)) continue
        addServer({
          id: uuid(),
          name: item.name,
          transport: item.transport,
          url: item.url,
          command: item.command,
          args: item.args,
          env: item.env,
          enabled: true,
        })
        seen.add(item.name)
        added += 1
      }
      setIsErr(false)
      setNotice(`已从 JSON 导入 ${added} 个 MCP 服务（跳过 ${parsed.length - added} 个同名条目）。`)
      setJsonInput('')
    } catch (err) {
      setIsErr(true)
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-2" data-testid="mcp-market-panel">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab(tab === 'market' ? 'none' : 'market')}
          data-testid="mcp-open-market"
          className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[0.65rem] border transition-colors ${
            tab === 'market'
              ? 'bg-blue-600/15 border-blue-500/35 text-blue-700 dark:text-blue-300'
              : 'bg-white/[0.03] border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:border-gray-400 dark:hover:border-white/20'
          }`}
        >
          <Store size={12} /> 精选 MCP 市场
        </button>
        <button
          type="button"
          onClick={() => setTab(tab === 'json' ? 'none' : 'json')}
          data-testid="mcp-open-json-import"
          className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[0.65rem] border transition-colors ${
            tab === 'json'
              ? 'bg-blue-600/15 border-blue-500/35 text-blue-700 dark:text-blue-300'
              : 'bg-white/[0.03] border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:border-gray-400 dark:hover:border-white/20'
          }`}
        >
          <FileJson size={12} /> 导入 JSON 配置
        </button>
      </div>

      {notice && (
        <div className={`t-micro leading-snug ${isErr ? 'text-red-500 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
          {notice}
        </div>
      )}

      {tab === 'market' && (
        <div className="rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/25 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {(Object.keys(CATEGORY_LABELS) as Array<'all' | MCPCatalogCategory>).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCat(c)}
                  className={`px-2 py-0.5 rounded t-micro transition-colors ${
                    cat === c
                      ? 'bg-blue-600 text-white'
                      : 'bg-white/5 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                  }`}
                >
                  {CATEGORY_LABELS[c]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setTab('none')}
              className="p-0.5 text-gray-500 hover:text-gray-800 dark:hover:text-white"
              aria-label="收起市场"
            >
              <X size={12} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {filtered.map((item) => {
              const added = existingNames.has(item.name)
              return (
                <div
                  key={item.id}
                  className="rounded border border-gray-200 dark:border-white/10 bg-white/70 dark:bg-white/[0.02] p-2 flex flex-col justify-between gap-1.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[0.68rem] font-medium text-gray-800 dark:text-gray-200 truncate">
                        {item.name}
                      </span>
                      <span className="t-micro px-1 py-0.5 rounded bg-gray-200/70 dark:bg-white/8 text-gray-500 shrink-0">
                        {item.transport}
                      </span>
                    </div>
                    <p className="t-micro text-gray-500 leading-snug mt-0.5">{item.description}</p>
                  </div>
                  <button
                    type="button"
                    disabled={added}
                    onClick={() => handleInstall(item)}
                    className="w-full flex items-center justify-center gap-1 py-1 rounded t-micro border border-gray-200 dark:border-white/10 bg-white/5 text-gray-700 dark:text-gray-300 hover:border-blue-400/40 hover:text-blue-600 dark:hover:text-blue-300 disabled:opacity-50"
                  >
                    {added ? <><Check size={10} /> 已添加</> : <><Plus size={10} /> 一键添加</>}
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {tab === 'json' && (
        <div className="rounded-lg border border-gray-200 dark:border-white/10 bg-gray-50/70 dark:bg-black/25 p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="t-micro text-gray-500">
              粘贴 Claude Desktop / Cursor / Cherry Studio 的 mcpServers JSON 配置
            </span>
            <button
              type="button"
              onClick={() => setTab('none')}
              className="p-0.5 text-gray-500 hover:text-gray-800 dark:hover:text-white"
            >
              <X size={12} />
            </button>
          </div>
          <textarea
            rows={5}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder={'{\n  "mcpServers": {\n    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\\\Users"] }\n  }\n}'}
            className="w-full px-2 py-1.5 rounded bg-black/5 dark:bg-black/40 border border-gray-200 dark:border-white/10 text-[0.65rem] font-mono resize-y"
          />
          <button
            type="button"
            onClick={handleImportJson}
            disabled={!jsonInput.trim()}
            className="px-3 py-1 rounded bg-blue-600/20 border border-blue-500/35 text-xs text-blue-700 dark:text-blue-300 hover:bg-blue-600/30 disabled:opacity-40"
          >
            解析并批量导入
          </button>
        </div>
      )}
    </div>
  )
}
