/**
 * Hugging Face 国内加速镜像映射（hf-mirror.com）。
 *
 * 纯工具叶模块，无外部 store/api 依赖，避免引入循环引用。
 */

export const HF_MIRROR_HOST = 'hf-mirror.com'
export const HF_MIRROR_ORIGIN = `https://${HF_MIRROR_HOST}`

const HF_ORIGIN_HOSTS = new Set(['huggingface.co', 'www.huggingface.co', 'hf.co'])

/**
 * 在开启国内镜像时，将 huggingface.co / hf.co 的 HTTPS 链接改写为 hf-mirror.com，
 * 完整保留路径、查询参数与锚点；非 Hugging Face 链接或非法 URL 原样返回。
 */
export function rewriteHfUrl(url: string, useMirror: boolean): string {
  if (!useMirror || !url) return url
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return url
    const host = parsed.hostname.toLowerCase()
    if (!HF_ORIGIN_HOSTS.has(host)) return url
    parsed.hostname = HF_MIRROR_HOST
    return parsed.toString()
  } catch {
    return url
  }
}
