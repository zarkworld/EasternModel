// @vitest-environment jsdom
/**
 * The speed readout also shows how many tokens the turn generated. The
 * store's speed object has no count field: once the turn lands, rate ×
 * generation time is the count the server reported, and that derived
 * number rides next to the tok/s. While streaming there is neither a
 * count nor an elapsed time in the store, so nothing is invented then.
 *
 * Run: npx vitest run src/components/chat/__tests__/generation-speed-output-tokens.test.tsx
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { GenerationSpeed } from '../GenerationSpeed'
import { useChatStore } from '../../../stores/chatStore'
import { useGenerationStore } from '../../../stores/generationStore'
import type { GenerationSpeed as Speed } from '../../../lib/generation-speed'

const CONV = 'conv-speed'

beforeEach(() => {
  useChatStore.setState({ activeConversationId: CONV })
  useGenerationStore.setState({ speeds: {}, promptProcessing: {}, generating: {} })
})
afterEach(cleanup)

function show(speed: Speed) {
  useGenerationStore.setState({ speeds: { [CONV]: speed } })
  render(<GenerationSpeed />)
  return screen.getByTestId('generation-speed')
}

describe('GenerationSpeed output token count', () => {
  it('shows the derived count next to the exact speed once the turn lands', () => {
    // 64 tokens in 11930.918 ms, the measured llama.cpp timings shape.
    const el = show({ tokPerSec: 64 / 11.930918, estimated: false, generationMs: 11930.918 })
    expect(el.textContent).toContain('5.4 tok/s')
    expect(screen.getByTestId('generation-output-tokens').textContent).toContain('64 tok')
    expect(el.title).toContain('本轮生成 64 token')
  })

  it('marks a count derived from the final estimate as approximate', () => {
    const el = show({ tokPerSec: 10, estimated: true, generationMs: 4000 })
    expect(screen.getByTestId('generation-output-tokens').textContent).toContain('~40 tok')
    expect(el.title).toContain('本轮约生成 40 token')
  })

  it('shows no count while streaming, and says in the title when it appears', () => {
    const el = show({ tokPerSec: 5.3, estimated: true })
    expect(el.textContent).toContain('~5.3 tok/s')
    expect(screen.queryByTestId('generation-output-tokens')).toBeNull()
    expect(el.title).toContain('本轮已生成 token 数在生成结束')
  })

  it('renders nothing without a speed', () => {
    render(<GenerationSpeed />)
    expect(screen.queryByTestId('generation-speed')).toBeNull()
  })

  it('names the prompt-processing phase with elapsed time, no tok/s figure', () => {
    useGenerationStore.setState({
      promptProcessing: { [CONV]: Date.now() - 204_000 },
      generating: { [CONV]: true },
    })
    render(<GenerationSpeed />)
    const el = screen.getByTestId('generation-prompt-processing')
    expect(el.textContent).toContain('prompt 处理中')
    expect(el.textContent).toContain('3:24')
    expect(el.textContent).not.toContain('tok/s')
    expect(screen.queryByTestId('generation-speed')).toBeNull()
  })

  it('hides the placeholder once the run is no longer generating', () => {
    // A call that ended without finish() must not leave the phase standing.
    useGenerationStore.setState({
      promptProcessing: { [CONV]: Date.now() - 204_000 },
      generating: {},
    })
    render(<GenerationSpeed />)
    expect(screen.queryByTestId('generation-prompt-processing')).toBeNull()
  })

  it('the speed readout replaces the placeholder once tokens flow', () => {
    useGenerationStore.setState({
      speeds: { [CONV]: { tokPerSec: 5.3, estimated: true } },
      promptProcessing: { [CONV]: Date.now() - 204_000 },
      generating: { [CONV]: true },
    })
    render(<GenerationSpeed />)
    expect(screen.queryByTestId('generation-prompt-processing')).toBeNull()
    expect(screen.getByTestId('generation-speed').textContent).toContain('~5.3 tok/s')
  })
})
