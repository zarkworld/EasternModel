/**
 * Die Navigationsstruktur der Einstellungen — als Daten, nicht als JSX.
 *
 * Warum es diese Datei gibt (Design-Audit D-S27 / D-S48): die Inhaltsspalte
 * stand auf `max-w-lg mx-auto` und schwebte damit in der Fenstermitte; nach
 * oben skalierte der Screen gar nicht, weil es nichts gab, was den gewonnenen
 * Platz benutzen konnte. Das Soll des Audits ist eine 200px-Rail links mit den
 * Sektionen und die Inhaltsspalte linksbuendig daneben. Eine Rail braucht eine
 * Liste — und diese Liste darf nicht neben dem JSX her leben, sonst zeigt sie
 * irgendwann auf Sektionen, die es nicht mehr gibt.
 *
 * Deshalb zwei Dinge hier:
 *
 *  1. `sectionAnchorId()` ist die EINE Ableitung Titel → Ankername. Die
 *     `<Section>`-Komponente setzt damit ihr `id`, die Rail baut damit ihr
 *     Sprungziel. Zwei Kopien derselben Slug-Regel waeren genau der Zustand,
 *     in dem ein Sprungziel still ins Leere zeigt.
 *
 *  2. `sectionsFor()` ist die Reihenfolge der Sektionen je Tab, abhaengig von
 *     denselben Bedingungen, die im JSX die Sektion ueberhaupt rendern. Die
 *     Bedingungen kommen als Flags herein, damit diese Funktion rein bleibt
 *     und geprueft werden kann, ohne die Plattform zu kennen.
 *
 * Gegen das Auseinanderlaufen von Liste und JSX steht eine Sperrklinke im
 * Test (`__tests__/settings-rail-und-rang.test.ts`): er liest die
 * `<Section title="…">`-Literale aus SettingsPage.tsx je Tab-Zweig und
 * vergleicht sie mit dem, was hier steht. Wer eine Sektion hinzufuegt und die
 * Rail vergisst, faellt dort durch.
 */
import type { SettingsTab } from '../../lib/settings-reset'

/**
 * Titel → DOM-`id`. Kleinbuchstaben, alles Nicht-Alphanumerische wird zu
 * einem Bindestrich, das Praefix haelt die ids aus dem globalen id-Raum der
 * App heraus ("Speech" ist ein zu naheliegender Name, um ihn unpraefixiert zu
 * vergeben).
 */
export function sectionAnchorId(title: string): string {
  const asciiSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (/^[\x20-\x7e]+$/.test(title) && asciiSlug.length > 0) {
    return `set-${asciiSlug}`
  }
  // 含中文等非 ASCII 字符的标题追加确定性 FNV-1a 短哈希，避免多个纯中文标题退化为空白导致锚点碰撞
  let hash = 2166136261
  for (let i = 0; i < title.length; i++) {
    hash ^= title.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const suffix = (hash >>> 0).toString(36)
  return asciiSlug ? `set-${asciiSlug}-${suffix}` : `set-${suffix}`
}

/**
 * Die Bedingungen, unter denen einzelne Sektionen ueberhaupt gerendert
 * werden. Genau die Ausdruecke, die im JSX vor der Sektion stehen — hier
 * benannt, damit Rail und Inhalt dieselbe Wahrheit lesen.
 */
export interface SettingsSectionFlags {
  /** `!isMlxImageHost()`: der GPU-Picker ist auf Apple Silicon durchweg ein No-op; der Mac bekommt an derselben Stelle die Anzeige „Hardware“ ohne Waehler. */
  gpuPicker: boolean
  /** `builtinManaged` — der Expertenblock existiert nur, wenn der openai-Slot die eigene Engine IST. */
  builtinExpert: boolean
  /** `!isMlxImageHost()` — Windows/Linux bekommen ComfyUI, der Mac an derselben Stelle MLX. */
  comfyui: boolean
  /** `FEATURE_FLAGS.AGENT_MODE` */
  agentMode: boolean
  /** `FEATURE_FLAGS.AGENT_WORKFLOWS` */
  agentWorkflows: boolean
  /**
   * `settings.appMode !== 'cloud' && !isMlxImageHost()` — die
   * ComfyUI-Zeitgrenzen. Zwei Bedingungen, nicht eine: im Cloud-Modus gelten
   * serverseitige Grenzen, und die MLX-Pipeline des Macs hat ihre eigene.
   * Diese Bedingung hat mich beim ersten Anlauf erwischt — die Rail bot einen
   * Sprung an, den der Inhalt nicht hatte. Der Beweis dafuer, dass die
   * Sperrklinke im Test noetig ist.
   */
  mediaTimeouts: boolean
  /** Issue 177: the chat reply timeout, for local backends only, so not in
   *  cloud mode. */
  chatTimeout: boolean
  /** `isTauri()`: watchers run in the desktop app only. */
  watchers: boolean
}

/**
 * Die Sektionen eines Tabs, in Renderreihenfolge. Leere Eintraege fallen
 * heraus, damit die Rail keine Sprungziele anbietet, die im Inhalt fehlen.
 */
export function sectionsFor(tab: SettingsTab, flags: SettingsSectionFlags): string[] {
  switch (tab) {
    case 'general':
      return [
        'LU 云端账户',
        '内容政策',
        '云端 API 密钥',
        '外观',
        '生成',
        flags.gpuPicker ? '硬件（GPU 选择）' : '硬件',
        '从其他聊天机器人导入',
        '聊天备份',
        '快捷浮窗与划词助手',
        ...(flags.chatTimeout ? ['聊天回复超时'] : []),
        ...(flags.mediaTimeouts ? ['图像 / 视频生成超时'] : []),
        // 3.0.8 (A2): local only, the same condition as the reply timeout.
        ...(flags.chatTimeout ? ['来自聊天的图片和视频'] : []),
        '隐私',
        '新手引导',
        '更新',
        '排查问题',
      ]
    case 'backends':
      return [
        '服务商',
        '未使用的模型',
        '存储',
        'CivitAI API 密钥',
        'Hugging Face 令牌',
        ...(flags.builtinExpert ? ['LU 引擎（专家）'] : []),
        ...(flags.comfyui ? ['ComfyUI（图像与视频）', 'ComfyUI 节点包'] : ['本地媒体（Apple MLX）']),
      ]
    case 'agent':
      return [
        '人设',
        '记忆',
        '知识库',
        ...(flags.agentMode ? ['代理权限'] : []),
        // C60 (3.1.0): what the agent changed in LU itself, with Undo.
        ...(flags.agentMode ? ['代理的改动'] : []),
        // Watchers: the notification when one ran (desktop app only).
        ...(flags.agentMode && flags.watchers ? ['监视器'] : []),
        // Die Kappen fuer delegierte Agenten. Sie standen bis zum
        // 03.09.2026 unter General → Generation, zwischen Temperatur und
        // Auto-Compact; eine Persona suchte sie beim Agenten und fand sie
        // dort nicht. Ein delegierter Lauf hat keinen Zuschauer — das ist
        // ein anderer Gegenstand als die Werte des Zugs, vor dem man sitzt.
        ...(flags.agentMode ? ['子代理', '技能', '允许的命令'] : []),
        ...(flags.agentWorkflows ? ['代理工作流'] : []),
        ...(flags.agentMode ? ['MCP 服务器', '编程智能体', '搜索服务商'] : []),
      ]
    case 'voice-remote':
      return ['语音', '远程访问', '本地 API', 'IM 远程桥接']
  }
}
