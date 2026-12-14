/**
 * `/` 变量型 Prompt 模板解析器与内置模板库（v3.4.0）。
 * 支持 `{{变量名}}` 与带默认值的 `{{变量名:默认值}}` 语法。
 */

export interface PromptVariableSpec {
  name: string
  defaultValue: string
}

export interface PromptTemplateItem {
  id: string
  name: string
  category: string
  description: string
  content: string
  builtIn?: boolean
}

const VAR_REGEX = /\{\{\s*([^{}:]+?)(?::([^{}]*))?\s*\}\}/g

/** 从模板正文提取所有 `{{变量}}`（自动去重并保留首次出现顺序及默认值）。 */
export function extractPromptVariables(template: string): PromptVariableSpec[] {
  const seen = new Map<string, PromptVariableSpec>()
  let match: RegExpExecArray | null
  VAR_REGEX.lastIndex = 0
  while ((match = VAR_REGEX.exec(template)) !== null) {
    const name = match[1].trim()
    if (!name) continue
    const def = (match[2] ?? '').trim()
    if (!seen.has(name)) {
      seen.set(name, { name, defaultValue: def })
    } else if (def && !seen.get(name)?.defaultValue) {
      seen.set(name, { name, defaultValue: def })
    }
  }
  return Array.from(seen.values())
}

/** 将用户填写的变量值替换回模板正文（未填项自动退回声明的默认值，同变量后续引用自动继承首个默认值）。 */
export function fillPromptTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  const defaultMap = new Map(extractPromptVariables(template).map((s) => [s.name, s.defaultValue]))
  return template.replace(VAR_REGEX, (_full, rawName: string, rawDef?: string) => {
    const name = rawName.trim()
    const val = values[name]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
    if (typeof rawDef === 'string' && rawDef.trim().length > 0) {
      return rawDef.trim()
    }
    const inherited = defaultMap.get(name)
    if (inherited && inherited.length > 0) {
      return inherited
    }
    return `{{${name}}}`
  })
}

export const BUILTIN_PROMPT_TEMPLATES: readonly PromptTemplateItem[] = [
  {
    id: 'tpl-code-review',
    name: 'PR 代码审查清单',
    category: '研发',
    description: '按指定语言与关注重点对贴入的代码片段做深度隐患排查。',
    builtIn: true,
    content:
      '请以资深{{语言:TypeScript}}工程师身份审查以下代码，重点检查【{{关注点:并发安全、空值边界与内存泄漏}}】，按“严重问题 / 优化建议 / 改写示例”输出：\n\n```\n{{代码片段}}\n```',
  },
  {
    id: 'tpl-weekly-report',
    name: '结构化周报生成',
    category: '办公',
    description: '把零散流水账转为面向汇报对象的清晰周报。',
    builtIn: true,
    content:
      '请将以下本周工作记录整理为一份面向【{{汇报对象:技术总监}}】的结构化周报（语气：{{语气:干练重点突出}}），包含本周关键产出、风险阻塞与下周计划：\n\n{{本周工作要点}}',
  },
  {
    id: 'tpl-sql-builder',
    name: '高性能 SQL 编写',
    category: '研发',
    description: '根据表结构与业务目标生成索引友好的分析查询。',
    builtIn: true,
    content:
      '数据库类型：{{数据库:PostgreSQL}}\n表结构说明：\n{{表结构}}\n\n请编写满足以下需求的查询 SQL，并说明推荐联合索引与防慢查询要点：\n{{查询需求}}',
  },
  {
    id: 'tpl-bug-triage',
    name: '报错堆栈根因定位',
    category: '研发',
    description: '快速从运行环境与异常日志推出根因与最小修复补丁。',
    builtIn: true,
    content:
      '运行环境：{{环境:Windows 11 / Node 22}}\n复现步骤：{{复现描述}}\n\n报错日志：\n```\n{{报错堆栈}}\n```\n\n请列出 Top 3 最可能根因、验证方法与最小改动修复代码。',
  },
  {
    id: 'tpl-translate-doc',
    name: '技术文档本地化翻译',
    category: '翻译',
    description: '兼顾代码标识符保留与地道中文技术术语表达。',
    builtIn: true,
    content:
      '请将下面内容从{{源语言:英文}}翻译为{{目标语言:简体中文}}，保留所有 Markdown 语法与代码块/变量名不译，术语对照【{{术语备注:无}}】：\n\n{{原文}}',
  },
  {
    id: 'tpl-explain-concept',
    name: '费曼阶梯式讲透概念',
    category: '学习',
    description: '根据目标读者背景，从直觉类比讲到核心原理。',
    builtIn: true,
    content:
      '请面向具备【{{读者背景:后端开发3年经验}}】的读者讲解「{{概念名称}}」：先用一句话生活类比讲清直觉，再梳理底层机制与常见误区，最后附 1 个实战例子。',
  },
  {
    id: 'tpl-comm-reply',
    name: '高情商沟通回复',
    category: '办公',
    description: '针对跨部门协作或需求变更生成多语气可选话术。',
    builtIn: true,
    content:
      '沟通场景：{{场景描述}}\n对方来信/消息：{{对方内容}}\n我希望达成：{{核心诉求}}\n\n请提供 3 个版本的中文回复（温和协商 / 坚定守边界 / 简明直接）。',
  },
  {
    id: 'tpl-research-outline',
    name: '方案对比与技术选型',
    category: '架构',
    description: '横向对比候选方案的成本、风险与适用场景。',
    builtIn: true,
    content:
      '业务场景：{{业务场景}}\n核心约束：{{约束条件:预算有限、需本地离线部署}}\n候选方案：{{候选方案}}\n\n请输出对比表格（性能/维护成本/生态/风险）及明确选型建议。',
  },
]
