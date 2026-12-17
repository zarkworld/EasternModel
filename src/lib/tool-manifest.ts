/**
 * Tool-manifest check: does the system prompt name tools this run does not
 * actually offer?
 *
 * The prompt roster and the function list are assembled from different
 * filters (permission blocks, curated allowlists, per-mode subsets), so a
 * prompt can keep telling the model about e.g. `shell_execute` while the
 * request's function list has no such entry. The model then spends steps
 * planning around — or trying to call — a tool that is not there. This pure
 * check finds those names so the caller can append one correction line.
 */

export interface ToolManifestResult {
  /** Known tool names the prompt mentions but the run does not offer. */
  mentionedNotOffered: string[]
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Extract mentions of `knownToolNames` from `systemPrompt` (word-boundary
 * match: a name glued to other word characters, as in `my_shell_execute_x`,
 * does not count) and return those absent from `offeredToolNames`, in the
 * order they first appear in the prompt, deduplicated.
 */
export function validateToolManifest(
  systemPrompt: string,
  offeredToolNames: string[],
  knownToolNames: string[],
): ToolManifestResult {
  const offered = new Set(offeredToolNames)
  const hits: { name: string; index: number }[] = []
  for (const name of new Set(knownToolNames)) {
    if (!name || offered.has(name)) continue
    // Tool names are snake_case, so \b alone would match inside a longer
    // snake_case word only at its edges; explicit lookarounds on word
    // characters keep `shell_execute` from matching `shell_execute_bg`.
    const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(name)}(?![A-Za-z0-9_])`)
    const m = re.exec(systemPrompt)
    if (m) hits.push({ name, index: m.index })
  }
  hits.sort((a, b) => a.index - b.index || a.name.localeCompare(b.name))
  return { mentionedNotOffered: hits.map((h) => h.name) }
}

/**
 * The one correction line to append to the system prompt, or '' when the
 * manifest is consistent.
 */
export function manifestWarningLine(result: ToolManifestResult): string {
  if (result.mentionedNotOffered.length === 0) return ''
  return `以下工具本轮不可用，不要尝试调用：${result.mentionedNotOffered.join('、')}。可用工具以函数列表为准。`
}
