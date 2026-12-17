import { describe, it, expect } from 'vitest'
import { ToolRegistry } from '../tool-registry'
import type { MCPToolDefinition } from '../types'

const def = (name: string): MCPToolDefinition => ({
  name,
  description: '',
  inputSchema: { type: 'object', properties: {}, required: [] },
  category: 'system',
  source: 'builtin',
})

describe('unknown tool error', () => {
  it('names the available tools and tells the model not to retry the same name', async () => {
    const registry = new ToolRegistry()
    registry.registerBuiltin(def('file_read'), async () => 'ok')
    registry.registerBuiltin(def('web_fetch'), async () => 'ok')
    const out = await registry.execute('shell_execute', {})
    expect(out).toContain('Error: Unknown tool "shell_execute"')
    expect(out).toMatch(/do not retry the same tool name/i)
    expect(out).toContain('Available tools: file_read, web_fetch')
  })

  it('caps a long catalog instead of flooding the result', async () => {
    const registry = new ToolRegistry()
    for (let i = 0; i < 80; i++) registry.registerBuiltin(def(`tool_${i}`), async () => 'ok')
    const out = await registry.execute('nope', {})
    expect(out).toContain('tool_59')
    expect(out).not.toContain('tool_60')
    expect(out).toContain('and 20 more')
  })
})
