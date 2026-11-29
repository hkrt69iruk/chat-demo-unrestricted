/**
 * 压缩摘要的取样与提示词：纯字符串处理，不依赖 DOM 与 store，便于单元测试。
 *
 * 这里刻意把「对话记录」和「指令」分开：指令放在记录之后，并在记录外套一层
 * `<transcript>` 标签。长时间的角色扮演对话里，如果最后落在记录上，模型很容易
 * 顺着最后一句话继续写下去（issue 反馈的「摘要变成了续写」），所以记录必须有
 * 明确的结束边界，指令必须紧跟在结束边界之后。
 */

export type SummaryLocale = 'zh-CN' | 'en-US'

/** 摘要请求里对话记录的字符上限：一次压缩可能覆盖几百轮，只取样首尾 */
export const SUMMARY_TRANSCRIPT_LIMIT = 48_000
/** 单条消息最多的字符数，避免一条超长回复吃掉全部预算 */
export const SUMMARY_MESSAGE_LIMIT = 4_000
/** 首段占比，其余留给最近的对话：压缩点之前的状态更接近「当前」 */
const HEAD_SHARE = 0.4

export type SummaryEntry = { role: 'user' | 'assistant'; text: string }

const labels = (locale: SummaryLocale) =>
  locale === 'zh-CN'
    ? { user: '用户', assistant: '助手', omitted: '……（省略中间的对话）……' }
    : { user: 'User', assistant: 'Assistant', omitted: '... (middle rounds omitted) ...' }

/**
 * 把消息拼成带角色的纯文本：单条过长时截断；总量超限时保留开头一段与
 * 最近一段（压缩点之前的状态），中间用省略标记相连。
 */
export const buildSummaryTranscript = (
  entries: SummaryEntry[],
  locale: SummaryLocale
): { text: string; truncated: boolean } => {
  const name = labels(locale)
  const lines: string[] = []
  for (const entry of entries) {
    const text = entry.text.trim()
    if (text === '') {
      continue
    }
    const clipped =
      text.length > SUMMARY_MESSAGE_LIMIT ? `${text.slice(0, SUMMARY_MESSAGE_LIMIT)}…` : text
    lines.push(`${entry.role === 'user' ? name.user : name.assistant}: ${clipped}`)
  }
  const joined = lines.join('\n\n')
  if (joined.length <= SUMMARY_TRANSCRIPT_LIMIT) {
    return { text: joined, truncated: false }
  }

  const headBudget = Math.floor(SUMMARY_TRANSCRIPT_LIMIT * HEAD_SHARE)
  const tailBudget = SUMMARY_TRANSCRIPT_LIMIT - headBudget
  const head: string[] = []
  let headLength = 0
  for (const line of lines) {
    if (headLength + line.length + 2 > headBudget) {
      break
    }
    head.push(line)
    headLength += line.length + 2
  }
  const tail: string[] = []
  let tailLength = 0
  for (let index = lines.length - 1; index >= head.length; index -= 1) {
    const line = lines[index]
    if (tailLength + line.length + 2 > tailBudget) {
      break
    }
    tail.unshift(line)
    tailLength += line.length + 2
  }
  // 单条消息就超过上限时首尾都放不下，退回硬截断，至少不丢整份记录
  if (head.length === 0 && tail.length === 0) {
    return { text: joined.slice(0, SUMMARY_TRANSCRIPT_LIMIT), truncated: true }
  }
  return { text: [...head, name.omitted, ...tail].join('\n\n'), truncated: true }
}

const SYSTEM_EN =
  'You are a conversation compressor. You receive a transcript and return a factual summary of it. ' +
  'You are not a participant in that conversation: never continue the dialogue, never write in a ' +
  "character's voice, never invent new events or replies. Output only the summary body, with no preamble."

const SYSTEM_ZH =
  '你是对话压缩器。你收到一段对话记录，只输出它的客观摘要。你不是对话的参与者：不要续写对话，' +
  '不要用角色语气说话，不要编造新事件或新回复，也不要输出任何前言或客套话。'

const INSTRUCTION_EN =
  'Write a summary of the conversation inside <transcript> using exactly this structure:\n' +
  '1) Goals and constraints\n' +
  '2) Confirmed facts, decisions and conclusions\n' +
  '3) Current state of any code, files, settings or plot/setting details at the end of the transcript\n' +
  '4) Open items and next steps\n' +
  '5) Important errors and workarounds\n' +
  'Use third-person bullets. Keep names, identifiers and numbers. Do not invent, do not comment, ' +
  'do not continue the conversation. Output only the summary body.'

const INSTRUCTION_ZH =
  '为 <transcript> 里的对话写一份摘要，严格按以下结构：\n' +
  '1) 目标与约束\n' +
  '2) 已确认的事实、决定与结论\n' +
  '3) 记录结束时代码 / 文件 / 设置或设定与情节的当前状态\n' +
  '4) 未完成事项与下一步\n' +
  '5) 重要错误与规避方式\n' +
  '用第三人称分条列出，保留人名、标识符与数字；不要编造，不要评论，不要续写对话。只输出摘要正文。'

const STRICT_EN =
  '\n\nYour previous answer continued the dialogue instead of summarising it. This time output only ' +
  'the summary: no "User:" / "Assistant:" dialogue lines, no narration, no reply to the characters.'

const STRICT_ZH =
  '\n\n上一次的回答续写了对话内容。这次只输出摘要：不要出现「用户：」「助手：」这类对话行，' +
  '不要写任何叙事或对白，也不要以角色的身份回应。'

/** 组装摘要请求：记录在前、指令在后，上一份摘要单独标注 */
export const buildSummaryRequest = (
  transcript: string,
  locale: SummaryLocale,
  options: { strict?: boolean; previous?: string } = {}
): { system: string; user: string } => {
  const zh = locale === 'zh-CN'
  const previous = options.previous?.trim()
  const prefix = previous
    ? zh
      ? `<previous_summary>\n${previous}\n</previous_summary>\n\n`
      : `<previous_summary>\n${previous}\n</previous_summary>\n\n`
    : ''
  const instruction = zh ? INSTRUCTION_ZH : INSTRUCTION_EN
  const strict = options.strict ? (zh ? STRICT_ZH : STRICT_EN) : ''
  return {
    system: zh ? SYSTEM_ZH : SYSTEM_EN,
    user: `${prefix}<transcript>\n${transcript}\n</transcript>\n\n${instruction}${strict}`,
  }
}

/** 行首的「角色：」标记；只检查行首一小段的标签，避免命中正文里的普通提及 */
const DIALOGUE_LABEL = /^(?:user|assistant|human|ai|character|用户|助手|角色)\s*[:：]/i

/**
 * 判断一段文本是不是对话续写：行首出现两个以上「角色：」标签。
 * 摘要里偶尔引用一次不算；连续多行标签基本只可能是把对话写回来了。
 */
export const looksLikeDialogue = (text: string): boolean => {
  let hits = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(/^[\s>*#\-–—•]+/, '')
      .trim()
      .slice(0, 24)
    if (DIALOGUE_LABEL.test(line)) {
      hits += 1
      if (hits >= 2) {
        return true
      }
    }
  }
  return false
}
