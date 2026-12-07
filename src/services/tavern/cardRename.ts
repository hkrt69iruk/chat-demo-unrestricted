/**
 * 角色改名与批量查找替换（酒馆模式「改名与版本对比」，纯前端）。
 *
 * Adapted from rolecard-editor (MIT, Copyright (c) 2026 axxdllw)
 * https://github.com/axxdllw/rolecard-editor
 * —— 移植 src/core/card/mirror.ts 的思路（一次编辑要同步所有承载同一个名字的载体）
 * 与 src/core/card/compare.ts 的不可变约定（返回新对象、绝不改入参）：
 * 改名不是只改 name —— 描述、性格、场景、开场白、示例对话、系统提示词、创作者备注、
 * 标签，以及世界书条目的关键词 / 副关键词 / 备注名 / 正文 / 书名都要一起跟上，
 * 否则卡里会出现「一半 Aria 一半 艾瑞亚」的脏状态（源里镜像字段不同步正是这类问题）。
 *
 * 按本项目 src/services/tavern/types.ts 契约做的适配与裁剪：
 *  · TavernCard 已拍平，镜像同步问题不存在；改名目标即卡自身字段集合，
 *    字段清单与 cardCompare.CARD_TEXT_FIELDS 对齐（额外含 firstMes / alternateGreetings / tags）。
 *  · 世界书是独立 LoreBook（card.bookId 关联），所以 book 侧改名单独成函数，
 *    由 renameEverywhere 组合；RenameScope 让 UI 能勾选「只改卡 / 只改书」。
 *  · avatar 是 data URL、id / spec / createdAt / updatedAt 是元数据，不参与改名。
 *  · 长度上限由持久化层 tavernStore.normalizeCardInput / normalizeBookInput 统一裁剪，
 *    本模块只替换文本，不做截断。
 *
 * 匹配口径：改名一律「大小写敏感 + 非重叠 + 全量替换」；
 * findReplace 另开放开成 大小写开关 / 只替换首个 / 正则（非法正则回退字面量，与
 * types.ts 里 LoreEntry.useRegex「非法正则退回字面量」的既有语义一致）。
 * 纯函数模块：只有类型依赖（`import type`），无 DOM、无存储、无副作用。
 */

import type { LoreBook, LoreEntry, TavernCard } from './types.js'

/** 改名作用域：卡主体字段 / 世界书；默认两者都开（UI 两个勾选框） */
export type RenameScope = { card: boolean; book: boolean }

/** 参与改名的卡文本字段（全部 string，逐个整串替换） */
const CARD_RENAME_FIELDS = [
  'name',
  'description',
  'personality',
  'scenario',
  'firstMes',
  'mesExample',
  'systemPrompt',
  'creatorNotes',
] as const

/** 替换结果：text 恒为新串或原串；hits 为实际替换次数 */
export type ReplaceResult = { text: string; hits: number }

/** 归一化改名参数：from / to 各自 trim，空 from 或两端相同视为无需处理 */
function normalizePair(from: string, to: string): { from: string; to: string } | null {
  const needle = from.trim()
  const replacement = to.trim()
  if (needle === '' || needle === replacement) {
    return null
  }
  return { from: needle, to: replacement }
}

/**
 * 非重叠、大小写可选的子串替换。命中 0 次时原样返回（不产生新字符串）。
 * 大小写不敏感时按 lowercased 视图定位（ASCII / CJK 场景下长度一致）。
 */
function replaceLiteral(
  text: string,
  from: string,
  to: string,
  caseSensitive: boolean,
  all: boolean
): ReplaceResult {
  if (from === '') {
    return { text, hits: 0 }
  }
  const haystack = caseSensitive ? text : text.toLowerCase()
  const needle = caseSensitive ? from : from.toLowerCase()
  let hits = 0
  let cursor = 0
  let out = ''
  for (;;) {
    const at = haystack.indexOf(needle, cursor)
    if (at < 0) {
      break
    }
    out += text.slice(cursor, at) + to
    cursor = at + needle.length
    hits += 1
    if (!all) {
      break
    }
  }
  if (hits === 0) {
    return { text, hits: 0 }
  }
  return { text: out + text.slice(cursor), hits }
}

/** 非重叠计数（空 needle 直接 0，避免死循环） */
export function countOccurrences(haystack: string, needle: string): number {
  if (needle === '') {
    return 0
  }
  let hits = 0
  let cursor = 0
  for (;;) {
    const at = haystack.indexOf(needle, cursor)
    if (at < 0) {
      return hits
    }
    hits += 1
    cursor = at + needle.length
  }
}

/** 数一次正则命中（global 数全部，非 global 只看有无） */
function countRegexHits(text: string, re: RegExp): number {
  if (re.global) {
    const matches = text.match(re)
    return matches === null ? 0 : matches.length
  }
  return re.test(text) ? 1 : 0
}

export type FindReplaceOptions = {
  /** true = from 按正则解释；非法正则回退字面量匹配 */
  regex?: boolean
  /** 缺省 true（与 ST 默认一致） */
  caseSensitive?: boolean
  /** 缺省 true；false 只替换首个命中 */
  all?: boolean
}

/**
 * 通用查找替换（界面「查找 / 替换」面板用）。
 * 正则模式保留原生 $1 / $& 反向引用语义；正则非法时回退字面量，绝不抛异常。
 */
export function findReplace(
  text: string,
  from: string,
  to: string,
  opts?: FindReplaceOptions
): ReplaceResult {
  if (from === '') {
    return { text, hits: 0 }
  }
  const caseSensitive = opts?.caseSensitive ?? true
  const all = opts?.all ?? true
  if (opts?.regex === true) {
    let flags = caseSensitive ? '' : 'i'
    if (all) {
      flags += 'g'
    }
    let re: RegExp | null = null
    try {
      re = new RegExp(from, flags)
    } catch {
      re = null // 非法正则：落到下面的字面量分支
    }
    if (re !== null) {
      const hits = countRegexHits(text, re)
      if (hits === 0) {
        return { text, hits: 0 }
      }
      return { text: text.replace(re, to), hits }
    }
  }
  return replaceLiteral(text, from, to, caseSensitive, all)
}

/** 单串替换并累计命中（改名固定用「大小写敏感 + 全量」） */
function replaceInPlace(
  value: string,
  from: string,
  to: string,
  tally: (n: number) => void
): string {
  const result = replaceLiteral(value, from, to, true, true)
  tally(result.hits)
  return result.text
}

/**
 * 卡内改名：name / description / personality / scenario / firstMes /
 * alternateGreetings / mesExample / systemPrompt / creatorNotes / tags 全量覆盖。
 * 返回新对象，入参不变；from 空、from===to、或 scope.card 关闭时原样返回 hits 0。
 */
export function renameInCard(
  card: TavernCard,
  from: string,
  to: string,
  scope?: RenameScope
): { card: TavernCard; hits: number } {
  if (scope !== undefined && scope.card === false) {
    return { card, hits: 0 }
  }
  const pair = normalizePair(from, to)
  if (pair === null) {
    return { card, hits: 0 }
  }
  let hits = 0
  const tally = (n: number): void => {
    hits += n
  }
  const next: TavernCard = { ...card }
  for (const key of CARD_RENAME_FIELDS) {
    const result = replaceLiteral(card[key], pair.from, pair.to, true, true)
    hits += result.hits
    next[key] = result.text
  }
  next.alternateGreetings = card.alternateGreetings.map((value) =>
    replaceInPlace(value, pair.from, pair.to, tally)
  )
  next.tags = card.tags.map((value) => replaceInPlace(value, pair.from, pair.to, tally))
  return { card: next, hits }
}

/** 条目改名：keys / secondaryKeys / comment / content 逐项替换，只改命中的条目 */
function renameEntry(
  entry: LoreEntry,
  from: string,
  to: string
): { entry: LoreEntry; hits: number } {
  let hits = 0
  const tally = (n: number): void => {
    hits += n
  }
  const keys = entry.keys.map((value) => replaceInPlace(value, from, to, tally))
  const secondaryKeys = entry.secondaryKeys.map((value) => replaceInPlace(value, from, to, tally))
  const comment = replaceInPlace(entry.comment, from, to, tally)
  const content = replaceInPlace(entry.content, from, to, tally)
  if (hits === 0) {
    return { entry, hits: 0 }
  }
  return { entry: { ...entry, keys, secondaryKeys, comment, content }, hits }
}

/**
 * 世界书改名：书名 name 与每条的 keys / secondaryKeys / comment / content。
 * 返回新对象（未命中的条目保持原引用，方便 UI diff）；from 空或两端相同 → 原样返回。
 */
export function renameInBook(
  book: LoreBook,
  from: string,
  to: string
): { book: LoreBook; hits: number } {
  const pair = normalizePair(from, to)
  if (pair === null) {
    return { book, hits: 0 }
  }
  const nameResult = replaceLiteral(book.name, pair.from, pair.to, true, true)
  let hits = nameResult.hits
  const entries = book.entries.map((entry) => {
    const result = renameEntry(entry, pair.from, pair.to)
    hits += result.hits
    return result.entry
  })
  return {
    book: { ...book, name: nameResult.text, entries },
    hits,
  }
}

/**
 * 一次改到所有承载名字的地方：卡 + 世界书。
 * book 传该卡的内嵌书（card.bookId 关联的那本）时，返回结果的 `book` 与入参同键，
 * 调用方拿 { card, book } 直接回写存储即可；book 为空时透传 null。
 * hits = 两侧命中数之和（scope 可按侧关闭）。
 */
export function renameEverywhere(
  card: TavernCard,
  book: LoreBook | null | undefined,
  from: string,
  to: string,
  scope?: RenameScope
): { card: TavernCard; book: LoreBook | null; hits: number } {
  const cardResult =
    scope !== undefined && scope.card === false ? { card, hits: 0 } : renameInCard(card, from, to)
  const skipBook =
    book === null || book === undefined || (scope !== undefined && scope.book === false)
  if (skipBook) {
    return {
      card: cardResult.card,
      book: book === undefined ? null : book,
      hits: cardResult.hits,
    }
  }
  const bookResult = renameInBook(book, from, to)
  return {
    card: cardResult.card,
    book: bookResult.book,
    hits: cardResult.hits + bookResult.hits,
  }
}
