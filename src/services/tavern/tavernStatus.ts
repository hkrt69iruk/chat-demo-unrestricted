/**
 * 状态条抽取（2.7.47，移植 SillyTavern status_block 扩展的实用子集）。
 *
 * 助手回复里的 `<status>…</status>` 是给「卡」用的结构化状态（好感度、场景、时间……），
 * 不该作为正文留在对话历史里。本模块是纯字符串逻辑：无 DOM、无存储、无 chat 依赖，
 * 供 chat/store 在回复落地时剥离、写入 TavernCard.status，下一轮经 MacroContext.status 回灌。
 *
 * 规则：
 * - 标签名大小写不敏感，属性段（`<status class="x">`）容忍并忽略；
 * - 多个状态块按出现顺序用换行拼接（信息不丢，最后一块不会被静默覆盖）；
 * - 被 max_tokens 截断的开口标签（有 `<status>` 没有 `</status>`）：把剩余内容当状态吃掉，
 *   避免正文里留下半截标签；
 * - 剥离后收敛多余空行（3+ 连续换行并成 2、裁掉首尾空白）；
 * - 结果长度夹到 {@link STATUS_MAX_CHARS}，防止卡库被一条超长状态撑爆。
 */

/** 状态条写入卡字段时的长度上限（字符） */
export const STATUS_MAX_CHARS = 4000

/** 完整状态块：`<status ...>内容</status>`，大小写不敏感、跨行 */
const STATUS_BLOCK_RE = /<status\b[^>]*>([\s\S]*?)<\/status\s*>/gi

/** 只有开口标签的残块（回复被截断）：吃到文本结尾 */
const OPEN_STATUS_RE = /<status\b[^>]*>([\s\S]*)$/i

/** 剥离后收敛：连续 3+ 换行并成两行，首尾去空白 */
const tidy = (text: string): string => text.replace(/\n{3,}/g, '\n\n').trim()

export type StatusExtraction = {
  /** 去掉全部状态块后的正文（可直接写回消息） */
  text: string
  /** 抽取出的状态文本；无状态块时为 null */
  status: string | null
  /** 文本是否确实发生变化（用于避免无谓写回） */
  changed: boolean
}

/** 文本里是否存在状态块（含被截断的开口标签）；用无 g 标记的正则，避免 lastIndex 串状态 */
export const hasStatusBlock = (text: string): boolean => {
  if (!text) {
    return false
  }
  return /<status\b/i.test(text)
}

/**
 * 抽取并剥离状态块。无状态块时返回原文与 `status: null`，`changed: false`。
 */
export const extractStatus = (text: string): StatusExtraction => {
  const source = typeof text === 'string' ? text : ''
  if (source === '') {
    return { text: source, status: null, changed: false }
  }
  const parts: string[] = []
  const stripped = source.replace(STATUS_BLOCK_RE, (_whole, body: string) => {
    const value = (body ?? '').trim()
    if (value !== '') {
      parts.push(value)
    }
    return ''
  })
  // 截断容错：残留的开口标签把后半段当状态吃掉
  const open = OPEN_STATUS_RE.exec(stripped)
  let rest = stripped
  if (open) {
    const value = (open[1] ?? '').trim()
    if (value !== '') {
      parts.push(value)
    }
    rest = stripped.slice(0, open.index)
  }
  if (!parts.length && stripped === source) {
    return { text: source, status: null, changed: false }
  }
  const status = parts.join('\n').slice(0, STATUS_MAX_CHARS)
  const next = tidy(rest)
  return {
    text: next,
    status: status === '' ? null : status,
    changed: next !== source || status !== '',
  }
}

/** 只剥不落：渲染兜底（历史脏数据 / 未走抽取链路的旧回复） */
export const stripStatus = (text: string): string => extractStatus(text).text

/**
 * 把状态渲染成可注入 system 的片段；空状态返回空串。
 * `label` 为卡名（群聊时按卡分块），留空时不带标题行。
 */
export const formatStatusBlock = (status: string, label?: string): string => {
  const value = (status ?? '').trim()
  if (value === '') {
    return ''
  }
  const name = (label ?? '').trim()
  return name === '' ? `## 当前状态\n${value}` : `## ${name} · 当前状态\n${value}`
}
