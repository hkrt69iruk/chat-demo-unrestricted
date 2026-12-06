/**
 * 酒馆（SillyTavern）风格正则脚本 / Find-Replace 引擎（纯前端移植，无 DOM、无存储依赖）。
 *
 * 概念对齐 SillyTavern（AGPL-3.0，https://github.com/SillyTavern/SillyTavern）的 Regex Scripts：
 * - `scope` 决定作用对象：prompt = 用户消息，response = 助手回复，both = 两者；
 * - `placement` 决定改写的是「发给模型的文本」（promptSend）还是「仅界面显示」（display）；
 * - `minDepth` / `maxDepth` 限定命中历史消息的深度（0 = 最新一条，-1 = 不限）；
 * - `matchWholeMessage` 为真时用 `^(?:pattern)$` 锚定整条消息，否则做子串替换。
 *
 * 替换模板（substitute）先经 ./macro.js 渲染宏（`{{user}}` / `{{char}}` 等），再交给
 * `String.prototype.replace`；renderMacro 只处理 `{{…}}` 不动 `$`，因此 `$1..$9` / `$&` /
 * `$$` 这些正则反向引用与转义在宏渲染后依旧由 replace 解释。
 *
 * 纯函数模块：只依赖 ./types.js 的契约与 ./macro.js 的渲染器，不 import 任何其它 service，
 * 也不反向依赖 store（脚本条数上限 REGEX_SCRIPTS 由持久化层裁剪）。
 * 所有导出对「未归一化的脏输入」保持容错：非法项整条跳过，绝不抛异常。
 */

import { renderMacro } from './macro.js'
import { TAVERN_LIMITS } from './types.js'
import type { MacroContext, RegexScript } from './types.js'

/** 本次替换的作用域（正则脚本自身用 scope，可取 'both'） */
export type RegexScope = 'prompt' | 'response'

/** applyRegexToText 的参数：作用域必填，宏上下文可省（省略时宏渲染为空串） */
export type RegexApplyOptions = {
  scope: RegexScope
  ctx?: MacroContext
}

/** 「不限深度」的哨兵值（与 RegexScript.minDepth / maxDepth 的注释一致） */
const DEPTH_UNLIMITED = -1

/** regexScriptSummary 里替换模板的展示长度上限 */
const SUMMARY_SUBSTITUTE = 20

/** 缺省宏上下文：{{char}} / {{user}} 等渲染为空串（与 renderMacro 的缺省语义一致） */
const EMPTY_MACRO_CTX: MacroContext = { charName: '', userName: '' }

// ---------- 兜底转换 ----------

/** 字符串兜底：字符串按 max 裁剪，有限数字转字符串后裁剪，其余空串 */
const toStr = (value: unknown, max: number): string => {
  if (typeof value === 'string') {
    return value.slice(0, max)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value).slice(0, max)
  }
  return ''
}

/** 布尔兜底：缺省（undefined / null / ''）走 fallback；'false' / '0' / 0 视为 false */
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

/**
 * 深度兜底：-1 保留「不限」语义，其余四舍五入后钳到 0..DEPTH_MAX。
 * 缺省（undefined / null / '' / 非数）按不限处理——归一化后的脚本默认作用于全部深度。
 */
const toDepth = (value: unknown): number => {
  if (value === undefined || value === null || value === '') {
    return DEPTH_UNLIMITED
  }
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) {
    return DEPTH_UNLIMITED
  }
  const rounded = Math.round(n)
  if (rounded === DEPTH_UNLIMITED) {
    return DEPTH_UNLIMITED
  }
  return Math.min(TAVERN_LIMITS.DEPTH_MAX, Math.max(0, rounded))
}

/** 标志过滤：只保留 REGEX_FLAGS（gimsuy）里的字符，并按首次出现顺序去重 */
const sanitizeFlags = (value: unknown): string => {
  if (typeof value !== 'string') {
    return ''
  }
  let out = ''
  for (const ch of value) {
    if (TAVERN_LIMITS.REGEX_FLAGS.includes(ch) && !out.includes(ch)) {
      out += ch
    }
  }
  return out
}

/** scope 兜底：非 'prompt' / 'response' 一律回落 'both'（含大小写不符与脏值） */
const toScope = (value: unknown): RegexScript['scope'] => {
  if (value === 'prompt' || value === 'response') {
    return value
  }
  return 'both'
}

/** placement 兜底：非 'display' 一律回落 'promptSend' */
const toPlacement = (value: unknown): RegexScript['placement'] =>
  value === 'display' ? 'display' : 'promptSend'

/** 脚本 id：'rx-' + 时间戳（36 进制）+ 6 位随机段（同毫秒内也不撞） */
const newScriptId = (): string => {
  const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
  return `rx-${Date.now().toString(36)}${rand}`
}

/** 脚本是否启用：布尔取原值，脏值按 normalizeRegexScript 的缺省口径视为启用 */
const isEnabled = (script: RegexScript): boolean => toBool(script.enabled, true)

/** 脚本 scope 是否覆盖目标作用域：完全相等或 'both' */
const scopeCovers = (scope: unknown, target: RegexScope): boolean =>
  scope === target || scope === 'both'

/** 宏上下文兜底：省略 / 脏值时用空上下文，保证 renderMacro 不抛 */
const macroCtx = (ctx: MacroContext | undefined): MacroContext => ctx ?? EMPTY_MACRO_CTX

// ---------- 归一化 ----------

/**
 * 正则脚本归一化：字段兜底 + 上限裁剪。
 *
 * 返回 null 的情况（整条丢弃，由持久化层过滤）：
 * - 输入不是对象（字符串 / 数字 / null / undefined）；
 * - pattern 不是字符串，或裁剪后为空白（空正则没有意义，且容易误伤全文）。
 *
 * 缺省口径：enabled = true、scope = 'both'、placement = 'promptSend'、
 * min/maxDepth = -1（不限）、matchWholeMessage = false、substitute = ''、
 * id 自动生成（持久化层按 id 去重，因此 id 必为非空字符串）。
 */
export function normalizeRegexScript(raw: unknown): RegexScript | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const item = raw as Record<string, unknown>
  const rawPattern = item.pattern
  if (typeof rawPattern !== 'string') {
    return null
  }
  const pattern = rawPattern.slice(0, TAVERN_LIMITS.REGEX_PATTERN)
  // 只用 trim 判空，保留原始 pattern（正则里的空白是有意义的）
  if (pattern.trim() === '') {
    return null
  }
  const id = toStr(item.id, TAVERN_LIMITS.NAME)
  return {
    id: id === '' ? newScriptId() : id,
    name: toStr(item.name, TAVERN_LIMITS.NAME),
    enabled: toBool(item.enabled, true),
    pattern,
    flags: sanitizeFlags(item.flags),
    substitute: toStr(item.substitute, TAVERN_LIMITS.REGEX_SUBSTITUTE),
    scope: toScope(item.scope),
    placement: toPlacement(item.placement),
    minDepth: toDepth(item.minDepth),
    maxDepth: toDepth(item.maxDepth),
    matchWholeMessage: toBool(item.matchWholeMessage, false),
  }
}

// ---------- 编译 ----------

/**
 * 由脚本构造 RegExp；非法正则（含非法标志）返回 null，调用方整条跳过。
 *
 * 口径说明：
 * - **不强加 'g'**——尊重用户设置的标志；缺 'g' 时 `String.replace` 只替换首个命中，
 *   这与 SillyTavern 的行为一致（要全局替换请自己勾 g）。构造前会对标志做一次
 *   过滤去重，避免脏数据里混入 gimsuy 之外的字符直接抛错。
 * - `matchWholeMessage` 为真时用 `^(?:pattern)$` 包裹，锚定整条消息；此时若标志无 'm'，
 *   多行文本必须整体完全匹配才命中（`$` 只认串尾）。
 */
export function compileRegex(script: RegexScript): RegExp | null {
  if (!script || typeof script !== 'object') {
    return null
  }
  const pattern = typeof script.pattern === 'string' ? script.pattern : ''
  if (pattern === '') {
    return null
  }
  const source = script.matchWholeMessage === true ? `^(?:${pattern})$` : pattern
  const flags = sanitizeFlags(script.flags)
  try {
    return new RegExp(source, flags)
  } catch {
    return null
  }
}

// ---------- 替换模板 ----------

/**
 * 渲染替换模板里的宏（`{{user}}` / `{{char}}` / `{{random::…}}` 等）。
 * `$1` / `$&` / `$$` 原样透传（renderMacro 只匹配 `{{…}}`），留给 replace 解释。
 */
export function renderSubstitute(substitute: string, ctx: MacroContext): string {
  const text = typeof substitute === 'string' ? substitute : ''
  return renderMacro(text, macroCtx(ctx))
}

// ---------- 文本替换 ----------

/**
 * 按序把脚本应用到一段文本：只取 enabled 且 scope 覆盖 `opts.scope` 的脚本，
 * 前一个脚本的输出作为后一个的输入（链式）。
 *
 * 容错：text 非字符串 / 空串、scripts 非数组、单条脚本非法（正则编译失败）一律跳过，
 * 不抛异常、不影响其余脚本。
 */
export function applyRegexToText(
  text: string,
  scripts: readonly RegexScript[],
  opts: RegexApplyOptions
): string {
  if (typeof text !== 'string' || text === '' || !Array.isArray(scripts) || scripts.length === 0) {
    return typeof text === 'string' ? text : ''
  }
  const scope = opts && opts.scope === 'response' ? 'response' : 'prompt'
  const ctx = macroCtx(opts ? opts.ctx : undefined)
  let out = text
  for (const script of scripts) {
    if (!script || !isEnabled(script) || !scopeCovers(script.scope, scope)) {
      continue
    }
    const re = compileRegex(script)
    if (re === null) {
      continue
    }
    out = out.replace(re, renderSubstitute(script.substitute, ctx))
  }
  return out
}

/**
 * 深度是否落在脚本限定区间内。depth = 距最新消息的条数（0 = 最新一条）。
 * minDepth < 0 视为不限下界，maxDepth < 0 视为不限上界；depth 非有限数一律 false。
 */
export function depthInRange(depth: number, script: RegexScript): boolean {
  if (typeof depth !== 'number' || !Number.isFinite(depth) || !script) {
    return false
  }
  const min = typeof script.minDepth === 'number' ? script.minDepth : DEPTH_UNLIMITED
  const max = typeof script.maxDepth === 'number' ? script.maxDepth : DEPTH_UNLIMITED
  if (min >= 0 && depth < min) {
    return false
  }
  if (max >= 0 && depth > max) {
    return false
  }
  return true
}

/** 出站（promptSend）且 scope 覆盖 prompt 的脚本，保持数组原序 */
const pickPromptScripts = (scripts: readonly RegexScript[]): RegexScript[] => {
  const out: RegexScript[] = []
  if (!Array.isArray(scripts)) {
    return out
  }
  for (const script of scripts) {
    if (!script || script.placement !== 'promptSend' || !scopeCovers(script.scope, 'prompt')) {
      continue
    }
    out.push(script)
  }
  return out
}

/**
 * 改写**发给模型**的出站消息（placement = 'promptSend' 且 scope 含 prompt 的脚本）。
 *
 * - 只改写 `role === 'user'` 的消息 content（prompt 作用域 = 用户消息），其它角色原样返回；
 * - 深度按「距最后一条消息的条数」计算：第 i 条（0-based）的 depth = messages.length-1-i，
 *   每条消息各自用 `depthInRange` 判定，多脚本按数组顺序链式应用；
 * - 返回**新数组**：只有真正被改写的消息才做浅拷贝，未改动的消息保持原引用；
 *   入参数组与入参对象都不被修改。
 */
export function applyPromptRegex<T extends { role: string; content: string }>(
  messages: T[],
  scripts: readonly RegexScript[],
  ctx: MacroContext
): T[] {
  if (!Array.isArray(messages)) {
    return []
  }
  const active = pickPromptScripts(scripts)
  if (active.length === 0) {
    return [...messages]
  }
  const macro = macroCtx(ctx)
  const lastIndex = messages.length - 1
  return messages.map((message, index) => {
    if (!message || message.role !== 'user' || typeof message.content !== 'string') {
      return message
    }
    const depth = lastIndex - index
    const source = message.content
    let out = source
    for (const script of active) {
      if (!isEnabled(script) || !depthInRange(depth, script)) {
        continue
      }
      const re = compileRegex(script)
      if (re === null) {
        continue
      }
      out = out.replace(re, renderSubstitute(script.substitute, macro))
    }
    if (out === source) {
      return message
    }
    const copy: T = { ...message }
    copy.content = out
    return copy
  })
}

/**
 * 改写**助手回复**文本：取 scope 含 response（'response' 或 'both'）的脚本，按序应用。
 * 不看 placement——回复变换本就是显示 / 落库用途，出站与否由调用方决定。
 */
export function applyResponseRegex(
  text: string,
  scripts: readonly RegexScript[],
  ctx: MacroContext
): string {
  const active: RegexScript[] = []
  if (Array.isArray(scripts)) {
    for (const script of scripts) {
      if (script && scopeCovers(script.scope, 'response')) {
        active.push(script)
      }
    }
  }
  return applyRegexToText(text, active, { scope: 'response', ctx })
}

// ---------- UI ----------

/**
 * 一行摘要，供脚本列表展示：`/pattern/flags → substitute`（替换模板超 20 字截断加省略号）。
 * 脚本缺失时返回空串。
 */
export function regexScriptSummary(script: RegexScript): string {
  if (!script) {
    return ''
  }
  const pattern = toStr(script.pattern, TAVERN_LIMITS.REGEX_PATTERN)
  const flags = sanitizeFlags(script.flags)
  const substitute = toStr(script.substitute, TAVERN_LIMITS.REGEX_SUBSTITUTE)
  const shown =
    substitute.length > SUMMARY_SUBSTITUTE
      ? `${substitute.slice(0, SUMMARY_SUBSTITUTE)}…`
      : substitute
  return `/${pattern}/${flags} → ${shown}`
}
