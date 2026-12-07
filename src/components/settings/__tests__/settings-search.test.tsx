/**
 * @vitest-environment jsdom
 *
 * 设置页全局搜索索引与交互测试：
 *  1. 索引条目 ID 唯一，且所有 sectionTitle 都真实存在于对应标签页的 sectionsFor() 清单；
 *  2. 中文区块标题生成的 sectionAnchorId 满足 ASCII Fragment 规范且不碰撞；
 *  3. 中英文关键词、多词检索（例如「精简工具列表」「Qwen4 精简」「q8_0」）准确排序；
 *  4. SettingsSearch 支持键盘快捷键（Ctrl+F、上下键、Enter、Esc）及不可用项拦截。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createElement } from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import {
  SETTINGS_SEARCH_ENTRIES,
  searchSettings,
  type SearchVisibilityFlags,
} from '../../../lib/settings-search-index'
import { sectionAnchorId, sectionsFor, type SettingsSectionFlags } from '../settings-nav'
import { SettingsSearch } from '../SettingsSearch'
import type { SettingsTab } from '../../../lib/settings-reset'

const ALL_ON: SettingsSectionFlags = {
  gpuPicker: true,
  builtinExpert: true,
  comfyui: true,
  agentMode: true,
  agentWorkflows: true,
  mediaTimeouts: true,
  chatTimeout: true,
  watchers: true,
}

const ALL_OFF: SettingsSectionFlags = {
  gpuPicker: false,
  builtinExpert: false,
  comfyui: false,
  agentMode: false,
  agentWorkflows: false,
  mediaTimeouts: false,
  chatTimeout: false,
  watchers: false,
}

const TABS: SettingsTab[] = ['general', 'backends', 'agent', 'voice-remote']

afterEach(() => {
  cleanup()
})

describe('设置搜索索引完整性', () => {
  it('每个搜索条目的 id 均唯一', () => {
    const ids = SETTINGS_SEARCH_ENTRIES.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('所有条目的 sectionTitle 都对应所属 tab 真实存在的区块', () => {
    const validByTab = new Map<SettingsTab, Set<string>>()
    for (const tab of TABS) {
      validByTab.set(tab, new Set([...sectionsFor(tab, ALL_ON), ...sectionsFor(tab, ALL_OFF)]))
    }
    for (const entry of SETTINGS_SEARCH_ENTRIES) {
      const allowed = validByTab.get(entry.tab)!
      expect(
        allowed.has(entry.sectionTitle),
        `条目 "${entry.id}" 指向了不存在的区块 "${entry.tab} > ${entry.sectionTitle}"`,
      ).toBe(true)
    }
  })

  it('所有中文区块标题都生成唯一且合规的 DOM 锚点 ID', () => {
    for (const tab of TABS) {
      const titles = [...new Set([...sectionsFor(tab, ALL_ON), ...sectionsFor(tab, ALL_OFF)])]
      const anchors = titles.map(sectionAnchorId)
      expect(new Set(anchors).size, tab).toBe(anchors.length)
      for (const anchor of anchors) {
        expect(anchor).toMatch(/^set-[a-z0-9-]+$/)
        expect(anchor.endsWith('-')).toBe(false)
      }
    }
  })
})

describe('searchSettings 检索引擎', () => {
  it('空查询返回空列表', () => {
    expect(searchSettings('')).toEqual([])
    expect(searchSettings('   ')).toEqual([])
  })

  it('搜索「本地模型的精简工具列表」或「精简工具」首要命中智能体代理权限', () => {
    const exact = searchSettings('本地模型的精简工具列表', { flags: ALL_ON })
    expect(exact[0]?.entry.id).toBe('agent-compact-auto')
    expect(exact[0]?.entry.tab).toBe('agent')
    expect(exact[0]?.entry.sectionTitle).toBe('代理权限')
    expect(exact[0]?.unavailableHint).toBeNull()

    const fuzzy = searchSettings('qwen4 精简', { flags: ALL_ON })
    expect(fuzzy[0]?.entry.id).toBe('agent-compact-auto')
  })

  it('支持英文别名与多词组合查询', () => {
    const kv = searchSettings('kv q8_0', { flags: ALL_ON })
    expect(kv[0]?.entry.id).toBe('backends-engine-flash-attn')

    const mcp = searchSettings('mcp', { flags: ALL_ON })
    expect(mcp.some((m) => m.entry.sectionTitle === 'MCP 服务器')).toBe(true)
  })

  it('当平台/模式条件不满足时返回 unavailableHint 并降权排序', () => {
    const noBuiltin: SearchVisibilityFlags = { ...ALL_ON, builtinExpert: false }
    const hits = searchSettings('flash attention', { flags: noBuiltin })
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]?.entry.id).toBe('backends-engine-flash-attn')
    expect(hits[0]?.unavailableHint).toBeTruthy()
  })
})

describe('SettingsSearch 交互组件', () => {
  it('输入关键词展示下拉结果，按 Enter 回调选中的条目', () => {
    const onPick = vi.fn()
    render(createElement(SettingsSearch, { flags: ALL_ON, onPick }))

    const input = screen.getByRole('combobox', { name: '搜索设置' })
    fireEvent.change(input, { target: { value: '精简工具' } })

    const listbox = screen.getByRole('listbox', { name: '设置搜索结果' })
    expect(listbox.textContent).toContain('本地模型的精简工具列表')
    expect(listbox.textContent).toContain('智能体 › 代理权限')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0]?.[0]?.id).toBe('agent-compact-auto')
  })

  it('支持 Ctrl+F 聚焦与 Esc 清空并收起结果', () => {
    const onPick = vi.fn()
    render(createElement(SettingsSearch, { flags: ALL_ON, onPick }))
    const input = screen.getByRole('combobox', { name: '搜索设置' }) as HTMLInputElement

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: '温度' } })
    expect(screen.getByRole('listbox')).toBeTruthy()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.value).toBe('')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('点击受当前模式限制而暂不可用的结果时不触发跳转', () => {
    const onPick = vi.fn()
    render(createElement(SettingsSearch, { flags: { ...ALL_ON, builtinExpert: false }, onPick }))

    const input = screen.getByRole('combobox', { name: '搜索设置' })
    fireEvent.change(input, { target: { value: 'Flash 注意力' } })

    const option = screen.getByRole('option', { selected: true })
    expect(option.getAttribute('aria-disabled')).toBe('true')
    fireEvent.mouseDown(option)
    expect(onPick).not.toHaveBeenCalled()
  })
})
