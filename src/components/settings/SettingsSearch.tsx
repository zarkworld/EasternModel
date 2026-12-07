import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Search, X } from 'lucide-react'
import {
  searchSettings,
  type SearchVisibilityFlags,
  type SettingSearchEntry,
} from '../../lib/settings-search-index'

interface Props {
  /** 当前运行环境下各区块是否实际渲染，用来标出「此处暂不可用」的结果。 */
  flags: SearchVisibilityFlags
  /** 用户选中一个可用的设置项。由设置页负责切标签、展开区块、滚动并高亮。 */
  onPick: (entry: SettingSearchEntry) => void
}

const MAX_RESULTS = 8

/**
 * 设置页顶部的全局搜索框。
 *
 * 快捷键：设置页内按 `Ctrl+F`（macOS 为 `Cmd+F`）或 `/` 聚焦；`↑` `↓` 选择，
 * `Enter` 跳转，`Esc` 清空。命中数据来自 lib/settings-search-index.ts 的静态索引，
 * 索引与页面的对应关系由 __tests__/settings-search.test.ts 守护。
 */
export function SettingsSearch({ flags, onPick }: Props) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  const matches = useMemo(
    () => searchSettings(query, { maxResults: MAX_RESULTS, flags }),
    [query, flags],
  )
  const showList = open && query.trim().length > 0
  const activeIndex = Math.min(active, Math.max(0, matches.length - 1))

  // 页内快捷键：Ctrl/Cmd+F 与 `/`（后者不抢正在输入的文本框）。
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing = !!target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
      )
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
        setOpen(true)
      } else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        inputRef.current?.focus()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 点到搜索框之外时收起候选列表。
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const pick = (index: number) => {
    const m = matches[index]
    if (!m || m.unavailableHint) return
    onPick(m.entry)
    setOpen(false)
    inputRef.current?.blur()
  }

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (matches.length === 0 ? 0 : (Math.min(i, matches.length - 1) + 1) % matches.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (matches.length === 0 ? 0 : (Math.min(i, matches.length - 1) - 1 + matches.length) % matches.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(activeIndex)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setQuery('')
      setOpen(false)
      inputRef.current?.blur()
    }
  }

  return (
    <div ref={boxRef} className="relative" data-testid="settings-search">
      <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-md border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/[0.03] focus-within:border-gray-400 dark:focus-within:border-white/25 transition-colors">
        <Search size={12} className="shrink-0 text-gray-500" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={onInputKey}
          placeholder="搜索设置，如：精简工具、审批、上下文"
          aria-label="搜索设置"
          role="combobox"
          aria-expanded={showList}
          aria-controls="settings-search-results"
          aria-autocomplete="list"
          spellCheck={false}
          autoComplete="off"
          className="flex-1 min-w-0 bg-transparent text-[0.7rem] text-gray-900 dark:text-gray-100 placeholder-gray-500 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => { setQuery(''); inputRef.current?.focus() }}
            aria-label="清空搜索"
            className="shrink-0 p-0.5 rounded text-gray-500 hover:text-gray-900 dark:hover:text-white transition-colors"
          >
            <X size={11} />
          </button>
        )}
      </div>

      {showList && (
        <ul
          id="settings-search-results"
          role="listbox"
          aria-label="设置搜索结果"
          className="absolute left-0 right-0 top-full mt-1 z-30 max-h-[22rem] overflow-y-auto scrollbar-thin rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#242424] shadow-lg py-1"
        >
          {matches.length === 0 && (
            <li className="px-3 py-2 text-[0.65rem] text-gray-500" role="option" aria-selected={false} aria-disabled="true">
              没有找到匹配的设置项
            </li>
          )}
          {matches.map((m, i) => {
            const disabled = !!m.unavailableHint
            return (
              <li
                key={m.entry.id}
                role="option"
                aria-selected={i === activeIndex}
                aria-disabled={disabled}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => { e.preventDefault(); pick(i) }}
                className={`px-3 py-1.5 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${
                  i === activeIndex ? 'bg-gray-100 dark:bg-white/[0.07]' : ''
                }`}
              >
                <div className="text-[0.7rem] font-medium text-gray-900 dark:text-gray-100 leading-snug">{m.entry.label}</div>
                <div className="text-[0.6rem] text-gray-500 leading-snug">
                  {m.entry.tabLabel} › {m.entry.sectionTitle}
                </div>
                {disabled
                  ? <div className="text-[0.6rem] text-gray-500 leading-snug">暂不可用：{m.unavailableHint}</div>
                  : <div className="text-[0.6rem] text-gray-500 leading-snug line-clamp-1">{m.entry.description}</div>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
