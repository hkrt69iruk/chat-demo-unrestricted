/**
 * SillyTavern 聊天 JSONL 编解码（纯逻辑）。
 *
 * 格式对齐 SillyTavern `public/scripts/chats.js` 的 `ChatMessageCollectionData` /
 * `ChatMessage`（AGPL-3.0，https://github.com/SillyTavern/SillyTavern）：
 *
 * ```text
 * {"header":{"user_name":"Sid","character_name":"Seraphine","create_date":"…","last_mes_id":-1,"chat_metadata":{},"note":"|||"},"version":4}
 * {"name":"Seraphine","is_user":false,"send_date":"…","mes":"…","gen_id":0,"extra":{"token_count":12}}
 * ```
 *
 * 容错行为与 ST 一致：空行、非对象行、JSON 坏行一律跳过而不是整体失败。
 * 本模块只依赖标准库，不 import 任何 store / DOM API。
 */

/** ST JSONL 头部协议版本（本项目只写 4；读到其它版本也照常解析）。 */
export const ST_CHAT_VERSION = 4

/** ST `ChatMessage.TYPE` 的实用子集。 */
export const ST_MESSAGE_TYPE = {
  REGULAR: 0,
  SYSTEM: 1,
  AI: 2,
  USER_SYSTEM: 3,
  NARRATION: 4,
} as const

/** 头部（`header` 对象本身；`chat_metadata` / `note` 可选）。 */
export type StChatHeader = {
  user_name: string
  character_name: string
  create_date: string
  last_mes_id: number
  chat_metadata?: Record<string, unknown>
  note?: string
}

/** 单条消息的附加字段（本项目只消费 token_count）。 */
export type StChatMessageExtra = {
  token_count?: number
}

/** 单条消息（导出/导入的规范形态；未建模的 ST 字段如 swipes 在导入时丢弃）。 */
export type StChatMessage = {
  name: string
  is_user: boolean
  send_date: string
  mes: string
  gen_id: number
  extra?: StChatMessageExtra
  type?: number
}

/** 解析结果。 */
export type StChat = {
  header: StChatHeader
  messages: StChatMessage[]
}

/** 对话轮次（连续同角色合并后的形态，喂给 chat store 用）。 */
export type StTurn = {
  role: 'user' | 'assistant'
  content: string
  name: string
}

/** 可接受任意 turn 形状的输入（chat store 的消息通常还有 id 等字段）。 */
export type TurnLike = {
  role: string
  content: string
  name?: string
}

/** header 字段缺失时的兜底名（对应 ST 里 `character_name` / `user_name` 为空的场景）。 */
export type StChatNameFallback = {
  userName?: string
  characterName?: string
}

/** turns → ST 消息的选项。 */
export type TurnsToStOptions = {
  /** 角色名（is_user=false 行的 name）。 */
  characterName?: string
  /** 用户名（is_user=true 行的 name）。 */
  userName?: string
  /**
   * gen_id 基数：数字直接取整；字符串按 FNV-1a 折叠成 0–99999 的稳定基数（用于把
   * 不同来源导出的消息分组区分开，互不撞号）；缺省 0。
   * 同一个 user 轮与其后续 assistant 轮共享同一个 gen_id（与 ST 的生成分组语义一致）。
   */
  genIdPrefix?: string | number
  /** send_date 时间基准；缺省为当前时间。逐条 +1s 保证严格递增。 */
  sendDateBase?: string | number | Date
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 取第一个非空字符串（trim 后）；否则 undefined。 */
function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim()
    }
  }
  return undefined
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }
  return undefined
}

/** 布尔宽松判定：ST 老导出里出现过字符串 "true"。 */
function asBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'string') {
    return value.toLowerCase() === 'true'
  }
  return value === 1
}

/** send_date 原样保留（ST 里既见过 ISO 也见过 `1/2/2024, 3:04:05 PM`）。 */
function readSendDate(raw: Record<string, unknown>): string {
  const direct = raw.send_date
  if (typeof direct === 'string') {
    return direct
  }
  if (direct !== null && typeof direct === 'object') {
    const inner = isObject(direct) ? direct.timestamp : undefined
    if (typeof inner === 'string') {
      return inner
    }
  }
  return ''
}

function normalizeHeader(
  raw: Record<string, unknown> | null,
  fallback: StChatNameFallback | undefined,
  messageCount: number,
): StChatHeader {
  let source: Record<string, unknown> = {}
  if (raw !== null && isObject(raw.header)) {
    source = raw.header
  }
  const meta = isObject(source.chat_metadata) ? source.chat_metadata : undefined
  const userName = firstString(source.user_name, source.user_name_display, fallback?.userName) ?? ''
  const characterName =
    firstString(
      source.character_name,
      // 部分导出（含 chat_metadata 的第三方工具）写作 char_name / charName
      source.char_name,
      source.charName,
      meta?.character_name,
      meta?.char_name,
      fallback?.characterName,
    ) ?? ''
  const lastMesId = asFiniteNumber(source.last_mes_id) ?? messageCount - 1
  const header: StChatHeader = {
    user_name: userName,
    character_name: characterName,
    create_date: firstString(source.create_date) ?? '',
    last_mes_id: Math.trunc(lastMesId),
  }
  if (meta) {
    header.chat_metadata = meta
  }
  const note = source.note
  if (typeof note === 'string') {
    header.note = note
  }
  return header
}

function normalizeMessage(
  raw: Record<string, unknown>,
  fallback: StChatNameFallback | undefined,
): StChatMessage {
  const isUser = asBoolean(raw.is_user)
  const name =
    firstString(raw.name, raw.userName, raw.char_name) ??
    (isUser ? fallback?.userName : fallback?.characterName) ??
    ''
  const message: StChatMessage = {
    name,
    is_user: isUser,
    send_date: readSendDate(raw),
    mes: typeof raw.mes === 'string' ? raw.mes : '',
    gen_id: Math.trunc(asFiniteNumber(raw.gen_id) ?? -1),
  }
  const tokenCount = isObject(raw.extra) ? asFiniteNumber(raw.extra.token_count) : undefined
  if (tokenCount !== undefined) {
    message.extra = { token_count: Math.trunc(tokenCount) }
  }
  const type = asFiniteNumber(raw.type)
  if (type !== undefined) {
    message.type = Math.trunc(type)
  }
  return message
}

/**
 * 解析 ST 聊天 JSONL。
 *
 * - 第 1 个可解析的头部行（带 `header` 对象，或带 `version` 且没有 `mes`）作为 header；
 *   其后的对象行按消息解析。
 * - 空行 / JSON 坏行 / 非对象行（数组、数字、字符串）跳过，与 ST 的容错一致。
 * - header 缺失时用 `fallback` 兜底用户名与角色名；`char_name` 变体字段一并识别。
 * - 完全没有可用内容（无 header 且无消息，或整个文件都是坏行）时返回 `null`。
 */
export function parseStChat(text: string, fallback?: StChatNameFallback): StChat | null {
  if (typeof text !== 'string' || text.trim() === '') {
    return null
  }
  let rawHeader: Record<string, unknown> | null = null
  const rawMessages: Record<string, unknown>[] = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '') {
      continue
    }
    let value: unknown
    try {
      value = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!isObject(value)) {
      continue
    }
    const looksHeader =
      isObject(value.header) || (typeof value.version === 'number' && !('mes' in value))
    if (rawHeader === null && looksHeader) {
      rawHeader = value
      continue
    }
    // 消息必须像消息：有 mes / is_user / send_date 之一，否则当作噪声行跳过
    if ('mes' in value || 'is_user' in value || 'send_date' in value) {
      rawMessages.push(value)
    }
  }
  if (rawHeader === null && rawMessages.length === 0) {
    return null
  }
  const header = normalizeHeader(rawHeader, fallback, rawMessages.length)
  const nameFallback: StChatNameFallback = {
    userName: header.user_name,
    characterName: header.character_name,
  }
  const messages = rawMessages.map((raw) => normalizeMessage(raw, nameFallback))
  return { header, messages }
}

function wireMessage(message: StChatMessage): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    name: message.name,
    is_user: message.is_user,
    send_date: message.send_date,
    mes: message.mes,
    gen_id: Math.trunc(asFiniteNumber(message.gen_id) ?? -1),
  }
  if (message.extra && typeof message.extra === 'object') {
    const tokenCount = asFiniteNumber(message.extra.token_count)
    const extra: Record<string, unknown> = {}
    if (tokenCount !== undefined) {
      extra.token_count = Math.trunc(tokenCount)
    }
    wire.extra = extra
  }
  const type = asFiniteNumber(message.type)
  if (type !== undefined) {
    wire.type = Math.trunc(type)
  }
  return wire
}

/**
 * 序列化为 ST JSONL（头部一行 + 每条消息一行，结尾带换行）。
 * 同输入两次调用结果完全一致；`send_date` 原样写出，不做时区/格式归一。
 */
export function serializeStChat(
  header: StChatHeader,
  messages: readonly StChatMessage[],
): string {
  const wireHeader: Record<string, unknown> = {
    user_name: typeof header.user_name === 'string' ? header.user_name : '',
    character_name: typeof header.character_name === 'string' ? header.character_name : '',
    create_date: typeof header.create_date === 'string' ? header.create_date : '',
    last_mes_id: Math.trunc(asFiniteNumber(header.last_mes_id) ?? messages.length - 1),
  }
  if (isObject(header.chat_metadata)) {
    wireHeader.chat_metadata = header.chat_metadata
  }
  if (typeof header.note === 'string') {
    wireHeader.note = header.note
  }
  const lines: string[] = [JSON.stringify({ header: wireHeader, version: ST_CHAT_VERSION })]
  for (const message of messages) {
    lines.push(JSON.stringify(wireMessage(message)))
  }
  return `${lines.join('\n')}\n`
}

/** 新建一个空聊天（开场白由调用方作为第一条 assistant 消息追加）。 */
export function createStHeader(opts: {
  userName: string
  characterName: string
  createDate?: string
  chatMetadata?: Record<string, unknown>
}): StChatHeader {
  const header: StChatHeader = {
    user_name: opts.userName,
    character_name: opts.characterName,
    create_date: opts.createDate ?? new Date().toISOString(),
    last_mes_id: -1,
  }
  if (opts.chatMetadata) {
    header.chat_metadata = opts.chatMetadata
  }
  header.note = '|||'
  return header
}

/**
 * ST 消息 → 对话轮次。
 *
 * - `type` 为 SYSTEM / USER_SYSTEM 的行是系统注记，不参与角色扮演，跳过。
 * - 空 `mes`（含纯空白）跳过。
 * - ST 允许连发：连续同 role 的消息合并为一轮，正文以 `\n` 连接，`name` 取该轮首条。
 * - `name` 缺失时用 `cardName`（assistant）/ `userName`（user）兜底。
 */
export function stMessagesToTurns(
  messages: readonly StChatMessage[],
  cardName: string,
  userName: string,
): StTurn[] {
  const turns: StTurn[] = []
  for (const message of messages) {
    if (message.type === ST_MESSAGE_TYPE.SYSTEM || message.type === ST_MESSAGE_TYPE.USER_SYSTEM) {
      continue
    }
    const mes = typeof message.mes === 'string' ? message.mes : ''
    if (mes.trim() === '') {
      continue
    }
    const role: 'user' | 'assistant' = message.is_user ? 'user' : 'assistant'
    const name =
      typeof message.name === 'string' && message.name.trim() !== ''
        ? message.name.trim()
        : role === 'user'
          ? userName
          : cardName
    const previous = turns.length > 0 ? turns[turns.length - 1] : undefined
    if (previous && previous.role === role) {
      previous.content = `${previous.content}\n${mes}`
      continue
    }
    turns.push({ role, content: mes, name })
  }
  return turns
}

/** 字符串 → 稳定基数（FNV-1a 折叠，0–99999）。 */
function hashSeed(input: string): number {
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash % 100000)
}

function genIdBase(prefix: string | number | undefined): number {
  if (typeof prefix === 'number' && Number.isFinite(prefix)) {
    return Math.trunc(prefix)
  }
  if (typeof prefix === 'string' && prefix.trim() !== '') {
    return hashSeed(prefix.trim())
  }
  return 0
}

function resolveBaseDate(base: string | number | Date | undefined): Date {
  if (base instanceof Date && Number.isFinite(base.getTime())) {
    return base
  }
  if (typeof base === 'number' && Number.isFinite(base)) {
    return new Date(base)
  }
  if (typeof base === 'string' && base.trim() !== '') {
    const parsed = new Date(base)
    if (Number.isFinite(parsed.getTime())) {
      return parsed
    }
  }
  return new Date()
}

/**
 * 对话轮次 → ST 消息。
 *
 * - `role === 'user'` → `is_user: true`；`role === 'system'` → `type: 1` 的系统注记；
 *   其余（assistant / 未知角色）按 AI 发言写为 `is_user: false`。
 * - 空正文跳过。
 * - `gen_id` 从 `genIdPrefix` 推出的基数起，按「user 轮 + 其后 AI 轮」分组递增。
 */
export function turnsToStMessages(
  turns: readonly TurnLike[],
  opts: TurnsToStOptions = {},
): StChatMessage[] {
  const base = genIdBase(opts.genIdPrefix)
  const startDate = resolveBaseDate(opts.sendDateBase)
  const messages: StChatMessage[] = []
  let group = 0
  let opened = false
  for (const turn of turns) {
    const content = typeof turn.content === 'string' ? turn.content : ''
    if (content.trim() === '') {
      continue
    }
    const role = typeof turn.role === 'string' ? turn.role.toLowerCase() : ''
    const isUser = role === 'user'
    const isSystem = role === 'system'
    if (isUser && opened) {
      // 新的 user 轮开启一个生成分组；其后续 AI 回复共享该 gen_id（ST 语义）
      group += 1
    }
    const name =
      typeof turn.name === 'string' && turn.name.trim() !== ''
        ? turn.name.trim()
        : isUser
          ? (opts.userName ?? '')
          : (opts.characterName ?? '')
    const message: StChatMessage = {
      name,
      is_user: isUser,
      send_date: new Date(startDate.getTime() + messages.length * 1000).toISOString(),
      mes: content,
      gen_id: base + group,
    }
    if (isSystem) {
      message.type = ST_MESSAGE_TYPE.SYSTEM
    }
    messages.push(message)
    opened = true
  }
  return messages
}

/** 便捷：header + messages 一起序列化（等价于 serializeStChat）。 */
export function serializeStChatObject(chat: StChat): string {
  return serializeStChat(chat.header, chat.messages)
}
