import { create } from 'zustand'
import { createId } from '../../utils/id.js'
import { useSettings } from '../settings.js'

/**
 * 预设回答：把下一轮助手回复写成一条普通 assistant 消息，不调用模型、不计费。
 *
 * 移植自 dsh-ai-voice（MIT）：拦截的是「这一轮本该发出的模型请求」，
 * 用本地正文走同一套消息写入路径，所以样式、历史和后续上下文都与真回复一致。
 *
 * 情景套装持久化；待生效的正文只在当前标签页、绑定当前会话（欢迎页为 null），
 * 10 分钟未发送则作废，发送一次即消费。
 */

export type StagedReplyScenario = {
  id: string
  name: string
  content: string
  updatedAt: number
}

type Pending = {
  sessionId: string | null
  text: string
  at: number
}

type State = {
  pending: Pending | null
  scenarios: StagedReplyScenario[]
  activeId: string | null
}

export const STAGED_REPLY_TTL_MS = 10 * 60 * 1000
export const STAGED_REPLY_MAX_SCENARIOS = 30
export const STAGED_REPLY_MAX_NAME = 40
export const STAGED_REPLY_MAX_CONTENT = 8_000

const SCENARIO_KEY = 'chat-demo:staged-reply-scenarios'
const ACTIVE_KEY = 'chat-demo:staged-reply-active'
const PENDING_KEY = 'chat-demo:staged-reply-pending'

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 隐私模式忽略
  }
}

const readSession = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

const writeSession = (key: string, value: string | null) => {
  try {
    if (value === null) {
      sessionStorage.removeItem(key)
    } else {
      sessionStorage.setItem(key, value)
    }
  } catch {
    // 隐私模式忽略
  }
}

const normalizeScenario = (value: unknown): StagedReplyScenario | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as Partial<StagedReplyScenario>
  if (typeof item.name !== 'string' || typeof item.content !== 'string') {
    return null
  }
  return {
    id: typeof item.id === 'string' && item.id ? item.id : createId(),
    name: item.name.trim().slice(0, STAGED_REPLY_MAX_NAME) || '情景',
    content: item.content.slice(0, STAGED_REPLY_MAX_CONTENT),
    updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
  }
}

const readScenarios = (): StagedReplyScenario[] => {
  const raw = read(SCENARIO_KEY)
  if (!raw) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .map(normalizeScenario)
      .filter((item): item is StagedReplyScenario => item !== null)
      .slice(0, STAGED_REPLY_MAX_SCENARIOS)
  } catch {
    return []
  }
}

const readPending = (): Pending | null => {
  const raw = readSession(PENDING_KEY)
  if (!raw) {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as Partial<Pending>
    if (typeof parsed.text !== 'string' || typeof parsed.at !== 'number') {
      return null
    }
    const sessionId =
      parsed.sessionId === null || typeof parsed.sessionId === 'string' ? parsed.sessionId : null
    return { sessionId: sessionId ?? null, text: parsed.text, at: parsed.at }
  } catch {
    return null
  }
}

const persistScenarios = (scenarios: StagedReplyScenario[], activeId: string | null) => {
  write(SCENARIO_KEY, JSON.stringify(scenarios))
  write(ACTIVE_KEY, activeId)
}

const persistPending = (pending: Pending | null) => {
  writeSession(PENDING_KEY, pending ? JSON.stringify(pending) : null)
}

const initialScenarios = readScenarios()
const initialActive = read(ACTIVE_KEY)
const initialPending = readPending()

export const useStagedReply = create<State>(() => ({
  pending: initialPending,
  scenarios: initialScenarios,
  activeId: initialScenarios.some((item) => item.id === initialActive) ? initialActive : null,
}))

const livePending = (): Pending | null => {
  const pending = useStagedReply.getState().pending
  if (!pending) {
    return null
  }
  if (Date.now() - pending.at > STAGED_REPLY_TTL_MS) {
    useStagedReply.setState({ pending: null })
    persistPending(null)
    return null
  }
  return pending
}

/** 当前会话是否有待生效的预设（欢迎页 sessionId 为 null）；功能关闭时一律没有 */
export const peekStagedReply = (sessionId: string | null): string | null => {
  if (!useSettings.getState().stagedReplyEnabled) {
    return null
  }
  const pending = livePending()
  return pending && pending.sessionId === sessionId ? pending.text : null
}

/** 提交下一轮助手回复；空内容或功能关闭时返回 false */
export const stageReply = (sessionId: string | null, text: string): boolean => {
  if (!useSettings.getState().stagedReplyEnabled) {
    return false
  }
  const trimmed = text.trim()
  if (!trimmed) {
    return false
  }
  const pending: Pending = {
    sessionId,
    text: trimmed.slice(0, STAGED_REPLY_MAX_CONTENT),
    at: Date.now(),
  }
  useStagedReply.setState({ pending })
  persistPending(pending)
  return true
}

export const clearStagedReply = () => {
  useStagedReply.setState({ pending: null })
  persistPending(null)
}

/** 取出并清除与该会话绑定的预设；不匹配则原样留下。功能关闭时不动它，重新打开后仍可发送 */
export const consumeStagedReply = (sessionId: string | null): string | null => {
  if (!useSettings.getState().stagedReplyEnabled) {
    return null
  }
  const pending = livePending()
  if (!pending || pending.sessionId !== sessionId) {
    return null
  }
  useStagedReply.setState({ pending: null })
  persistPending(null)
  return pending.text
}

export const createStagedScenario = (name: string, content: string): StagedReplyScenario | null => {
  const { scenarios } = useStagedReply.getState()
  if (scenarios.length >= STAGED_REPLY_MAX_SCENARIOS) {
    return null
  }
  const item: StagedReplyScenario = {
    id: createId(),
    name: name.trim().slice(0, STAGED_REPLY_MAX_NAME) || '情景',
    content: content.slice(0, STAGED_REPLY_MAX_CONTENT),
    updatedAt: Date.now(),
  }
  const next = [...scenarios, item]
  useStagedReply.setState({ scenarios: next, activeId: item.id })
  persistScenarios(next, item.id)
  return item
}

export const updateStagedScenario = (
  id: string,
  patch: { name?: string; content?: string }
): boolean => {
  const { scenarios, activeId } = useStagedReply.getState()
  const index = scenarios.findIndex((item) => item.id === id)
  if (index < 0) {
    return false
  }
  const current = scenarios[index]
  const nextItem: StagedReplyScenario = {
    ...current,
    name:
      patch.name === undefined
        ? current.name
        : patch.name.trim().slice(0, STAGED_REPLY_MAX_NAME) || current.name,
    content:
      patch.content === undefined
        ? current.content
        : patch.content.slice(0, STAGED_REPLY_MAX_CONTENT),
    updatedAt: Date.now(),
  }
  const next = scenarios.map((item, itemIndex) => (itemIndex === index ? nextItem : item))
  useStagedReply.setState({ scenarios: next })
  persistScenarios(next, activeId)
  return true
}

export const deleteStagedScenario = (id: string) => {
  const { scenarios, activeId } = useStagedReply.getState()
  const next = scenarios.filter((item) => item.id !== id)
  const nextActive = activeId === id ? (next[0]?.id ?? null) : activeId
  useStagedReply.setState({ scenarios: next, activeId: nextActive })
  persistScenarios(next, nextActive)
}

export const selectStagedScenario = (id: string | null) => {
  const { scenarios } = useStagedReply.getState()
  const activeId = id && scenarios.some((item) => item.id === id) ? id : null
  useStagedReply.setState({ activeId })
  write(ACTIVE_KEY, activeId)
}

export const resetStagedReplies = () => {
  useStagedReply.setState({ pending: null, scenarios: [], activeId: null })
  persistScenarios([], null)
  persistPending(null)
}
