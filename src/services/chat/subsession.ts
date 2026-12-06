/**
 * 模型自开会话 / 角色跨对话交流（issue #14 后续）。
 *
 * 纯逻辑（校验、深度与轮数上限、圆桌接力文案、目录格式化）放这里便于单测；
 * 真正的会话读写通过 bindSubsessionApi 延迟注入，由 chat/store.ts 在加载时绑定，
 * 避免 agent 工具 ↔ chat store 的循环依赖。
 */

export type SubsessionBrief = {
  id: string
  title: string
  updatedAt: number
  messageCount: number
  roleIds: string[]
  pinned: boolean
  archived: boolean
  spawnedBy?: string
  spawnDepth?: number
}

export type SubsessionMessageLine = { role: 'user' | 'assistant'; text: string; at: number }

export type SubsessionApi = {
  /** 创建一个模型子会话，返回 id */
  create(input: {
    title: string
    roleIds: string[]
    systemPrompt?: string
    spawnedBy: string
    spawnDepth: number
  }): string
  /** 向子会话发一条消息并等待回复完成，返回回复正文 */
  runTurn(sessionId: string, text: string, signal: AbortSignal): Promise<string>
  abort(sessionId: string): void
  brief(sessionId: string): SubsessionBrief | null
  directory(): SubsessionBrief[]
  read(sessionId: string, limit: number): Promise<SubsessionMessageLine[]>
  /** 某会话的递归深度（主会话为 0；未知按 0） */
  depthOf(sessionId: string | null | undefined): number
  roleNames(): Array<{ id: string; name: string }>
}

let api: SubsessionApi | null = null

export const bindSubsessionApi = (bound: SubsessionApi) => {
  api = bound
}

export const subsessionApi = (): SubsessionApi | null => api

export type DepthCheck = { ok: true; nextDepth: number } | { ok: false; reason: string }

/** 深度上限：子会话深度 = 父深度 + 1，超过 maxDepth 直接拒绝（1 = 只允许一层子会话） */
export const checkDepth = (parentDepth: number, maxDepth: number): DepthCheck => {
  const next = parentDepth + 1
  if (next > Math.max(1, Math.min(8, Math.trunc(maxDepth) || 1))) {
    return {
      ok: false,
      reason: `已达子会话最大递归深度（${Math.trunc(maxDepth) || 1}），请提高「子会话深度上限」设置或复用已有子会话`,
    }
  }
  return { ok: true, nextDepth: next }
}

/** 轮数上限：夹到 1..设置值 */
export const clampRounds = (requested: number, maxRounds: number): number =>
  Math.min(Math.max(1, Math.trunc(maxRounds) || 1), Math.max(1, Math.trunc(requested) || 1))

export type TranscriptEntry = { speaker: string; text: string }

/** 圆桌记录：按发言顺序拼一段纯文本，喂回子会话与工具结果都用它 */
export const formatTranscript = (entries: TranscriptEntry[]): string =>
  entries.map((entry) => `【${entry.speaker}】${entry.text}`).join('\n')

/** 开场白：话题 + 参与角色 */
export const roundtableOpening = (topic: string, names: string[]): string =>
  `圆桌话题：${topic}\n在场角色：${names.join('、')}。\n请用你自己的口吻参与讨论，不要替其他角色发言。`

/** 接力输入：把别人最新的话转述给该角色 */
export const roundtableRelay = (entries: TranscriptEntry[]): string =>
  entries.length ? `${formatTranscript(entries)}\n（轮到你了。）` : '（继续。）'

/** 子会话目录的一行；includeBody 与否由调用方决定 */
export const formatDirectoryRow = (
  session: SubsessionBrief,
  index: number,
  roleLabel: (ids: string[]) => string
): string => {
  const at = new Date(session.updatedAt)
  const stamp = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(
    at.getDate()
  ).padStart(2, '0')}`
  const tags = [
    session.pinned ? '置顶' : '',
    session.archived ? '已归档' : '',
    session.spawnedBy ? `子会话·深度${session.spawnDepth ?? 1}` : '',
  ]
    .filter(Boolean)
    .join('，')
  const roles = roleLabel(session.roleIds)
  return `${index + 1}. ${session.title || '（未命名）'} ｜ ${session.messageCount} 条 ｜ ${stamp}${
    roles ? ` ｜ 角色：${roles}` : ''
  }${tags ? ` ｜ ${tags}` : ''} ｜ id=${session.id}`
}

/** 会话正文摘录：user/assistant 逐行，截断由上层 clip 负责 */
export const formatSessionLines = (lines: SubsessionMessageLine[]): string =>
  lines
    .map((line) => `${line.role === 'user' ? '用户' : '助手'}：${line.text.replace(/\s+/g, ' ').trim()}`)
    .join('\n')
