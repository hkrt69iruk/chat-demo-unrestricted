import { getRequestHistory, getVisibleMessages } from './branches.js'
import type { Session } from './types.js'

/**
 * 随对话更新的标题（移植自 DeepSeek Harness `session-titles-bundle` +
 * `session-title-all-prompts-llm` + `session-title`）：
 *
 * - 收集当前可见分支的所有非空人类提问，按对话顺序编号并封装成 JSON；
 * - 若当前已有自动生成的标题，则作为 `currentTitle` 锚点一并传入，要求模型在主题未实质变化时逐字保留；
 * - 用户手动重命名过（`titleSource === 'user'`）的会话不会再被自动改写；
 * - 整个输入 JSON 超过 4096 UTF-8 字节时直接放弃本次自动更新（不截断历史），失败时保留旧标题。
 */

export const CONVERSATION_TITLE_CONFIG = {
  targetWords: 5,
  targetCjkCharacters: 10,
  maxInputBytes: 4096,
  maxOutputTokens: 64,
  maxTitleBytes: 80,
  fallbackMaxWords: 5,
  fallbackMaxBytes: 40,
  timeoutMs: 60_000,
} as const

export type ConversationTitleMessage = {
  readonly seq: number
  readonly text: string
}

// 终端控制序列与不可见方向字符：参考 dsh-session-title/src/normalize.ts
// eslint-disable-next-line no-control-regex
const OSC_SEQUENCE = /(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu
// eslint-disable-next-line no-control-regex
const CSI_SEQUENCE = /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu
// eslint-disable-next-line no-control-regex
const ESC_SEQUENCE = /\u001B[@-_]/gu
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
const DIRECTIONAL_CONTROL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu
const EMPHASIS_WRAPPER = /^(?<marker>\*{1,3})(?<inner>\S(?:.*\S)?)\k<marker>$/u

const utf8Encoder = new TextEncoder()

export const utf8ByteLength = (text: string): number => utf8Encoder.encode(text).length

export const cleanTitleText = (input: string): string =>
  input
    .replace(OSC_SEQUENCE, '')
    .replace(CSI_SEQUENCE, '')
    .replace(ESC_SEQUENCE, '')
    .replace(CONTROL_CHARACTER, '')
    .replace(DIRECTIONAL_CONTROL, '')
    .replace(/\s+/gu, ' ')
    .trim()

/** 按码点在 UTF-8 字节预算内截断，不拆断代理对或组合字符前面的码点。 */
export const truncateTitleUtf8 = (input: string, maxBytes: number): string => {
  if (utf8ByteLength(input) <= maxBytes) {
    return input
  }
  let used = 0
  let output = ''
  for (const ch of input) {
    const bytes = utf8ByteLength(ch)
    if (used + bytes > maxBytes) {
      break
    }
    output += ch
    used += bytes
  }
  return output
}

export const normalizeSessionTitle = (
  input: string,
  maxBytes = CONVERSATION_TITLE_CONFIG.maxTitleBytes
): string => truncateTitleUtf8(cleanTitleText(input), maxBytes).trimEnd()

/** 本地兜底标题：用于首轮未拿到服务端/自动标题时的退路，保留原有 24 字符习惯并受字节上限约束。 */
export const fallbackSessionTitle = (
  input: string,
  maxChars = 24,
  maxBytes = CONVERSATION_TITLE_CONFIG.maxTitleBytes
): string => {
  const cleaned = cleanTitleText(input)
  if (!cleaned) {
    return ''
  }
  const clipped = [...cleaned].slice(0, maxChars).join('')
  return truncateTitleUtf8(clipped, maxBytes).trimEnd()
}

/** 收集当前分支上所有有文字内容的用户消息。 */
export const collectConversationTitleMessages = (session: Session): ConversationTitleMessage[] => {
  // 上下文裁剪（2.7.47 需求6）：标题请求同样是发给模型的，被裁剪的提问不参与拟题
  const visible = getRequestHistory(getVisibleMessages(session))
  const messages: ConversationTitleMessage[] = []
  let seq = 1
  for (const message of visible) {
    if (message.role !== 'user') {
      continue
    }
    const text = cleanTitleText(message.content)
    if (!text) {
      continue
    }
    messages.push({ seq, text })
    seq += 1
  }
  return messages
}

export const buildConversationTitleSystemPrompt = (hasCurrentTitle: boolean): string =>
  [
    'Create a concise title for an AI assistant session from the supplied human messages.',
    'Return only the title on one line, **in plain text of natural language**, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes. No code is allowed.',
    'Use the language of the messages.',
    `Aim for about ${CONVERSATION_TITLE_CONFIG.targetWords} words in non-CJK languages or ${CONVERSATION_TITLE_CONFIG.targetCjkCharacters} CJK characters.`,
    'If the messages give little to name, still return a short best-effort title, such as Greeting, instead of explaining.',
    ...(hasCurrentTitle
      ? [
          'An existing title is supplied as currentTitle. If it still accurately describes the main topic or task, return it exactly unchanged.',
          'Follow-up questions, additional details within the same topic, acknowledgements such as "thanks", and requests to continue do not by themselves justify a title change.',
          'Do not reword, polish, shorten, or replace synonyms in an adequate title. Keeping its exact wording takes priority over the target length.',
          'Change the title only when the messages materially change or expand the main topic or task so that the existing title is no longer accurate.',
        ]
      : []),
  ].join('\n')

export const buildConversationTitleUserInput = (
  messages: readonly ConversationTitleMessage[],
  currentTitle?: string
): string =>
  currentTitle !== undefined
    ? `Update the session title from this JSON object:\n${JSON.stringify({ currentTitle, messages })}`
    : `Generate the session title from this JSON array of human messages:\n${JSON.stringify(messages)}`

/**
 * 准备一次随对话更新标题的请求载荷：
 * - 没有非空用户消息时返回 null；
 * - `currentTitle` 只传非空且非用户锁定的当前标题；
 * - 整个输入超过 `maxInputBytes`（4096 字节）时返回 null（不截断历史）。
 */
export const prepareConversationTitlePrompt = (
  session: Session
): { system: string; input: string } | null => {
  if (session.titleSource === 'user') {
    return null
  }
  const messages = collectConversationTitleMessages(session)
  if (messages.length === 0) {
    return null
  }
  const currentTitle = session.title.trim() ? session.title.trim() : undefined
  const input = buildConversationTitleUserInput(messages, currentTitle)
  if (utf8ByteLength(input) > CONVERSATION_TITLE_CONFIG.maxInputBytes) {
    return null
  }
  return {
    system: buildConversationTitleSystemPrompt(currentTitle !== undefined),
    input,
  }
}

/** 取首行非空文本，剥离包裹整行的 `*` / `**` / `***` 强调标记。 */
export const parseConversationTitleOutput = (
  rawText: string,
  maxBytes = CONVERSATION_TITLE_CONFIG.maxTitleBytes
): string => {
  const line =
    rawText
      .split(/\r?\n/u)
      .map((item) => item.trim())
      .find((item) => item.length > 0) ?? ''
  const groups = EMPHASIS_WRAPPER.exec(line)?.groups
  const marker = groups?.marker
  const inner = groups?.inner
  const unwrapped =
    marker === undefined || inner === undefined || inner.includes(marker) ? line : inner
  return normalizeSessionTitle(unwrapped, maxBytes)
}
