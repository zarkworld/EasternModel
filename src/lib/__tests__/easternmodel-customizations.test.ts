/**
 * EasternModel 定制特性单元测试：
 *  1. HF-Mirror URL 改写规则与非 HF 地址防误改；
 *  2. 6 家国内云端服务商预设地址�?CSP 直连白名单同步；
 *  3. 投机解码默认值与重置列表完整性；
 *  4. 品牌/版本配置同步与用户本地数据目录守恒校验�? */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { rewriteHfUrl } from '../hf-mirror'
import { PROVIDER_PRESETS } from '../../api/providers/types'
import { isDirectFetchAllowed } from '../../api/backend'
import { DEFAULT_SETTINGS } from '../constants'
import { SETTINGS_TAB_RESET_KEYS } from '../settings-reset'

const ROOT = resolve(__dirname, '../../..')

describe('HF-Mirror 镜像改写', () => {
  it('开启镜像时�?huggingface.co �?hf.co 改写�?hf-mirror.com 并保留路径和参数', () => {
    expect(
      rewriteHfUrl('https://huggingface.co/Qwen/Qwen4-35B/resolve/main/model.gguf?download=true', true),
    ).toBe('https://hf-mirror.com/Qwen/Qwen4-35B/resolve/main/model.gguf?download=true')

    expect(rewriteHfUrl('https://hf.co/api/models?search=qwen', true))
      .toBe('https://hf-mirror.com/api/models?search=qwen')
  })

  it('关闭镜像或遇到非 HF / �?HTTPS 链接时原样返�?, () => {
    const hf = 'https://huggingface.co/a/b/resolve/main/m.gguf'
    expect(rewriteHfUrl(hf, false)).toBe(hf)
    expect(rewriteHfUrl('https://civitai.com/api/download/models/1', true))
      .toBe('https://civitai.com/api/download/models/1')
    expect(rewriteHfUrl('http://huggingface.co/a/b', true)).toBe('http://huggingface.co/a/b')
    expect(rewriteHfUrl('not a valid url', true)).toBe('not a valid url')
  })
})

describe('国内 6 家云端模型预设与 CSP 放行', () => {
  const expected = [
    { id: 'dashscope', host: 'dashscope.aliyuncs.com' },
    { id: 'zhipu', host: 'open.bigmodel.cn' },
    { id: 'moonshot', host: 'api.moonshot.cn' },
    { id: 'siliconflow', host: 'api.siliconflow.cn' },
    { id: 'volcengine', host: 'ark.cn-beijing.volces.com' },
    { id: 'qianfan', host: 'qianfan.baidubce.com' },
  ]

  it('PROVIDER_PRESETS 包含全部 6 家国内云端预设且均为云端 OpenAI 兼容模式', () => {
    for (const item of expected) {
      const preset = PROVIDER_PRESETS.find((p) => p.id === item.id)
      expect(preset, `缺少预设 ${item.id}`).toBeDefined()
      expect(preset?.providerId).toBe('openai')
      expect(preset?.isLocal).toBe(false)
      expect(preset?.baseUrl).toContain(`https://${item.host}`)
      expect(isDirectFetchAllowed(item.host), `${item.host} 应允许直连`).toBe(true)
    }
    expect(isDirectFetchAllowed('hf-mirror.com')).toBe(true)
    expect(isDirectFetchAllowed('cdn.hf-mirror.com')).toBe(true)
  })
})

describe('默认配置与版本一致�?, () => {
  it('默认关闭 HF 镜像与投机解码，且包含在 AI 后端重置键内', () => {
    expect(DEFAULT_SETTINGS.hfMirrorEnabled).toBe(false)
    expect(DEFAULT_SETTINGS.builtinEngine.speculative).toBe('off')
    expect(SETTINGS_TAB_RESET_KEYS.backends).toContain('hfMirrorEnabled')
    expect(SETTINGS_TAB_RESET_KEYS.backends).toContain('builtinEngine')
  })

  it('package.json / tauri.conf.json / Cargo.toml 版本号同步为 3.3.2 且保留原数据目录标识', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
    const tauri = JSON.parse(readFileSync(resolve(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'))
    const winConf = JSON.parse(readFileSync(resolve(ROOT, 'src-tauri/tauri.windows.conf.json'), 'utf8'))
    const cargoToml = readFileSync(resolve(ROOT, 'src-tauri/Cargo.toml'), 'utf8')
    const appIdentity = readFileSync(resolve(ROOT, 'src-tauri/src/app_identity.rs'), 'utf8')

    expect(pkg.version).toBe('3.3.2')
    expect(tauri.version).toBe('3.3.2')
    expect(cargoToml).toContain('version = "3.3.2"')
    expect(winConf.productName).toBe('EasternModel')
    expect(tauri.identifier).toBe('com.purpledoubled.locally-uncensored')
    expect(appIdentity).toContain('pub const APP_DISPLAY_DIR: &str = "Locally Uncensored";')
  })
})
