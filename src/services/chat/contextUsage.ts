import { create } from 'zustand'
import type { MessageUsage } from '../api/types.js'

/**
 * 上下文占用：记录每个会话最近一次请求的完整上下文大小。
 *
 * message_start 上报的 input + cache_read + cache_creation 就是本次请求真正发出去的
 * 上下文体量（含命中缓存的部分），比按字符估算准确，所以只认服务端数值。
 * 数值按会话存到 localStorage，刷新页面后仍能看到上次的占用。
 */

const WINDOW: Record<string, number> = {
  // 官方定价页标注两个模型的上下文长度均为 1M
  'deepseek-flash': 1_000_000,
  'deepseek-v4-pro': 1_000_000,
}

/** 接口没有给出上下文窗口时按 128k 兜底 */
const FALLBACK_WINDOW = 128_000

/**
 * DeepSeek 官方 API 全系模型已支持 1M 上下文（issue #14）：
 * 内置表之外的 deepseek-* id（deepseek-chat / deepseek-reasoner 及带日期后缀的快照）
 * 一律按 1M 计算，避免长会话在 128K 处白白截断。
 */
const DEEPSEEK_PREFIX = 'deepseek-'
const DEEPSEEK_WINDOW = 1_000_000

/**
 * 自定义上下文窗口覆盖（2.7.47，设置 → 酒馆）：非 0 时对所有模型生效，
 * 供第三方提供商 / 本地模型等内置表覆盖不到的场景。0 = 跟随内置表。
 * 状态与用量缓存同键域，独立于 settings.ts，避免 chat 服务反向依赖设置模块。
 */
const OVERRIDE_KEY = 'chat-demo:context-window-override'

type OverrideState = { tokens: number }

const readOverride = (): number => {
  try {
    const parsed = Math.trunc(Number(localStorage.getItem(OVERRIDE_KEY)))
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  } catch {
    return 0
  }
}

export const useContextWindowOverride = create<OverrideState>(() => ({
  tokens: readOverride(),
}))

export const getContextWindowOverride = (): number => useContextWindowOverride.getState().tokens

export const setContextWindowOverride = (tokens: number): void => {
  const next = Number.isFinite(Number(tokens)) ? Math.max(0, Math.trunc(Number(tokens))) : 0
  useContextWindowOverride.setState({ tokens: next })
  try {
    if (next === 0) {
      localStorage.removeItem(OVERRIDE_KEY)
    } else {
      localStorage.setItem(OVERRIDE_KEY, String(next))
    }
  } catch {
    // 存储不可用时本次会话内仍生效
  }
}

export const contextWindowFor = (model: string): number => {
  const override = getContextWindowOverride()
  if (override > 0) {
    return override
  }
  if (WINDOW[model] !== undefined) {
    return WINDOW[model]
  }
  if (typeof model === 'string' && model.startsWith(DEEPSEEK_PREFIX)) {
    return DEEPSEEK_WINDOW
  }
  return FALLBACK_WINDOW
}

const CACHE_KEY = 'chat-demo:context-usage'
/** 只保留最近 200 个会话，避免键无限增长 */
const MAX_ENTRIES = 200

export type Usage = { tokens: number; at: number }
type ContextState = { byId: Record<string, Usage> }

const readCache = (): Record<string, Usage> => {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return {}
    }
    const result: Record<string, Usage> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = value as Partial<Usage> | null
      if (typeof entry?.tokens === 'number' && typeof entry.at === 'number') {
        result[id] = { tokens: entry.tokens, at: entry.at }
      }
    }
    return result
  } catch {
    return {}
  }
}

const writeCache = (byId: Record<string, Usage>) => {
  try {
    const entries = Object.entries(byId).sort((a, b) => b[1].at - a[1].at)
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify(Object.fromEntries(entries.slice(0, MAX_ENTRIES)))
    )
  } catch {
    // 隐私模式下写不进去也不影响本次显示
  }
}

export const useContextUsage = create<ContextState>(() => ({ byId: readCache() }))

/** 一轮请求开始时记下它的上下文大小；同一会话只保留最新值 */
export const noteContextUsage = (sessionId: string, usage: MessageUsage | undefined) => {
  if (!usage) {
    return
  }
  const tokens =
    (usage.input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0)
  if (tokens <= 0) {
    return
  }
  const previous = useContextUsage.getState().byId[sessionId]
  if (previous && previous.tokens === tokens) {
    return
  }
  const byId = { ...useContextUsage.getState().byId, [sessionId]: { tokens, at: Date.now() } }
  useContextUsage.setState({ byId })
  writeCache(byId)
}

/** 清除某个会话的上下文记录；不传 id 时清空全部，供统计页的「上下文统计管理」使用 */
export const clearContextUsage = (sessionId?: string) => {
  const current = useContextUsage.getState().byId
  if (sessionId === undefined) {
    useContextUsage.setState({ byId: {} })
    writeCache({})
    return
  }
  if (!Object.hasOwn(current, sessionId)) {
    return
  }
  // 用过滤重建而不是 delete：避免动态键删除把对象打进字典模式
  const byId = Object.fromEntries(Object.entries(current).filter(([id]) => id !== sessionId))
  useContextUsage.setState({ byId })
  writeCache(byId)
}

/** 上下文记录条目，按最近使用时间从新到旧 */
export const contextUsageEntries = (byId: Record<string, Usage>) =>
  Object.entries(byId)
    .map(([id, usage]) => ({ id, ...usage }))
    .sort((a, b) => b.at - a.at)
