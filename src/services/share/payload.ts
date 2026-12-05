import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'
import type { Message, ReplyBlock } from '../chat/types.js'

/**
 * 分享载荷：只保留纯文本与思维链。附件、工具调用、用量、分支全部丢弃，
 * 这样链接不依赖任何服务端状态，也不可能把本地凭证带出去。
 */
export type SharedTurn = {
  /** u = 用户提问，a = 助手回复 */
  r: 'u' | 'a'
  /** 正文 */
  x: string
  /** 思维链；没有深度思考时省略 */
  c?: string
}

export type SharedPayload = {
  v: 1
  t: string
  at: number
  /** 过期时间（epoch ms）；缺省表示永久有效。客户端检查，服务端没有过期接口。 */
  expiresAt?: number
  m: SharedTurn[]
}

/** 载荷版本；读取时不认识的版本按失效处理，方便以后升级格式 */
export const SHARE_PAYLOAD_VERSION = 1

/** 段数上限：超过后拒绝分享，避免链接被聊天软件截断 */
export const SHARE_MAX_TURNS = 200
/** 单段正文字符上限 */
export const SHARE_MAX_TURN_CHARS = 60_000
/** 单段思维链字符上限 */
export const SHARE_MAX_THINKING_CHARS = 120_000
/** 标题字符上限 */
export const SHARE_MAX_TITLE_CHARS = 120
/** 整条链接的长度上限：微信、QQ 等客户端超过 2KB 就可能截断，留足余量并在超限时提示选少一些 */
export const SHARE_MAX_URL_CHARS = 16_000
/** 上传到粘贴服务的载荷字符上限（压缩后的 base64），防止一次分享上传几十 MB */
export const SHARE_MAX_PAYLOAD_CHARS = 1_000_000
/** 解压输出的安全上限，防止手工构造的载荷炸内存 */
const SHARE_MAX_JSON_BYTES = 8 * 1024 * 1024

export const toBase64Url = (bytes: Uint8Array): string => {
  let binary = ''
  // 分块拼接，避免 apply 参数过多爆栈
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const fromBase64Url = (text: string): Uint8Array | null => {
  if (text === '' || !/^[A-Za-z0-9_-]+$/.test(text)) {
    return null
  }
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  } catch {
    return null
  }
}

/** 编码前缀：z = deflate 压缩，j = 未压缩（压缩不划算时用） */
const COMPRESSED_FLAG = 'z'
const PLAIN_FLAG = 'j'

export const encodeSharePayload = (payload: SharedPayload): string => {
  const json = strToU8(JSON.stringify(payload))
  const deflated = deflateSync(json, { level: 9 })
  // 短内容压缩后反而更长，这时直接用明文
  return deflated.length < json.length
    ? `${COMPRESSED_FLAG}${toBase64Url(deflated)}`
    : `${PLAIN_FLAG}${toBase64Url(json)}`
}

const normalizeTurn = (value: unknown): SharedTurn | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const turn = value as Record<string, unknown>
  const role = turn.r
  if (role !== 'u' && role !== 'a') {
    return null
  }
  if (typeof turn.x !== 'string' || turn.x.length > SHARE_MAX_TURN_CHARS) {
    return null
  }
  if (turn.c === undefined) {
    return { r: role, x: turn.x }
  }
  if (typeof turn.c !== 'string' || turn.c.length > SHARE_MAX_THINKING_CHARS) {
    return null
  }
  return turn.c === '' ? { r: role, x: turn.x } : { r: role, x: turn.x, c: turn.c }
}

/** 校验并收敛外部载荷：结构不对返回 null，字段超限截断 */
export const normalizeSharePayload = (value: unknown): SharedPayload | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const data = value as Record<string, unknown>
  if (data.v !== SHARE_PAYLOAD_VERSION || !Array.isArray(data.m) || data.m.length === 0) {
    return null
  }
  if (data.m.length > SHARE_MAX_TURNS) {
    return null
  }
  const messages: SharedTurn[] = []
  for (const item of data.m) {
    const turn = normalizeTurn(item)
    if (!turn) {
      return null
    }
    messages.push(turn)
  }
  const title = typeof data.t === 'string' ? data.t.trim().slice(0, SHARE_MAX_TITLE_CHARS) : ''
  const at = typeof data.at === 'number' && Number.isFinite(data.at) ? data.at : 0
  const expiresAt =
    typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt) && data.expiresAt > 0
      ? data.expiresAt
      : undefined
  return {
    v: SHARE_PAYLOAD_VERSION,
    t: title,
    at,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    m: messages,
  }
}

export const decodeSharePayload = (encoded: string): SharedPayload | null => {
  const flag = encoded.slice(0, 1)
  const body = encoded.slice(1)
  if (flag !== COMPRESSED_FLAG && flag !== PLAIN_FLAG) {
    return null
  }
  const bytes = fromBase64Url(body)
  if (!bytes) {
    return null
  }
  let json: Uint8Array
  if (flag === COMPRESSED_FLAG) {
    try {
      json = inflateSync(bytes, { out: new Uint8Array(SHARE_MAX_JSON_BYTES) })
    } catch {
      return null
    }
    // 压缩流比预留缓冲区短，截掉尾部零字节
    const end = json.indexOf(0)
    json = end >= 0 ? json.subarray(0, end) : json
  } else {
    json = bytes
  }
  if (json.length > SHARE_MAX_JSON_BYTES) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(strFromU8(json))
  } catch {
    return null
  }
  return normalizeSharePayload(parsed)
}

const blockText = (block: ReplyBlock): string => {
  if (block.type === 'text') {
    return block.text
  }
  if (block.type === 'thinking') {
    return block.thinking
  }
  return ''
}

const joinBlocks = (blocks: readonly ReplyBlock[], type: ReplyBlock['type']): string =>
  blocks
    .filter((block) => block.type === type)
    .map(blockText)
    .join('')

/**
 * 把可见消息转成分享段。selected 为 null 时分享全部；否则只取这些用户消息
 * 开启的轮次（用户消息 + 其后的助手回复）。
 */
export const shareTurns = (
  messages: readonly Message[],
  selected: ReadonlySet<string> | null
): SharedTurn[] => {
  const turns: SharedTurn[] = []
  let currentRound: string | null = null
  for (const message of messages) {
    if (message.role === 'user') {
      currentRound = message.id
      if (selected !== null && !selected.has(message.id)) {
        continue
      }
      if (message.content !== '') {
        turns.push({ r: 'u', x: message.content })
      }
      continue
    }
    if (selected !== null && (currentRound === null || !selected.has(currentRound))) {
      continue
    }
    const text = joinBlocks(message.blocks, 'text')
    if (text === '') {
      continue
    }
    const thinking = joinBlocks(message.blocks, 'thinking')
    turns.push(thinking === '' ? { r: 'a', x: text } : { r: 'a', x: text, c: thinking })
  }
  return turns
}

/**
 * 加密分享用：直接返回压缩后的字节，不再套 base64。
 * 加密在压缩之后做，密文体量最小。
 */
export const packSharePayload = (payload: SharedPayload): Uint8Array =>
  deflateSync(strToU8(JSON.stringify(payload)), { level: 9 })

/** 解密后还原载荷；字节不是合法压缩 JSON 时返回 null */
export const unpackSharePayload = (bytes: Uint8Array): SharedPayload | null => {
  if (bytes.length === 0 || bytes.length > SHARE_MAX_JSON_BYTES) {
    return null
  }
  try {
    return normalizeSharePayload(JSON.parse(strFromU8(inflateSync(bytes))))
  } catch {
    return null
  }
}

export const buildSharePayload = (
  title: string,
  turns: readonly SharedTurn[],
  now = Date.now(),
  expiresAt?: number
): SharedPayload => ({
  v: SHARE_PAYLOAD_VERSION,
  t: title.trim().slice(0, SHARE_MAX_TITLE_CHARS),
  at: now,
  ...(expiresAt === undefined || expiresAt <= 0 ? {} : { expiresAt }),
  m: [...turns],
})

/** 分享页标题回退：没有标题时用第一段提问的前 40 字 */
export const sharedTitle = (payload: SharedPayload, fallback: string): string => {
  if (payload.t !== '') {
    return payload.t
  }
  const first = payload.m.find((turn) => turn.r === 'u')
  if (!first) {
    return fallback
  }
  const text = first.x.replace(/\s+/g, ' ').trim()
  return text === '' ? fallback : text.slice(0, 40)
}
