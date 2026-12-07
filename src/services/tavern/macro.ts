import type { MacroContext } from './types.js'

/**
 * 酒馆（SillyTavern）风格宏 / 模板渲染引擎（纯逻辑，无 DOM、无存储依赖）。
 *
 * 语义对齐 ST 的实用子集：
 * - 指令名大小写不敏感，`{{` 与指令之间、指令与参数之间的空格会被裁掉；
 * - 参数按 `::` 分割（单个 `:` 不切，便于 `slice::text::1` 这类写法里保留 URL 等文本）；
 * - 嵌套「内层先算」：每轮只替换不含花括号的最内层 `{{…}}` 段，直到不动点，
 *   轮次上限 {@link MAX_PASSES}，超限返回当前部分结果（不会死循环）；
 * - 未知指令与未闭合的 `{{` 原样保留（ST 行为，交给上层继续展示）。
 *
 * 随机类指令（random / pick / roll）统一走注入的 `rng`，缺省 `Math.random`，
 * 以便测试确定化；每次渲染都重新掷骰，不做跨调用缓存。
 */

/** 随机源：返回 [0,1)；越界返回值会被夹取 */
export type MacroRng = () => number

/** 最大嵌套解析轮次（≈可展开层数） */
const MAX_PASSES = 32

/** 最内层宏段：体内不含花括号，因此天然「内层先算」 */
const INNERMOST_RE = /\{\{([^{}]*)\}\}/g

/** stripMacro 的未闭合容错：残留的 `{{` 及其后内容一并去掉 */
const TRAILING_OPEN_RE = /\{\{[^{}]*$/g

/** 是否存在宏（含未闭合的 `{{`，渲染时原样保留） */
const OPEN_RE = /{{/

/** 骰子表达式：XdY[±Z]，X 可省略（默认 1），大小写不敏感 */
const DICE_RE = /^(\d*)d(\d+)([+-]\d+)?$/

/** 星期输出用英文缩写：语言与界面解耦，不随宿主 locale 变化 */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * {{identity}} 回落组装：性别 + 身份短语（性格，缺失时用名字）。
 * 卡规范（chara v1/v2/v3）没有 gender 字段，缺省时只剩性格或名字——与「Role 卡字段没有就用 name」一致。
 */
const buildIdentity = (ctx: Partial<MacroContext>): string => {
  const identity = (ctx.identity ?? '').trim()
  if (identity !== '') {
    return identity
  }
  const role = (ctx.personality ?? '').trim() || (ctx.charName ?? '').trim()
  const gender = (ctx.gender ?? '').trim()
  return [gender, role].filter((part) => part !== '').join('，')
}

/**
 * 按 `::` 切分宏参数；单个 `:` 不切。纯切分，不做 trim，由调用方裁剪。
 */
export const splitParams = (body: string): string[] => body.split('::')

/** 整数解析：非法返回 null（允许前导 + / -，拒绝小数与空串） */
const parseIndex = (raw: string): number | null => {
  const text = raw.trim()
  if (!/^[+-]?\d+$/.test(text)) {
    return null
  }
  const n = Number(text)
  return Number.isSafeInteger(n) ? n : null
}

/** 整数解析 + 夹取到 [min, max]；非法返回 null */
const clampInt = (raw: string, min: number, max: number): number | null => {
  const n = parseIndex(raw)
  if (n === null) {
    return null
  }
  return Math.min(max, Math.max(min, n))
}

/** 把 rng 的返回值夹到 [0,1)，NaN / Infinity 视为 0 */
const unit = (rng: MacroRng): number => {
  const raw = rng()
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0
  }
  return Math.min(0.9999999999, Math.max(0, raw))
}

/** 单面骰：1..sides */
const rollFace = (sides: number, rng: MacroRng): number =>
  Math.min(sides, Math.max(1, Math.floor(unit(rng) * sides) + 1))

/**
 * 掷骰：`XdY±Z`。X 夹到 1..100，Y 夹到 2..1000；返回点数和（含修饰值）。
 * 表达式非法（不是骰子文法）返回 null，由调用方保留整条宏。
 */
const rollDice = (expr: string, rng: MacroRng): number | null => {
  const norm = expr.replace(/\s+/g, '').toLowerCase()
  const m = DICE_RE.exec(norm)
  if (!m) {
    return null
  }
  const count = clampInt(m[1] === '' ? '1' : m[1], 1, 100)
  const sides = clampInt(m[2], 2, 1000)
  if (count === null || sides === null) {
    return null
  }
  const modRaw = m[3]
  let mod = 0
  if (modRaw) {
    const sign = modRaw.startsWith('-') ? -1 : 1
    mod = sign * Number(modRaw.slice(1))
  }
  let total = mod
  for (let i = 0; i < count; i++) {
    total += rollFace(sides, rng)
  }
  return total
}

/** 均匀取一；无候选返回 null（保留整条宏） */
const pickChoice = (choices: string[], rng: MacroRng): string | null => {
  if (choices.length === 0) {
    return null
  }
  const idx = Math.min(choices.length - 1, Math.floor(unit(rng) * choices.length))
  const hit = choices[idx]
  return hit === undefined ? '' : hit
}

/** 首字母大写（词首 = 串首或空白之后），其余转小写 */
const toTitleCase = (text: string): string => {
  const lower = text.toLowerCase()
  let out = ''
  let atWordStart = true
  for (const ch of lower) {
    if (ch.trim() === '') {
      out += ch
      atWordStart = true
      continue
    }
    out += atWordStart ? ch.toUpperCase() : ch
    atWordStart = false
  }
  return out
}

/**
 * slice 参数：`text::start::end` 或 `text::start`。
 * 末尾一到两段若是整数就当作下标，其余用 `::` 拼回源文本（源文本可含 `::`）。
 */
const applySlice = (args: string[]): string | null => {
  if (args.length < 2) {
    return null
  }
  if (args.length >= 3) {
    const start = parseIndex(args[args.length - 2] ?? '')
    const end = parseIndex(args[args.length - 1] ?? '')
    if (start === null || end === null) {
      return null
    }
    return args
      .slice(0, args.length - 2)
      .join('::')
      .slice(start, end)
  }
  const start = parseIndex(args[1] ?? '')
  if (start === null) {
    return null
  }
  return args.slice(0, 1).join('::').slice(start)
}

/**
 * 渲染单个宏段（不含花括号）。返回 null 表示「不认识 / 参数非法」，
 * 调用方据此把原样文本保留下来。
 */
const applyDirective = (body: string, ctx: Partial<MacroContext>, rng: MacroRng): string | null => {
  const params = splitParams(body)
  const name = (params[0] ?? '').trim().toLowerCase()
  if (!name) {
    return null
  }
  // 注释：{{// …}} 与 {{/* … */}}，整段删除（可跨行）
  if (name.startsWith('//') || name.startsWith('/*')) {
    return ''
  }
  const args = params.slice(1).map((p) => p.trim())
  const text = args.join('::')
  switch (name) {
    case 'char':
      return ctx.charName ?? ''
    // 卡名与用户名相同时（如「旁白卡」「同名录入」）返回空串，避免自我称呼重复
    case 'charifnotuser':
      return ctx.charName && ctx.charName !== ctx.userName ? ctx.charName : ''
    case 'identity':
      return buildIdentity(ctx)
    // 注意：不接管 {{description}}——那是上下文模板部件标记（types.TAVERN_TEMPLATE_MARKERS），
    // 在 assembleContext 阶段已被消费；宏层只暴露 ST 的别名 {{desc}}。
    case 'desc':
      return ctx.desc ?? ''
    case 'personality':
      return ctx.personality ?? ''
    case 'status':
      return ctx.status ?? ''
    case 'user':
      return ctx.userName ?? ''
    case 'persona':
      return ctx.persona ?? ''
    case 'scenario':
      return ctx.scenario ?? ''
    case 'lastmessage':
      return ctx.lastMessage ?? ''
    case 'time': {
      const now = new Date()
      return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
    }
    case 'isotime': {
      const now = new Date()
      return `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`
    }
    case 'date': {
      const now = new Date()
      return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
    }
    case 'month':
      return pad2(new Date().getMonth() + 1)
    case 'year':
      return String(new Date().getFullYear())
    case 'weekday': {
      const day = WEEKDAYS[new Date().getDay()]
      return day === undefined ? '' : day
    }
    case 'newline':
      return '\n'
    case 'space':
      return ' '
    case 'empty':
      return ''
    case 'lower':
      return text.toLowerCase()
    case 'upper':
      return text.toUpperCase()
    case 'caps':
      return toTitleCase(text)
    case 'trim':
      return text.trim()
    case 'slice':
      return applySlice(args)
    case 'random':
    case 'pick':
      return pickChoice(args, rng)
    case 'roll': {
      if (args.length !== 1) {
        return null
      }
      const total = rollDice(args[0] ?? '', rng)
      return total === null ? null : String(total)
    }
    default:
      return null
  }
}

/**
 * 渲染宏文本。未闭合 / 未知指令原样保留；`{{char}}` 等取值缺省为空串。
 *
 * @param text 含宏的原始文本
 * @param ctx 宏上下文（字段缺省时按空串处理）
 * @param rng 随机源，缺省 `Math.random`；测试可注入固定序列
 */
export const renderMacro = (
  text: string,
  ctx: MacroContext,
  rng: MacroRng = Math.random
): string => {
  if (!text) {
    return ''
  }
  // 运行时容错：调用方漏字段 / 传空对象时按空串取值，不抛异常
  const scope: Partial<MacroContext> = ctx ?? {}
  const random = typeof rng === 'function' ? rng : Math.random
  let out = String(text)
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false
    out = out.replace(INNERMOST_RE, (whole: string, body: string) => {
      const value = applyDirective(body, scope, random)
      if (value === null) {
        return whole
      }
      changed = true
      return value
    })
    if (!changed) {
      break
    }
  }
  return out
}

/**
 * 删除全部宏（含未知指令与未闭合的 `{{…`），用于长度 / token 预算估算。
 */
export const stripMacro = (text: string): string => {
  if (!text) {
    return ''
  }
  let out = String(text)
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = out.replace(INNERMOST_RE, '')
    if (next === out) {
      break
    }
    out = next
  }
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = out.replace(TRAILING_OPEN_RE, '')
    if (next === out) {
      break
    }
    out = next
  }
  return out
}

/** 文本里是否出现宏标记（未闭合也算，渲染时会原样保留） */
export const hasMacro = (text: string): boolean => {
  if (!text) {
    return false
  }
  return OPEN_RE.test(String(text))
}
