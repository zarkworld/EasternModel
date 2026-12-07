// The guide track of the Music tab on a Mac (W68): which track leads the run
// and how. The rules live in lib/music-guide.ts, the run in useCreate (the
// Mac music branch) and music.rs (GuideMode).

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useCreateStore } from '../../../stores/createStore'
import { Segmented } from '../ui/Segmented'
import { Select, type SelectOption } from '../ui/Select'
import { Slider } from '../ui/Slider'
import { cn } from '../ui/cn'
import { galleryLabelShort } from '../../../lib/render/gallery-label'
import {
  MUSIC_GUIDE_ACCEPT, MUSIC_GUIDE_MODES, fmtSeconds, parseSeconds, type MusicGuideMode,
} from '../../../lib/music-guide'

const PICK_FILE = '__file__'
const PICKED = '__picked__'
const NONE = ''

/** The tracks of the gallery a run can be led by: those with a file on this
 *  Mac, newest first. */
function useGuideTracks() {
  const gallery = useCreateStore((s) => s.gallery)
  return gallery
    .filter((g) => g.type === 'audio' && !!g.localPath && !g.unavailable)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, 30)
}

export function MusicGuideControls() {
  const guide = useCreateStore((s) => s.musicGuide)
  const setGuide = useCreateStore((s) => s.setMusicGuide)
  const settings = useCreateStore((s) => s.musicGuideSettings)
  const setSettings = useCreateStore((s) => s.setMusicGuideSettings)
  const busy = useCreateStore((s) => s.isGenerating)
  const tracks = useGuideTracks()
  const fileRef = useRef<HTMLInputElement>(null)

  const options: SelectOption[] = [
    ...(guide?.blob ? [{ value: PICKED, label: guide.name, sublabel:'已选文件' }] : []),
    ...tracks.map((t) => ({ value: t.localPath as string, label: galleryLabelShort(t, 44), group: '你的音轨' })),
    { value: PICK_FILE, label: '选择文件…', sublabel: 'WAV、FLAC、OGG、MP3 或 AIFF' },
  ]
  const value = guide?.path ?? (guide?.blob ? PICKED : NONE)

  return (
    <div className="space-y-2" data-music-guide>
      <input
        ref={fileRef}
        type="file"
        accept={MUSIC_GUIDE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) setGuide({ name: f.name, blob: f })
          e.target.value = ''
        }}
      />
      <div className="flex items-center justify-center gap-2 flex-wrap">
        <div className="w-64">
          <Select
            size="sm"
            ariaLabel="参考音轨"
            placeholder="选择引导音轨"
            options={options}
            value={value}
            onChange={(v) => {
              if (v === PICK_FILE) { fileRef.current?.click(); return }
              if (v === PICKED) return
              const t = tracks.find((x) => x.localPath === v)
              if (t) setGuide({ name: galleryLabelShort(t, 44), path: v })
            }}
          />
        </div>
        {guide && (
          <button onClick={() => setGuide(null)} disabled={busy} className="p-1 text-gray-500 hover:text-gray-300" title="移除引导音轨" aria-label="移除引导音轨">
            <X size={12} />
          </button>
        )}
        <Segmented<MusicGuideMode>
          size="sm"
          layoutId="music-guide-mode"
          ariaLabel="参考曲的引导方式"
          value={settings.mode}
          onChange={(mode) => setSettings({ mode })}
          options={MUSIC_GUIDE_MODES.map((m) => ({ value: m.value, label: m.label, title: m.title }))}
        />
      </div>
      {settings.mode === 'follow' && (
        <div className="flex justify-center">
          <div className="w-64">
            <Slider
              label="贴近原曲"
              min={0.1}
              max={1}
              step={0.05}
              value={settings.strength}
              onChange={(strength) => setSettings({ strength })}
              format={(v) => `${Math.round(v * 100)} %`}
              hint="低：较宽松；高：贴近参考曲"
            />
          </div>
        </div>
      )}
      {settings.mode === 'redo' && (
        <div className="flex items-center justify-center gap-2 t-control text-gray-400">
          <span>重新生成自</span>
          <SecondsField label="来自" value={settings.from} onChange={(from) => setSettings({ from })} />
          <span>to</span>
          <SecondsField label="To" value={settings.to} onChange={(to) => setSettings({ to })} />
          <span className="text-gray-500">其余保持不变</span>
        </div>
      )}
      {settings.mode === 'style' && (
        <p className="t-control text-gray-500 text-center">根据你的提示词生成一首风格接近参考曲的新歌。长度滑块决定时长。</p>
      )}
    </div>
  )
}

/** Seconds as "m:ss" or plain seconds, to the tenth. Kept as typed until it
 *  reads as a time, so typing "1:" does not jump. */
function SecondsField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(fmtSeconds(value))
  const [bad, setBad] = useState(false)
  useEffect(() => {
    if (parseSeconds(text) !== value) setText(fmtSeconds(value))
    // Only a change from outside rewrites the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <input
      aria-label={`${label} (seconds)`}
      value={text}
      inputMode="decimal"
      onChange={(e) => {
        setText(e.target.value)
        const v = parseSeconds(e.target.value)
        setBad(v === null)
        if (v !== null) onChange(v)
      }}
      onBlur={() => { if (!bad) setText(fmtSeconds(value)) }}
      className={cn(
        'w-16 t-control text-center px-1.5 h-[var(--control-h-sm)] rounded-md bg-white/[0.03] border text-gray-200 focus:outline-none',
        bad ? 'border-red-400/50' : 'border-white/[0.06] focus:border-white/15',
      )}
    />
  )
}
