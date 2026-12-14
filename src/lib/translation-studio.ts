/**
 * 独立双栏翻译工作区（Translation Studio）纯逻辑模块（v3.4.0）。
 */

export interface TranslationLanguage {
  code: string
  label: string
}

export const TRANSLATION_LANGUAGES: readonly TranslationLanguage[] = [
  { code: 'auto', label: '自动检测' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁体中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'ru', label: 'Русский' },
  { code: 'pt', label: 'Português' },
  { code: 'it', label: 'Italiano' },
  { code: 'ar', label: 'العربية' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'th', label: 'ไทย' },
]

export type TranslationStyleId =
  | 'general'
  | 'academic'
  | 'technical'
  | 'business'
  | 'colloquial'

export interface TranslationStyleOption {
  id: TranslationStyleId
  label: string
  instruction: string
}

export const TRANSLATION_STYLES: readonly TranslationStyleOption[] = [
  {
    id: 'general',
    label: '信达雅通用',
    instruction: '追求准确、自然、流畅的表达，保留原文段落与 Markdown 格式结构。',
  },
  {
    id: 'academic',
    label: '学术论文',
    instruction: '使用严谨规范的学术书面用语，保持专业术语准确、逻辑严密与客观语气。',
  },
  {
    id: 'technical',
    label: '技术文档',
    instruction: '保留代码标识符、API 名称、命令行与技术专有名词不乱改译，译文简洁清晰。',
  },
  {
    id: 'business',
    label: '商务邮件',
    instruction: '使用得体礼貌的职场与商务沟通措辞，条理分明、专业稳重。',
  },
  {
    id: 'colloquial',
    label: '地道口语',
    instruction: '转为母语者日常沟通的自然口语表达，避免生硬翻译腔。',
  },
]

export interface GlossaryEntry {
  source: string
  target: string
}

/** 解析用户输入的自定义术语表（每行支持 `原文=译文`、`原文 -> 译文`、`原文:译文`、`原文：译文`）。 */
export function parseGlossary(raw: string | undefined | null): GlossaryEntry[] {
  if (!raw || !raw.trim()) return []
  const out: GlossaryEntry[] = []
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^(.+?)\s*(?:->|=>|=|：|:)\s*(.+)$/)
    if (!match) continue
    const source = match[1].trim()
    const target = match[2].trim()
    if (source && target) {
      out.push({ source, target })
    }
  }
  return out
}

function languageNameOf(code: string): string {
  return TRANSLATION_LANGUAGES.find((l) => l.code === code)?.label ?? code
}

export interface BuildTranslationPromptInput {
  text: string
  sourceLang: string
  targetLang: string
  style: TranslationStyleId
  glossary?: readonly GlossaryEntry[]
}

/** 构造专业双栏翻译 Prompt，要求直接输出译文、遵循风格预设与自定义术语表。 */
export function buildTranslationPrompt(input: BuildTranslationPromptInput): string {
  const sourceLabel = input.sourceLang === 'auto' ? '自动识别源语言' : languageNameOf(input.sourceLang)
  const targetLabel = languageNameOf(input.targetLang)
  const styleObj = TRANSLATION_STYLES.find((s) => s.id === input.style) ?? TRANSLATION_STYLES[0]

  const lines = [
    `请将以下文本从【${sourceLabel}】准确翻译为【${targetLabel}】。`,
    `翻译风格：【${styleObj.label}】——${styleObj.instruction}`,
    '输出要求：直接返回最终译文正文，保留原有换行、列表与 Markdown/代码块格式，不要输出“以下是译文”等多余解释。',
  ]

  if (input.glossary && input.glossary.length > 0) {
    lines.push('必须严格遵循以下自定义术语对照表：')
    for (const g of input.glossary) {
      lines.push(`- ${g.source} => ${g.target}`)
    }
  }

  lines.push('', '待翻译文本：', input.text.trim())
  return lines.join('\n')
}
