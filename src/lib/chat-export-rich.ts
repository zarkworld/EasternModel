/**
 * 精美导出 2.0（Rich Export：纯前端零依赖 Word `.docx` 生成、高清长图 PNG 与排版打印 HTML/PDF，v3.4.0）。
 */
import type { Conversation, Message } from '../types/chat'
import { saveOrShare, type SaveOutcome } from './save-or-share'

export interface RichExportMessage {
  id: string
  role: string
  content: string
  timestamp?: number
  modelId?: string
}

export interface LongImageOptions {
  theme?: 'dark' | 'light'
  subtitle?: string
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeFileStem(title: string): string {
  const clean = (title || 'EasternModel-对话')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return clean || 'EasternModel-对话'
}

function filterSelectedMessages(
  messages: readonly RichExportMessage[],
  selectedIds?: readonly string[],
): RichExportMessage[] {
  const visible = messages.filter(
    (m) => !(m as { hidden?: boolean }).hidden && (m.role === 'user' || m.role === 'assistant'),
  )
  if (!selectedIds || selectedIds.length === 0) return visible
  const set = new Set(selectedIds)
  return visible.filter((m) => set.has(m.id))
}

// ── 纯前端零依赖 Store-ZIP + CRC32 ────────────────────────────────────

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function buildStoreZip(entries: ReadonlyArray<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name)
    const data = entry.data
    const crc = crc32(data)

    const local = new Uint8Array(30 + nameBytes.length + data.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true) // UTF-8
    lv.setUint16(8, 0, true) // Store (no compression)
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    local.set(data, 30 + nameBytes.length)
    locals.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centrals.push(central)

    offset += local.length
  }

  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const totalLen = offset + centralSize + eocd.length
  const out = new Uint8Array(totalLen)
  let pos = 0
  for (const part of locals) {
    out.set(part, pos)
    pos += part.length
  }
  for (const part of centrals) {
    out.set(part, pos)
    pos += part.length
  }
  out.set(eocd, pos)
  return out
}

function paragraphXml(text: string, opts?: { bold?: boolean; color?: string; sizeHalfPt?: number; spacingAfter?: number }): string {
  const safe = escapeXml(text)
  const rPrParts: string[] = []
  if (opts?.bold) rPrParts.push('<w:b/>')
  if (opts?.color) rPrParts.push(`<w:color w:val="${opts.color}"/>`)
  if (opts?.sizeHalfPt) rPrParts.push(`<w:sz w:val="${opts.sizeHalfPt}"/><w:szCs w:val="${opts.sizeHalfPt}"/>`)
  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : ''
  const pPr = opts?.spacingAfter !== undefined ? `<w:pPr><w:spacing w:after="${opts.spacingAfter}"/></w:pPr>` : ''
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${safe}</w:t></w:r></w:p>`
}

/** 生成标准 Word `.docx` 二进制字节（纯前端 OOXML + Store ZIP，零外部依赖）。 */
export function buildDocxBytes(
  title: string,
  messages: readonly RichExportMessage[],
  options?: { selectedIds?: readonly string[]; exportedAt?: string },
): Uint8Array {
  const enc = new TextEncoder()
  const filtered = filterSelectedMessages(messages, options?.selectedIds)
  const cleanTitle = title.trim() || 'EasternModel 对话导出'
  const dateText = options?.exportedAt ?? new Date().toLocaleString()

  const bodyParagraphs: string[] = [
    paragraphXml(cleanTitle, { bold: true, sizeHalfPt: 36, color: '111827', spacingAfter: 120 }),
    paragraphXml(`导出自 EasternModel · ${dateText} · 共 ${filtered.length} 条消息`, {
      sizeHalfPt: 18,
      color: '6B7280',
      spacingAfter: 240,
    }),
  ]

  for (const msg of filtered) {
    const roleLabel = msg.role === 'user' ? '用户提问' : `AI 回答${msg.modelId ? ` (${msg.modelId})` : ''}`
    const roleColor = msg.role === 'user' ? '1D4ED8' : '9E0018'
    bodyParagraphs.push(
      paragraphXml(roleLabel, { bold: true, sizeHalfPt: 22, color: roleColor, spacingAfter: 80 }),
    )
    const lines = (msg.content || '').split(/\r?\n/)
    for (const line of lines) {
      bodyParagraphs.push(paragraphXml(line, { sizeHalfPt: 21, color: '1F2937', spacingAfter: 60 }))
    }
    bodyParagraphs.push(paragraphXml('', { spacingAfter: 160 }))
  }

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>'

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>'

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>'

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">' +
    '<w:name w:val="Normal"/>' +
    '<w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri"/></w:rPr>' +
    '</w:style>' +
    '</w:styles>'

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyParagraphs.join('')}<w:sectPr/></w:body>` +
    '</w:document>'

  return buildStoreZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(relsXml) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRelsXml) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
  ])
}

export async function exportConversationToDocx(
  conversation: Pick<Conversation, 'title' | 'messages'>,
  selectedIds?: readonly string[],
): Promise<SaveOutcome> {
  const bytes = buildDocxBytes(conversation.title, conversation.messages as Message[], { selectedIds })
  return saveOrShare(
    {
      filename: `${sanitizeFileStem(conversation.title)}.docx`,
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes,
    },
    { extension: 'docx', extLabel: 'Word 文档', anchorOnDialogFailure: true },
  )
}

// ── 高清长图 PNG 渲染（HTML5 Canvas + 红银五角星角标）────────────────────

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = []
  const rawLines = (text || '').split(/\r?\n/)
  for (const raw of rawLines) {
    if (!raw) {
      lines.push('')
      continue
    }
    let current = ''
    for (const ch of raw) {
      const candidate = current + ch
      if (ctx.measureText(candidate).width > maxWidth && current) {
        lines.push(current)
        current = ch
      } else {
        current = candidate
      }
    }
    if (current) lines.push(current)
  }
  return lines
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawEasternModelStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  const scale = radius / 56
  const pt = (x: number, y: number): [number, number] => [
    cx + (x - 64) * scale,
    cy + (y - 60) * scale,
  ]
  const c = pt(64, 64)
  const o0 = pt(64.0, 8.0)
  const i0 = pt(76.6, 46.7)
  const o1 = pt(117.3, 46.7)
  const i1 = pt(84.3, 70.6)
  const o2 = pt(96.9, 109.3)
  const i2 = pt(64.0, 85.4)
  const o3 = pt(31.1, 109.3)
  const i3 = pt(43.7, 70.6)
  const o4 = pt(10.7, 46.7)
  const i4 = pt(51.4, 46.7)

  const facets: Array<{ pts: [number, number][]; fill: string }> = [
    { pts: [c, o0, i0], fill: '#e02438' },
    { pts: [c, i0, o1], fill: '#eeeaea' },
    { pts: [c, o1, i1], fill: '#b50e23' },
    { pts: [c, i1, o2], fill: '#eeeaea' },
    { pts: [c, o2, i2], fill: '#e02438' },
    { pts: [c, i2, o3], fill: '#eeeaea' },
    { pts: [c, o3, i3], fill: '#b50e23' },
    { pts: [c, i3, o4], fill: '#eeeaea' },
    { pts: [c, o4, i4], fill: '#e02438' },
    { pts: [c, i4, o0], fill: '#eeeaea' },
  ]
  for (const f of facets) {
    ctx.beginPath()
    ctx.moveTo(f.pts[0][0], f.pts[0][1])
    ctx.lineTo(f.pts[1][0], f.pts[1][1])
    ctx.lineTo(f.pts[2][0], f.pts[2][1])
    ctx.closePath()
    ctx.fillStyle = f.fill
    ctx.fill()
  }
}

/** 将所选对话消息渲染为高清 PNG Blob（860px 逻辑宽 × 2x DPR）。 */
export async function renderMessagesToPngBlob(
  title: string,
  messages: readonly RichExportMessage[],
  options?: LongImageOptions & { selectedIds?: readonly string[] },
): Promise<Blob> {
  const dark = (options?.theme ?? 'dark') === 'dark'
  const filtered = filterSelectedMessages(messages, options?.selectedIds)
  const width = 860
  const padX = 36
  const cardPad = 18
  const textMaxW = width - padX * 2 - cardPad * 2
  const lineH = 24
  const dpr = 2

  const measureCanvas = document.createElement('canvas')
  const mctx = measureCanvas.getContext('2d')
  if (!mctx) throw new Error('无法初始化 Canvas 渲染上下文。')
  mctx.font = '15px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'

  const blocks = filtered.map((m) => {
    const lines = wrapCanvasText(mctx, m.content, textMaxW)
    const cardH = 38 + lines.length * lineH + cardPad
    return { msg: m, lines, cardH }
  })

  const headerH = 92
  const footerH = 64
  const cardsTotalH = blocks.reduce((sum, b) => sum + b.cardH + 14, 0)
  const totalHeight = Math.max(280, headerH + cardsTotalH + footerH)

  const canvas = document.createElement('canvas')
  canvas.width = width * dpr
  canvas.height = totalHeight * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建绘图画布。')
  ctx.scale(dpr, dpr)

  // 背景
  ctx.fillStyle = dark ? '#0b0e14' : '#f3f4f6'
  ctx.fillRect(0, 0, width, totalHeight)

  // 顶部标题
  ctx.fillStyle = dark ? '#f9fafb' : '#111827'
  ctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
  const cleanTitle = (title.trim() || 'EasternModel 对话分享').slice(0, 46)
  ctx.fillText(cleanTitle, padX, 46)

  ctx.fillStyle = dark ? '#9ca3af' : '#6b7280'
  ctx.font = '12px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
  ctx.fillText(
    options?.subtitle ?? `共 ${filtered.length} 条精选对话 · 本地隐私运行`,
    padX,
    70,
  )

  // 消息卡片
  let y = headerH
  for (const b of blocks) {
    const isUser = b.msg.role === 'user'
    ctx.fillStyle = isUser
      ? dark
        ? '#162033'
        : '#eff6ff'
      : dark
        ? '#141821'
        : '#ffffff'
    drawRoundedRect(ctx, padX, y, width - padX * 2, b.cardH, 14)
    ctx.fill()

    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.fillStyle = isUser ? (dark ? '#93c5fd' : '#1d4ed8') : dark ? '#fca5a5' : '#b91c1c'
    ctx.font = 'bold 13px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
    ctx.fillText(isUser ? '提问' : 'EasternModel', padX + cardPad, y + 24)

    ctx.fillStyle = dark ? '#e5e7eb' : '#1f2937'
    ctx.font = '15px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
    let ty = y + 48
    for (const line of b.lines) {
      ctx.fillText(line, padX + cardPad, ty)
      ty += lineH
    }
    y += b.cardH + 14
  }

  // 底部品牌角标
  const footerY = totalHeight - 30
  drawEasternModelStar(ctx, padX + 12, footerY, 12)
  ctx.fillStyle = dark ? '#9ca3af' : '#6b7280'
  ctx.font = 'bold 12px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
  ctx.fillText('EasternModel · 本地大模型桌面工作台', padX + 32, footerY + 4)

  const dateStr = new Date().toLocaleString()
  const dateW = ctx.measureText(dateStr).width
  ctx.font = '11px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
  ctx.fillText(dateStr, width - padX - dateW, footerY + 4)

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('PNG 长图生成失败。'))
      else resolve(blob)
    }, 'image/png')
  })
}

export async function exportMessagesToPng(
  title: string,
  messages: readonly RichExportMessage[],
  options?: LongImageOptions & { selectedIds?: readonly string[] },
): Promise<SaveOutcome> {
  const blob = await renderMessagesToPngBlob(title, messages, options)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  return saveOrShare(
    {
      filename: `${sanitizeFileStem(title)}.png`,
      mime: 'image/png',
      bytes,
    },
    { extension: 'png', extLabel: 'PNG 长图', anchorOnDialogFailure: true },
  )
}

export async function copyMessagesAsImage(
  title: string,
  messages: readonly RichExportMessage[],
  options?: LongImageOptions & { selectedIds?: readonly string[] },
): Promise<void> {
  const blob = await renderMessagesToPngBlob(title, messages, options)
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('当前环境不支持直接写入剪贴板图片，请改用保存 PNG 长图。')
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

// ── 排版打印 PDF / HTML ──────────────────────────────────────────────

export function buildPrintableHtml(
  title: string,
  messages: readonly RichExportMessage[],
  selectedIds?: readonly string[],
): string {
  const filtered = filterSelectedMessages(messages, selectedIds)
  const cleanTitle = escapeHtml(title.trim() || 'EasternModel 对话导出')
  const blocks = filtered
    .map((m) => {
      const isUser = m.role === 'user'
      const role = isUser ? '提问' : 'EasternModel 回答'
      const body = escapeHtml(m.content || '').replace(/\n/g, '<br/>')
      return `<section class="msg ${isUser ? 'user' : 'assistant'}"><header>${role}</header><div class="body">${body}</div></section>`
    })
    .join('\n')

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8">',
    `<title>${cleanTitle}</title>`,
    '<style>',
    'body{font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;max-width:820px;margin:32px auto;padding:0 24px;color:#111827;line-height:1.65;}',
    'h1{font-size:22px;margin:0 0 6px;}',
    '.meta{font-size:12px;color:#6b7280;margin-bottom:24px;padding-bottom:12px;border-bottom:1px solid #e5e7eb;}',
    '.msg{margin-bottom:16px;padding:14px 16px;border-radius:10px;border:1px solid #e5e7eb;break-inside:avoid;}',
    '.msg.user{background:#eff6ff;border-color:#bfdbfe;}',
    '.msg.assistant{background:#fafafa;}',
    '.msg header{font-size:12px;font-weight:700;margin-bottom:6px;color:#374151;}',
    '.msg.user header{color:#1d4ed8;}',
    '.msg.assistant header{color:#b91c1c;}',
    '.body{font-size:14px;word-break:break-word;}',
    '@media print{body{margin:0;padding:12mm;}}',
    '</style>',
    '</head>',
    '<body>',
    `<h1>${cleanTitle}</h1>`,
    `<div class="meta">导出自 EasternModel · ${escapeHtml(new Date().toLocaleString())} · 共 ${filtered.length} 条消息</div>`,
    blocks,
    '</body>',
    '</html>',
  ].join('\n')
}

export function printConversationAsPdf(
  title: string,
  messages: readonly RichExportMessage[],
  selectedIds?: readonly string[],
): boolean {
  const html = buildPrintableHtml(title, messages, selectedIds)
  const win = window.open('', '_blank', 'width=900,height=720')
  if (!win) return false
  win.document.open()
  win.document.write(html)
  win.document.close()
  win.focus()
  window.setTimeout(() => {
    win.print()
  }, 250)
  return true
}
