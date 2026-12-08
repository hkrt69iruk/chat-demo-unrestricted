/**
 * SillyTavern 正则脚本导入（2.7.49 深度移植第四波，需求1-4）。
 *
 * ST 的「导出设置」是一个 settings 大 JSON，正则脚本挂在 `regex_scripts` 字段下，
 * 形态有两种（都见过）：
 * - 对象映射：`{ id: { id, name, pattern, replace, minDepth, maxDepth, markdownOnly,
 *   promptOnly, runOnEdit, triggers } }`
 * - 数组：`[ {…}, {…} ]`
 * 本模块把这份脏输入映射成项目内的 {@link RegexScript}，交给 UI 逐条 `upsertRegexScript` 落库。
 *
 * 字段映射口径（与 ./regex.ts 的 normalizeRegexScript 共用上限与兜底）：
 * - `pattern`：ST 常把正则写成字面量串 `/foo/gimsuy`——带首尾斜杠时拆出源与标志；
 *   拆不出 / 编译失败（含空串）整条跳过并计数，绝不半截导入。
 * - `substitute` ← `replace`（兼容 `substitute` / `replaceString` 别名）。
 * - `scope` 由 `promptOnly` / `markdownOnly` 推断：promptOnly → 'prompt'，
 *   markdownOnly（非 promptOnly）→ 'response'，其余 → 'both'。
 *   （本项目回复侧不看 placement，见 regex.ts#applyResponseRegex 注释。）
 * - `placement` 默认 out = 'promptSend'；仅 markdownOnly（且非 promptOnly）判为界面侧 'display'。
 * - `minDepth` / `maxDepth` 原样透传（-1 = 不限，越界由 normalizeRegexScript 夹到 DEPTH_MAX）。
 * - `runOnEdit` / `triggers` 本项目没有对应执行时机，静默丢弃（不算跳过）。
 * - `id` 加 `st:` 前缀做命名空间隔离：重复导入同一份 settings 覆盖同一条，不会堆重复脚本。
 *
 * 纯函数模块：无 DOM、无 store 依赖，node 单测直接跑。
 */

import { compileRegex, normalizeRegexScript } from './regex.js'
import { TAVERN_LIMITS } from './types.js'
import type { RegexScript } from './types.js'

export type StRegexImportResult = {
  /** 通过校验、可直接落库的脚本（已 normalize，含上限裁剪） */
  scripts: RegexScript[]
  /** 跳过的条数：字段非法 / 正则编译失败 / 超出 max 上限 */
  skipped: number
  /** 源数据里识别到的脚本条数（scripts.length + skipped） */
  total: number
}

type PlainObject = Record<string, unknown>

const isObject = (value: unknown): value is PlainObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 字符串取值：非字符串归空串 */
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 布尔取值：只认布尔原值与 'true' / 'false' 字符串，其余 undefined（交给兜底） */
const flag = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') {
    return value
  }
  if (value === 'true') {
    return true
  }
  if (value === 'false') {
    return false
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value !== 0
  }
  return undefined
}

/**
 * 拆 ST 的正则字面量：`/source/flags` → { pattern: source, flags }；
 * 不像字面量（没有成对尾斜杠）时原样返回。尾斜杠后的标志可能非法，
 * 这里不校验标志白名单——normalizeRegexScript / compileRegex 会过滤，
 * 非法标志不会导致整条跳过（ST 的 flags 里常见 'm' / 's'，白名单已覆盖）。
 */
const unwrapLiteral = (raw: string): { pattern: string; flags: string } => {
  const match = /^\/([\s\S]+)\/([a-z]*)$/i.exec(raw.trim())
  if (!match || match[1] === '') {
    return { pattern: raw, flags: '' }
  }
  return { pattern: match[1], flags: match[2] }
}

/** 取 settings 里的 regex_scripts（或数组形态），拿不到返回空表 */
const readRawScripts = (value: unknown): unknown[] => {
  if (Array.isArray(value)) {
    return value
  }
  if (!isObject(value)) {
    return []
  }
  const settings = isObject(value.settings) ? (value.settings as PlainObject) : null
  const nested = settings?.regex_scripts
  const holder = value.regex_scripts ?? value.regexScripts ?? nested
  if (Array.isArray(holder)) {
    return holder
  }
  if (isObject(holder)) {
    // 对象映射形态：键即脚本 id
    return Object.entries(holder).map(([key, item]) =>
      isObject(item) ? { ...item, id: item.id ?? key } : item
    )
  }
  return []
}

/**
 * 导入 ST 正则脚本。
 * @param raw settings 大 JSON（或直接的 regex_scripts 对象 / 数组）
 * @param max 本次最多接收几条（默认 REGEX_SCRIPTS 全量）；超出部分计入 skipped
 */
export function parseStRegexScripts(
  raw: unknown,
  max: number = TAVERN_LIMITS.REGEX_SCRIPTS
): StRegexImportResult {
  const list = readRawScripts(raw)
  if (list.length === 0) {
    return { scripts: [], skipped: 0, total: 0 }
  }
  const cap = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0
  const scripts: RegexScript[] = []
  let skipped = 0
  for (const entry of list) {
    if (!isObject(entry)) {
      skipped += 1
      continue
    }
    const literal = unwrapLiteral(text(entry.pattern))
    const rawFlags = text(entry.flags) || literal.flags
    const promptOnly = flag(entry.promptOnly) === true
    const markdownOnly = flag(entry.markdownOnly) === true
    const id = text(entry.id).trim() || text(entry.scriptName).trim()
    // ST 的开关在老导出里是 disabled、新导出里是 enabled；都没有时按启用导入
    const enabledFlag = flag(entry.enabled)
    const disabledFlag = flag(entry.disabled)
    const candidate: unknown = {
      id: id === '' ? '' : `st:${id}`.slice(0, TAVERN_LIMITS.NAME),
      name: text(entry.name).trim() || id,
      enabled: enabledFlag ?? (disabledFlag === undefined ? true : !disabledFlag),
      pattern: literal.pattern,
      flags: rawFlags,
      substitute: text(entry.replace) || text(entry.substitute) || text(entry.replaceString),
      scope: promptOnly ? 'prompt' : markdownOnly ? 'response' : 'both',
      placement: markdownOnly && !promptOnly ? 'display' : 'promptSend',
      minDepth: entry.minDepth,
      maxDepth: entry.maxDepth,
      matchWholeMessage: false,
    }
    const normalized = normalizeRegexScript(candidate)
    if (!normalized || compileRegex(normalized) === null) {
      skipped += 1
      continue
    }
    if (scripts.length >= cap) {
      skipped += 1
      continue
    }
    scripts.push(normalized)
  }
  return { scripts, skipped, total: list.length }
}
