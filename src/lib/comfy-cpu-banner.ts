/**
 * The sentence the Create tab shows while ComfyUI is rendering on the processor.
 *
 * Nebenbefund 1 of the R12/R13 re-measure on the real 2.6.7 Windows build
 * (2026-08-30, ergebnis-r1213-nachmessung.md):
 *
 *   "Der Klammergrund im CPU-Band ist bei Force CPU falsch. (no usable GPU
 *    detected) bei erkannter und funktionierender RTX 3060."
 *
 * The banner had exactly one text for two very different situations. On that
 * box the user had picked `Force CPU` himself in Settings, Hardware, ComfyUI
 * GPU, the app had listed his RTX 3060 correctly two panels away, and the
 * banner still told him no usable GPU had been found and then walked him
 * through three sentences of AMD advice on a machine with no AMD card in it.
 *
 * The state is distinguishable, so it gets distinguished. `get_comfy_gpu_status`
 * already returns all three facts (`mode`, `startedCpu`, `hasAmd`); only the
 * frontend was throwing two of them away.
 *
 *   1. `mode === 'cpu'`  the user chose this. Say so, and say where to undo it.
 *   2. no AMD card       the old sentence, which is true here: nothing usable
 *                        was found.
 *   3. an AMD card       the same sentence plus the AMD route, which is the
 *                        one case where those three sentences help.
 *
 * Pure and stringly on purpose: the Create tab is a .tsx the node-environment
 * test runner does not render, so the copy lives where it can be asserted.
 */

/** The user's ComfyUI device override, as `get_comfy_gpu_status` reports it. */
export type ComfyGpuModeName = 'auto' | 'cpu' | 'gpu'

/** What LU knows about the ComfyUI it started this session. */
export interface ComfyCpuBannerFacts {
  /** LU itself started ComfyUI with `--cpu` this session. */
  startedCpu: boolean
  /** Settings, Hardware, ComfyUI GPU. `cpu` is the Force CPU entry. */
  mode: ComfyGpuModeName
  /** An AMD card is present on this machine (same probe the installers use). */
  hasAmd: boolean
  /** Host is Linux. The AMD answer differs per OS and always has. */
  isLinux: boolean
  /**
   * LU installs the ROCm build of PyTorch for the AMD card on this machine
   * (`amdRocmServed` from `get_comfy_gpu_status`, 3.0.8). Then the answer is
   * Repair environment, not a ComfyUI of the user's own.
   */
  amdRocmServed?: boolean
  /**
   * Windows, and the AMD card is the one to render on, and LU has no GPU build
   * of PyTorch for it (`amdNoGpuBuild`, an RX 6800 for example). Repair lands on
   * the same processor wheels there.
   */
  amdNoGpuBuild?: boolean
  /**
   * A85 (GitHub #276): ComfyUI itself reports the processor as its only
   * device (`/system_stats`), while LU did not start it this session, so
   * `startedCpu` is false: an orphan of an earlier session, or the user's own
   * ComfyUI. The banner used to stay silent for exactly that one.
   */
  reportedByComfy?: boolean
}

/** Normalise whatever the backend handed us into the three known modes. */
export function asComfyGpuMode(value: unknown): ComfyGpuModeName {
  const s = String(value ?? '').trim().toLowerCase()
  return s === 'cpu' || s === 'gpu' ? s : 'auto'
}

/**
 * The AMD half of the banner. Windows and Linux take different routes, which
 * is the finding three users hit in round 12 (a user/someone/suraj3014): the
 * generic ZLUDA pointer is a Windows-only dead end on Linux, and the Windows
 * half used to claim there was no Windows ROCm wheel at all, which AMD's own
 * index disproves.
 *
 * It is a separate export because it is now CONDITIONAL: a machine with no AMD
 * card never reads it. That was the second half of the R12/R13 finding.
 */
export function amdCpuAdvice(isLinux: boolean, rocmServed = false): string {
  // kinghebes (RX 9070 XT, 3.0.7): the card is one LU builds the ROCm
  // environment for, his environment simply predates that. Sending him to a
  // ZLUDA ComfyUI of his own was the wrong door.
  if (!isLinux && rocmServed) {
    return " AMD 显卡？LU 会为你的显卡安装 AMD 官方的 PyTorch ROCm 版本，而这个 ComfyUI 环境还没有。请在 设置 → ComfyUI 中点「修复环境」（约 1.5 GB，模型和输出都会保留），保持 设置 → 硬件 → ComfyUI GPU 为「自动」，并保持 AMD 显卡驱动为最新。"
  }
  return isLinux
    ? ' AMD 显卡？LU 现在会为 AMD 显卡安装 PyTorch 的 ROCm 版本。请从 设置 → ComfyUI 重装 ComfyUI 环境，然后把 设置 → 硬件 → ComfyUI GPU 设为「自动」。'
    : " AMD 显卡？LU 会为 Windows 上的 RX 7000 和 RX 9000 显卡安装 AMD 官方的 PyTorch ROCm 版本。请从 设置 → ComfyUI 重装 ComfyUI 环境再试一次。其他 AMD 显卡需要你自己的 ZLUDA 版 ComfyUI：让 LU 指向它，并把 设置 → 硬件 → ComfyUI GPU 设为强制 GPU。"
}

/** The slowness warning both honest variants share, word for word. */
const SLOW = '生成会非常慢，并可能超时。'

/**
 * Why the processor is in play when the user asked for it.
 *
 * Exported because the Create tab's banner is not the only surface that had the
 * wrong reason in it: the render failure notices in lib/render-budget.ts said
 * "because no supported GPU path is active" for the same press. One wording,
 * one place, so the two cannot drift apart.
 */
export const FORCE_CPU_REASON = '你选择了「强制 CPU」'

/** ... and the way back out of it, likewise said once. */
export const FORCE_CPU_WAY_BACK =
  '在 设置 → 硬件 → ComfyUI GPU 中改回「自动」，并从 设置 → AI 后端 重启 ComfyUI，即可重新使用你的显卡。'

/**
 * The whole banner text, or '' when there is no banner to draw.
 *
 * Empty string is the single "say nothing" answer, so a caller cannot render a
 * yellow bar with no reason in it.
 */
export function comfyCpuBannerText(facts: ComfyCpuBannerFacts | null | undefined): string {
  if (!facts?.startedCpu) {
    return facts?.reportedByComfy ? `ComfyUI 正在 CPU 上运行（它未报告显卡）。${SLOW} 每个模型还必须装进系统内存。` : ''
  }

  // 1. The user asked for this. Nothing was detected wrongly, nothing is
  //    broken, and the AMD route is beside the point: the way out is the
  //    switch he set himself, so that is the only thing worth naming.
  if (facts.mode === 'cpu') {
    return `ComfyUI 正在 CPU 上运行，因为${FORCE_CPU_REASON}。${SLOW} ${FORCE_CPU_WAY_BACK}`
  }

  // 2. and 3. LU fell back to the processor on its own, so the old sentence is
  //    the true one. The AMD paragraph rides along only where there is an AMD
  //    card to talk about.
  if (facts.amdNoGpuBuild) {
    return `ComfyUI 正在 CPU 上运行，因为 LU 在 Windows 上没有适用于这张 AMD 显卡的 PyTorch GPU 版本。${SLOW} 「修复环境」只会装上同样的处理器版本，这个环境里的 ZLUDA 自定义节点也无法改变这一点。LU 会为 RX 7000 和 RX 9000 显卡安装 AMD 自己的 ROCm 版本。要用这张卡，请让 LU 指向你自己为 ZLUDA 配置好的 ComfyUI，并把 设置 → 硬件 → ComfyUI GPU 设为强制 GPU。`
  }
  const head = `ComfyUI 正在 CPU 上运行（未检测到可用 GPU）。${SLOW}`
  return facts.hasAmd ? head + amdCpuAdvice(facts.isLinux, facts.amdRocmServed === true) : head
}
