/**
 * @vitest-environment jsdom
 *
 * Settings, KV cache clear: the cache folder is a free-text field, so
 * "清空缓存" must ask first (naming the folder and what will be deleted)
 * and only clear on the explicit confirm. Cancel clears nothing.
 *
 * Run: npx vitest run src/components/settings/__tests__/kv-cache-clear-confirm.test.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement } from 'react'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const clearKvCache = vi.fn(async () => {})
const kvCacheUsage = vi.fn(async () => ({ dir: 'D:\\my-folder', totalBytes: 3 * 1024 ** 3, count: 2 }))

vi.mock('../../../api/kv-cache', () => ({
  clearKvCache: () => clearKvCache(),
  kvCacheUsage: () => kvCacheUsage(),
}))

const { KvCacheSettings } = await import('../KvCacheSettings')

beforeEach(() => {
  clearKvCache.mockClear()
  kvCacheUsage.mockClear()
})
afterEach(() => cleanup())

describe('Settings, KV cache clear confirmation', () => {
  it('asks first, naming the folder, and clears only on confirm', async () => {
    render(createElement(KvCacheSettings))
    await screen.findByText(/2 个对话/)

    fireEvent.click(screen.getByTestId('kv-cache-clear'))
    const dialog = await screen.findByTestId('kv-cache-clear-confirm')
    expect(dialog.textContent).toContain('D:\\my-folder')
    expect(dialog.textContent).toContain('kv-*.bin')
    expect(clearKvCache).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('kv-cache-clear-yes'))
    await waitFor(() => expect(clearKvCache).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('kv-cache-clear-confirm')).toBeNull())
  })

  it('cancel clears nothing', async () => {
    render(createElement(KvCacheSettings))
    await screen.findByText(/2 个对话/)

    fireEvent.click(screen.getByTestId('kv-cache-clear'))
    await screen.findByTestId('kv-cache-clear-confirm')
    fireEvent.click(screen.getByText('取消'))

    expect(screen.queryByTestId('kv-cache-clear-confirm')).toBeNull()
    expect(clearKvCache).not.toHaveBeenCalled()
  })
})
