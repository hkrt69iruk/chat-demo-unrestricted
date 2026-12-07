/**
 * SillyTavern 世界书 JSON 导出格式的编解码（2.7.45 酒馆模式）。
 * 对齐 ST「World Info」导出：顶层 {name?, entries: {id: {...}}}，
 * 也兼容 {entries: [...]} 数组形态。纯逻辑，不依赖 DOM。
 */
import { TAVERN_LIMITS, type LoreBook, type LoreEntry } from './types.js'

const toStr = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : ''

const toBool = (value: unknown): boolean => value === true || value === 1

const toKeys = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim().slice(0, TAVERN_LIMITS.KEY))
      .filter((item) => item !== '')
      .slice(0, TAVERN_LIMITS.KEYS_PER_ENTRY)
  }
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      .map((item) => item.trim().slice(0, TAVERN_LIMITS.KEY))
      .slice(0, TAVERN_LIMITS.KEYS_PER_ENTRY)
  }
  return []
}

const toId = (value: unknown, index: number): string => {
  const raw = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  return raw !== '' ? raw.slice(0, 40) : `w${Date.now().toString(36)}-${index}`
}

const clampNum = (value: unknown, min: number, max: number, fallback: number): number => {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) {
    return fallback
  }
  return Math.min(Math.max(Math.round(num), min), max)
}

/** 单条 ST WorldInfoEntry → LoreEntry；无正文返回 null */
export const stEntryToLore = (raw: unknown, index: number): LoreEntry | null => {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const item = raw as Record<string, unknown>
  const content = typeof item.content === 'string' ? item.content : ''
  if (content.trim() === '') {
    return null
  }
  // ST position：0/1 = 并入定义（before/after defs），2 = at depth，3 = flat（视作 defs）
  const position = item.position === 2 ? 'depth' : 'defs'
  const entry: LoreEntry = {
    id: toId(item.uid, index),
    keys: toKeys(item.keys),
    secondaryKeys: toKeys(item.secondary_keys),
    comment: toStr(item.comment, TAVERN_LIMITS.NAME),
    content: content.slice(0, TAVERN_LIMITS.ENTRY_CONTENT),
    constant: toBool(item.constant),
    selective: toBool(item.selective),
    caseSensitive: toBool(item.case_sensitive),
    wholeWord: item.match_whole_words === undefined ? true : toBool(item.match_whole_words),
    useRegex: toBool(item.use_regex),
    order: clampNum(item.insertion_order, 0, 999, 100),
    depth: clampNum(item.depth, 1, TAVERN_LIMITS.DEPTH_MAX, 4),
    position,
    enabled: toBool(item.enabled),
  }
  const probability = clampNum(item.probability, 0, 100, 100)
  if (probability < 100) {
    entry.probability = probability
  }
  const group = toStr(item.group, TAVERN_LIMITS.NAME)
  if (group !== '') {
    entry.group = group
    const gw = clampNum(item.group_weight ?? item.groupWeight, 0, 100, 100)
    if (gw !== 100) {
      entry.groupWeight = gw
    }
  }
  for (const key of ['sticky', 'cooldown', 'delay'] as const) {
    const value = clampNum(item[key], 0, 100, 0)
    if (value > 0) {
      entry[key] = value
    }
  }
  return entry
}

/** ST 世界书导出 JSON → LoreBook；解析失败返回 null */
export const parseStWorldbook = (json: unknown): LoreBook | null => {
  if (typeof json !== 'object' || json === null) {
    return null
  }
  const root = json as Record<string, unknown>
  const rawEntries = root.entries
  const rows: unknown[] = []
  if (Array.isArray(rawEntries)) {
    rows.push(...rawEntries)
  } else if (typeof rawEntries === 'object' && rawEntries !== null) {
    rows.push(...Object.values(rawEntries))
  }
  const entries: LoreEntry[] = []
  for (const [index, row] of rows.entries()) {
    if (entries.length >= TAVERN_LIMITS.ENTRIES_PER_BOOK) {
      break
    }
    const entry = stEntryToLore(row, index)
    if (entry) {
      entries.push(entry)
    }
  }
  if (!entries.length) {
    return null
  }
  return {
    id: `b${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: toStr(root.name, TAVERN_LIMITS.BOOK_NAME) || 'World Book',
    entries,
    recursive: toBool(root.recursive_filter) || toBool(root.recursive),
    scanDepth: clampNum(root.scan_depth, 1, 10, 2),
    budgetTokens: clampNum(root.token_budget ?? root.budgetTokens, 100, 32000, 1024),
  }
}

/** LoreBook → ST 导出形态（字段名对齐 ST，便于导回） */
export const loreBookToSt = (book: LoreBook): Record<string, unknown> => ({
  name: book.name,
  scan_depth: book.scanDepth,
  token_budget: book.budgetTokens,
  recursive_filter: book.recursive,
  entries: Object.fromEntries(
    book.entries.map((entry, index) => [
      String(index),
      {
        uid: entry.id,
        keys: entry.keys,
        secondary_keys: entry.secondaryKeys,
        comment: entry.comment,
        content: entry.content,
        constant: entry.constant,
        selective: entry.selective,
        case_sensitive: entry.caseSensitive,
        match_whole_words: entry.wholeWord ? 1 : 0,
        use_regex: entry.useRegex ? 1 : 0,
        insertion_order: entry.order,
        enabled: entry.enabled,
        position: entry.position === 'depth' ? 2 : 0,
        depth: entry.depth,
        probability: entry.probability ?? 100,
        group: entry.group ?? '',
        group_weight: entry.groupWeight ?? 100,
        sticky: entry.sticky ?? 0,
        cooldown: entry.cooldown ?? 0,
        delay: entry.delay ?? 0,
      },
    ])
  ),
})
