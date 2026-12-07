/**
 * HTML 转录导出（2.7.47，对齐 SillyTavern 的「Export chat (HTML)」思路）。
 *
 * 与 JSONL 导出的区别：JSONL 是给 ST 往返用的机器格式，HTML 是给人看的自包含存档——
 * 单文件、深色内联样式、零外链脚本/字体/图片，双击即可离线打开，可直接存档或分享。
 *
 * 纯函数：入参是已经取好的会话投影（角色名 / 正文 / 时间），不 import chat store、不碰 DOM。
 * 正文是「宏已渲染、response 正则已应用」的落库原文——即用户实际看到的那句话。
 */

export type TavernTranscriptTurn = {
  /** 说话者显示名（角色名或用户名） */
  name: string
  role: 'user' | 'assistant' | 'system' | 'narration'
  /** 正文（已渲染宏的最终文本） */
  text: string
  /** 毫秒时间戳；缺省不渲染时间 */
  at?: number
}

export type TavernTranscriptLabels = {
  /** 角色（assistant）气泡的兜底名 */
  char?: string
  /** 用户气泡的兜底名 */
  user?: string
  /** 头部「生成于」前缀 */
  generated?: string
  /** 头部「角色 / 用户」标签 */
  characters?: string
  persons?: string
  /** 头部轮次统计后缀 */
  turns?: string
  /** 空对话占位 */
  empty?: string
}

export type TavernTranscriptInput = {
  /** 文档标题（一般取会话名） */
  title: string
  turns: readonly TavernTranscriptTurn[]
  /** 卡名列表（群聊多个）；写进头部副标题 */
  charNames?: readonly string[]
  userName?: string
  /** 导出时间；缺省取当前时间 */
  generatedAt?: number
  labels?: TavernTranscriptLabels
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** HTML 文本转义：& < > " ' 全覆盖，正文永远不作为标记解析 */
export const escapeHtml = (value: unknown): string => {
  const text =
    typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
  let out = ''
  for (const ch of text) {
    if (ch === '&') {
      out += '&amp;'
    } else if (ch === '<') {
      out += '&lt;'
    } else if (ch === '>') {
      out += '&gt;'
    } else if (ch === '"') {
      out += '&quot;'
    } else if (ch === "'") {
      out += '&#39;'
    } else {
      out += ch
    }
  }
  return out
}

/** `YYYY-MM-DD HH:MM` 本地时间串（不用 locale API，产出稳定可测） */
const formatStamp = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) {
    return ''
  }
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 文件名安全化：保留中日韩文字与字母数字，其余并成下划线 */
export const transcriptFilename = (title: string, at?: number): string => {
  const safe =
    (title ?? '')
      .replace(/[^\w\u4e00-\u9fff-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'tavern'
  return `${safe}-${formatStamp(at ?? Date.now()).replace(/[ :]/g, '')}.html`
}

const STYLE = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px 64px; background: #12141a; color: #e6e8ee;
  font: 15px/1.7 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; }
main { max-width: 860px; margin: 0 auto; }
header { padding: 0 4px 18px; border-bottom: 1px solid #262a35; margin-bottom: 22px; }
h1 { font-size: 22px; margin: 0 0 8px; }
.meta { color: #8b93a7; font-size: 13px; }
.meta span + span::before { content: " · "; }
.turn { display: flex; flex-direction: column; gap: 4px; margin: 0 0 18px; }
.who { display: flex; align-items: baseline; gap: 8px; font-size: 13px; color: #8b93a7; }
.name { font-weight: 600; color: #cdd3e0; }
.time { font-variant-numeric: tabular-nums; }
.bubble { padding: 12px 14px; border-radius: 14px; background: #1b1f2a; border: 1px solid #262b38;
  white-space: normal; overflow-wrap: anywhere; }
.user .bubble { background: #16261f; border-color: #1f3a2c; }
.user .name { color: #7fd6a4; }
.system .bubble, .narration .bubble { background: #211c14; border-color: #3a3120; color: #d8c9a3;
  font-style: italic; }
.empty { color: #8b93a7; padding: 24px 4px; }
footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid #262a35; color: #6b7385; font-size: 12px; }
`

/** 渲染单条气泡 */
const renderTurn = (turn: TavernTranscriptTurn, labels: TavernTranscriptLabels): string => {
  const role =
    turn.role === 'user'
      ? 'user'
      : turn.role === 'system' || turn.role === 'narration'
        ? turn.role
        : 'assistant'
  const fallback = role === 'user' ? (labels.user ?? 'User') : (labels.char ?? 'Character')
  const name = (turn.name ?? '').trim() || fallback
  const stamp = formatStamp(turn.at ?? 0)
  const body = escapeHtml(turn.text ?? '')
    .replace(/\r\n|\r/g, '\n')
    .replace(/\n/g, '<br>')
  return [
    `<section class="turn ${role}">`,
    '<div class="who">',
    `<span class="name">${escapeHtml(name)}</span>`,
    stamp === '' ? '' : `<span class="time">${escapeHtml(stamp)}</span>`,
    '</div>',
    `<div class="bubble">${body}</div>`,
    '</section>',
  ]
    .filter((part) => part !== '')
    .join('')
}

/**
 * 生成自包含 HTML 转录字符串。空 turns 也返回合法文档（带空占位），便于调用方无脑下载。
 */
export const buildTavernHtmlTranscript = (input: TavernTranscriptInput): string => {
  const labels = input.labels ?? {}
  const title = (input.title ?? '').trim() || 'Tavern'
  const turns = Array.isArray(input.turns)
    ? input.turns.filter((turn) => turn && (turn.text ?? '').trim() !== '')
    : []
  const chars = (input.charNames ?? [])
    .map((name) => (name ?? '').trim())
    .filter((name) => name !== '')
  const charLine = chars.length ? chars.join('、') : (labels.char ?? '')
  const userLine = ((input.userName ?? '').trim() || labels.user) ?? 'User'
  const generated = formatStamp(input.generatedAt ?? Date.now())
  const meta = [
    charLine === ''
      ? ''
      : `<span>${escapeHtml(labels.characters ?? '角色')}: ${escapeHtml(charLine)}</span>`,
    `<span>${escapeHtml(labels.persons ?? '用户')}: ${escapeHtml(userLine)}</span>`,
    generated === ''
      ? ''
      : `<span>${escapeHtml(labels.generated ?? '生成于')} ${escapeHtml(generated)}</span>`,
    `<span>${String(turns.length)} ${escapeHtml(labels.turns ?? '条')}</span>`,
  ]
    .filter((part) => part !== '')
    .join('')
  const body = turns.length
    ? turns.map((turn) => renderTurn(turn, labels)).join('')
    : `<p class="empty">${escapeHtml(labels.empty ?? '（无内容）')}</p>`
  return [
    '<!DOCTYPE html>',
    '<html lang="zh">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE.trim()}</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<header>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<div class="meta">${meta}</div>`,
    '</header>',
    body,
    `<footer>${escapeHtml(title)}</footer>`,
    '</main>',
    '</body>',
    '</html>',
  ].join('\n')
}
