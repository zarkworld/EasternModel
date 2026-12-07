// "How it works": one short silent film per area, with ONE line of text under
// it that follows the scene on screen. The films are rendered from the real
// interface (e2e/howto/*.spec.ts); `steps` is the `steps.json` each recording
// writes, so a line and its `from` second always belong to the film they were
// recorded with. Cloud mode only: every line states what the cloud tabs do.

import { NEURONS_ENABLED } from './features'

export interface HowtoStep {
  /** Second of the film from which this line is shown. */
  from: number
  text: string
}

export interface HowtoFilm {
  /** File name of the film without extension. */
  id: string
  /** Short name of the film where one topic has several. */
  label?: string
  steps: HowtoStep[]
}

export interface HowtoTopic {
  title: string
  films: HowtoFilm[]
  /** The handbook page on locallyuncensored.com that explains the same thing
   *  in full, as a path ("/guide/agent/"). Opened in the browser on click. */
  guide?: string
}

/** Where the films are loaded from, on click only. The app ships the lines,
 *  not the films: fifteen of them weigh more than half the installer. */
export const HOWTO_VIDEO_BASE = 'https://lu-labs.ai/howto/'

/** The site the handbook pages live on. */
export const HOWTO_GUIDE_BASE = 'https://locallyuncensored.com'

export function howtoGuideUrl(topic: HowtoTopic): string | null {
  return topic.guide ? `${HOWTO_GUIDE_BASE}${topic.guide}` : null
}

/** A page of the handbook by its path ("/guide/beginners/"). */
export function handbookUrl(path: string): string {
  return `${HOWTO_GUIDE_BASE}${path}`
}

/** W70 (3.1.4, Discord 25.11.2026): where a beginner starts. The handbook has
 *  ten short chapters from installing to chat, agent and create; people asked
 *  for a beginners' guide without knowing it is there. */
export const HANDBOOK_START = '/guide/beginners/'
/** The chapter on photos for a character, for the tour of W50. */
export const HANDBOOK_CHARACTER_PHOTOS = '/guide/character-studio/#photos'

export function howtoVideoUrl(film: HowtoFilm): string {
  return `${HOWTO_VIDEO_BASE}${film.id}.mp4`
}

/** The line for a moment of the film: the last step that has started. */
export function howtoLineAt(steps: HowtoStep[], seconds: number): string {
  let line = steps[0]?.text ?? ''
  for (const step of steps) if (seconds >= step.from) line = step.text
  return line
}

const one = (title: string, id: string, steps: HowtoStep[], guide = '/guide/create/'): HowtoTopic => ({ title, films: [{ id, steps }], guide })

export const HOWTO: Record<string, HowtoTopic> = {
  image: one('How Image works', 'image', [
    { from: 0.4, text: '高级设置里有「改进我的提示词」：你的聊天模型会在生成前重写提示词。' },
    { from: 3.81, text: '种子 −1 表示随机。设定一个数字即可重复生成同一张图。' },
    { from: 7.8, text: '点击图片：大图视图会显示你写的内容以及实际发送给模型的内容。' },
    { from: 11.78, text: 'Hover the picture: the wand is "用蒙版编辑", the film strip is "让这张图动起来".' },
  ]),
  edit: one('How Edit works', 'edit', [
    { from: 0.4, text: '将鼠标悬停在图片上：魔棒是「用蒙版编辑」，胶片条是「让这张图动起来」。' },
    { from: 4.8, text: '绘制蒙版：只有涂抹的区域会被修改。' },
    { from: 9.55, text: '应用蒙版，然后说明这里应该变成什么。' },
  ]),
  removebg: one('How Cutout works', 'cutout', [
    { from: 0.3, text: '有些模型不需要蒙版。选一个，仅凭提示词即可完成编辑。' },
    { from: 3.2, text: '抠图不需要提示词。结果是一张透明背景的 PNG。' },
    { from: 6.48, text: '「添加更多图片」会把一张抠图变成一个列表。' },
  ]),
  upscale: one('How Enhance works', 'enhance', [
    { from: 0.3, text: '一次「生成」会把它们逐个跑完。' },
    { from: 4.26, text: '增强不需要提示词。选择目标尺寸：2K、4K 或 8K。' },
    { from: 6.84, text: '这个标签页接受图片。视频请从你的图库中打开片段。' },
  ]),
  eraser: one('How Erase works', 'erase', [
    { from: 0.3, text: '它的大图视图有「增强」按钮，可放大视频。' },
    { from: 3.1, text: '擦除没有提示词输入框。「生成」会等待蒙版。' },
    { from: 7.98, text: '涂抹掉要去除的部分。' },
  ]),
  video: one('How Video works', 'video', [
    { from: 0.3, text: '应用蒙版。出现「蒙版就绪」后，「生成」就会将其去除。' },
    { from: 5.18, text: '用现在时写提示词：什么在动、怎么动，还有镜头和光线。' },
    { from: 9.54, text: '时长选项由模型决定。换一个模型，时长选项也会不同。' },
    { from: 13.35, text: '「反向提示词」只在支持反向提示词的模型上出现。' },
  ]),
  animate: one('How Animate works', 'animate', [
    { from: 0.4, text: '从文件开始，或从图库中的图片开始。' },
    { from: 3.58, text: '图片决定片段中出现的人和物。' },
    { from: 5.88, text: '提示词只描述运动。' },
  ]),
  character: {
    title:'角色如何工作',
    guide: '/guide/character-studio/',
    films: [
      {
        id: 'character', label:'训练与使用',
        steps: [
          { from: 0.4, text: '「训练新角色」需要同一个角色的 4 到 30 张照片。' },
          { from: 3.68, text: '触发词就是你称呼该角色的名字。' },
          { from: 6.91, text: '「使用角色」：选中它，然后把触发词写进提示词。' },
          { from: 13.03, text: '训练好的角色可以下载为文件。' },
        ],
      },
      {
        id: 'character-cloud-local', label:'在本地使用',
        steps: [
          { from: 0.3, text: "在云端角色架上，「本地使用」会把 Z-Image 角色保存到这台电脑的 LoRA 文件夹。" },
          { from: 3.48, text: '其他模型系列的角色会留在 LU Cloud，LU 会说明原因。' },
          { from: 6.46, text: '一旦文件已存在，LU 会停止并提示，而不会覆盖它。' },
          { from: 9.74, text: '在本地模式下，「使用角色」货架会列出它。' },
          { from: 13.5, text: '它的删除按钮会先询问，文件会被移入回收站。' },
        ],
      },
      {
        id: 'character-frames', label: '视频帧',
        steps: [
          { from: 0.3, text: '视频的大图视图中有「用视频帧训练角色」。' },
          { from: 3.66, text: 'LU 会沿片段均匀取 8 帧。滑块可选 4 到 20。' },
          { from: 6.56, text: '取消勾选没有显示人物的帧。' },
          { from: 10.02, text: '然后用其余帧在角色工作室训练，或保存为一个角色。' },
        ],
      },
    ],
  },
  lipsync: one('How Lipsync works', 'lipsync', [
    { from: 0.4, text: '模型决定你添加什么：一张人像，或一段要重新对齐口型的视频。' },
    { from: 4.66, text: '声音可以是一个音频文件，也可以由 AI 生成。' },
    { from: 7.77, text: '生成声音：选一个现成的，或描述你想要的。' },
    { from: 14.04, text: '这里没有时长设置：片段与声音等长。' },
  ]),
  music: one('How Music works', 'music', [
    { from: 0, text: '提示词决定风格。用逗号分隔标签。' },
    { from: 3.76, text: '打开「歌词」可填写你自己的歌词。' },
    { from: 5.04, text: '用 [主歌]、[副歌] 和 [桥段] 标注各部分。' },
    { from: 10.5, text: '没有「歌词」按钮？那就是该模型自己写歌词。' },
  ]),
  extend: one('How Extend works', 'extend', [
    { from: 0.4, text: '「续写」会从你自己的云端图库延续一段视频。' },
    { from: 3.48, text: '这里没有上传：从你的云端视频里挑一个。' },
    { from: 6.74, text: '提示词说明片段如何继续。' },
  ]),
  motion: one('How Motion works', 'motion', [
    { from: 0.6, text: '「动态」需要两个文件。先是角色图片。' },
    { from: 3.38, text: '然后是驱动视频：角色要模仿的动作。' },
    { from: 6.16, text: '这个标签页没有提示词。两个文件就足以点「生成」。' },
  ]),
  code: {
    title: '代码功能如何工作',
    guide: '/guide/code/',
    films: [
      {
        id: 'code-modes', label: '模式',
        steps: [
          { from: 0, text: '「询问」模式会确认命令，并让你在改动落地前查看编辑。' },
          { from: 6.45, text: '编辑内容会停在「待处理」下：可逐个文件或一次性应用或拒绝。' },
          { from: 10.13, text: '「计划」模式是只读的：它写出计划，然后等待批准。' },
          { from: 13.99, text: '「批准并运行」会指明计划将以哪种模式运行。' },
        ],
      },
      {
        id: 'code-slash', label: '斜杠命令',
        steps: [
          { from: 0, text: '在行首输入 / 可打开智能体命令。' },
          { from: 3.57, text: '/loop 会反复执行并再次检查；30 秒是每轮之间的间隔。' },
          { from: 11.81, text: '/goal 设定一个后续每一轮都能看到的目标；/goal clear 会清除它。' },
          { from: 14.44, text: '/plan 会在做任何改动前先规划步骤。' },
        ],
      },
    ],
  },
  'character-local': {
    title:'角色如何工作',
    guide: '/guide/character-studio/',
    films: [
      {
        id: 'character-local', label:'训练与使用',
        steps: [
          { from: 0.3, text: '触发词是你在提示词中称呼该角色的名字。' },
          { from: 2.98, text: '选择训练时长：快速、标准或彻底。' },
          { from: 6.54, text: 'Under "使用角色", pick it: the image model switches to the Z Image model it was trained for.' },
          { from: 9.7, text: '手动选另一个模型时会出现红线提示。「切换模型」会切回 Z Image。' },
          { from: 14.14, text: '高级设置、专家、「LoRA 栈」：这里是角色的强度。' },
        ],
      },
      {
        id: 'character-edit-refs', label: '在编辑中',
        steps: [
          { from: 0.3, text: '在用 Qwen-Image 2.1 编辑时，参考图栏有一行「已训练角色」。' },
          { from: 2.1, text: '单击可添加最多三张该角色的训练照片，每张不超过 1024 像素。' },
          { from: 5.28, text: '提示词中把它们称为图片 2 到图片 4。' },
          { from: 9.27, text: '3.0.7 之前训练的角色没有保存照片，因此该行不会显示它。' },
        ],
      },
      {
        id: 'character-chat', label: '在聊天中',
        steps: [
          { from: 0, text: '在本地聊天中关闭「代理」，要求一张图并说出你训练的角色名。' },
          { from: 4.21, text: '图片工具按名字取用角色。你需要先批准这次调用。' },
          { from: 7.39, text: "LU 会运行该角色的模型和 LoRA，并让触发词引导提示词。" },
        ],
      },
    ],
  },
  beginners: one('How the first start works', 'beginners', [
    { from: 1.38, text: 'LU Engine 已被选中。它运行在你的机器上，无需安装。' },
    { from: 4.46, text: '聊天不需要图片和视频。现在可以跳过，之后在设置里安装。' },
    { from: 6.64, text: '「推荐」标记的是你的显卡能承受的最强入门模型。' },
    { from: 8.9, text: '安装会等到文件下载完成，然后用它启动引擎。' },
    { from: 10.6, text: '然后输入第一条消息。你的聊天记录都留在你的机器上。' },
  ], '/guide/beginners/'),
  storage: {
    title: '存储如何工作',
    guide: '/guide/storage/',
    films: [
      {
        id: 'storage', label:'模型',
        steps: [
          { from: 0, text: "LU Engine 文件夹是聊天模型的下载位置。留空表示使用 LU 自带的文件夹。" },
          { from: 2.2, text: "「浏览…」可选择另一个盘上的文件夹。「重置」会回到 LU 自带的文件夹。" },
          { from: 5.06, text: '「扫描本地模型」会找到你已在 Ollama 或 LM Studio 中拥有的模型。' },
          { from: 6.74, text: '「导入」会把文件链接进库，无需下载或复制。两者必须在同一个盘上。' },
          { from: 9.9, text: '对于 ComfyUI，先在安装 ComfyUI 之前在另一个盘上填写路径。' },
        ],
      },
      {
        id: 'python-folder', label: '语音与 Python',
        steps: [
          { from: 0, text: '语音与 Python 文件夹存放语音引擎、朗读音色以及 LU 自带的 Python。' },
          { from: 2.3, text: '「浏览…」选择一个文件夹。选择本身不会移动任何文件，已安装的内容继续可用。' },
          { from: 5.68, text: '「移到这个文件夹」会复制文件、校验副本，并在新位置启动一次。' },
          { from: 8.46, text: '只有到这时旧文件才会移入回收站。没有任何文件被永久删除。' },
          { from: 10.74, text: '「重置」会让新的安装重新回到应用数据文件夹。已迁移的仍然可用。' },
        ],
      },
    ],
  },
  // P11 (David, 30.10.2026): a GGUF the user already has becomes an LU
  // Engine model, which is what the Neuron tweaker needs. The same three
  // lines stand in the tweaker's empty state, next to the button they name.
  // No film is online yet; until it is, the card shows these lines as a list.
  'gguf-file': one('How to add a GGUF file', 'gguf-file', [
    { from: 0, text: '点击「GGUF 文件」，从你的盘上选一个 .gguf 聊天模型。' },
    { from: 3, text: 'LU 会把它链接到 LU Engine 文件夹，不做复制。文件和文件夹必须在同一个盘上。' },
    { from: 6, text: NEURONS_ENABLED
      ? 'It shows up in Neurons and under Models, Installed, where Use starts a chat with it.'
      : 'It shows up under Models, Installed, where Use starts a chat with it.' },
  ], '/guide/storage/'),
  remote: one('How remote access works', 'remote', [
    { from: 0, text: '远程访问从侧栏的「远程」标签页开始。' },
    { from: 1.58, text: '分发分为两种：局域网用于你自己的网络，互联网用于任何地方。' },
    { from: 3.86, text: '你选择工作文件夹后，会出现一个 LIVE 面板，显示二维码和六位密码。' },
    { from: 7.04, text: '二维码只包含地址；密码需要在手机上输入。' },
    { from: 10.02, text: '在设置 → 语音与远程中，四个权限开关默认为关，并作用于每一台已配对设备。' },
  ], '/guide/remote-access-setup/'),
  // 3.1.2: neu aufgenommen (der Agent fragt im Chat). Eigener Dateiname, damit
  // 3.1.0 und 3.1.1 mit ihren Zeitmarken weiter den alten sandbox.mp4 zeigen.
  sandbox: one('How the sandbox works', 'sandbox-312', [
    { from: 0, text: '打开「代理」，发送你的第一条消息。' },
    { from: 4.09, text: '它会询问在哪里工作。「沙盒」是 ~/agent-workspace 下的一个独立文件夹，不是容器。' },
    { from: 8.37, text: '每条 shell 命令都要等待「批准」或「拒绝」。请读清楚：它在这台电脑上运行。' },
    { from: 11.35, text: '「代理」旁边的徽标显示它的工作位置；点击可选择真实文件夹。' },
    { from: 13.75, text: '「工具」可为本次聊天单独开关某个类别，例如 Shell。' },
  ], '/guide/agent-sandbox/'),
  'mac-hires': {
    title: '图片在 Mac 上如何工作',
    guide: '/guide/create/',
    films: [
      {
        id: 'mac-hires', label: '高清重绘',
        steps: [
          { from: 0.3, text: '在 Mac 上，Qwen-Image 2.1 提供原生高清重绘，它也是能编辑的图片模型。' },
          { from: 4.08, text: '打开它：完成的图片会以更大的尺寸再编辑一次。' },
          { from: 7.06, text: '「放大」设定更大的尺寸，第二遍从高清重绘的降噪值开始。' },
          { from: 9.36, text: '「生成」先做出图片，再进行高清重绘。只保留最终图片。' },
        ],
      },
      {
        id: 'mac-enhancer', label: '提示词增强器',
        steps: [
          { from: 0.3, text: 'Qwen-Image 2.1 有两个 Qwen 增强器：一个用于新图，一个用于会同时查看图片的编辑。' },
          { from: 3.98, text: '安装其中一个后，「改进我的提示词」可以把提示词交给 Qwen 增强器。' },
          { from: 8.6, text: '它在这台 Mac 上改写，之后才开始生成。「提示词与设置」会显示两段文字。' },
        ],
      },
    ],
  },
  'mac-mask': one('How Edit works on a Mac', 'mac-mask', [
    { from: 0.3, text: '在 Mac 上，Qwen-Image 2.1 可以在蒙版下编辑，也可以不用蒙版编辑整张图。' },
    { from: 2.9, text: '涂抹区域并应用蒙版：只有那部分会被重画。' },
    { from: 8, text: '在「专家」中，「编辑强度」1.00 表示完全按提示词编辑；调低会保留更多原图。' },
    { from: 12.46, text: '「蒙版边缘羽化」会柔化蒙版边缘，最高 64 像素。' },
  ], '/guide/create/'),
  'mac-cutout': one('How Cutout works on a Mac', 'mac-cutout', [
    { from: 0.3, text: '在 Mac 上，抠图无需下载：macOS Vision 会找出主体。' },
    { from: 4.2, text: '不需要提示词：「生成」直接在 Mac 上完成抠图。' },
    { from: 7.88, text: 'PNG 背景透明，下面的说明会写出 macOS Vision。' },
  ], '/guide/create/'),
  'mac-upscale': one('How Enhance works on a Mac', 'mac-upscale', [
    { from: 0.3, text: '在 Mac 上，图片增强运行 SeedVR2 3B：在「模型 → 图片」下获取。' },
    { from: 3.98, text: '之后「创作」中的「增强」标签页会在 Mac 上运行。' },
    { from: 7.32, text: '没有提示词，只有一个设置：2 倍或 4 倍，最长边不超过 4096 像素。' },
    { from: 9.3, text: '「生成」会把它放大四倍，下面的说明会写出 SeedVR2 3B。' },
  ], '/guide/create/'),
  'mac-character': {
    title: '角色在 Mac 上如何工作',
    guide: '/guide/character-studio/',
    films: [
      {
        id: 'mac-train', label: '训练新角色',
        steps: [
          { from: 0.3, text: '在装有 Z-Image Turbo 的 Mac 上，「训练新角色」会在这台 Mac 上用 4 到 100 张照片训练角色。' },
          { from: 3.18, text: "在每张照片下写明变化之处，比如服装或地点。它会写进该照片的说明。" },
          { from: 6.1, text: '触发词是你在提示词中称呼该角色的名字。' },
          { from: 8.5, text: '选择时长。在 Mac 上训练较慢，首次运行会下载一个训练适配器。' },
          { from: 11.53, text: "角色会进入 Mac 的 LoRA 文件夹，「使用角色」在那里能找到它。" },
        ],
      },
      {
        id: 'mac-character', label: '使用角色',
        steps: [
          { from: 0.3, text: "「使用角色」会列出 Mac 的 LoRA 文件夹中的角色。选中后会切到它训练所用的 Z Image 模型。" },
          { from: 4.26, text: '在视频中，片段从这张在 Mac 上生成的角色图片开始。' },
          { from: 8.97, text: '「生成」先做出角色图片：第 1 步，共 2 步。' },
        ],
      },
    ],
  },
  'mac-video': one('How Video works on a Mac', 'mac-video', [
    { from: 0.3, text: "在 Mac 上，LTX 和 Wan 需要尺寸。那行文字说明引擎网格上实际运行的内容。" },
    { from: 4.56, text: "「LoRA 栈」会列出 Mac 的 LoRA 文件夹。启用的 LoRA 会参与生成。" },
    { from: 8.42, text: '使用从图片开始的模型时，「续写视频」也能在 Mac 上运行。' },
    { from: 11.08, text: '你片段的最后一帧就是下一段的起点。' },
  ], '/guide/create/'),
  'mac-music': one('How Music works on a Mac', 'mac-music', [
    { from: 0.3, text: '在 Mac 上，音乐运行 ACE-Step 1.5：在「模型 → 音乐」下获取。' },
    { from: 2.78, text: '之后「创作」中的「音乐」是本地标签页。提示词决定风格，「歌词」填写你的词。' },
    { from: 8, text: '时长从 10 秒到 4 分钟，种子在高级设置里。' },
    { from: 12.2, text: '「生成」在这台 Mac 上做出曲目，并放入图库。' },
  ], '/guide/create/'),
  'dictation': one('How dictation works', 'dictation', [
    { from: 0, text: '聊天框里的麦克风会在你说话时把内容写进输入框。' },
    { from: 3.88, text: '「发送」或回车会先结束录音，再发送输入框里的内容。' },
    { from: 5.76, text: '答案还在生成时，麦克风已空闲，可以录下一条。' },
    { from: 9.42, text: '听写在你电脑上用 faster-whisper 运行，在设置 → 语音与远程中配置。' },
  ], '/guide/chat/'),
  'mac-lipsync': one('How Talking Character works on a Mac', 'mac-lipsync', [
    { from: 0.3, text: '在 Mac 上，对口型（会说话的角色）运行 LTX-2.3 Distilled 4-bit。该标签页会额外占用 11.3 GB。' },
    { from: 2.58, text: '添加一张人像和一段录音。录音内容可选，有助于对口型。' },
    { from: 6.5, text: '没有设置：片段跟随你的声音，最长 10 秒。需要 24 GB 或更大的 Mac。' },
    { from: 8.5, text: '「生成」在这台 Mac 上做出片段，每秒片段需要几分钟，然后放入图库。' },
  ], '/guide/create/'),
  'mac-motion': one('How Motion Control works on a Mac', 'mac-motion', [
    { from: 0.3, text: '在 Mac 上，「动态」运行 LTX-2.3。该标签页会获取它的动态控制 LoRA，约 650 MB。' },
    { from: 3.18, text: '一张起始图片和一段动作视频。LU 把视频转成边缘，视频再沿边缘生成。' },
    { from: 6.04, text: '这里没有提示词。「时长」是唯一设置，49 帧为 2 秒。' },
    { from: 7.94, text: '「生成」在这台 Mac 上做出视频并放入图库。' },
  ], '/guide/create/'),
  workflows: {
    title: '你自己的工作流如何工作',
    guide: '/guide/create/',
    films: [
      {
        id: 'comfy-workflow', label: '导入与使用',
        steps: [
          { from: 0.3, text: '工作流按钮会打开「工作流」。它接受在 ComfyUI 中用「保存」或「导出」存的文件。' },
          { from: 3.18, text: '「选择文件夹」会导入其中的每个 .json，每个占一行。这需要 ComfyUI 正在运行。' },
          { from: 6.16, text: '给工作流打上它所用模型的标签。相同的标签把两者配对。' },
          { from: 8.04, text: '在高级设置的「工作流」下选择它，而不是「自动」。' },
          { from: 11.18, text: '「工作流参数」会列出每个节点及其取值。改动其中一个，这里是 shift。' },
          { from: 13.92, text: '改动会作用于该工作流的每一次运行。「重置」会恢复文件中的值。' },
        ],
      },
      {
        id: 'motion-own-workflow', label: '在动态控制中',
        steps: [
          { from: 0.3, text: '在「动态控制」中，「使用我自己的 ComfyUI 工作流」会打开「工作流」。' },
          { from: 2.28, text: '按 ComfyUI 保存的样子导入你的 Wan 2.2 Animate 工作流。' },
          { from: 5.06, text: '给它打上 Wan Animate 模型的标签。' },
          { from: 6.84, text: '在高级设置中，为动态控制模型在「工作流」下选择它。' },
          { from: 9.98, text: 'LU 会填入模型、种子、图片和视频，其余按保存的设置运行。你在这里改动的值也会生效。' },
        ],
      },
    ],
  },
  chats: {
    title: '聊天如何工作',
    guide: '/guide/chat/',
    films: [
      {
        id: 'chat-branch', label: '分支',
        steps: [
          { from: 0, text: '「重新生成」会把较早的回答保留为一个版本。' },
          { from: 2.28, text: '回答上的箭头可在各版本间切换。' },
          { from: 4.36, text: '「从这里分支」会用截至该消息的历史开启新聊天。' },
          { from: 7.24, text: '聊天列表中的「复制聊天」会做完整副本，包括保留的版本。' },
        ],
      },
      {
        id: 'persona-sampling', label:'人设',
        steps: [
          { from: 0, text: '你创建的人设有自己的采样值，位于 设置 > 代理 > 人设。' },
          { from: 2.18, text: '只填人设需要的项。留空的项跟随对话设置。' },
          { from: 7.6, text: '在聊天中，「采样」弹窗会列出每位发言人及其生效的数值。' },
          { from: 11.76, text: "在此弹窗中改动的值属于该对话自身，优先于人设。" },
        ],
      },
    ],
  },
  'persona-sampling': one('How persona sampling works', 'persona-sampling', [
    { from: 0, text: '你创建的人设有自己的采样值，位于 设置 > 代理 > 人设。' },
    { from: 2.18, text: '只填人设需要的项。留空的项跟随对话设置。' },
    { from: 7.6, text: '在聊天中，「采样」弹窗会列出每位发言人及其生效的数值。' },
    { from: 11.76, text: "在此弹窗中改动的值属于该对话自身，优先于人设。" },
  ], '/guide/chat/'),
  // 3.1.2: neu aufgenommen, eigener Dateiname wie bei sandbox-312.
  agent: one('How Agent works', 'agent-312', [
    { from: 0, text: '在聊天开始时打开「代理」。' },
    { from: 1.68, text: '「工具」可为本次聊天单独开关工具类别。' },
    { from: 4.94, text: '发出第一条消息后，它会询问在哪里工作。' },
    { from: 9.35, text: '「沙盒」是一个独立文件夹。命令仍在这台电脑上运行。' },
    { from: 12.43, text: '命令运行前你要批准或拒绝它；箭头会显示它的参数。' },
  ], '/guide/agent/'),
  '3d': {
    title: '3D 如何工作',
    guide: '/guide/create/',
    films: [
      {
        id: '3d', label: '生成模型',
        steps: [
          { from: 0.3, text: '3D 会根据描述、图片或短视频为单个物体生成模型。' },
          { from: 5.09, text: '「细节」决定模型的精细程度：草稿、标准或精细。' },
          { from: 7.39, text: '切到「本地」后它在这台电脑上运行，可先用「抠图」清除背景。' },
        ],
      },
      {
        id: '3d-view', label: '结果',
        steps: [
          { from: 0.3, text: '模型会在 3D 视图中打开。拖动旋转，滚动缩放。' },
          { from: 3.78, text: '「彩色」「黏土」「线框」分别显示它的表面、原始形状和网格。' },
          { from: 9.15, text: '可下载为 GLB、OBJ、STL 或 USDZ，也可以直接交给 Blender。' },
          { from: 13.71, text: '每个模型也会进入你的图库，以静态预览图显示。' },
        ],
      },
    ],
  },
}

/** Topics whose films are rendered but not yet on lu-labs.ai/howto/. They
 *  are kept apart from HOWTO, so nothing in the app offers a film the server
 *  does not have. Once the films are uploaded, the entry moves into HOWTO
 *  as it is (and the test's NO_FILM_YET loses it). */
export const HOWTO_NOT_UPLOADED: Record<string, HowtoTopic> = {
}

/** The Create tabs whose local lane has a film of its own. Every other film
 *  shows the cloud tabs and stands on the stage in Cloud mode only. 3D's
 *  first film shows the local lane too; it answers only once HOWTO has it. */
const LOCAL_STAGE_TOPICS: Record<string, string> = {
  character: 'character-local',
  image: 'workflows',
  motion: 'workflows',
  '3d': '3d',
}

/** The same on a Mac, whose local lanes run on MLX and are filmed apart. */
const MAC_STAGE_TOPICS: Record<string, string> = {
  image: 'mac-hires',
  edit: 'mac-mask',
  removebg: 'mac-cutout',
  upscale: 'mac-upscale',
  character: 'mac-character',
  music: 'mac-music',
  video: 'mac-video',
  extend: 'mac-video',
  lipsync: 'mac-lipsync',
  motion: 'mac-motion',
  '3d': '3d',
}

/** The film a Create stage offers for this tab and backend, or null. */
export function stageHowtoTopic(intent: string, backend: string, mac = false): string | null {
  const topic = backend === 'cloud' ? intent : (mac ? MAC_STAGE_TOPICS : LOCAL_STAGE_TOPICS)[intent]
  return topic && HOWTO[topic] ? topic : null
}
