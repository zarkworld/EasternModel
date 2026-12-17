import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('../../../lib/web-url-provenance', () => ({ guardWebUrl: async () => null, rememberUrls: () => {} }))

const backendCall = vi.fn(async (..._args: unknown[]) => ({}))
vi.mock('../../backend', () => ({
  backendCall: (...a: unknown[]) => backendCall(...a),
  isTauri: () => true,
}))
vi.mock('../../agents/sub-agent', () => ({
  DELEGATE_TASK_TOOL_DEF: { name: 'delegate_task', description: '', category: 'system', inputSchema: {} },
  buildDelegateExecutor: () => async () => 'stub',
}))
vi.mock('../../../lib/workflow-engine', () => ({ WorkflowEngine: class {} }))
vi.mock('../../../stores/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings: {} }) },
}))

import { registerBuiltinTools, resetWebInterceptCountsForTests } from '../builtin-tools'
import { ToolRegistry } from '../tool-registry'

const registry = new ToolRegistry()
registerBuiltinTools(registry)

const ageGate = {
  url: 'https://walls.example/enter',
  status: 200,
  contentType: 'text/html',
  title: 'Age Verification',
  text: 'You must be 18 or older to enter. Please confirm your age.',
  truncated: false,
}

beforeEach(() => {
  backendCall.mockReset()
  resetWebInterceptCountsForTests()
})

describe('web_fetch intercept header', () => {
  it('heads an age-gate page with [page-type: age-gate] and a change-route hint', async () => {
    backendCall.mockResolvedValue(ageGate)
    const out = (await registry.execute('web_fetch', { url: ageGate.url })) as string
    expect(out.startsWith('[page-type: age-gate]')).toBe(true)
    expect(out).toContain('computer_task')
    expect(out).toMatch(/do not retry this domain/i)
  })

  it('escalates to a hard stop on the second block from the same host', async () => {
    backendCall.mockResolvedValue(ageGate)
    const run = { conversationId: 'conv-1' } as never
    await registry.execute('web_fetch', { url: ageGate.url }, 1, run)
    const second = (await registry.execute('web_fetch', { url: 'https://walls.example/other' }, 1, run)) as string
    expect(second).toContain('blocked web_fetch 2 times')
    expect(second).toContain('stop fetching walls.example entirely')
  })

  it('does not count blocks across conversations', async () => {
    backendCall.mockResolvedValue(ageGate)
    await registry.execute('web_fetch', { url: ageGate.url }, 1, { conversationId: 'a' } as never)
    const other = (await registry.execute('web_fetch', { url: ageGate.url }, 1, { conversationId: 'b' } as never)) as string
    expect(other).not.toContain('stop fetching')
  })

  it('names a 403 as blocked while keeping the Error: prefix first', async () => {
    backendCall.mockResolvedValue({ url: 'https://x.example/', status: 403, title: 'Forbidden', text: 'nope', truncated: false })
    const out = (await registry.execute('web_fetch', { url: 'https://x.example/' })) as string
    expect(out.startsWith('Error:')).toBe(true)
    expect(out).toContain('[page-type: blocked]')
  })

  it('leaves a normal article unheaded', async () => {
    backendCall.mockResolvedValue({
      url: 'https://x.example/tea', status: 200, title: 'Tea',
      text: 'The history of tea spans centuries. '.repeat(20), truncated: false,
    })
    const out = (await registry.execute('web_fetch', { url: 'https://x.example/tea' })) as string
    expect(out).not.toContain('[page-type:')
  })
})

describe('web_fetch maxLength', () => {
  const longPage = {
    url: 'https://x.example/long', status: 200, title: 'Long',
    text: 'a'.repeat(30000), truncated: false,
  }

  it('defaults to 12000 chars on the Rust path and says so', async () => {
    backendCall.mockResolvedValue(longPage)
    const out = (await registry.execute('web_fetch', { url: longPage.url })) as string
    expect(out).toContain('…(truncated to 12000 chars')
    expect(out).not.toContain('a'.repeat(12001))
  })

  it('honors an explicit larger maxLength up to the 40000 ceiling', async () => {
    backendCall.mockResolvedValue(longPage)
    const out = (await registry.execute('web_fetch', { url: longPage.url, maxLength: 999999 })) as string
    expect(out).toContain('a'.repeat(30000))
    expect(out).not.toContain('truncated to')
  })

  it('honors an explicit smaller maxLength', async () => {
    backendCall.mockResolvedValue(longPage)
    const out = (await registry.execute('web_fetch', { url: longPage.url, maxLength: 500 })) as string
    expect(out).toContain('…(truncated to 500 chars')
    expect(out).not.toContain('a'.repeat(501))
  })
})
