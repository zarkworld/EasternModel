import { useEffect, useRef, useState } from 'react'
import { useVoiceStore } from '../../stores/voiceStore'
import { startMicTest, type MicTest } from '../../api/mic-test'
import { classifyMicError } from '../../api/voice-media'
import { thresholdLevel, type VoiceTalkMode } from '../../lib/voice/mic-gate'
import { HINWEIS_TEXT } from '../../lib/hinweis'
import { InlineToggle, ROW_LABEL } from './InlineToggle'
import { SliderControl } from './SliderControl'

const hintCls = 'text-[0.55rem] text-gray-500 leading-snug'

/**
 * How a Voice session listens (W52, 3.1.4): hands-free or push to talk, a
 * threshold for background noise, and echo protection for loud speakers.
 * Each one takes effect with the next session (lib/voice/mic-gate.ts).
 */
export function VoiceMicSettings() {
  const talkMode = useVoiceStore((s) => s.loopTalkMode)
  const threshold = useVoiceStore((s) => s.loopMicThreshold)
  const echoGuard = useVoiceStore((s) => s.loopEchoGuard)
  const update = useVoiceStore((s) => s.updateVoiceSettings)

  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const test = useRef<MicTest | null>(null)
  // A test whose microphone is still opening (the permission prompt may be
  // up). A click or leaving the page meanwhile marks it called off, and it
  // closes the moment it opens: never a second test, never a microphone that
  // opens behind another view.
  const opening = useRef<{ off: boolean } | null>(null)
  useEffect(() => () => {
    if (opening.current) opening.current.off = true
    test.current?.stop()
  }, [])

  const toggleTest = async () => {
    if (opening.current) { opening.current.off = true; setTesting(false); return }
    if (test.current) { test.current.stop(); return }
    const attempt = { off: false }
    opening.current = attempt
    setError(null)
    setTesting(true)
    try {
      const started = await startMicTest(setLevel, () => { test.current = null; setTesting(false) })
      if (attempt.off) { started.stop(); return }
      test.current = started
    } catch (e) {
      if (attempt.off) return
      setTesting(false)
      setError(classifyMicError(e).message)
    } finally {
      if (opening.current === attempt) opening.current = null
    }
  }

  const line = thresholdLevel(threshold)
  const over = threshold > 0 && level >= line

  return (
    <div className="space-y-1.5 pt-1" data-testid="voice-mic-settings">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="voice-talk-mode" className={ROW_LABEL}>语音：说话方式</label>
        <select
          id="voice-talk-mode"
          data-testid="voice-talk-mode"
          value={talkMode}
          onChange={(e) => update({ loopTalkMode: e.target.value as VoiceTalkMode })}
          className="max-w-[210px] px-1.5 py-0.5 rounded bg-transparent border border-gray-300 dark:border-white/10 text-[0.65rem] text-gray-700 dark:text-gray-300 focus:outline-none"
        >
          <option value="hands-free">免手操作</option>
          <option value="push-to-talk">按键说话</option>
        </select>
      </div>
      <p className={hintCls}>
        {talkMode === 'push-to-talk'
          ? '语音只在你按住空格或麦克风按钮时听你说话。松开即结束本轮。'
          : '语音一直在听，你停顿后就会回答。'}
      </p>

      <SliderControl
        label="语音：麦克风阈值"
        value={threshold}
        min={0}
        max={100}
        step={5}
        display={threshold === 0 ? 'Off' : String(threshold)}
        onChange={(v) => update({ loopMicThreshold: Math.round(v) })}
      />
      <div className="flex items-center gap-2">
        <div
          className="relative flex-1 h-1.5 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden"
          role="meter"
          aria-label="麦克风音量"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
          data-testid="voice-mic-meter"
        >
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-75 ${over || threshold === 0 ? 'bg-green-500' : 'bg-gray-400 dark:bg-gray-500'}`}
            style={{ width: `${Math.round(level * 100)}%` }}
          />
          {threshold > 0 && (
            <div
              className="absolute inset-y-0 w-px bg-gray-700 dark:bg-gray-200"
              style={{ left: `${line * 100}%` }}
              data-testid="voice-mic-threshold-line"
            />
          )}
        </div>
        <button
          type="button"
          data-testid="voice-mic-test"
          onClick={() => void toggleTest()}
          aria-pressed={testing}
          className="shrink-0 px-2 py-0.5 rounded text-[0.6rem] font-medium border border-gray-300 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.06] transition-colors"
        >
          {testing ? '停止测试' : '测试麦克风'}
        </button>
      </div>
      <p className={hintCls}>
        {testing
          ? threshold === 0
            ? '正常说话。条形图显示的部分都会被听到。'
            : '正常说话。绿色会被听到，灰色低于阈值不会被听到。'
          : '语音对背景噪音有反应时调高。低于阈值的声音不会被听到。可用麦克风测试。'}
      </p>
      {error && <p role="alert" className={`text-[0.55rem] leading-snug ${HINWEIS_TEXT.fehler}`}>{error}</p>}

      <InlineToggle
        label="Voice: don't listen while it speaks"
        enabled={echoGuard}
        onChange={() => update({ loopEchoGuard: !echoGuard })}
      />
      <p className={hintCls}>
        For speakers, when Voice hears its own answer. You can't speak over the answer then.
      </p>
    </div>
  )
}
