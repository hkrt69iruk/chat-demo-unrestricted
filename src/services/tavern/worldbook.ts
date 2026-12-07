/**
 * 世界书（World Info / lorebook）关键词激活引擎（酒馆模式移植，纯前端）。
 *
 * 语义对齐 SillyTavern（AGPL-3.0，https://github.com/SillyTavern/SillyTavern）世界书的实用子集：
 * 关键词/正则激活、selective 副键组合、整词匹配、常量条目、order 优先级、
 * 递归激活（轮数受限）、注入预算截断与注入块格式化。
 *
 * 纯函数模块：只依赖 ./types.js 的类型契约，不 import 任何其它 service；
 * token 估算通过 estimate 参数注入，缺省实现见 estimateTokens。
 */

import { TAVERN_LIMITS } from './types.js'
import type { LoreBook, LoreEntry, LoreHit } from './types.js'

/** entryMatches 的命中结果（key = 触发它的第一个关键词；常量条目为空串） */
export type EntryMatch = { hit: true; key: string }

/**
 * matchLore 的可选参数。estimate 用于递归回灌时的扫描文本封顶（缺省用本模块 estimateTokens）；
 * now 预留给未来的时效/定时激活扩展，当前引擎不消费。
 */
export type MatchLoreOptions = {
  estimate?: (s: string) => number
  now?: number
  /** 概率掷骰随机源（2.7.46）；缺省 Math.random */
  rng?: () => number
}

export type LoreStats = { total: number; enabled: number; constants: number; regex: number }

export type AssembledLore = { defs: LoreHit[]; depth: LoreHit[]; dropped: number }

/** 递归激活：初始扫描之外最多再迭代 2 轮（A→B→C 链上 C 可在第 2 轮命中） */
const RECURSION_ROUNDS = 2
/** assembleLore 每条命中的固定开销（包裹标签/分隔符的估算 token） */
const LORE_LINE_OVERHEAD = 8
/** formatLoreBlock 默认小标题 */
const DEFAULT_LORE_HEADER = '【世界设定】'

// ---------- 兜底转换 ----------

const toStr = (value: unknown, max: number): string => {
  if (typeof value === 'string') {
    return value.slice(0, max)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value).slice(0, max)
  }
  return ''
}

const toBool = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === 'boolean') {
    return value
  }
  if (value === undefined || value === null || value === '') {
    return fallback
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value !== 0 : fallback
  }
  if (typeof value === 'string') {
    return !(value === 'false' || value === '0')
  }
  return Boolean(value)
}

const toInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) {
    return fallback
  }
  return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * 关键词列表：数组逐项、字符串按逗号分隔（ST 导出里 keys 常为 "a,b,c"）。
 * 各项 trim、去空、单键 ≤ KEY(120)、条数 ≤ KEYS_PER_ENTRY(20)。
 */
const toKeys = (value: unknown): string[] => {
  const raw: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : []
  const out: string[] = []
  for (const item of raw) {
    const trimmed = toStr(item, Infinity).trim()
    if (trimmed) {
      out.push(trimmed.slice(0, TAVERN_LIMITS.KEY))
    }
    if (out.length >= TAVERN_LIMITS.KEYS_PER_ENTRY) {
      break
    }
  }
  return out
}

// ---------- 归一化 ----------

/** 条目归一化：字段兜底 + 上限裁剪；非对象输入返回 null。 */
export const normalizeEntry = (raw: unknown): LoreEntry | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const item = raw as Record<string, unknown>
  const entry: LoreEntry = {
    id: toStr(item.id, TAVERN_LIMITS.NAME),
    keys: toKeys(item.keys ?? item.key),
    secondaryKeys: toKeys(item.secondaryKeys ?? item.secondary_keys),
    comment: toStr(item.comment, TAVERN_LIMITS.NAME),
    content: toStr(item.content, TAVERN_LIMITS.ENTRY_CONTENT),
    constant: toBool(item.constant, false),
    selective: toBool(item.selective, false),
    caseSensitive: toBool(item.caseSensitive, false),
    // ST 默认整词匹配
    wholeWord: toBool(item.wholeWord, true),
    useRegex: toBool(item.useRegex, false),
    order: toInt(item.order, 0, 0, 999),
    depth: toInt(item.depth, 0, 0, TAVERN_LIMITS.DEPTH_MAX),
    position: item.position === 'depth' ? 'depth' : 'defs',
    enabled: toBool(item.enabled, true),
  }
  // 触发模拟扩展（2.7.46，rolecard-editor 移植）：缺省字段一律不落键，旧数据行为不变
  const probability = optionalInt(item.probability, 0, 100)
  if (probability !== undefined && probability < 100) {
    entry.probability = probability
  }
  const group = typeof item.group === 'string' ? item.group.trim().slice(0, TAVERN_LIMITS.NAME) : ''
  if (group !== '') {
    entry.group = group
    const gw = optionalInt(item.groupWeight, 0, 100)
    if (gw !== undefined && gw !== 100) {
      entry.groupWeight = gw
    }
  }
  for (const key of ['sticky', 'cooldown', 'delay'] as const) {
    const value = optionalInt(item[key], 0, 100)
    if (value !== undefined && value > 0) {
      entry[key] = value
    }
  }
  return entry
}

/** 可选整数：缺失/非法返回 undefined，合法则钳到 [min,max] */
function optionalInt(value: unknown, min: number, max: number): number | undefined {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN
  if (!Number.isFinite(n)) {
    return undefined
  }
  return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * 世界书归一化：entries 必须为数组（缺失视为非法），逐条 normalizeEntry、坏条目丢弃、
 * 条数 ≤ ENTRIES_PER_BOOK(512)；无 id 的条目补顺序 id，保证激活去重有意义。
 */
export const normalizeBook = (raw: unknown): LoreBook | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const item = raw as Record<string, unknown>
  if (!Array.isArray(item.entries)) {
    return null
  }
  const entries: LoreEntry[] = []
  for (const [index, entry] of item.entries.entries()) {
    if (entries.length >= TAVERN_LIMITS.ENTRIES_PER_BOOK) {
      break
    }
    const normalized = normalizeEntry(entry)
    if (normalized) {
      if (!normalized.id) {
        normalized.id = `entry-${index}`
      }
      entries.push(normalized)
    }
  }
  return {
    id: toStr(item.id, TAVERN_LIMITS.NAME),
    name: toStr(item.name, TAVERN_LIMITS.BOOK_NAME),
    entries,
    recursive: toBool(item.recursive, false),
    scanDepth: toInt(item.scanDepth, 2, 1, 10),
    budgetTokens: toInt(item.budgetTokens, 1024, 100, 32000),
  }
}

// ---------- 关键词匹配 ----------

const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/

/** ASCII 词字符：字母数字下划线（决定 \b 风格边界） */
const isAsciiWord = (ch: string): boolean =>
  (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '_'

const isCjk = (ch: string): boolean => CJK_PATTERN.test(ch)

/** 词字符（含 CJK，供语义参考；边界判定见 isBoundary） */
const isWordChar = (ch: string): boolean => isAsciiWord(ch) || isCjk(ch)

/**
 * 整词匹配的词边界判定。ST 用 /\b/，但 JS 正则里 CJK 不算词字符，中文关键词
 * 形同子串匹配、中英夹杂（如「Hello爱丽丝」）又会误命中，对中文实际不可靠。
 * 本实现取「非字母数字即边界」规则并显式处理 CJK：
 * - 紧邻 CJK 一律算命中词边界（「我爱爱丽丝」可命中「爱丽丝」，「爱cat」可命中「cat」）；
 * - 紧邻 ASCII 字母数字/下划线不算边界（cat 不命中 category / cats / cat_x）。
 */
const isBoundary = (text: string, index: number): boolean => {
  if (index < 0 || index >= text.length) {
    return true
  }
  const ch = text[index]
  if (isCjk(ch)) {
    return true
  }
  return !isWordChar(ch)
}

type KeywordFlags = { caseSensitive: boolean; wholeWord: boolean; useRegex: boolean }

/** 单关键词命中判定；useRegex 非法正则退回字面量，绝不抛错。 */
const matchKeyword = (key: string, text: string, flags: KeywordFlags): boolean => {
  if (!key) {
    return false
  }
  if (flags.useRegex) {
    try {
      // 无内建 flag；caseSensitive 决定是否加 i。正则自带边界语义，用户自管 \b。
      return new RegExp(key, flags.caseSensitive ? '' : 'i').test(text)
    } catch {
      // 非法正则 → 落到下面的字面量匹配
    }
  }
  const needle = flags.caseSensitive ? key : key.toLowerCase()
  const hay = flags.caseSensitive ? text : text.toLowerCase()
  if (!flags.wholeWord) {
    return hay.includes(needle)
  }
  let from = 0
  while (from + needle.length <= hay.length) {
    const at = hay.indexOf(needle, from)
    if (at < 0) {
      return false
    }
    if (isBoundary(text, at - 1) && isBoundary(text, at + needle.length)) {
      return true
    }
    from = at + 1
  }
  return false
}

/**
 * 条目激活判定：命中返回触发它的第一个主键。
 * - keys 空 → 非 constant 不匹配；constant 空键条目命中（key=''）。
 * - selective 且 secondaryKeys 非空 → 需任一主键 AND 任一副键命中；
 *   主键命中但副键全不中 → 不激活。selective 但副键空 → 退化为普通匹配。
 */
export const entryMatches = (entry: LoreEntry, scanText: string): EntryMatch | null => {
  const text = typeof scanText === 'string' ? scanText : ''
  const keys = Array.isArray(entry.keys) ? entry.keys : []
  if (keys.length === 0) {
    return entry.constant ? { hit: true, key: '' } : null
  }
  const flags: KeywordFlags = {
    caseSensitive: entry.caseSensitive === true,
    wholeWord: entry.wholeWord !== false,
    useRegex: entry.useRegex === true,
  }
  const primary = keys.find((key) => matchKeyword(key, text, flags))
  if (primary === undefined) {
    return null
  }
  const secondaryKeys = Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : []
  if (entry.selective === true && secondaryKeys.length > 0) {
    if (!secondaryKeys.some((key) => matchKeyword(key, text, flags))) {
      return null
    }
  }
  return { hit: true, key: primary }
}

// ---------- 激活扫描 ----------

/** 粗略 token 估算：CJK 字符 ×1，其余字符数 ÷3.5 向上取整。 */
export const estimateTokens = (s: string): number => {
  const text = typeof s === 'string' ? s : ''
  let cjk = 0
  for (const ch of text) {
    if (isCjk(ch)) {
      cjk++
    }
  }
  return cjk + Math.ceil((text.length - cjk) / 3.5)
}

/** 递归回灌后扫描文本的估算 token 上限（防病态内容撑爆扫描） */
const MAX_SCAN_TOKENS = 32000

/** 带内部排序元数据的命中（comment 透出给 formatLoreBlock 当词条名） */
type ScanHit = LoreHit & {
  comment: string
  bookIdx: number
  entryIdx: number
  group: string
  groupWeight: number
}

/**
 * 跨书激活扫描：跳过 enabled=false 的条目；constant 条目必中（key=''）；
 * book.recursive 时把本轮新激活（且来自递归书）的正文追加进扫描文本再跑，
 * 最多 RECURSION_ROUNDS 轮迭代（回灌后文本按 opts.estimate 缺省本模块估算封顶），
 * 同一 entryId 只触发一次。
 * 结果按 order 降序、同 order 按 books 原序再条目原序，再按 entryId 去重。
 */
export const matchLore = (
  books: LoreBook[],
  scanText: string,
  opts?: MatchLoreOptions
): LoreHit[] => {
  const list = Array.isArray(books) ? books : []
  const anyRecursive = list.some((book) => book && book.recursive === true)
  const maxRounds = anyRecursive ? RECURSION_ROUNDS : 0
  const est = typeof opts?.estimate === 'function' ? opts.estimate : estimateTokens
  const hits: ScanHit[] = []
  const seen = new Set<string>()
  let text = typeof scanText === 'string' ? scanText : ''

  for (let round = 0; round <= maxRounds; round++) {
    const fresh: string[] = []
    for (let bookIdx = 0; bookIdx < list.length; bookIdx++) {
      const book = list[bookIdx]
      if (!book) {
        continue
      }
      const bookName = typeof book.name === 'string' ? book.name : ''
      const entries = Array.isArray(book.entries) ? book.entries : []
      for (let entryIdx = 0; entryIdx < entries.length; entryIdx++) {
        const entry = entries[entryIdx]
        if (!entry || entry.enabled === false) {
          continue
        }
        if (seen.has(entry.id)) {
          continue
        }
        let key: string | null = null
        if (entry.constant === true) {
          key = ''
        } else {
          const match = entryMatches(entry, text)
          if (match) {
            key = match.key
          }
        }
        if (key === null) {
          continue
        }
        seen.add(entry.id)
        // 概率掷骰（2.7.46，rolecard-editor 语义）：<100 时命中后按概率决定激活
        const probability =
          typeof entry.probability === 'number' && Number.isFinite(entry.probability)
            ? Math.min(100, Math.max(0, entry.probability))
            : 100
        if (probability < 100 && (opts?.rng ?? Math.random)() * 100 >= probability) {
          continue
        }
        hits.push({
          entryId: entry.id,
          bookName,
          key,
          content: typeof entry.content === 'string' ? entry.content : '',
          position: entry.position === 'depth' ? 'depth' : 'defs',
          depth: typeof entry.depth === 'number' ? entry.depth : 0,
          order: typeof entry.order === 'number' ? entry.order : 0,
          comment: typeof entry.comment === 'string' ? entry.comment : '',
          bookIdx,
          entryIdx,
          group: typeof entry.group === 'string' ? entry.group : '',
          groupWeight:
            typeof entry.groupWeight === 'number' && Number.isFinite(entry.groupWeight)
              ? entry.groupWeight
              : 100,
        })
        // 只允许递归书的正文回灌扫描文本
        if (book.recursive === true && key !== '' && entry.content) {
          fresh.push(entry.content)
        }
      }
    }
    if (round >= maxRounds || fresh.length === 0) {
      break
    }
    const seed = fresh.join('\n')
    if (est(text) + est(seed) > MAX_SCAN_TOKENS) {
      break
    }
    text += (text ? '\n' : '') + seed
  }

  const sorted = hits.sort(
    (a, b) => b.order - a.order || a.bookIdx - b.bookIdx || a.entryIdx - b.entryIdx
  )
  // 包含组竞争（2.7.46，rolecard-editor 语义）：同组一轮内只激活一条——
  // 组权重高者胜，平局沿用排序（order 降序 → 原序）
  const groupBest = new Map<string, ScanHit>()
  for (const hit of sorted) {
    if (hit.group === '') {
      continue
    }
    const current = groupBest.get(hit.group)
    if (!current || hit.groupWeight > current.groupWeight) {
      groupBest.set(hit.group, hit)
    }
  }
  const out: (LoreHit & { comment: string })[] = []
  const emitted = new Set<string>()
  for (const hit of sorted) {
    if (emitted.has(hit.entryId)) {
      continue
    }
    if (hit.group !== '' && groupBest.get(hit.group)?.entryId !== hit.entryId) {
      continue
    }
    emitted.add(hit.entryId)
    out.push({
      entryId: hit.entryId,
      bookName: hit.bookName,
      key: hit.key,
      content: hit.content,
      position: hit.position,
      depth: hit.depth,
      order: hit.order,
      comment: hit.comment,
    })
  }
  return out
}

// ---------- 预算与注入 ----------

/**
 * 按给定顺序吃注入预算：每条成本 = estimate(content) + 固定 8；
 * 一旦某条超预算即停止（不跳过继续），剩余全部计入 dropped。
 * 按 position 分流 defs / depth。多本书的全局预算由调用方决定。
 */
export const assembleLore = (
  hits: LoreHit[],
  budgetTokens: number,
  estimate?: (s: string) => number
): AssembledLore => {
  const list = Array.isArray(hits) ? hits : []
  const est = typeof estimate === 'function' ? estimate : estimateTokens
  const budget = Number.isFinite(budgetTokens) ? Math.max(0, budgetTokens) : 0
  const defs: LoreHit[] = []
  const depth: LoreHit[] = []
  let used = 0
  let dropped = 0
  for (let i = 0; i < list.length; i++) {
    const hit = list[i]
    const content = hit && typeof hit.content === 'string' ? hit.content : ''
    const cost = est(content) + LORE_LINE_OVERHEAD
    if (used + cost > budget) {
      dropped = list.length - i
      break
    }
    used += cost
    if (hit.position === 'depth') {
      depth.push(hit)
    } else {
      defs.push(hit)
    }
  }
  return { defs, depth, dropped }
}

/**
 * 拼注入文本：默认小标题「【世界设定】」，条目之间空行分隔；
 * comment（词条名）非空才带 `[词条名] ` 前缀。空命中返回空串。
 */
export const formatLoreBlock = (hits: LoreHit[], header?: string): string => {
  const list = Array.isArray(hits) ? hits : []
  const lines: string[] = []
  for (const hit of list) {
    if (!hit) {
      continue
    }
    const comment = (hit as { comment?: unknown }).comment
    const label = typeof comment === 'string' ? comment.trim() : ''
    const content = typeof hit.content === 'string' ? hit.content : ''
    const line = label ? `[${label}] ${content}` : content
    if (line.trim()) {
      lines.push(line)
    }
  }
  if (lines.length === 0) {
    return ''
  }
  const head = header === undefined ? DEFAULT_LORE_HEADER : toStr(header, Infinity)
  const body = lines.join('\n\n')
  return head ? `${head}\n\n${body}` : body
}

/** 书级统计（界面展示用）。 */
export const bookStats = (book: LoreBook | null | undefined): LoreStats => {
  const entries = Array.isArray(book?.entries) ? book.entries : []
  let enabled = 0
  let constants = 0
  let regex = 0
  for (const entry of entries) {
    if (entry?.enabled) {
      enabled++
    }
    if (entry?.constant) {
      constants++
    }
    if (entry?.useRegex) {
      regex++
    }
  }
  return { total: entries.length, enabled, constants, regex }
}
