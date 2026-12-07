/**
 * "Better Categories" (Discord feature-requests, 09.11.2026):
 * sort and filter the models of Get new by what they are for, the way Create
 * sorts its work into Image, Edit, Video, Music, Lip sync and Motion.
 *
 * Pure, and read only from what the catalog already says about an entry
 * (its tags, flags and name), so no entry needs a new field and a test can
 * hold every catalog entry against the rules. A category is a filter, never
 * a hiding place: "全部" is always there and is the default.
 */
import type { DiscoverModel, ModelBundle } from '../api/model-bundles'

export interface CategoryDef<T> {
  id: string
  label: string
  /** The tooltip of the chip. */
  hint: string
  match: (item: T) => boolean
}

const hasTag = (tags: readonly string[] | undefined, ...wanted: string[]) =>
  !!tags?.some((t) => wanted.some((w) => t.toLowerCase() === w.toLowerCase()))

const text = (m: { name: string; description?: string }) => `${m.name} ${m.description ?? ''}`

// ── Chat ────────────────────────────────────────────────────────────

/** Small enough for a laptop or an 8 GB card, in GB of file. */
export const SMALL_CHAT_GB = 5

export const TEXT_CATEGORIES: CategoryDef<DiscoverModel>[] = [
  {
    id: 'agent', label: '代理与工具', hint: '可调用工具：代理模式、网页搜索、文件、计算机控制',
    match: (m) => !!m.agent || hasTag(m.tags, '工具', 'Computer control'),
  },
  {
    id: 'vision', label: '能看图', hint: '可查看图片与屏幕',
    match: (m) => hasTag(m.tags, '视觉') || !!m.mmprojUrl,
  },
  {
    id: 'coding', label:'编码', hint: '为写代码而制作或调优',
    match: (m) => hasTag(m.tags, 'Coding') || /\b(coder|codestral|devstral|code)\b/i.test(m.name),
  },
  {
    id: 'reasoning', label: 'Reasoning', hint:'回答前会先思考',
    match: (m) => hasTag(m.tags, 'Reasoning') || /\b(thinking|reasoning|qwq|r1)\b/i.test(m.name),
  },
  {
    id: 'roleplay', label: '角色扮演与故事', hint: '为角色、角色扮演和创意写作调优',
    match: (m) => hasTag(m.tags, 'RP') || /\b(roleplay|role-play|storytelling|creative writing|rp)\b/i.test(text(m)),
  },
  {
    id: 'small', label: '小体积快速度', hint: `可在普通硬件上运行：${SMALL_CHAT_GB} GB 以下，或已在 CPU 上测试`,
    match: (m) => !!m.lightweight || (typeof m.sizeGB === 'number' && m.sizeGB > 0 && m.sizeGB <= SMALL_CHAT_GB),
  },
]

// ── Image and Video (the lanes of Create) ───────────────────────────

/** A bundle that is no model on its own: a LoRA, a VAE, a prompt helper, the
 *  companion files of a checkpoint from elsewhere. */
export function isAddonBundle(b: ModelBundle): boolean {
  return !!b.addonFor
    || hasTag(b.tags, 'Addon', 'Companion Files')
    || (b.files.length > 0 && b.files.every((f) => f.subfolder === 'loras'))
}

const isFast = (b: ModelBundle) => hasTag(b.tags, 'Fast', 'Turbo', 'Lightning') || /\b(turbo|schnell|lightning|fast)\b/i.test(b.name)

export const IMAGE_CATEGORIES: CategoryDef<ModelBundle>[] = [
  {
    id: 'generate', label: '文生图', hint: '用提示词生成图片（创作 → 图像）',
    match: (b) => !isAddonBundle(b) && b.workflow !== 'upscale',
  },
  {
    id: 'edit', label:'编辑', hint: '修改你提供的图片（创作 → 编辑 / 图生图）',
    match: (b) => !isAddonBundle(b) && (hasTag(b.tags, 'Edit') || /\bedit\b/i.test(b.name)),
  },
  {
    id: 'photo', label: '写实照片风', hint: '看起来像照片',
    match: (b) => hasTag(b.tags, 'Photorealistic') || /\bphoto(real|realistic)?\b/i.test(b.name),
  },
  {
    id: 'stylized', label: '动漫与风格', hint: '动漫、插画及其他风格',
    match: (b) => hasTag(b.tags, 'Anime', 'Stylized', '风格'),
  },
  {
    id: 'fast', label:'快速', hint: '步数少，出图快',
    match: (b) => !isAddonBundle(b) && isFast(b),
  },
  {
    id: 'enhance', label:'增强', hint: '锐化并放大图片（创作 → 增强）',
    match: (b) => b.workflow === 'upscale' || hasTag(b.tags, 'Upscale', 'Enhance'),
  },
  {
    id: 'addons', label:'附加组件', hint: '为你已有模型准备的 LoRA、VAE、提示词助手和配套文件',
    match: isAddonBundle,
  },
]

/** The Video tab also carries Music, Lip sync and Motion (DiscoverModels'
 *  `laneOf`), so its categories take that lane as a second argument. */
export type VideoItem = { bundle: ModelBundle; lane?: string }

const isVideoModel = (v: VideoItem) => !v.lane && !isAddonBundle(v.bundle)

export const VIDEO_CATEGORIES: CategoryDef<VideoItem>[] = [
  {
    id: 't2v', label: '文生视频', hint: '用提示词生成短片（创作 → 视频）',
    match: (v) => isVideoModel(v) && (hasTag(v.bundle.tags, 'T2V') || !(v.bundle.i2v || hasTag(v.bundle.tags, 'I2V'))),
  },
  {
    id: 'i2v', label: '图生视频', hint: '让你提供的图片动起来（创作 → 图生视频）',
    match: (v) => isVideoModel(v) && (!!v.bundle.i2v || hasTag(v.bundle.tags, 'I2V')),
  },
  {
    id: 'sound', label: '带声音', hint: '短片自带音频',
    match: (v) => isVideoModel(v) && hasTag(v.bundle.tags, 'Audio'),
  },
  {
    id: 'music', label:'音乐', hint: '带人声的歌曲（创作 → 音乐）',
    match: (v) => v.lane === 'Music',
  },
  {
    id: 'lipsync', label:'唇形同步', hint: '人像开口说话或唱歌（创作 → 唇形同步）',
    match: (v) => v.lane === 'Lip sync',
  },
  {
    id: 'motion', label: '动作', hint: '角色模仿视频中的动作（创作 → 动作）',
    match: (v) => v.lane === 'Motion',
  },
  {
    id: 'fast', label:'快速', hint: '步数少或模型轻',
    match: (v) => !isAddonBundle(v.bundle) && (isFast(v.bundle) || hasTag(v.bundle.tags, 'Light', 'Low VRAM')),
  },
  {
    id: 'addons', label:'附加组件', hint: '加速 LoRA 等为你已有模型准备的文件',
    match: (v) => isAddonBundle(v.bundle),
  },
]

/** Keep the items of one category; 'all' or an unknown id keeps everything,
 *  so a remembered id that a later catalog no longer has never empties the
 *  page. */
export function filterByCategory<T>(items: readonly T[], defs: readonly CategoryDef<T>[], id: string): T[] {
  const def = defs.find((d) => d.id === id)
  return def ? items.filter(def.match) : [...items]
}

/** How many items each category holds, for the counts on the chips. */
export function categoryCounts<T>(items: readonly T[], defs: readonly CategoryDef<T>[]): Record<string, number> {
  const out: Record<string, number> = { all: items.length }
  for (const d of defs) out[d.id] = items.filter(d.match).length
  return out
}

// ── Sorting ─────────────────────────────────────────────────────────

export type SortId = 'recommended' | 'newest' | 'smallest' | 'largest' | 'name'

export const SORTS: { id: SortId; label: string; textOnly?: true }[] = [
  { id: 'recommended', label:'推荐' },
  // Only the chat catalog carries a release month.
  { id: 'newest', label: '最新', textOnly: true },
  { id: 'smallest', label: '最小' },
  { id: 'largest', label: '最大' },
  { id: 'name', label:'名称' },
]

export function isSortId(v: string): v is SortId {
  return SORTS.some((s) => s.id === v)
}

/**
 * Stable sort by one key. 'recommended' returns the order it was given, which
 * is the hand-made order of the catalog and the tier rule on top of it.
 * Items without the key (no size, no date) go last, in their old order.
 */
export function sortItems<T>(
  items: readonly T[],
  sort: string,
  key: { size: (t: T) => number | undefined; released?: (t: T) => string | undefined; name: (t: T) => string },
): T[] {
  const indexed = items.map((item, i) => ({ item, i }))
  const missingLast = (a: number | string | undefined, b: number | string | undefined) =>
    (a === undefined ? 1 : 0) - (b === undefined ? 1 : 0)
  const cmp = (fn: (a: { item: T; i: number }, b: { item: T; i: number }) => number) =>
    indexed.sort((a, b) => fn(a, b) || a.i - b.i).map(({ item }) => item)
  switch (sort) {
    case 'smallest':
    case 'largest': {
      const sign = sort === 'smallest' ? 1 : -1
      return cmp((a, b) => {
        const x = key.size(a.item), y = key.size(b.item)
        return missingLast(x, y) || (x !== undefined && y !== undefined ? sign * (x - y) : 0)
      })
    }
    case 'newest': {
      if (!key.released) return [...items]
      const rel = key.released
      return cmp((a, b) => {
        const x = rel(a.item), y = rel(b.item)
        return missingLast(x, y) || (x && y ? y.localeCompare(x) : 0)
      })
    }
    case 'name':
      return cmp((a, b) => key.name(a.item).localeCompare(key.name(b.item), undefined, { sensitivity: 'base', numeric: true }))
    default:
      return [...items]
  }
}
