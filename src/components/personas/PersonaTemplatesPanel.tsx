import { useState } from 'react'
import { v4 as uuid } from 'uuid'
import { Sparkles, Check, Plus, Loader2, ChevronDown, ChevronRight } from 'lucide-react'
import { getProviderForModel } from '../../api/providers'
import { useModelStore } from '../../stores/modelStore'
import { useSettingsStore } from '../../stores/settingsStore'
import {
  CN_PERSONA_TEMPLATES,
  CN_TEMPLATE_CATEGORIES,
  buildPersonaGeneratorPrompt,
  parseGeneratedPersona,
  type CnPersonaTemplate,
  type CnTemplateCategory,
} from '../../lib/cn-persona-templates'

/**
 * 中文实用工作模板库（20+ 场景）与「AI 一句话生成助手」面板（v3.3.0）。
 */
export function PersonaTemplatesPanel() {
  const personas = useSettingsStore((s) => s.personas)
  const addPersona = useSettingsStore((s) => s.addPersona)
  const setActivePersona = useSettingsStore((s) => s.setActivePersona)
  const activeModel = useModelStore((s) => s.activeModel)

  const [idea, setIdea] = useState('')
  const [generating, setGenerating] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [category, setCategory] = useState<CnTemplateCategory>('全部')

  const existingNames = new Set(personas.map((p) => p.name.trim()))

  const handleImportTemplate = (tpl: CnPersonaTemplate) => {
    const existed = personas.find((p) => p.name.trim() === tpl.name.trim())
    if (existed) {
      setActivePersona(existed.id)
      setNotice({ ok: true, text: `已选中现有助手「${existed.name}」。` })
      return
    }
    const id = uuid()
    addPersona({
      id,
      name: tpl.name,
      icon: tpl.icon,
      systemPrompt: tpl.systemPrompt,
      isBuiltIn: false,
    })
    setActivePersona(id)
    setNotice({ ok: true, text: `已添加并选中「${tpl.name}」（请在聊天栏插件开关按对话开启人设）。` })
  }

  const handleGenerate = async () => {
    const clean = idea.trim()
    if (!clean || generating) return
    const model = (activeModel || '').trim()
    if (!model) {
      setNotice({ ok: false, text: '请先在聊天页或设置中选中一个可用模型，再使用 AI 生成助手。' })
      return
    }

    setGenerating(true)
    setNotice(null)
    try {
      const { provider, modelId } = getProviderForModel(model)
      const prompt = buildPersonaGeneratorPrompt(clean)
      let fullText = ''
      let thinkingText = ''
      let finishReason: string | undefined
      for await (const chunk of provider.chatStream(
        modelId,
        [{ role: 'user', content: prompt }],
        { temperature: 0.4, maxTokens: 1600, thinking: false },
      )) {
        if (chunk.content) {
          fullText += chunk.content
        }
        if (chunk.thinking) {
          thinkingText += chunk.thinking
        }
        if (chunk.finishReason) {
          finishReason = chunk.finishReason
        }
      }
      const fallbackName = clean.slice(0, 12)
      const draft =
        parseGeneratedPersona(fullText, fallbackName) ??
        parseGeneratedPersona(thinkingText, fallbackName)
      if (!draft) {
        const errMsg = !fullText.trim()
          ? finishReason === 'length'
            ? '模型输出超出长度预算未生成正文，请重试或切换更快的模型。'
            : '模型未输出正文（可能思考链过长或超时），请重试或切换更快的模型。'
          : '模型返回格式未能解析，请换个模型或换一句话重试。'
        setNotice({ ok: false, text: errMsg })
        return
      }
      const id = uuid()
      addPersona({
        id,
        name: draft.name,
        icon: draft.icon,
        systemPrompt: draft.systemPrompt,
        isBuiltIn: false,
      })
      setActivePersona(id)
      setIdea('')
      setNotice({ ok: true, text: `已自动生成助手「${draft.name}」并设为当前选中！` })
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setGenerating(false)
    }
  }

  const filtered =
    category === '全部'
      ? CN_PERSONA_TEMPLATES
      : CN_PERSONA_TEMPLATES.filter((t) => t.category === category)

  return (
    <div className="mt-4 pt-3 border-t border-gray-200 dark:border-white/[0.06] space-y-3" data-testid="cn-persona-templates-panel">
      {/* 一句话 AI 生成助手 */}
      <div className="rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50/80 dark:bg-white/[0.02] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[0.7rem] font-medium text-gray-800 dark:text-gray-200">
            <Sparkles size={13} className="text-blue-500" />
            <span>一句话 AI 自动生成专属助手</span>
          </span>
          <span className="text-[0.58rem] text-gray-400">
            {activeModel ? `模型: ${activeModel}` : '未选择模型'}
          </span>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleGenerate()
            }}
            placeholder="例如：帮我把繁琐科研论文拆成通俗大白话的审稿专家"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-black/30 border border-gray-200 dark:border-white/10 text-[0.68rem] text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:border-blue-400"
          />
          <button
            type="button"
            disabled={generating || !idea.trim()}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-[0.68rem] font-medium hover:bg-blue-500 disabled:opacity-45 shrink-0 transition-colors"
          >
            {generating ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            <span>{generating ? '生成中…' : '生成助手'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className={`text-[0.64rem] leading-snug ${notice.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
          {notice.text}
        </div>
      )}

      {/* 20+ 中文实用场景模板库 */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setLibraryOpen((v) => !v)}
          className="w-full flex items-center justify-between text-[0.7rem] font-medium text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors"
        >
          <span className="inline-flex items-center gap-1">
            {libraryOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>中文实用办公与研发模板库（{CN_PERSONA_TEMPLATES.length} 个精选模板）</span>
          </span>
          <span className="text-[0.6rem] text-gray-400">{libraryOpen ? '收起' : '点击展开一键添加'}</span>
        </button>

        {libraryOpen && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {CN_TEMPLATE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2 py-0.5 rounded-md text-[0.62rem] transition-colors ${
                    category === cat
                      ? 'bg-blue-600/15 text-blue-600 dark:text-blue-300 border border-blue-500/30 font-medium'
                      : 'bg-gray-100 dark:bg-white/5 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 border border-transparent'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto scrollbar-thin pr-1">
              {filtered.map((tpl) => {
                const added = existingNames.has(tpl.name.trim())
                return (
                  <div
                    key={tpl.id}
                    className="rounded-lg border border-gray-200 dark:border-white/[0.08] bg-gray-50/70 dark:bg-white/[0.02] p-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[0.68rem] font-medium text-gray-800 dark:text-gray-100 truncate">
                          {tpl.name}
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[0.55rem] bg-gray-200/80 dark:bg-white/10 text-gray-600 dark:text-gray-400 shrink-0">
                          {tpl.category}
                        </span>
                      </div>
                      <p className="text-[0.6rem] text-gray-500 dark:text-gray-400 line-clamp-2 leading-relaxed">
                        {tpl.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleImportTemplate(tpl)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[0.6rem] shrink-0 transition-colors ${
                        added
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-blue-600 hover:text-white'
                      }`}
                    >
                      {added ? <Check size={11} /> : <Plus size={11} />}
                      <span>{added ? '选中' : '添加'}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
