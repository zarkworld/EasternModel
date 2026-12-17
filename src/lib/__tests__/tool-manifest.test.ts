import { describe, it, expect } from 'vitest'
import { validateToolManifest, manifestWarningLine } from '../tool-manifest'

const KNOWN = ['shell_execute', 'file_read', 'web_fetch', 'git_status']

describe('validateToolManifest', () => {
  it('flags a tool the prompt names but the run does not offer', () => {
    const r = validateToolManifest(
      'Use shell_execute for commands and file_read for files.',
      ['file_read'],
      KNOWN,
    )
    expect(r.mentionedNotOffered).toEqual(['shell_execute'])
  })

  it('is silent when everything mentioned is offered', () => {
    const r = validateToolManifest('Use file_read and web_fetch.', ['file_read', 'web_fetch'], KNOWN)
    expect(r.mentionedNotOffered).toEqual([])
    expect(manifestWarningLine(r)).toBe('')
  })

  it('does not match a name glued into a longer snake_case word', () => {
    const r = validateToolManifest('The shell_execute_bg variant and my_file_read exist.', [], KNOWN)
    expect(r.mentionedNotOffered).toEqual([])
  })

  it('matches names in backticks, parentheses and at string edges', () => {
    const r = validateToolManifest('`git_status` (or shell_execute)', [], KNOWN)
    expect(r.mentionedNotOffered).toEqual(['git_status', 'shell_execute'])
  })

  it('deduplicates and orders by first mention, not by known-list order', () => {
    const r = validateToolManifest('web_fetch, shell_execute, web_fetch again', [], KNOWN)
    expect(r.mentionedNotOffered).toEqual(['web_fetch', 'shell_execute'])
  })

  it('ignores words that are not known tools', () => {
    const r = validateToolManifest('Call teleport_now please.', [], KNOWN)
    expect(r.mentionedNotOffered).toEqual([])
  })
})

describe('manifestWarningLine', () => {
  it('names the unavailable tools and points at the function list', () => {
    const line = manifestWarningLine({ mentionedNotOffered: ['shell_execute', 'git_status'] })
    expect(line).toContain('shell_execute、git_status')
    expect(line).toContain('不要尝试调用')
    expect(line).toContain('函数列表')
  })
})
