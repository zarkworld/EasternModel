/**
 * Magnitude (magnitudedev/magnitude, Apache 2.0) 本地推理引擎辅助逻辑。
 * 纯函数实现，便于 Vitest 单元测试。
 */

export const MAGNITUDE_DEFAULT_URL = 'http://127.0.0.1:10100/inference/v1'
export const MAGNITUDE_DOCS_URL = 'https://magnitude.dev/'

export interface MagnitudeServerStatus {
  cliPresent: boolean
  running: boolean
  baseUrl: string
  modelsCount: number
  cliPath?: string | null
}

/** 判断一个端点地址是否指向本地或局域网的 Magnitude 服务。 */
export function isMagnitudeEndpoint(baseUrl: string | undefined | null): boolean {
  if (!baseUrl) return false
  const norm = baseUrl.trim().toLowerCase().replace(/\/+$/, '')
  return norm.includes(':10100/inference/v1') || norm.endsWith('/inference/v1')
}

/** 将后端探测状态映射为面向用户的简短中文状态文案。 */
export function formatMagnitudeStatus(status: MagnitudeServerStatus | null): string {
  if (!status) return '尚未检测'
  if (status.running) {
    return status.modelsCount > 0
      ? `运行中（已发现 ${status.modelsCount} 个模型）`
      : '运行中（等待加载模型）'
  }
  if (status.cliPresent) return '已安装 CLI，服务未启动'
  return '未检测到本地安装'
}
