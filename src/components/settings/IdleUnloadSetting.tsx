// GH #235: one setting frees the memory of a chat model nobody uses, on the
// LU Engine, Ollama and LM Studio alike. It used to sit in the LU Engine
// section, which only shows when LU runs its own engine.
import { useSettingsStore } from '../../stores/settingsStore'
import { ENGINE_IDLE_UNLOAD_CHOICES, idleUnloadLabel, idleUnloadMinutes } from '../../lib/engine-idle-unload'

const selectCls =
  'px-1.5 py-0.5 rounded bg-transparent border border-gray-300 dark:border-white/8 text-[0.65rem] text-gray-700 dark:text-gray-300 focus:outline-none focus:border-white/20 [&>option]:bg-gray-900'

/** The note under the choice, so it says what Never means on each backend. */
export const IDLE_UNLOAD_NOTE =
  'LU 引擎、Ollama 和 LM Studio 会把模型留在内存中，以便立即开始回答。设定时间后，各自在模型闲置该时长后释放内存；下一条消息会重新加载，需要一点时间。选「永不」时，LU 引擎和 LM Studio 保留模型，Ollama 在 30 分钟后释放。'

export function IdleUnloadSetting() {
  const idleMinutes = useSettingsStore((s) => idleUnloadMinutes(s.settings.engineIdleUnloadMinutes))
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="t-micro text-gray-700 dark:text-gray-400">闲置时卸载聊天模型</span>
        <select
          value={idleMinutes}
          onChange={(e) => updateSettings({ engineIdleUnloadMinutes: Number(e.target.value) })}
          className={selectCls}
          data-testid="engine-idle-unload"
        >
          {ENGINE_IDLE_UNLOAD_CHOICES.map((m) => (
            <option key={m} value={m}>{idleUnloadLabel(m)}</option>
          ))}
        </select>
      </div>
      <div className="t-micro text-gray-500 leading-relaxed">{IDLE_UNLOAD_NOTE}</div>
    </div>
  )
}
