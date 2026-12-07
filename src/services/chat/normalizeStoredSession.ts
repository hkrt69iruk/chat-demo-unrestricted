import type {
  AssistantMessage,
  FileAttachment,
  Message,
  ReplyBlock,
  Session,
  UserMessage,
} from './types.js'

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeAttachment = (value: unknown): FileAttachment[] => {
  if (!record(value) || typeof value.id !== 'string' || !value.id) {
    return []
  }
  return [
    {
      ...value,
      id: value.id,
      serverId: typeof value.serverId === 'string' ? value.serverId : null,
      name: typeof value.name === 'string' ? value.name : value.id,
      size:
        typeof value.size === 'number' && Number.isFinite(value.size) && value.size >= 0
          ? value.size
          : 0,
      mimeType: typeof value.mimeType === 'string' ? value.mimeType : '',
      isImage:
        typeof value.isImage === 'boolean'
          ? value.isImage
          : typeof value.mimeType === 'string' && value.mimeType.startsWith('image/'),
    },
  ]
}

/** Check the basic block shape without changing server-provided fields used in history. */
const isBlock = (value: unknown): value is ReplyBlock => {
  if (!record(value)) {
    return false
  }
  switch (value.type) {
    case 'text':
      return typeof value.text === 'string'
    case 'thinking':
      return typeof value.thinking === 'string'
    case 'server_tool_use':
      return typeof value.id === 'string' && record(value.input)
    case 'web_search_tool_result':
      return (
        typeof value.tool_use_id === 'string' &&
        Array.isArray(value.content) &&
        value.content.every(record)
      )
    case 'web_fetch_tool_result':
      return typeof value.tool_use_id === 'string' && record(value.content)
    default:
      return false
  }
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const normalizeBlocks = (value: unknown): ReplyBlock[] =>
  list(value)
    .filter(isBlock)
    .map((block) => {
      if (block.type === 'text' && block.citations !== undefined) {
        return {
          ...block,
          citations: list(block.citations).filter(
            (item): item is NonNullable<typeof block.citations>[number] =>
              record(item) && typeof item.url === 'string'
          ),
        }
      }
      return block
    })

const normalizeMessage = (value: unknown): Message[] => {
  if (!record(value) || typeof value.id !== 'string' || !value.id) {
    return []
  }
  const createdAt =
    typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : 0
  if (value.role === 'user') {
    const message: UserMessage = {
      ...value,
      id: value.id,
      role: value.role,
      createdAt,
      content: typeof value.content === 'string' ? value.content : '',
      files: list(value.files).flatMap(normalizeAttachment),
    }
    if (typeof message.fimSuffix !== 'string' || message.fimSuffix === '') {
      delete message.fimSuffix
    }
    // 上下文裁剪位：旧记录没有该字段即未裁剪；非 true 的值（字符串 / 数字 / 对象）一律清掉，
    // 避免脏数据让消息被静默排除在请求之外。
    if (message.pruned !== true) {
      delete message.pruned
    }
    return [message]
  }
  if (value.role === 'assistant') {
    const { status } = value
    const edited =
      record(value.edited) &&
      typeof value.edited.at === 'number' &&
      Array.isArray(value.edited.blocks)
        ? { at: value.edited.at, blocks: normalizeBlocks(value.edited.blocks) }
        : undefined
    const message: AssistantMessage = {
      ...value,
      id: value.id,
      role: value.role,
      createdAt,
      edited,
      status:
        status === 'pending' || status === 'streaming' || status === 'error' || status === 'stopped'
          ? status
          : 'done',
      model: typeof value.model === 'string' ? value.model : null,
      prefix: value.prefix === true,
      blocks: normalizeBlocks(value.blocks),
    }
    if (typeof message.betaPrefix !== 'string' || message.betaPrefix === '') {
      delete message.betaPrefix
    }
    if (message.pruned !== true) {
      delete message.pruned
    }
    return [message]
  }
  return []
}

/** Older persisted records may lack arrays now required by the chat UI. */
export const normalizeStoredSession = (session: Session | undefined): Session | undefined => {
  if (!session) {
    return undefined
  }
  const titleSource =
    session.titleSource === 'user' || session.titleSource === 'auto'
      ? session.titleSource
      : undefined
  const betaMode =
    session.betaMode === 'prefix' || session.betaMode === 'fim' ? session.betaMode : undefined
  const normalized: Session = {
    ...session,
    messages: list(session.messages).flatMap(normalizeMessage),
  }
  if (titleSource) {
    normalized.titleSource = titleSource
  } else {
    delete normalized.titleSource
  }
  if (betaMode) {
    normalized.betaMode = betaMode
  } else {
    delete normalized.betaMode
  }
  return normalized
}
