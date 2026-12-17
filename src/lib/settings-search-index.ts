import type { SettingsTab } from './settings-reset'

/** 搜索条目的可见条件标识，避免 lib 层反向依赖 components 层 */
export type SettingRequirement =
  | 'gpuPicker'
  | 'builtinExpert'
  | 'comfyui'
  | 'mlx'
  | 'agentMode'
  | 'agentWorkflows'
  | 'mediaTimeouts'
  | 'chatTimeout'
  | 'watchers'

export interface SettingSearchEntry {
  /** 唯一标识 */
  id: string
  /** 显示名称（设置项名或区块名） */
  label: string
  /** 所属标签页 ID */
  tab: SettingsTab
  /** 所属标签页中文名 */
  tabLabel: string
  /** 所属折叠区块的精确标题，需与 SettingsPage.tsx 中的 <Section title="..."> 保持一致 */
  sectionTitle: string
  /** 简短用途说明 */
  description: string
  /** 跳转展开后用于在区块内二次定位并高亮的子行关键词 */
  highlightText?: string
  /** 补充匹配词（英文原名、参数名、常见缩写等） */
  keywords: string[]
  /** 仅在特定平台/模式下出现的开关标识 */
  requires?: SettingRequirement
}

export interface SearchVisibilityFlags {
  gpuPicker: boolean
  builtinExpert: boolean
  comfyui: boolean
  agentMode: boolean
  agentWorkflows: boolean
  mediaTimeouts: boolean
  chatTimeout: boolean
  watchers: boolean
}

export interface SettingSearchMatch {
  entry: SettingSearchEntry
  /** 匹配得分（越大越靠前） */
  score: number
  /** 若受平台或运行模式限制导致当前未展示，则返回原因文案 */
  unavailableHint: string | null
}

const REQUIREMENT_HINTS: Record<SettingRequirement, string> = {
  gpuPicker: '当前硬件平台使用固定硬件读取模式',
  builtinExpert: '需在「服务商」中启用内置 LU 引擎后可见',
  comfyui: '仅在桌面端支持 ComfyUI 的平台可见',
  mlx: '仅在 Apple Silicon macOS 上可用',
  agentMode: '需开启智能体模式特性',
  agentWorkflows: '需开启智能体工作流特性',
  mediaTimeouts: '仅在本地模式且非 MLX 平台下显示',
  chatTimeout: '需切换至「本地」模式后可见',
  watchers: '仅在桌面端且开启智能体模式时可见',
}

/** 全量设置页静态检索索引表（涵盖 4 个标签页与全部核心配置条目） */
export const SETTINGS_SEARCH_ENTRIES: readonly SettingSearchEntry[] = [
  // ── 通用 (general) ────────────────────────────────────────────
  {
    id: 'general-account',
    label: 'LU 云端账户',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: 'LU 云端账户',
    description: '登录或管理云端账户与本地模式下的云功能提示',
    highlightText: '在本地模式显示云端功能',
    keywords: ['account', 'cloud', 'login', '登录', '云端账户', '在本地模式显示云端功能', 'teasers'],
  },
  {
    id: 'general-content-policy',
    label: '内容政策',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '内容政策',
    description: '管理内容审查与安全过滤偏好设置',
    keywords: ['content', 'policy', 'filter', 'safety', '内容限制', '安全过滤'],
  },
  {
    id: 'general-cloud-api-keys',
    label: '云端 API 密钥',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '云端 API 密钥',
    description: '获取用于第三方工具访问云端推理接口的 API Key',
    keywords: ['api key', 'lu-labs', 'aider', 'librechat', '云端密钥'],
  },
  {
    id: 'general-theme',
    label: '主题外观（浅色 / 深色模式）',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '外观',
    description: '切换浅色模式（Light）与深色模式（Dark）',
    highlightText: '主题',
    keywords: ['theme', 'light', 'dark', 'mode', '浅色', '深色', '暗黑', '日间', '夜间', '外观'],
  },
  {
    id: 'general-avatar',
    label: '用户头像与聊天表情转换',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '外观',
    description: '自定义个人头像及输入时把 :) 自动替换成 🙂',
    highlightText: '输入时把 :) 变成',
    keywords: ['avatar', 'emoji', 'emoticon', '头像', '表情', '外观'],
  },
  {
    id: 'general-enter-key',
    label: '回车键发送模式',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '外观',
    description: '配置按 Enter 键是直接发送消息还是换行',
    highlightText: '回车键',
    keywords: ['enter', 'send', 'newline', 'shift+enter', '快捷键', '换行', '发送'],
  },
  {
    id: 'general-temperature-sampling',
    label: '温度 / Top P / Top K 采样参数',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '生成',
    description: '全局默认采样温度与候选词裁剪参数',
    highlightText: '温度',
    keywords: ['temperature', 'top p', 'top k', 'sampling', '温度', '随机性', '创意度', '采样'],
  },
  {
    id: 'general-max-tokens',
    label: '最大令牌数（Max Tokens）',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '生成',
    description: '控制单次生成的最大回复长度上限',
    highlightText: '最大令牌数',
    keywords: ['max tokens', 'length', '回复长度', '最大生成', '令牌数'],
  },
  {
    id: 'general-thinking-budget',
    label: '思考预算（Thinking Budget）',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '生成',
    description: '限制深度思考模式最多消耗的推理 token 数（0 = 自动）',
    highlightText: '思考预算',
    keywords: ['thinking', 'reasoning', 'budget', '思考预算', '推理长度', '深度思考'],
  },
  {
    id: 'general-ollama-ctx',
    label: '上下文窗口（Ollama num_ctx）',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '生成',
    description: '调整 Ollama 模型默认 2048 上下文截断问题',
    highlightText: '上下文窗口（Ollama）',
    keywords: ['num_ctx', 'ollama', 'context', '上下文窗口', '截断'],
  },
  {
    id: 'general-auto-compact',
    label: '自动压缩与压缩阈值',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '生成',
    description: '当长对话接近窗口上限时自动生成早期摘要，避免溢出错乱',
    highlightText: '自动压缩',
    keywords: ['compact', 'auto-compact', 'threshold', '压缩阈值', '自动摘要', '/compact'],
  },
  {
    id: 'general-attachment-limit',
    label: '附件大小限制 / 聊天回溯',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '生成',
    description: '控制单条消息附加文本文件的 token 上限及跨对话检索开关',
    highlightText: '附件大小限制',
    keywords: ['attachment', 'recall', 'token limit', '附件限制', '历史召回', '记忆检索'],
  },
  {
    id: 'general-gpu',
    label: '硬件（GPU 选择与显卡角色）',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '硬件（GPU 选择）',
    description: '检测显卡设备并选择用于推理与生图的 GPU 卡',
    keywords: ['gpu', 'cuda', 'vulkan', 'rocm', '显卡', '硬件', 'nvidia', 'amd'],
    requires: 'gpuPicker',
  },
  {
    id: 'general-hw-apple',
    label: '硬件（Apple Silicon）',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '硬件',
    description: '查看 Apple Silicon 统一内存与 Metal 设备信息',
    keywords: ['hardware', 'apple', 'metal', '硬件'],
    requires: 'mlx',
  },
  {
    id: 'general-import',
    label: '从其他聊天机器人导入',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '从其他聊天机器人导入',
    description: '从 ChatGPT、Claude、Gemini 导出包中导入历史记录',
    keywords: ['import', 'chatgpt', 'claude', 'gemini', '导入', '迁移记录'],
  },
  {
    id: 'general-backup',
    label: '聊天备份',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '聊天备份',
    description: '打包导出本地对话记录与设置快照或从备份恢复',
    keywords: ['backup', 'export', 'restore', '备份', '导出', '恢复'],
  },
  {
    id: 'general-webdav',
    label: 'WebDAV 端到端加密云同步',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '聊天备份',
    description: '使用本地 AES-256-GCM 加密后同步对话与 MCP 配置至坚果云、Nextcloud、NAS 或 Alist',
    highlightText: 'WebDAV 端到端加密云同步',
    keywords: ['webdav', 'sync', 'jianguoyun', 'nextcloud', 'nas', 'alist', 'aes', '云同步', '加密同步', '坚果云', '多设备'],
  },
  {
    id: 'general-quick-assist',
    label: '快捷浮窗、划词助手与框选截屏识图',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '快捷浮窗与划词助手',
    description: '配置全局快捷键唤起置顶提问浮窗、系统划词翻译、框选截屏识图（OCR/公式/报错解释）及应用黑名单',
    highlightText: '启用全局快捷提问浮窗',
    keywords: ['quick ask', 'selection', 'screenshot', 'ocr', 'vision', 'shortcut', 'hotkey', 'popup', 'floating', '快捷浮窗', '全局快捷键', '划词助手', '划词翻译', '截屏识图', '框选截屏', '黑名单'],
  },
  {
    id: 'general-chat-timeout',
    label: '聊天回复超时',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '聊天回复超时',
    description: '调整等待本地模型输出首个 token 的最长秒数',
    keywords: ['timeout', 'first token', 'reply', '超时', '首字超时'],
    requires: 'chatTimeout',
  },
  {
    id: 'general-media-timeout',
    label: '图像 / 视频生成超时',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '图像 / 视频生成超时',
    description: '设置生图和生视频任务的等待分钟数上限',
    keywords: ['image timeout', 'video timeout', 'comfyui', '超时', '图像超时', '视频超时'],
    requires: 'mediaTimeouts',
  },
  {
    id: 'general-background-media',
    label: '渲染时继续聊天',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '来自聊天的图片和视频',
    description: '后台异步执行图片和视频渲染，无需阻塞当前对话',
    highlightText: '渲染时继续聊天',
    keywords: ['background', 'render', 'media', '异步生图', '后台生成', '来自聊天的图片和视频'],
    requires: 'chatTimeout',
  },
  {
    id: 'general-privacy',
    label: '隐私与本地数据路径',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '隐私',
    description: '查看本地离线存储目录位置及网络请求声明',
    keywords: ['privacy', 'appdata', 'local data', '隐私', '数据目录', '本地存储'],
  },
  {
    id: 'general-onboarding',
    label: '新手引导与使用手册',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '新手引导',
    description: '重新运行首次配置向导（硬件扫描与工具教学）或打开手册',
    keywords: ['onboarding', 'handbook', 'wizard', '引导', '新手向导', '说明书'],
  },
  {
    id: 'general-updates',
    label: '更新与当前版本',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '更新',
    description: '检查软件新版本、更新说明与后台自动下载开关',
    keywords: ['update', 'version', 'changelog', 'whats new', '检查更新', '版本号', '自动更新'],
  },
  {
    id: 'general-troubleshoot',
    label: '排查问题与日志文件',
    tab: 'general',
    tabLabel: '通用',
    sectionTitle: '排查问题',
    description: '打开运行日志文件夹或导出诊断信息以定位异常',
    keywords: ['troubleshoot', 'log', 'debug', '日志', '报错', '诊断', '排查'],
  },

  // ── AI 后端 (backends) ────────────────────────────────────────
  {
    id: 'backends-providers',
    label: '服务商与云端 API 预设',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: '服务商',
    description: '配置本地 LU 引擎、Ollama、LM Studio、Magnitude 以及国内外云端 API（通义千问/智谱 GLM/Kimi/硅基流动/火山方舟/百度千帆/DeepSeek 等）',
    keywords: ['provider', 'openai', 'ollama', 'lm studio', 'magnitude', 'deepseek', 'openrouter', 'anthropic', 'groq', 'qwen', 'dashscope', 'zhipu', 'glm', 'kimi', 'moonshot', 'siliconflow', 'volcengine', 'ark', 'qianfan', '通义千问', '智谱', '硅基流动', '火山方舟', '百度千帆', '服务商', '后端', '模型接口'],
  },
  {
    id: 'backends-magnitude',
    label: 'Magnitude 本地推理引擎',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: '服务商',
    description: '探测本机 Magnitude 引擎、一键启动服务并配置 127.0.0.1:10100 本地推理后端',
    highlightText: 'Magnitude',
    keywords: ['magnitude', '10100', 'inference', 'serve', 'rust engine', '推理引擎', '本地后端'],
  },
  {
    id: 'backends-idle-unload',
    label: '未使用的模型（空闲自动卸载）',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: '未使用的模型',
    description: '设定模型在空闲多少分钟后自动从显存释放',
    keywords: ['unload', 'idle', 'vram', 'release', '空闲卸载', '释放显存'],
  },
  {
    id: 'backends-storage',
    label: '存储目录与本地模型导入',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: '存储',
    description: '迁移数据目录、修改 HF 下载路径、下载限速及扫描本地 GGUF 模型',
    keywords: ['storage', 'folder', 'path', 'gguf', 'download limit', 'runtime', '存储', '下载限速', '模型目录', '导入本地模型'],
  },
  {
    id: 'backends-civitai-key',
    label: 'CivitAI API 密钥',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'CivitAI API 密钥',
    description: '配置用于检索和下载 CivitAI 受限模型与 LoRA 的 API Key',
    keywords: ['civitai', 'lora', 'key', '密钥'],
  },
  {
    id: 'backends-hf-token',
    label: 'HF-Mirror 国内下载加速镜像与 Hugging Face 令牌',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'Hugging Face 令牌',
    description: '开启 hf-mirror.com 国内加速镜像并配置 HF Read Token（用于受限模型下载）',
    highlightText: 'HF-Mirror',
    keywords: ['hf-mirror', 'mirror', 'huggingface', 'hf', 'token', 'gated', '401', '国内镜像', '加速下载', '令牌', '受限模型'],
  },
  {
    id: 'backends-engine-ctx',
    label: 'LU 引擎：上下文长度（--ctx-size）',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'LU 引擎（专家）',
    description: '配置内置 llama-server 的默认上下文 token 长度（如 8192 / 32768）',
    highlightText: '上下文长度（令牌）',
    keywords: ['ctx', 'context', 'ctx-size', 'llama-server', '上下文长度', 'lu 引擎'],
    requires: 'builtinExpert',
  },
  {
    id: 'backends-engine-flash-attn',
    label: 'LU 引擎：Flash 注意力与 KV 缓存量化',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'LU 引擎（专家）',
    description: '开启 Flash Attention (-fa) 及 K/V 缓存 q8_0 量化，显著降低显存并提速',
    highlightText: 'Flash 注意力',
    keywords: ['flash attention', 'kv cache', 'q8_0', 'q4_0', 'cachetypek', 'cachetypev', '显存优化', '量化缓存'],
    requires: 'builtinExpert',
  },
  {
    id: 'backends-engine-speculative',
    label: 'LU 引擎：投机解码加速（--spec-type）',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'LU 引擎（专家）',
    description: '切换内置引擎投机解码模式（关闭 / 自动 / MTP / n-gram），提升本地模型生成速度',
    highlightText: '投机解码加速',
    keywords: ['speculative', 'ngram', 'ngram-mod', 'mtp', 'draft-mtp', 'tokens/s', '投机解码', '推理加速', '生成速度'],
    requires: 'builtinExpert',
  },
  {
    id: 'backends-engine-kv-cache-persist',
    label: 'LU 引擎：长对话缓存持久化（KV cache）',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'LU 引擎（专家）',
    description: '按对话保存 KV cache 到磁盘，重开长对话不用重新处理全部历史；含开关、缓存上限、目录与清空',
    highlightText: '长对话缓存持久化',
    keywords: ['kv cache', 'kv-cache', 'slot-save-path', 'cache persist', '长对话', '缓存持久化', '缓存上限', '清空缓存'],
    requires: 'builtinExpert',
  },
  {
    id: 'backends-engine-layers',
    label: 'LU 引擎：GPU 层数、CPU 线程、mlock/mmap',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'LU 引擎（专家）',
    description: '调整显卡卸载层数 (-ngl)、CPU 线程数及内存映射选项',
    highlightText: 'CPU 线程',
    keywords: ['gpu layers', 'ngl', 'threads', 'mlock', 'no-mmap', 'mmap', 'gpu 层数', '内存锁定'],
    requires: 'builtinExpert',
  },
  {
    id: 'backends-comfyui',
    label: 'ComfyUI（图像与视频生成环境）',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'ComfyUI（图像与视频）',
    description: '安装、启动、配置独立 ComfyUI 路径或 GPU 计算模式',
    keywords: ['comfyui', 'image', 'video', 'sd', 'flux', 'wan', '生图', '视频生成'],
    requires: 'comfyui',
  },
  {
    id: 'backends-comfy-nodes',
    label: 'ComfyUI 节点包',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: 'ComfyUI 节点包',
    description: '管理图像和视频工作流所需的自定义 ComfyUI 节点插件',
    keywords: ['custom nodes', 'comfyui', '节点包', '扩展插件'],
    requires: 'comfyui',
  },
  {
    id: 'backends-mlx',
    label: '本地媒体（Apple MLX）',
    tab: 'backends',
    tabLabel: 'AI 后端',
    sectionTitle: '本地媒体（Apple MLX）',
    description: 'macOS Apple Silicon 原生 MLX 生图和媒体推理设置',
    keywords: ['mlx', 'apple', 'mac', 'mflux', '本地媒体'],
    requires: 'mlx',
  },

  // ── 智能体 (agent) ────────────────────────────────────────────
  {
    id: 'agent-personas',
    label: '人设与提示词（Personas）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '人设',
    description: '启用或管理 AI 角色人设、20+ 中文实用模板库与 AI 一句话生成助手',
    keywords: ['persona', 'system prompt', '人设', '提示词', '角色扮演', '中文模板', '模板库', '一句话生成助手'],
  },
  {
    id: 'agent-memory',
    label: '长期记忆（Memory）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '记忆',
    description: '管理跨对话自动记住的事实偏好、导入导出或清空记忆',
    keywords: ['memory', 'auto extract', '记忆', '长期记忆', '自动提取'],
  },
  {
    id: 'agent-permissions',
    label: '工具权限分级（网页 / 文件 / 终端 / 桌面控制）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理权限',
    description: '分别配置网页访问、文件读写、生图视频、MCP、Shell 终端、电脑控制的确认策略',
    keywords: ['permission', 'terminal', 'shell', 'filesystem', 'desktop', 'computer use', 'bypass', '审批', '自动允许', '阻止', '代理权限'],
    requires: 'agentMode',
  },
  {
    id: 'agent-compact-auto',
    label: '本地模型的精简工具列表',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理权限',
    description: '控制是否向 ≤35B 本地模型隐藏全量工具（关闭即可让 Qwen4 等直接看见全部工具而无需 tool_search）',
    highlightText: '本地模型的精简工具列表',
    keywords: ['compact', 'agentcompactauto', 'tool_search', 'tools', 'local model', 'qwen4', '35b', '精简工具列表', '精简工具', '工具列表', '工具缺失'],
    requires: 'agentMode',
  },
  {
    id: 'agent-loop-guard',
    label: '循环防护（Loop Guard）与时间共享',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理权限',
    description: '阻止代理死循环重复调用、设置是否向模型发送当前时间或允许访问工作区外文件夹',
    highlightText: '循环防护',
    keywords: ['loop guard', 'clock', 'outside folder', '循环防护', '时间', '文件夹之外', '费用上限'],
    requires: 'agentMode',
  },
  {
    id: 'agent-sandbox-approval',
    label: '操作系统沙盒与命令审批检查',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理权限',
    description: '管理内核级 OS Sandbox 与终端敏感命令额外确认护栏',
    keywords: ['sandbox', 'approval', 'os sandbox', '沙盒', '命令审批', '安全保护'],
    requires: 'agentMode',
  },
  {
    id: 'agent-approval-timeout',
    label: '审批超时（自动拒绝）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理权限',
    description: '工具等待批准超过设定秒数后自动拒绝，0 表示不超时一直等',
    highlightText: '审批超时',
    keywords: ['approval timeout', 'approvaltimeoutseconds', '审批超时', '批准超时', '自动拒绝'],
    requires: 'agentMode',
  },
  {
    id: 'agent-changelog',
    label: '代理的改动记录与撤销',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理的改动',
    description: '审查智能体曾经修改过的软件内配置并一键撤销',
    keywords: ['changelog', 'undo', '改动历史', '撤销'],
    requires: 'agentMode',
  },
  {
    id: 'agent-watchers',
    label: '监视器与定时触发提醒',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '监视器',
    description: '配置后台定时监视任务完成时的系统通知提醒',
    keywords: ['watcher', 'schedule', 'cron', '监视器', '定时任务'],
    requires: 'watchers',
  },
  {
    id: 'agent-subagent-limits',
    label: '子代理（工具调用与步数上限）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '子代理',
    description: '设置每个委派子代理的最大工具调用次数和运行步数',
    highlightText: 'Sub-agent tool calls',
    keywords: ['sub-agent', 'subagent', 'iterations', 'tool calls', '子代理', '步数限制'],
    requires: 'agentMode',
  },
  {
    id: 'agent-skills',
    label: '技能（Skills）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '技能',
    description: '查看和管理已安装的智能体 Skill 指令扩展包',
    keywords: ['skills', 'skill.md', '技能', '扩展指令'],
    requires: 'agentMode',
  },
  {
    id: 'agent-command-rules',
    label: '允许的命令（Shell 规则）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '允许的命令',
    description: '维护终端工具始终放行或拒绝的命令模式规则',
    keywords: ['command rules', 'whitelist', 'allow', 'shell', '允许的命令', '白名单'],
    requires: 'agentMode',
  },
  {
    id: 'agent-workflows',
    label: '代理工作流（Workflows）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '代理工作流',
    description: '创建和管理多步骤自动化智能体编排流程',
    keywords: ['workflow', 'flow', '工作流', '自动化流程'],
    requires: 'agentWorkflows',
  },
  {
    id: 'agent-mcp',
    label: 'MCP 服务器（外部工具接入）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: 'MCP 服务器',
    description: '添加、启停和管理本地 stdio 或远程 HTTP MCP 工具服务',
    keywords: ['mcp', 'stdio', 'server', 'model context protocol', '外部工具'],
    requires: 'agentMode',
  },
  {
    id: 'agent-mcp-market',
    label: 'MCP 精选市场与 JSON 批量导入',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: 'MCP 服务器',
    description: '一键安装内置热门 MCP 工具模板，或粘贴 Claude Desktop / Cursor 的 mcpServers JSON 批量导入',
    highlightText: '精选 MCP 市场',
    keywords: ['mcp market', 'mcpservers', 'json import', 'catalog', 'filesystem', 'playwright', 'github', '精选市场', 'mcp 市场', 'json 导入'],
    requires: 'agentMode',
  },
  {
    id: 'agent-knowledge-base',
    label: '跨对话知识库 2.0（BM25 / 向量混合检索与 Reranker 精排）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '知识库',
    description: '创建持久知识库、绑定本地目录增量同步、导入网页 URL 正文入库，配置双语 BM25/向量 RRF 混合检索与 SiliconFlow/Cohere/Jina/TEI Reranker 精排',
    keywords: ['knowledge base', 'kb', 'rag', 'bm25', 'rrf', 'rerank', 'reranker', 'siliconflow', 'cohere', 'jina', 'tei', 'url', '知识库', '混合检索', '精排', '本地目录同步', '网页入库', '网页抓取', '笔记同步'],
  },
  {
    id: 'agent-codex',
    label: '编程智能体（Codex / Architect / RepoMap）',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '编程智能体',
    description: '设置代码架构师模式、仓库代码索引上限、自动应用代码与命令确认',
    keywords: ['codex', 'coding agent', 'architect', 'repomap', 'auto apply', '编程智能体', '代码模式'],
    requires: 'agentMode',
  },
  {
    id: 'agent-web-search',
    label: '搜索服务商与网页严格校验',
    tab: 'agent',
    tabLabel: '智能体',
    sectionTitle: '搜索服务商',
    description: '选择优先搜索引擎（Auto/博查 Bocha/Bing 国内直连/DuckDuckGo/Brave/Tavily/Exa）、填写密钥与未知网址拦截开关',
    highlightText: '遇到未知网址时先询问',
    keywords: ['search provider', 'bocha', 'bing', 'bing_cn', '博查', '国内搜索', 'brave', 'tavily', 'exa', 'searxng', 'duckduckgo', 'user-agent', 'web strict', '搜索引擎', '联网搜索'],
    requires: 'agentMode',
  },

  // ── 语音与远程 (voice-remote) ─────────────────────────────────
  {
    id: 'voice-speech',
    label: '语音输入与朗读（麦克风 / TTS / Whisper）',
    tab: 'voice-remote',
    tabLabel: '语音与远程',
    sectionTitle: '语音',
    description: '选择输入麦克风、配置本地 Whisper/Parakeet 识别和朗读声音',
    keywords: ['voice', 'speech', 'tts', 'stt', 'whisper', 'parakeet', 'microphone', '麦克风', '语音听写', '朗读'],
  },
  {
    id: 'remote-access',
    label: '远程访问（手机扫码远程连接）',
    tab: 'voice-remote',
    tabLabel: '语音与远程',
    sectionTitle: '远程访问',
    description: '配置手机端连接码、局域网/公网隧道访问及新设备审批权限',
    keywords: ['remote', 'mobile', 'phone', 'qr', 'tunnel', 'cloudflared', '远程访问', '手机配对', '二维码'],
  },
  {
    id: 'local-api',
    label: '本地 API（OpenAI / Anthropic 兼容服务）',
    tab: 'voice-remote',
    tabLabel: '语音与远程',
    sectionTitle: '本地 API',
    description: '为本机或局域网第三方工具（含 Claude Code / Cline / Roo Code）开启 OpenAI 与 Anthropic /v1/messages 兼容端点',
    keywords: ['local api', 'openai compat', 'anthropic', 'claude code', 'cline', 'roo code', '/v1/messages', 'port', 'lan', '本地 api', '局域网共享', '端口'],
  },
  {
    id: 'local-api-anthropic',
    label: 'Claude Code / Codex / OpenCode 与 /v1/responses 本地接入',
    tab: 'voice-remote',
    tabLabel: '语音与远程',
    sectionTitle: '本地 API',
    description: '兼容 OpenAI /v1/responses 与 Anthropic /v1/messages，并支持一键检测与拉起 Claude Code、Codex CLI、OpenCode',
    highlightText: 'Claude Code',
    keywords: ['claude code', 'codex', 'opencode', 'anthropic', 'responses', 'v1/responses', 'v1/messages', 'count_tokens', 'anthropic_base_url', 'cline', 'roo code', 'cli', '一键拉起', '编程接入'],
  },
  {
    id: 'im-remote-bridge',
    label: 'IM 远程桥接（Telegram / 飞书 / Discord 零公网接入）',
    tab: 'voice-remote',
    tabLabel: '语音与远程',
    sectionTitle: 'IM 远程桥接',
    description: '免公网 IP 通过出站长轮询将本地大模型桥接到 Telegram、飞书或 Discord，支持用户白名单与远程 /model 切换',
    keywords: ['im', 'bridge', 'telegram', 'feishu', 'lark', 'discord', 'bot', 'webhook', '机器人', '飞书', '远程桥接', '零公网'],
  },
]

function computeUnavailableHint(
  req: SettingRequirement | undefined,
  flags: SearchVisibilityFlags | undefined,
): string | null {
  if (!req || !flags) return null
  if (req === 'mlx') {
    return flags.comfyui ? REQUIREMENT_HINTS.mlx : null
  }
  return flags[req] ? null : REQUIREMENT_HINTS[req]
}

function scoreEntry(entry: SettingSearchEntry, terms: string[], rawQuery: string): number {
  const labelLow = entry.label.toLowerCase()
  const sectionLow = entry.sectionTitle.toLowerCase()
  const descLow = entry.description.toLowerCase()
  const tabLow = entry.tabLabel.toLowerCase()
  const kwLow = entry.keywords.map((k) => k.toLowerCase())
  const fullCorpus = `${labelLow} ${sectionLow} ${tabLow} ${descLow} ${kwLow.join(' ')}`

  // 多词搜索要求全部命中
  if (!terms.every((t) => fullCorpus.includes(t))) {
    return 0
  }

  let score = 0
  if (labelLow === rawQuery) score += 200
  else if (labelLow.startsWith(rawQuery)) score += 130
  else if (labelLow.includes(rawQuery)) score += 95

  if (sectionLow === rawQuery) score += 85
  else if (sectionLow.includes(rawQuery)) score += 60

  if (kwLow.some((k) => k === rawQuery)) score += 110
  else if (kwLow.some((k) => k.includes(rawQuery))) score += 55

  for (const term of terms) {
    if (labelLow.includes(term)) score += 35
    else if (sectionLow.includes(term)) score += 25
    else if (kwLow.some((k) => k.includes(term))) score += 20
    else if (descLow.includes(term)) score += 10
    else score += 5
  }

  return score
}

/**
 * 检索匹配的设置条目，按相关度从高到低排序（当前可用的结果优先于受限结果）。
 */
export function searchSettings(
  query: string,
  options?: {
    maxResults?: number
    flags?: SearchVisibilityFlags
  },
): SettingSearchMatch[] {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return []

  const terms = trimmed.split(/\s+/).filter(Boolean)
  const maxResults = options?.maxResults ?? 10
  const matches: SettingSearchMatch[] = []

  for (const entry of SETTINGS_SEARCH_ENTRIES) {
    const score = scoreEntry(entry, terms, trimmed)
    if (score <= 0) continue

    const unavailableHint = computeUnavailableHint(entry.requires, options?.flags)
    matches.push({
      entry,
      score: unavailableHint ? score * 0.25 : score,
      unavailableHint,
    })
  }

  matches.sort((a, b) => b.score - a.score)
  return matches.slice(0, maxResults)
}
