/**
 * Mermaid 流程图/时序图/架构图渲染纯函数辅助模块。
 */

/** 判断代码块语言标识是否为 Mermaid 图表。 */
export function isMermaidLanguage(language: string | undefined | null): boolean {
  if (!language) return false
  const norm = language.trim().toLowerCase()
  return norm === 'mermaid' || norm === 'mmd'
}

/**
 * 粗检一段文本是否已具备基本的 Mermaid 起始声明与内容，
 * 避免在模型流式输出前 1-2 个词时就急于触发解析报错。
 */
export function looksRenderableMermaid(code: string): boolean {
  const trimmed = code.trim()
  if (trimmed.length < 10) return false
  return /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|stateDiagram-v2|erDiagram|gantt|pie|mindmap|timeline|gitGraph|journey|quadrantChart|requirementDiagram|xychart-beta|C4Context|C4Container|C4Component|block-beta|sankey-beta|architecture-beta|packet-beta|kanban|%%)/i.test(
    trimmed,
  )
}

/**
 * 对 Mermaid 生成的 SVG 做二次安全过滤（配合 securityLevel: 'strict' 双重兜底），
 * 移除任何潜在脚本标签或内联事件处理器属性。
 */
export function sanitizeMermaidSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
}

/** 夹紧缩放倍率在 0.5 ~ 2.5 之间，保留两位小数。 */
export function clampMermaidZoom(zoom: number): number {
  const clamped = Math.min(2.5, Math.max(0.5, zoom))
  return Math.round(clamped * 100) / 100
}
