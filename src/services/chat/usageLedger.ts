import { create } from 'zustand'
import type { MessageStreamEvent, MessageUsage } from '../api/types.js'
import { noteDailyUsage } from './dailyUsage.js'
import { usageCost } from './sessionStats.js'

/**
 * 用量账本：按「日 / 模型 / 会话」累计每次请求的 token 与费用，
 * 供统计页画趋势图、热力图、小时分布与会话排行。
 *
 * 与 dailyUsage 的分工：dailyUsage 只管今天（跨天归零、用来触发额度提醒），
 * 账本保留最近 400 天，跨天不清空，因此图表、长期对比与构成分析只读账本。
 * 数据来自请求流上报的 usage，不做字符估算。
 *
 * 结构版本：v1 只有日 / 模型维度；v2 增加每小时请求数与会话维度；
 * v3 增加风控审核 Token（safety，output 的子集，费用本就含在 cost 里）；
 * v4 增加酒馆一次性 AI 调用类目（tavern，总量里的子集：小说转卡、卡片润色等
 * 非会话请求的 token 与费用本就计入日 / 模型总计，子结构只用于分类展示）。
 * 读取时对缺字段一律补默认值，所以旧数据可以直接升级，不需要迁移脚本。
 */

const STORAGE_KEY = 'chat-demo:usage-ledger'
/** 账本结构版本；以后加字段时继续往上加，读取端按缺省值兼容旧数据 */
export const LEDGER_VERSION = 4
/** 保留天数：一年多的趋势足够看，又不至于让 localStorage 膨胀 */
export const LEDGER_KEEP_DAYS = 400
/** 会话维度只保留最近 300 个，避免账本无限增长 */
export const LEDGER_MAX_SESSIONS = 300

/** 24 小时桶：每个元素的含义由调用方决定（请求数） */
export type HourBucket = number[]

const emptyHours = (): HourBucket => Array.from({ length: 24 }, () => 0)

/** 全 0 的模型用量：类目初值与缺字段补默认都用它 */
const zeroUsage = (): ModelUsage => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  safety: 0,
  cost: 0,
  requests: 0,
})

/** 单个模型在一天里的累计 */
export type ModelUsage = {
  /** 未命中缓存的输入 token */
  input: number
  /** 命中缓存的输入 token */
  cacheRead: number
  /** 写入缓存的输入 token */
  cacheWrite: number
  output: number
  /** 风控审核产生的输出 Token（官方按输出计费，已含在 output / cost 内，单列只为可见） */
  safety: number
  cost: number
  /** 该模型的请求次数 */
  requests: number
}

/** 单个会话在一天里的累计；at 为当天最后一次请求的时间戳 */
export type SessionUsage = ModelUsage & { at: number }

/** 一天的累计 */
export type DayUsage = ModelUsage & {
  /** 本地日期 YYYY-MM-DD */
  date: string
  /** 联网搜索调用次数 */
  searches: number
  /** 文件解析页数（客户端拿不到真实页数时按体积估算） */
  pages: number
  /** 酒馆一次性 AI 调用（小说转卡、卡片润色等）的用量，总量中的子集，仅作分类展示 */
  tavern: ModelUsage
  /** 按模型拆分 */
  models: Record<string, ModelUsage>
  /** 按会话拆分 */
  sessions: Record<string, SessionUsage>
  /** 24 小时请求数分布 */
  hourly: HourBucket
}

type LedgerState = { days: Record<string, DayUsage> }

const todayKey = (date = new Date()): string => {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 日期字符串加减天数，用于补齐没有请求的空白日 */
export const shiftDayKey = (key: string, delta: number): string => {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(y, (m ?? 1) - 1, d ?? 1)
  date.setDate(date.getDate() + delta)
  return todayKey(date)
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0

const readModel = (value: unknown): ModelUsage => {
  const item = (value ?? {}) as Partial<ModelUsage>
  return {
    input: count(item.input),
    cacheRead: count(item.cacheRead),
    cacheWrite: count(item.cacheWrite),
    output: count(item.output),
    safety: count(item.safety),
    cost: count(item.cost),
    requests: count(item.requests),
  }
}

const readSession = (value: unknown): SessionUsage => {
  const item = (value ?? {}) as Partial<SessionUsage>
  return { ...readModel(item), at: count(item.at) }
}

/** v1 数据没有 hourly / sessions，这里补默认值即可完成迁移 */
const readHours = (value: unknown): HourBucket => {
  if (!Array.isArray(value)) {
    return emptyHours()
  }
  return Array.from({ length: 24 }, (_, index) => count(value[index]))
}

const readDay = (value: unknown): DayUsage | null => {
  const item = (value ?? {}) as Partial<DayUsage>
  if (typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) {
    return null
  }
  const models: Record<string, ModelUsage> = {}
  if (item.models && typeof item.models === 'object') {
    for (const [id, entry] of Object.entries(item.models as Record<string, unknown>)) {
      models[id] = readModel(entry)
    }
  }
  const sessions: Record<string, SessionUsage> = {}
  if (item.sessions && typeof item.sessions === 'object') {
    for (const [id, entry] of Object.entries(item.sessions as Record<string, unknown>)) {
      sessions[id] = readSession(entry)
    }
  }
  return {
    date: item.date,
    input: count(item.input),
    cacheRead: count(item.cacheRead),
    cacheWrite: count(item.cacheWrite),
    output: count(item.output),
    safety: count(item.safety),
    cost: count(item.cost),
    requests: count(item.requests),
    searches: count(item.searches),
    pages: count(item.pages),
    // v3 及更早的数据没有 tavern 字段，readModel 补全 0 即可兼容
    tavern: readModel(item.tavern),
    models,
    sessions,
    hourly: readHours(item.hourly),
  }
}

const read = (): Record<string, DayUsage> => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    const entries =
      typeof parsed === 'object' && parsed !== null && 'days' in parsed
        ? (parsed as { days: unknown }).days
        : parsed
    if (typeof entries !== 'object' || entries === null) {
      return {}
    }
    const days: Record<string, DayUsage> = {}
    for (const value of Object.values(entries as Record<string, unknown>)) {
      const day = readDay(value)
      if (day) {
        days[day.date] = day
      }
    }
    return days
  } catch {
    // 损坏的 JSON 直接当作空账本，不要让统计页带崩整个应用
    return {}
  }
}

const write = (days: Record<string, DayUsage>) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: LEDGER_VERSION, days }))
  } catch {
    // 隐私模式下写不进去也不影响本次展示
  }
}

/** 只保留最近 LEDGER_KEEP_DAYS 天，按日期字符串排序即可 */
const prune = (days: Record<string, DayUsage>): Record<string, DayUsage> => {
  const keys = Object.keys(days).sort()
  if (keys.length <= LEDGER_KEEP_DAYS) {
    return days
  }
  const kept = keys.slice(keys.length - LEDGER_KEEP_DAYS)
  return Object.fromEntries(kept.flatMap((key) => (days[key] ? [[key, days[key]]] : [])))
}

/** 会话维度用「最近出现时间」淘汰，跨天累加时以最新的一天为准 */
const pruneSessions = (days: Record<string, DayUsage>): Record<string, DayUsage> => {
  const latest = new Map<string, number>()
  for (const day of Object.values(days)) {
    for (const [id, usage] of Object.entries(day.sessions)) {
      latest.set(id, Math.max(latest.get(id) ?? 0, usage.at))
    }
  }
  if (latest.size <= LEDGER_MAX_SESSIONS) {
    return days
  }
  const keep = new Set(
    [...latest.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, LEDGER_MAX_SESSIONS)
      .map(([id]) => id)
  )
  const next: Record<string, DayUsage> = {}
  for (const [key, day] of Object.entries(days)) {
    next[key] = {
      ...day,
      sessions: Object.fromEntries(
        Object.entries(day.sessions).filter(([id]) => keep.has(id))
      ) as Record<string, SessionUsage>,
    }
  }
  return next
}

export const useLedger = create<LedgerState>(() => ({ days: read() }))

// 请求标识只在当前页面存活，无需扩展持久化账本，也不会无限积累。
const recordedRequests = new WeakSet<object>()

type UsageDetails = {
  sessionId?: string
  pages?: number
  /** 请求类目：缺省按会话计费；'tavern' 时同步累计进当日 tavern 子结构 */
  kind?: 'session' | 'tavern'
}

/** 记录一次请求；提供同一个请求标识时只入账一次。 */
export const noteLedgerUsage = (
  model: string,
  usage: MessageUsage,
  at = new Date(),
  extra: UsageDetails & { requestId?: object } = {}
): boolean => {
  const input = usage.input_tokens ?? 0
  const cacheRead = usage.cache_read_input_tokens ?? 0
  const cacheWrite = usage.cache_creation_input_tokens ?? 0
  const output = usage.output_tokens ?? 0
  const safety = usage.output_tokens_details?.safety_tokens ?? 0
  if (input + cacheRead + cacheWrite + output <= 0) {
    return false
  }
  if (extra.requestId) {
    if (recordedRequests.has(extra.requestId)) {
      return false
    }
    recordedRequests.add(extra.requestId)
  }
  const date = todayKey(at)
  const cost = usageCost(model, usage, at)
  const searches = usage.server_tool_use?.web_search_requests ?? 0
  const previous = useLedger.getState().days[date]

  const models: Record<string, ModelUsage> = { ...(previous?.models ?? {}) }
  const modelPrevious = models[model] ?? {
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    safety: 0,
    cost: 0,
    requests: 0,
  }
  models[model] = {
    input: modelPrevious.input + input,
    cacheRead: modelPrevious.cacheRead + cacheRead,
    cacheWrite: modelPrevious.cacheWrite + cacheWrite,
    output: modelPrevious.output + output,
    safety: modelPrevious.safety + safety,
    cost: modelPrevious.cost + cost,
    requests: modelPrevious.requests + 1,
  }

  const sessions: Record<string, SessionUsage> = { ...(previous?.sessions ?? {}) }
  if (extra.sessionId) {
    const sessionPrevious = sessions[extra.sessionId] ?? {
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      safety: 0,
      cost: 0,
      requests: 0,
      at: 0,
    }
    sessions[extra.sessionId] = {
      input: sessionPrevious.input + input,
      cacheRead: sessionPrevious.cacheRead + cacheRead,
      cacheWrite: sessionPrevious.cacheWrite + cacheWrite,
      output: sessionPrevious.output + output,
      safety: sessionPrevious.safety + safety,
      cost: sessionPrevious.cost + cost,
      requests: sessionPrevious.requests + 1,
      at: Math.max(sessionPrevious.at, at.getTime()),
    }
  }

  const hourly = [...(previous?.hourly ?? emptyHours())]
  hourly[at.getHours()] = (hourly[at.getHours()] ?? 0) + 1

  // 酒馆类目：kind 为 'tavern' 时在同一次写入里累加子结构；其余请求原样保留既有值
  const tavernPrevious = previous?.tavern ?? zeroUsage()
  const tavern =
    extra.kind === 'tavern'
      ? {
          input: tavernPrevious.input + input,
          cacheRead: tavernPrevious.cacheRead + cacheRead,
          cacheWrite: tavernPrevious.cacheWrite + cacheWrite,
          output: tavernPrevious.output + output,
          safety: tavernPrevious.safety + safety,
          cost: tavernPrevious.cost + cost,
          requests: tavernPrevious.requests + 1,
        }
      : tavernPrevious

  const next: DayUsage = {
    date,
    input: (previous?.input ?? 0) + input,
    cacheRead: (previous?.cacheRead ?? 0) + cacheRead,
    cacheWrite: (previous?.cacheWrite ?? 0) + cacheWrite,
    output: (previous?.output ?? 0) + output,
    safety: (previous?.safety ?? 0) + safety,
    cost: (previous?.cost ?? 0) + cost,
    requests: (previous?.requests ?? 0) + 1,
    searches: (previous?.searches ?? 0) + searches,
    pages: (previous?.pages ?? 0) + Math.max(0, extra.pages ?? 0),
    tavern,
    models,
    sessions,
    hourly,
  }
  const days = pruneSessions(prune({ ...useLedger.getState().days, [date]: next }))
  write(days)
  useLedger.setState({ days })
  return true
}

/** 每次发送单独跟踪用量；累计快照以最后一份为准，未收到时不估算。 */
export const createRequestUsageRecorder = (model: string, details: UsageDetails) => {
  const requestId = {}
  let usage: MessageUsage | undefined
  return {
    observe(event: MessageStreamEvent) {
      if (event.type === 'message_start') {
        usage = event.message.usage ?? usage
      } else if (event.type === 'message_delta') {
        usage = event.usage ?? usage
      }
    },
    record(at = new Date()) {
      if (usage && noteLedgerUsage(model, usage, at, { ...details, requestId })) {
        noteDailyUsage(model, usage, at)
      }
    },
  }
}

/** 非流式酒馆调用的直接入账（本地模型估算等拿不到流事件的路径），口径与 recorder.record 一致 */
export const noteTavernAiUsage = (
  model: string,
  usage: MessageUsage,
  at = new Date()
): boolean => {
  if (!noteLedgerUsage(model, usage, at, { kind: 'tavern' })) {
    return false
  }
  noteDailyUsage(model, usage, at)
  return true
}

/** 空的一天：日期补齐用，方便图表按天连续绘制 */
export const emptyDay = (date: string): DayUsage => ({
  date,
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  safety: 0,
  cost: 0,
  requests: 0,
  searches: 0,
  pages: 0,
  tavern: zeroUsage(),
  models: {},
  sessions: {},
  hourly: emptyHours(),
})

/** 取最近 N 天（含今天），缺的天补 0，顺序从旧到新 */
export const ledgerSeries = (
  days: Record<string, DayUsage>,
  length: number,
  now = new Date()
): DayUsage[] => {
  const today = todayKey(now)
  const series: DayUsage[] = []
  for (let index = length - 1; index >= 0; index -= 1) {
    const key = shiftDayKey(today, -index)
    series.push(days[key] ?? emptyDay(key))
  }
  return series
}

export type LedgerTotals = ModelUsage & {
  searches: number
  pages: number
  /** 酒馆一次性 AI 调用小计（input / output / cost 等的子集，用于分类行展示） */
  tavern: ModelUsage
  /** 命中缓存的输入占比，没有输入时为 null */
  cacheRate: number | null
  /** 有请求的天数 */
  activeDays: number
}

export const ledgerTotals = (series: DayUsage[]): LedgerTotals => {
  const totals: LedgerTotals = {
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    safety: 0,
    cost: 0,
    requests: 0,
    searches: 0,
    pages: 0,
    tavern: zeroUsage(),
    cacheRate: null,
    activeDays: 0,
  }
  for (const day of series) {
    totals.input += day.input
    totals.cacheRead += day.cacheRead
    totals.cacheWrite += day.cacheWrite
    totals.output += day.output
    totals.safety += day.safety
    totals.cost += day.cost
    totals.requests += day.requests
    totals.searches += day.searches
    totals.pages += day.pages
    totals.tavern.input += day.tavern.input
    totals.tavern.cacheRead += day.tavern.cacheRead
    totals.tavern.cacheWrite += day.tavern.cacheWrite
    totals.tavern.output += day.tavern.output
    totals.tavern.safety += day.tavern.safety
    totals.tavern.cost += day.tavern.cost
    totals.tavern.requests += day.tavern.requests
    if (day.requests > 0) {
      totals.activeDays += 1
    }
  }
  const inputTotal = totals.input + totals.cacheRead + totals.cacheWrite
  totals.cacheRate = inputTotal > 0 ? totals.cacheRead / inputTotal : null
  return totals
}

/** 按模型汇总一段时间，按用量从高到低 */
export const ledgerModels = (series: DayUsage[]): { model: string; usage: ModelUsage }[] => {
  const merged = new Map<string, ModelUsage>()
  for (const day of series) {
    for (const [model, usage] of Object.entries(day.models)) {
      const previous = merged.get(model) ?? {
        input: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        safety: 0,
        cost: 0,
        requests: 0,
      }
      merged.set(model, {
        input: previous.input + usage.input,
        cacheRead: previous.cacheRead + usage.cacheRead,
        cacheWrite: previous.cacheWrite + usage.cacheWrite,
        output: previous.output + usage.output,
        safety: previous.safety + usage.safety,
        cost: previous.cost + usage.cost,
        requests: previous.requests + usage.requests,
      })
    }
  }
  return [...merged.entries()]
    .map(([model, usage]) => ({ model, usage }))
    .sort(
      (a, b) =>
        b.usage.input +
        b.usage.cacheRead +
        b.usage.output -
        (a.usage.input + a.usage.cacheRead + a.usage.output)
    )
}

export type SessionRankItem = {
  id: string
  tokens: number
  cost: number
  requests: number
  /** 该会话在范围内最后一次请求的时间 */
  at: number
}

/** 按会话汇总一段时间，按 token 从高到低；同一会话跨天累加 */
export const ledgerSessions = (series: DayUsage[]): SessionRankItem[] => {
  const merged = new Map<string, SessionRankItem>()
  for (const day of series) {
    for (const [id, usage] of Object.entries(day.sessions)) {
      const previous = merged.get(id) ?? { id, tokens: 0, cost: 0, requests: 0, at: 0 }
      merged.set(id, {
        id,
        tokens: previous.tokens + usage.input + usage.cacheRead + usage.cacheWrite + usage.output,
        cost: previous.cost + usage.cost,
        requests: previous.requests + usage.requests,
        at: Math.max(previous.at, usage.at),
      })
    }
  }
  return [...merged.values()].sort((a, b) => b.tokens - a.tokens)
}

/** 把区间内的每小时请求数合并成一天内的分布 */
export const ledgerHourly = (series: DayUsage[]): HourBucket =>
  Array.from({ length: 24 }, (_, hour) =>
    series.reduce((sum, day) => sum + (day.hourly[hour] ?? 0), 0)
  )

/** 导出账本快照；只含聚合数字，不含任何对话正文 */
export const exportLedger = () => ({
  generatedAt: new Date().toISOString(),
  version: LEDGER_VERSION,
  keepDays: LEDGER_KEEP_DAYS,
  days: useLedger.getState().days,
})

/** CSV 导出：一行一天，方便丢进表格软件继续算 */
export const ledgerCsv = (series: DayUsage[]): string => {
  const header = [
    'date',
    'requests',
    'input_uncached',
    'cache_read',
    'cache_write',
    'output',
    'tokens_total',
    'cost_cny',
    'searches',
    'pages',
  ]
  const rows = series.map((day) => [
    day.date,
    day.requests,
    day.input,
    day.cacheRead,
    day.cacheWrite,
    day.output,
    day.input + day.cacheRead + day.cacheWrite + day.output,
    day.cost.toFixed(6),
    day.searches,
    day.pages,
  ])
  return [header, ...rows].map((row) => row.join(',')).join('\n')
}

/** 清空账本；统计页的「清空用量账本」走这里 */
export const clearLedger = () => {
  write({})
  useLedger.setState({ days: {} })
}
