/**
 * 角色卡解析 / 嵌入（纯逻辑，浏览器与 node 均可运行）。
 *
 * 概念与格式对齐 SillyTavern（AGPL-3.0）的 chara spec v1/v2/v3：
 * - PNG 卡片把 JSON 以 base64 写在 tEXt 块里，keyword `chara`（v2）或 `ccv3`（v3）；
 *   tEXt 内容是 `keyword\0base64text`（latin-1 语义）。
 * - 导出时删除旧块、在 IEND 之前追加重写，CRC 全部重算。
 * 本文件不碰 DOM / canvas / Node-only API：PNG 字节原样保留做头像，
 * 没有 PNG 的 JSON 卡用内联 SVG 生成头像。
 */

import { TAVERN_LIMITS } from './types.js'
import type { LoreBook, LoreEntry, TavernCard } from './types.js'

/** tEXt 关键字：v3 用 ccv3，v2 用 chara */
export const KEYWORD_V3 = 'ccv3'
export const KEYWORD_V2 = 'chara'

/** 条目注入深度缺省（与 ST 口径一致） */
const DEFAULT_DEPTH = 4
/** insertion_order 上限（仅防炸库裁剪） */
const MAX_ORDER = 10000
/** probability 缺省视为 100（不做随机，界面可读原值） */
const DEFAULT_PROBABILITY = 100

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** 解析出的原始卡 JSON（未归一化） */
export type RawCharaJson = Record<string, unknown>

/** 一次文件读取的结果：原始 JSON + 原样保留的 PNG 字节 */
export type ParsedCard = { card: RawCharaJson; png?: Uint8Array }

/** PNG 遍历结果；start / end 是原字节里的绝对偏移 */
export type PngChunk = {
  type: string
  data: Uint8Array
  start: number
  end: number
  crcOk: boolean
}

// ---------------------------------------------------------------- 基础兜底

const toStr = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : fallback

const toNum = (value: unknown, fallback = 0): number => {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** ST 里很多布尔字段实际写的是 0/1，这里统一按真值收敛 */
const toBool = (value: unknown, fallback = false): boolean => {
  if (typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value !== 0
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (!text) {
      return fallback
    }
    return text !== 'false' && text !== '0' && text !== 'null'
  }
  return fallback
}

/** 第一个存在的键（兼容 v1 蛇形与本项目驼峰两种写法） */
const pick = (source: RawCharaJson, keys: string[]): unknown => {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) {
      return source[key]
    }
  }
  return undefined
}

const pickStr = (source: RawCharaJson, keys: string[]): string => toStr(pick(source, keys))

const pickNum = (source: RawCharaJson, keys: string[], fallback: number): number =>
  toNum(pick(source, keys), fallback)

const pickBool = (source: RawCharaJson, keys: string[], fallback: boolean): boolean =>
  toBool(pick(source, keys), fallback)

const asRecord = (value: unknown): RawCharaJson | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as RawCharaJson)
    : null

/** 数组直取；字符串按 `,` / `;` / 换行切分（v1 的 tags 常是逗号串） */
const toStringList = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.map((item) => toStr(item).trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(/[,;\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

const clipList = (values: string[], count: number, each: number): string[] =>
  values.slice(0, count).map((value) => value.slice(0, each))

const clipDepth = (value: unknown): number =>
  Math.max(0, Math.min(TAVERN_LIMITS.DEPTH_MAX, Math.round(toNum(value, DEFAULT_DEPTH))))

/** 不依赖 crypto / DOM 的短随机 id */
const uid = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`

const utf8Bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

const latin1 = (bytes: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

const ascii4 = (value: string): Uint8Array => {
  const out = new Uint8Array(4)
  for (let i = 0; i < 4; i += 1) {
    out[i] = value.charCodeAt(i) & 0xff
  }
  return out
}

const readU32BE = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]) >>>
  0

const u32BE = (value: number): Uint8Array =>
  Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)

const concatBytes = (parts: Uint8Array[]): Uint8Array => {
  let size = 0
  for (const part of parts) {
    size += part.length
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

// ---------------------------------------------------------------- base64

/** 全局 btoa / atob 在 node18+ 与浏览器都存在，优先用；缺省时走自带查表实现 */
const globalBtoa: ((value: string) => string) | undefined =
  typeof globalThis.btoa === 'function' ? globalThis.btoa.bind(globalThis) : undefined
const globalAtob: ((value: string) => string) | undefined =
  typeof globalThis.atob === 'function' ? globalThis.atob.bind(globalThis) : undefined

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP = new Int16Array(256).fill(-1)
for (let i = 0; i < B64_ALPHABET.length; i += 1) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i
}

/** latin-1 串（atob 产物）逐字节转回 Uint8Array */
const binaryToBytes = (binary: string): Uint8Array => {
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i) & 0xff
  }
  return out
}

/** Uint8Array → base64（单行） */
export const bytesToBase64 = (bytes: Uint8Array): string => {
  if (globalBtoa) {
    return globalBtoa(latin1(bytes))
  }
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const has1 = i + 1 < bytes.length
    const has2 = i + 2 < bytes.length
    const n = (b0 << 16) | ((has1 ? bytes[i + 1] : 0) << 8) | (has2 ? bytes[i + 2] : 0)
    out += `${B64_ALPHABET[(n >>> 18) & 63]}${B64_ALPHABET[(n >>> 12) & 63]}`
    out += has1 ? B64_ALPHABET[(n >>> 6) & 63] : '='
    out += has2 ? B64_ALPHABET[n & 63] : '='
  }
  return out
}

/** base64 → Uint8Array；坏输入返回 null（调用方给中文报错） */
export const base64ToBytes = (value: string): Uint8Array | null => {
  const compact = value.replace(/[\r\n\t ]/g, '')
  if (!compact || compact.length % 4 === 1 || /[^A-Za-z0-9+/=]/.test(compact)) {
    return null
  }
  if (globalAtob) {
    try {
      return binaryToBytes(globalAtob(compact))
    } catch {
      return null
    }
  }
  const body = compact.replace(/=+$/, '')
  const out = new Uint8Array(Math.floor((body.length * 3) / 4))
  let buffer = 0
  let bits = 0
  let written = 0
  for (let i = 0; i < body.length; i += 1) {
    const code = B64_LOOKUP[body.charCodeAt(i) & 0xff]
    if (code < 0) {
      return null
    }
    buffer = (buffer << 6) | code
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[written] = (buffer >>> bits) & 0xff
      written += 1
    }
  }
  return out.subarray(0, written)
}

const decodeUtf8Strict = (bytes: Uint8Array): string =>
  new TextDecoder('utf-8', { fatal: true }).decode(bytes)

/** base64(JSON) → JSON 文本；坏 base64 / 坏 UTF-8 返回 null */
const base64ToUtf8 = (value: string): string | null => {
  const bytes = base64ToBytes(value)
  if (!bytes) {
    return null
  }
  try {
    return decodeUtf8Strict(bytes)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- CRC32

const CRC_POLY = 0xedb88320
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i += 1) {
  let c = i
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? CRC_POLY ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

const crcUpdate = (state: number, bytes: Uint8Array): number => {
  let c = state
  for (let i = 0; i < bytes.length; i += 1) {
    c = (c >>> 8) ^ CRC_TABLE[(c ^ bytes[i]) & 0xff]
  }
  return c
}

/** PNG / zip 同款 CRC32（表格法） */
export const crc32 = (bytes: Uint8Array): number =>
  (crcUpdate(0xffffffff, bytes) ^ 0xffffffff) >>> 0

/** chunk 的 CRC 覆盖「类型 + 数据」 */
const crc32Chunk = (type: string, data: Uint8Array): number =>
  (crcUpdate(crcUpdate(0xffffffff, ascii4(type)), data) ^ 0xffffffff) >>> 0

// ---------------------------------------------------------------- PNG 遍历

export const isPng = (bytes: Uint8Array): boolean => {
  if (!bytes || bytes.length < PNG_SIGNATURE.length) {
    return false
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return false
    }
  }
  return true
}

/** 逐块走位；长度越界即停止（截断文件），CRC 不符只标记、不中断 */
export const readPngChunks = (bytes: Uint8Array): PngChunk[] => {
  const chunks: PngChunk[] = []
  if (!isPng(bytes)) {
    return chunks
  }
  let offset = PNG_SIGNATURE.length
  while (offset + 12 <= bytes.length) {
    const length = readU32BE(bytes, offset)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    const end = dataEnd + 4
    if (end > bytes.length) {
      break
    }
    const type = latin1(bytes.subarray(offset + 4, dataStart))
    const data = bytes.subarray(dataStart, dataEnd)
    chunks.push({
      type,
      data,
      start: offset,
      end,
      crcOk: readU32BE(bytes, dataEnd) === crc32Chunk(type, data),
    })
    offset = end
  }
  return chunks
}

/** 4 字节大端长度 + 类型 + 数据 + CRC（CRC 覆盖类型+数据） */
export const buildPngChunk = (type: string, data: Uint8Array): Uint8Array =>
  concatBytes([u32BE(data.length), ascii4(type), data, u32BE(crc32Chunk(type, data))])

const buildTextChunk = (keyword: string, text: string): Uint8Array =>
  buildPngChunk('tEXt', concatBytes([utf8Bytes(keyword), Uint8Array.of(0), utf8Bytes(text)]))

/** tEXt 内容拆 `keyword\0text`（latin-1） */
const readTextChunk = (data: Uint8Array): { keyword: string; text: string } | null => {
  const separator = data.indexOf(0)
  if (separator <= 0) {
    return null
  }
  return {
    keyword: latin1(data.subarray(0, separator)),
    text: latin1(data.subarray(separator + 1)),
  }
}

/** 该 tEXt 数据是不是角色卡块（返回关键字，否则 null） */
const cardKeyword = (data: Uint8Array): string | null => {
  const pair = readTextChunk(data)
  if (!pair) {
    return null
  }
  return pair.keyword === KEYWORD_V3 || pair.keyword === KEYWORD_V2 ? pair.keyword : null
}

// ---------------------------------------------------------------- 解析

/** 卡 JSON 里可识别的字段（v1 / v2 / v3 与本项目导出格式的并集） */
const CARD_FIELDS = [
  'name',
  'character_name',
  'description',
  'personality',
  'scenario',
  'first_mes',
  'firstMes',
  'mes_example',
  'creator_notes',
  'system_prompt',
  'alternate_greetings',
  'tags',
  'character_book',
]

/** 只在这些键出现时才算 chara spec v1（否则按裸 json 记来源） */
const V1_FIELDS = [
  'character_name',
  'first_mes',
  'mes_example',
  'example_message',
  'creator_notes',
  'system_prompt',
  'alternate_greetings',
]

const hasCardFields = (record: RawCharaJson): boolean =>
  CARD_FIELDS.some((key) => record[key] !== undefined && record[key] !== null)

const looksLikeV1 = (record: RawCharaJson): boolean =>
  V1_FIELDS.some((key) => record[key] !== undefined && record[key] !== null)

const parseJsonText = (text: string, why: string): RawCharaJson => {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${why}：不是合法的 JSON`)
  }
  const record = asRecord(parsed)
  if (!record) {
    throw new Error(`${why}：JSON 顶层不是对象`)
  }
  return record
}

/** tEXt 正文：优先按 base64(JSON) 解，兼容野生卡直接塞裸 JSON */
const parseEmbeddedText = (text: string): RawCharaJson => {
  const candidates: string[] = []
  const decoded = base64ToUtf8(text)
  if (decoded !== null) {
    candidates.push(decoded)
  }
  candidates.push(text.trim())
  for (const candidate of candidates) {
    try {
      return parseJsonText(candidate, '角色卡数据损坏')
    } catch {
      // 换下一种候选写法
    }
  }
  throw new Error('角色卡数据损坏：tEXt 块里的 base64 JSON 无法解析')
}

/**
 * 读取角色卡字节：PNG（取 ccv3 优先于 chara 的 tEXt 块）或纯 JSON 文件。
 * 失败抛中文 Error，界面直接 toast。
 */
export const parseCardBytes = (bytes: Uint8Array): ParsedCard => {
  if (!bytes || bytes.length === 0) {
    throw new Error('文件为空，读不到角色卡')
  }
  if (!isPng(bytes)) {
    let text: string
    try {
      text = decodeUtf8Strict(bytes)
    } catch {
      throw new Error('既不是 PNG 图片，也不是 UTF-8 的 JSON 角色卡')
    }
    const card = parseJsonText(text, '角色卡 JSON 解析失败')
    if (!hasCardFields(card)) {
      throw new Error('JSON 里没有可识别的角色卡字段')
    }
    return { card }
  }
  const chunks = readPngChunks(bytes)
  const texts: { keyword: string; text: string }[] = []
  for (const chunk of chunks) {
    if (chunk.type !== 'tEXt' || !chunk.crcOk) {
      continue
    }
    const pair = readTextChunk(chunk.data)
    if (pair && (pair.keyword === KEYWORD_V3 || pair.keyword === KEYWORD_V2)) {
      texts.push(pair)
    }
  }
  // ccv3 优先于 chara；同关键字取后写入的块
  let failure = ''
  for (const keyword of [KEYWORD_V3, KEYWORD_V2]) {
    for (let i = texts.length - 1; i >= 0; i -= 1) {
      if (texts[i].keyword !== keyword) {
        continue
      }
      try {
        return { card: parseEmbeddedText(texts[i].text), png: bytes }
      } catch (error) {
        // 该块坏了：记下具体原因（可能还有更早 / 另一关键字的块）
        failure = error instanceof Error ? error.message : '角色卡数据损坏：tEXt 块无法解析'
      }
    }
  }
  if (failure) {
    throw new Error(failure)
  }
  throw new Error(
    chunks.length === 0
      ? 'PNG 文件结构损坏：读不到任何数据块'
      : 'PNG 里没有角色卡数据（缺少 chara / ccv3 tEXt 块）'
  )
}

// ---------------------------------------------------------------- 归一化

/** chara spec v1 / v2 / v3 与裸 JSON 统一成本项目 TavernCard */
export const normalizeCard = (raw: unknown): TavernCard | null => {
  const root = asRecord(raw)
  if (!root) {
    return null
  }
  const specField = toStr(root.spec).toLowerCase()
  const data = asRecord(root.data)
  let source: RawCharaJson = root
  let spec: TavernCard['spec']
  if (data && specField.includes('v3')) {
    source = data
    spec = 'v3'
  } else if (data && specField.includes('v2')) {
    source = data
    spec = 'v2'
  } else if (data) {
    // 没写 spec 却带 data 包裹：取 data，来源按 v1 / json 记
    source = data
    spec = looksLikeV1(data) ? 'v1' : 'json'
  } else {
    spec = looksLikeV1(root) ? 'v1' : 'json'
  }
  if (!hasCardFields(source) && !hasCardFields(root)) {
    return null
  }
  const name = pickStr(source, ['name', 'character_name']).trim().slice(0, TAVERN_LIMITS.NAME)
  const alternateGreetings = clipList(
    toStringList(pick(source, ['alternate_greetings', 'alternateGreetings'])),
    TAVERN_LIMITS.GREETINGS,
    TAVERN_LIMITS.FIELD
  )
  const description = pickStr(source, ['description']).slice(0, TAVERN_LIMITS.FIELD)
  const firstMes = pickStr(source, ['first_mes', 'firstMes', 'example_message']).slice(
    0,
    TAVERN_LIMITS.FIELD
  )
  if (!name && !description && !firstMes && alternateGreetings.length === 0) {
    return null
  }
  const now = Date.now()
  const book = characterBookToLoreBook(
    asRecord(pick(source, ['character_book', 'characterBook'])) ??
      asRecord(pick(root, ['character_book'])),
    name
  )
  const greetingIndex = pickNum(source, ['greeting_index', 'greetingIndex'], -1)
  const card: TavernCard = {
    id: uid('card'),
    spec,
    name,
    description,
    personality: pickStr(source, ['personality']).slice(0, TAVERN_LIMITS.FIELD),
    scenario: pickStr(source, ['scenario']).slice(0, TAVERN_LIMITS.FIELD),
    firstMes,
    alternateGreetings,
    mesExample: pickStr(source, ['mes_example', 'mes_examples', 'mesExamples']).slice(
      0,
      TAVERN_LIMITS.FIELD
    ),
    systemPrompt: pickStr(source, ['system_prompt', 'systemPrompt']).slice(0, TAVERN_LIMITS.FIELD),
    creatorNotes: pickStr(source, ['creator_notes', 'creatorNotes']).slice(0, TAVERN_LIMITS.FIELD),
    tags: clipList(toStringList(pick(source, ['tags'])), TAVERN_LIMITS.TAGS, TAVERN_LIMITS.TAG),
    // PNG 头像由调用方用 pngToAvatarDataUrl 填；JSON 卡用 svgAvatar
    avatar: '',
    createdAt: now,
    updatedAt: now,
  }
  if (book && book.entries.length > 0) {
    card.bookId = book.bookId
  }
  if (greetingIndex > 0) {
    card.greetingIndex = Math.min(greetingIndex, alternateGreetings.length)
  }
  return card
}

// ---------------------------------------------------------------- 世界书

export const entryProbability = (entry: LoreEntry): number => {
  const extra = (entry as LoreEntry & { probability?: unknown }).probability
  return typeof extra === 'number' && Number.isFinite(extra)
    ? Math.min(100, Math.max(0, Math.round(extra)))
    : DEFAULT_PROBABILITY
}

/**
 * chara spec 的 character_book → 本项目 LoreEntry[]。
 * position 2（at depth）→ { position:'depth', depth }，0/1/3 → 'defs'。
 * 非法输入返回 null。
 */
export const characterBookToLoreBook = (
  book: unknown,
  name: string
): { bookId: string; entries: LoreEntry[] } | null => {
  const source = asRecord(book)
  if (!source || !Array.isArray(source.entries)) {
    return null
  }
  const entries: LoreEntry[] = []
  for (const item of source.entries) {
    if (entries.length >= TAVERN_LIMITS.ENTRIES_PER_BOOK) {
      break
    }
    const entry = asRecord(item)
    if (!entry) {
      continue
    }
    const keys = clipList(
      toStringList(pick(entry, ['keys'])),
      TAVERN_LIMITS.KEYS_PER_ENTRY,
      TAVERN_LIMITS.KEY
    )
    const secondaryKeys = clipList(
      toStringList(pick(entry, ['secondary_keys', 'secondaryKeys'])),
      TAVERN_LIMITS.KEYS_PER_ENTRY,
      TAVERN_LIMITS.KEY
    )
    const content = pickStr(entry, ['content']).slice(0, TAVERN_LIMITS.ENTRY_CONTENT)
    if (!content.trim()) {
      // 空正文的条目注入不了任何东西，直接丢
      continue
    }
    const normalized: LoreEntry = {
      id: '',
      keys,
      secondaryKeys,
      comment: pickStr(entry, ['comment', 'name']).slice(0, TAVERN_LIMITS.NAME),
      content,
      constant: pickBool(entry, ['constant'], false),
      selective: pickBool(entry, ['selective'], secondaryKeys.length > 0),
      caseSensitive: pickBool(entry, ['case_sensitive', 'caseSensitive'], false),
      // 数字 0/1 也要认；缺省按 ST 的词边界匹配默认值
      wholeWord: pickBool(entry, ['match_whole_words', 'wholeWord'], true),
      useRegex: pickBool(entry, ['use_regex', 'useRegex'], false),
      order: Math.max(
        0,
        Math.min(MAX_ORDER, Math.round(pickNum(entry, ['insertion_order', 'order'], 100)))
      ),
      depth: clipDepth(pick(entry, ['depth'])),
      position: Math.round(toNum(pick(entry, ['position']), 0)) === 2 ? 'depth' : 'defs',
      enabled: pickBool(entry, ['enabled'], true),
    }
    const probability = Math.max(
      0,
      Math.min(100, Math.round(pickNum(entry, ['probability'], DEFAULT_PROBABILITY)))
    )
    if (probability < DEFAULT_PROBABILITY) {
      // LoreEntry 契约里 probability 为可选正式字段（2.7.46 起）
      normalized.probability = probability
    }
    const group = pickStr(entry, ['group']).slice(0, TAVERN_LIMITS.NAME)
    if (group !== '') {
      normalized.group = group
      const gw = Math.max(0, Math.min(100, Math.round(pickNum(entry, ['group_weight'], 100))))
      if (gw !== 100) {
        normalized.groupWeight = gw
      }
    }
    for (const key of ['sticky', 'cooldown', 'delay'] as const) {
      const value = Math.max(0, Math.min(100, Math.round(pickNum(entry, [key], 0))))
      if (value > 0) {
        normalized[key] = value
      }
    }
    entries.push(normalized)
  }
  const bookId = stableBookId(name, entries.length)
  return {
    bookId,
    entries: entries.map((entry, index) => ({ ...entry, id: `${bookId}-e${index}` })),
  }
}

/** 确定性 bookId：同一张卡重复导入得到同一个 id，避免刷库 */
const stableBookId = (name: string, count: number): string =>
  `book-${crc32(utf8Bytes(`${name}\u0000${count}`))
    .toString(16)
    .padStart(8, '0')}`

/** LoreEntry → chara spec 的 entries（反向映射；'depth' → position 2，其余 0） */
export const loreEntriesToSpec = (entries: LoreEntry[]): RawCharaJson[] =>
  entries.slice(0, TAVERN_LIMITS.ENTRIES_PER_BOOK).map((entry) => ({
    keys: clipList(toStringList(entry.keys), TAVERN_LIMITS.KEYS_PER_ENTRY, TAVERN_LIMITS.KEY),
    secondary_keys: clipList(
      toStringList(entry.secondaryKeys),
      TAVERN_LIMITS.KEYS_PER_ENTRY,
      TAVERN_LIMITS.KEY
    ),
    comment: toStr(entry.comment).slice(0, TAVERN_LIMITS.NAME),
    content: toStr(entry.content).slice(0, TAVERN_LIMITS.ENTRY_CONTENT),
    constant: toBool(entry.constant, false),
    selective: toBool(entry.selective, false),
    insertion_order: Math.max(0, Math.min(MAX_ORDER, Math.round(toNum(entry.order, 100)))),
    enabled: toBool(entry.enabled, true),
    position: entry.position === 'depth' ? 2 : 0,
    depth: clipDepth(entry.depth),
    case_sensitive: toBool(entry.caseSensitive, false),
    match_whole_words: toBool(entry.wholeWord, true),
    use_regex: toBool(entry.useRegex, false),
    probability: entryProbability(entry),
    group: entry.group ?? '',
    group_weight: entry.groupWeight ?? 100,
    sticky: entry.sticky ?? 0,
    cooldown: entry.cooldown ?? 0,
    delay: entry.delay ?? 0,
  }))

const specBookFromLoreBook = (book: LoreBook): RawCharaJson => ({
  name: book.name.slice(0, TAVERN_LIMITS.BOOK_NAME),
  description: '',
  scan_depth: Math.max(1, Math.min(TAVERN_LIMITS.DEPTH_MAX, Math.round(toNum(book.scanDepth, 2)))),
  token_budget: Math.max(0, Math.round(toNum(book.budgetTokens, 1024))),
  recursive_scanning: toBool(book.recursive, false),
  extensions: {},
  entries: loreEntriesToSpec(book.entries),
})

// ---------------------------------------------------------------- 导出

/** TavernCard（+ 可选世界书）→ chara spec 对象 */
export const cardToCharaSpec = (
  card: TavernCard,
  book?: LoreBook | null,
  version: 'v2' | 'v3' = 'v3'
): RawCharaJson => {
  const data: RawCharaJson = {
    name: toStr(card.name).slice(0, TAVERN_LIMITS.NAME),
    description: toStr(card.description).slice(0, TAVERN_LIMITS.FIELD),
    personality: toStr(card.personality).slice(0, TAVERN_LIMITS.FIELD),
    scenario: toStr(card.scenario).slice(0, TAVERN_LIMITS.FIELD),
    first_mes: toStr(card.firstMes).slice(0, TAVERN_LIMITS.FIELD),
    mes_example: toStr(card.mesExample).slice(0, TAVERN_LIMITS.FIELD),
    creator_notes: toStr(card.creatorNotes).slice(0, TAVERN_LIMITS.FIELD),
    system_prompt: toStr(card.systemPrompt).slice(0, TAVERN_LIMITS.FIELD),
    post_history_instructions: '',
    alternate_greetings: clipList(
      toStringList(card.alternateGreetings),
      TAVERN_LIMITS.GREETINGS,
      TAVERN_LIMITS.FIELD
    ),
    tags: clipList(toStringList(card.tags), TAVERN_LIMITS.TAGS, TAVERN_LIMITS.TAG),
    extensions: {},
  }
  if (book && book.entries.length > 0) {
    data.character_book = specBookFromLoreBook(book)
  }
  return version === 'v3'
    ? { spec: 'chara_card_v3', spec_version: '3.0', data }
    : { spec: 'chara_card_v2', spec_version: '2.0', data }
}

/**
 * 把卡写回 PNG：删除原有 chara / ccv3 tEXt 块，在 IEND 之前追加重写。
 * 规则：卡来源是 v3 或带了世界书 → ccv3，否则 chara。
 */
export const buildCardPng = (
  pngBytes: Uint8Array,
  card: TavernCard,
  book?: LoreBook | null
): Uint8Array => {
  if (!isPng(pngBytes)) {
    throw new Error('导出失败：目标不是合法的 PNG')
  }
  const useV3 = card.spec === 'v3' || Boolean(book && book.entries.length > 0)
  const specObject = cardToCharaSpec(card, book, useV3 ? 'v3' : 'v2')
  const payload = buildTextChunk(
    useV3 ? KEYWORD_V3 : KEYWORD_V2,
    bytesToBase64(utf8Bytes(JSON.stringify(specObject)))
  )
  const parts: Uint8Array[] = [Uint8Array.from(PNG_SIGNATURE)]
  let offset = PNG_SIGNATURE.length
  let iendAt = -1
  while (offset + 12 <= pngBytes.length) {
    const length = readU32BE(pngBytes, offset)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    const end = dataEnd + 4
    if (end > pngBytes.length) {
      break
    }
    const type = latin1(pngBytes.subarray(offset + 4, dataStart))
    if (type === 'IEND') {
      if (iendAt < 0) {
        iendAt = offset
      }
    } else if (type !== 'tEXt' || cardKeyword(pngBytes.subarray(dataStart, dataEnd)) === null) {
      parts.push(pngBytes.subarray(offset, end))
    }
    offset = end
  }
  const tail =
    iendAt >= 0
      ? pngBytes.subarray(iendAt)
      : concatBytes([pngBytes.subarray(offset), buildPngChunk('IEND', new Uint8Array(0))])
  return concatBytes([...parts, payload, tail])
}

/** PNG 原字节 → 头像 data URL（不重编码，零依赖） */
export const pngToAvatarDataUrl = (pngBytes: Uint8Array): string =>
  `data:image/png;base64,${bytesToBase64(pngBytes)}`

// ---------------------------------------------------------------- SVG 头像

const AVATAR_PALETTE = [
  ['#3b5bdb', '#15aabf'],
  ['#ae3ec9', '#f76707'],
  ['#0ca678', '#66a80f'],
  ['#e8590c', '#f59f00'],
  ['#5f3dc4', '#c2255c'],
  ['#1098ad', '#4c6ef5'],
  ['#d6336c', '#f08c00'],
  ['#2b8a3e', '#099268'],
]

const escapeXml = (value: string): string =>
  value.replace(/[<>&'"]/g, (char) => {
    if (char === '<') {
      return '&lt;'
    }
    if (char === '>') {
      return '&gt;'
    }
    if (char === '&') {
      return '&amp;'
    }
    return char === "'" ? '&apos;' : '&quot;'
  })

/** 无 PNG 时的头像：名字首字 + name 哈希选色的圆角底，内联 SVG data URL（≤1000 字符） */
export const svgAvatar = (name: string): string => {
  const key = name.trim()
  const label = Array.from(key).slice(0, 2).join('') || '?'
  const hash = crc32(utf8Bytes(key.toLowerCase() || 'chara'))
  const pair = AVATAR_PALETTE[hash % AVATAR_PALETTE.length]
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">` +
    `<defs><linearGradient id="g" gradientTransform="rotate(${hash % 90} .5 .5)">` +
    `<stop offset="0" stop-color="${pair[0]}"/><stop offset="1" stop-color="${pair[1]}"/>` +
    `</linearGradient></defs>` +
    `<rect width="128" height="128" rx="28" fill="url(#g)"/>` +
    `<text x="64" y="68" text-anchor="middle" dominant-baseline="middle" fill="#fff" ` +
    `font-family="system-ui,sans-serif" font-size="${label.length > 1 ? 44 : 64}" font-weight="700">` +
    `${escapeXml(label)}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
