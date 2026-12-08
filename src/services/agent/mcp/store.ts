/**
 * MCP 服务器配置存储 + 工具注册桥（浏览器版）。
 *
 * Adapted from DeepSeek-Agent (MIT, Copyright (c) 2026 DeepSeek)
 * source: src/services/agent/mcp/store.ts
 *
 * 移植到本项目的改动：
 * 1. 只保留远程传输（http / sse），stdio 直接拒绝——浏览器连不了标准输入输出；
 * 2. 不再依赖桌面端的 registry / artifacts：MCP 工具以 `mcp:<serverId>:<toolName>`
 *    的形式并入本项目自己的工具注册表（tools.ts 的 allAgentTools），
 *    于是 requestPlan 下发、runTool 执行、开关与模式限制全部复用现有链路；
 * 3. 结果统一文本化回给模型（图片 / 二进制资源给摘要，不把 base64 塞进上下文）；
 * 4. 持久化用 localStorage `chat-demo:mcp-servers`，读写带 try/catch；
 *    Bearer Token 只存本机，不进分享 payload（分享只带会话正文，见 share/payload.ts）。
 * 5. 上限：服务器 8 个、单服务器工具 40 个，超限截断并在设置页标出来。
 */

import { create } from 'zustand'
import type { JsonSchema } from '../../api/types.js'
import { clip, registerMcpTools, type AgentTool, type ToolResult } from '../tools.js'
import { McpClient, isMcpUrlAllowed, type McpFetch } from './client.js'
import {
  MAX_MCP_SERVERS,
  MAX_MCP_SERVER_TOOLS,
  type McpCallResult,
  type McpServerConfig,
  type McpServerState,
  type McpToolInfo,
  type McpTransport,
} from './types.js'

const STORAGE_KEY = 'chat-demo:mcp-servers'

/**
 * MCP 工具在注册表里的命名前缀：`mcp__<serverId>__<toolName>`。
 * 2.7.48 真实 API 验证：DeepSeek 对 tools[].name 强制 `^[a-zA-Z0-9_-]+$`，
 * 冒号会让整轮请求 400（Invalid 'tools[i].name'），所以分隔符只能用下划线族。
 */
export const MCP_TOOL_PREFIX = 'mcp__'
/** 命名分隔符：若上游 API 拒绝工具名里的冒号，改成 '__' 即可（一处生效） */
export const MCP_TOOL_SEPARATOR = '__'

type McpStore = {
  servers: McpServerConfig[]
  states: Record<string, McpServerState>
}

const emptyState: McpServerState = { status: 'idle', tools: [] }

const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** 反序列化：逐条校验字段，坏数据丢掉而不是让整个设置页炸掉 */
const readServers = (): McpServerConfig[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .flatMap((item): McpServerConfig[] => {
        if (typeof item !== 'object' || item === null) {
          return []
        }
        const record = item as Record<string, unknown>
        const id = readString(record.id)
        const name = readString(record.name)
        const url = readString(record.url)
        if (!id || !name || !isMcpUrlAllowed(url)) {
          return []
        }
        const transport: McpTransport = record.transport === 'sse' ? 'sse' : 'http'
        const token = readString(record.token)
        return [
          {
            id,
            name,
            url,
            transport,
            ...(token ? { token } : {}),
            enabled: record.enabled !== false,
          },
        ]
      })
      .slice(0, MAX_MCP_SERVERS)
  } catch {
    return []
  }
}

const persist = (servers: McpServerConfig[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(servers))
  } catch {
    // 隐私模式写不进去也不影响本次会话
  }
}

export const useMcp = create<McpStore>(() => ({
  servers: readServers(),
  states: {},
}))

/**
 * 重新从 localStorage 读一遍配置：
 * 另一个标签页改了 MCP 设置、或手工修过存储时调用，读回时同样逐条校验。
 * 被删掉的服务器顺手断开，避免留下连着的孤儿客户端。
 */
export const reloadServers = (): McpServerConfig[] => {
  const servers = readServers()
  const keep = new Set(servers.map((server) => server.id))
  for (const id of [...clients.keys()]) {
    if (!keep.has(id)) {
      disconnectServer(id)
    }
  }
  const states: Record<string, McpServerState> = {}
  for (const [key, value] of Object.entries(useMcp.getState().states)) {
    if (keep.has(key)) {
      states[key] = value
    }
  }
  useMcp.setState({ servers, states })
  return servers
}

/** 活动连接与工具路由：模块级，不进 store（客户端对象不可序列化，也不该持久化） */
const clients = new Map<string, McpClient>()
const routes = new Map<string, { serverId: string; toolName: string; tool: McpToolInfo }>()

const setState = (id: string, state: McpServerState) =>
  useMcp.setState((current) => ({ states: { ...current.states, [id]: state } }))

const clearRoutes = (serverId: string) => {
  for (const [key, route] of [...routes]) {
    if (route.serverId === serverId) {
      routes.delete(key)
    }
  }
}

const newId = () => `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

/** 工具名里可能带 / . 等字符：下发给模型的名字只留 [A-Za-z0-9_-]，原名保留在路由表里 */
const slugTool = (name: string) => {
  const slug = name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)
  return slug === '' ? 'tool' : slug
}

/** 下发用的完整工具名；总长钳到 64，符合工具名长度限制 */
export const mcpToolId = (serverId: string, toolName: string): string => {
  const id = `${MCP_TOOL_PREFIX}${serverId}${MCP_TOOL_SEPARATOR}${slugTool(toolName)}`
  return id.length <= 64 ? id : id.slice(0, 64)
}

/** 解析 mcp: 前缀的名字：路由表命中不了时（服务器已断开）也能定位是哪个服务器 */
const parseToolId = (qualified: string): { serverId: string; toolName: string } | null => {
  if (!qualified.startsWith(MCP_TOOL_PREFIX)) {
    return null
  }
  const rest = qualified.slice(MCP_TOOL_PREFIX.length)
  const split = rest.indexOf(MCP_TOOL_SEPARATOR)
  if (split <= 0 || split === rest.length - 1) {
    return null
  }
  return { serverId: rest.slice(0, split), toolName: rest.slice(split + 1) }
}

/**
 * 连接成功后把 tools/list 建进路由表：
 * 单服务器截断到 40 个，同名（slug 后重复）追加序号，跨服务器天然不冲突。
 */
const indexTools = (serverId: string, tools: McpToolInfo[]): { truncated: number } => {
  clearRoutes(serverId)
  const taken = new Set(routes.keys())
  let used = 0
  let truncated = 0
  for (const tool of tools) {
    if (used >= MAX_MCP_SERVER_TOOLS) {
      truncated = tools.length - used
      break
    }
    const base = mcpToolId(serverId, tool.name)
    let id = base
    let index = 2
    while (taken.has(id)) {
      id = `${base}${MCP_TOOL_SEPARATOR}${index}`.slice(0, 64)
      index += 1
    }
    taken.add(id)
    routes.set(id, { serverId, toolName: tool.name, tool })
    used += 1
  }
  return { truncated }
}

// ---------- 结果文本化 ----------

/** MCP 回包文本化：文本直接用，图片 / 二进制资源只给摘要，避免 base64 撑爆上下文 */
export const mcpResultToText = (result: McpCallResult): ToolResult => {
  const parts: string[] = []
  for (const item of result.content) {
    if (item.type === 'text') {
      if (item.text.trim() !== '') {
        parts.push(item.text)
      }
      continue
    }
    if (item.type === 'image') {
      parts.push(
        `（图片结果：${item.mimeType}，约 ${Math.ceil(item.data.length / 1024)} KB，未内联）`
      )
      continue
    }
    const resource = item.resource
    if (resource.text && resource.text.trim() !== '') {
      parts.push(resource.text)
    } else if (resource.blob) {
      parts.push(
        `（资源 ${resource.uri || '未命名'}：${resource.mimeType ?? 'application/octet-stream'}，约 ${Math.ceil(resource.blob.length / 1024)} KB，未内联）`
      )
    } else if (resource.uri) {
      parts.push(`（资源 ${resource.uri} 没有文本内容）`)
    }
  }
  const content = parts.join('\n\n')
  return {
    content: content === '' ? '（MCP 工具没有返回内容）' : clip(content, 12_000),
    ...(result.isError ? { isError: true } : {}),
  }
}

// ---------- 执行 ----------

const unavailableText = (qualified: string, serverName: string) =>
  `MCP 工具「${qualified}」当前不可用：服务器「${serverName}」未连接或已断开。请告知用户到设置 → 浏览器工具 → MCP 服务器重新连接，不要重复调用。`

/**
 * 执行一次 MCP 工具调用（runTool.ts 按 `mcp:` 前缀分发到这里）。
 * 失败一律回错误文本，不抛异常，避免把整轮会话打断。
 */
export const callMcpTool = async (
  qualified: string,
  input: Record<string, unknown>,
  signal?: AbortSignal
): Promise<ToolResult> => {
  const route = routes.get(qualified)
  if (!route) {
    const parsed = parseToolId(qualified)
    if (!parsed) {
      return {
        content: `MCP 工具名不合法：${qualified}（应为 ${MCP_TOOL_PREFIX}<服务器>:<工具>）`,
        isError: true,
      }
    }
    const server = useMcp.getState().servers.find((item) => item.id === parsed.serverId)
    return {
      content: unavailableText(qualified, server?.name ?? parsed.serverId),
      isError: true,
    }
  }
  const client = clients.get(route.serverId)
  if (!client || !client.connected) {
    const server = useMcp.getState().servers.find((item) => item.id === route.serverId)
    return { content: unavailableText(qualified, server?.name ?? route.serverId), isError: true }
  }
  if (signal?.aborted) {
    return { content: '已停止', isError: true }
  }
  try {
    const result = await client.callTool(route.toolName, input, signal)
    return mcpResultToText(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (signal?.aborted) {
      return { content: 'MCP 工具调用已取消', isError: true }
    }
    return { content: `MCP 工具调用失败：${message}`, isError: true }
  }
}

// ---------- 注册进本项目工具表 ----------

/** inputSchema 摘要：把参数名 / 类型 / 必填拼成一行，写进工具描述给模型看 */
export const mcpSchemaSummary = (schema: Record<string, unknown>): string => {
  const props =
    typeof schema.properties === 'object' && schema.properties !== null
      ? (schema.properties as Record<string, unknown>)
      : {}
  const required = Array.isArray(schema.required)
    ? new Set(schema.required.filter((key): key is string => typeof key === 'string'))
    : new Set<string>()
  const names = Object.keys(props)
  if (names.length === 0) {
    return '无参数'
  }
  const shown = names
    .slice(0, 12)
    .map((name) => {
      const raw = props[name]
      const type =
        raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).type === 'string'
          ? ((raw as Record<string, unknown>).type as string)
          : 'any'
      return `${required.has(name) ? '*' : ''}${name}:${type}`
    })
    .join(', ')
  return `${shown}（* 为必填）${names.length > 12 ? ` …共 ${names.length} 个参数` : ''}`
}

/** MCP 的 inputSchema 可能缺 type / properties，这里补成协议要求的 object 形态，属性定义原样透传 */
const toInputSchema = (raw: Record<string, unknown>): JsonSchema => {
  const properties =
    typeof raw.properties === 'object' && raw.properties !== null
      ? (raw.properties as Record<string, unknown>)
      : {}
  const required = Array.isArray(raw.required)
    ? raw.required.filter((key): key is string => typeof key === 'string')
    : []
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

const routeToTool = (
  qualified: string,
  route: { serverId: string; toolName: string; tool: McpToolInfo }
): AgentTool => {
  const server = useMcp.getState().servers.find((item) => item.id === route.serverId)
  const serverName = server?.name ?? route.serverId
  const readOnly = route.tool.annotations?.readOnlyHint === true
  const summary = mcpSchemaSummary(route.tool.inputSchema)
  const title =
    route.tool.description.trim() === ''
      ? `MCP 服务器「${serverName}」提供的工具 ${route.toolName}。`
      : route.tool.description.trim()
  return {
    id: qualified,
    label: `MCP · ${serverName} · ${route.toolName}`,
    labelEn: `MCP · ${serverName} · ${route.toolName}`,
    summary: `${readOnly ? '只读' : '需确认'}的第三方 MCP 工具，由服务器「${serverName}」提供。`,
    summaryEn: `${readOnly ? 'Read-only' : 'Approval-required'} third-party MCP tool from "${serverName}".`,
    description: `${title}\n来源：MCP 服务器「${serverName}」（原始工具名 ${route.toolName}）。\n参数：${summary}`,
    inputSchema: toInputSchema(route.tool.inputSchema),
    risk: readOnly ? 'safe' : 'network',
    requiresApproval: !readOnly,
    run: async (input, context) => callMcpTool(qualified, input, context.signal),
  }
}

/** 当前已连接服务器的 MCP 工具（供 tools.ts 注册表调用） */
export const mcpAgentTools = (): AgentTool[] =>
  [...routes].map(([qualified, route]) => routeToTool(qualified, route))

/** 名字带 mcp: 前缀但注册表里没有（服务器刚断开 / 名字来自历史轮次）时的兜底工具 */
export const mcpToolFallback = (qualified: string): AgentTool | undefined => {
  const parsed = parseToolId(qualified)
  if (!parsed) {
    return undefined
  }
  return {
    id: qualified,
    label: `MCP · ${parsed.toolName}`,
    labelEn: `MCP · ${parsed.toolName}`,
    summary: '不可用的 MCP 工具：服务器未连接。',
    summaryEn: 'Unavailable MCP tool: server not connected.',
    description: '不可用的 MCP 工具。',
    inputSchema: { type: 'object', properties: {} },
    risk: 'network',
    run: async (input, context) => callMcpTool(qualified, input, context.signal),
  }
}

// 模块加载即把自己挂进工具表：runTool.ts 引用本模块，chat store 引用 runTool.ts，
// 因此应用启动时链路已就绪，不需要改动设置模块或入口文件。
registerMcpTools(mcpAgentTools)

// ---------- 连接管理 ----------

export const mcpClientCount = (): number => clients.size

/** 测试与调用方可注入假 fetch；缺省用全局 fetch */
export type McpConnectOptions = { fetchImpl?: McpFetch }

export const connectServer = async (id: string, options: McpConnectOptions = {}): Promise<void> => {
  const server = useMcp.getState().servers.find((item) => item.id === id)
  if (!server) {
    return
  }
  disconnectServer(id)
  if (!isMcpUrlAllowed(server.url)) {
    setState(id, {
      status: 'error',
      error: '地址无效：只支持 http(s):// 远程 MCP 服务器',
      tools: [],
    })
    return
  }
  if (!server.enabled) {
    setState(id, { status: 'error', error: '该服务器已停用，请先打开开关', tools: [] })
    return
  }
  setState(id, { status: 'connecting', tools: [] })
  const client = new McpClient(server, options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
  clients.set(id, client)
  try {
    await client.connect()
    const tools = await client.listTools()
    const indexed = indexTools(id, tools)
    setState(id, {
      status: 'ready',
      tools: tools.slice(0, MAX_MCP_SERVER_TOOLS),
      ...(client.info.name ? { serverName: client.info.name } : {}),
      ...(client.info.version ? { version: client.info.version } : {}),
      ...(indexed.truncated > 0 ? { truncated: indexed.truncated } : {}),
    })
  } catch (error) {
    client.close()
    clients.delete(id)
    clearRoutes(id)
    const message = error instanceof Error ? error.message : String(error)
    setState(id, {
      status: 'error',
      error: /Failed to fetch|NetworkError|Load failed/i.test(message)
        ? `${message}（多为跨域限制：远程 MCP 服务器需要允许本站 Origin）`
        : message,
      tools: [],
    })
  }
}

export const disconnectServer = (id: string) => {
  const client = clients.get(id)
  if (client) {
    client.close()
    clients.delete(id)
  }
  clearRoutes(id)
  setState(id, emptyState)
}

/** 启动时连接所有启用的服务器：单个失败只影响自己 */
export const connectEnabledServers = async (options: McpConnectOptions = {}) => {
  const servers = useMcp.getState().servers.filter((server) => server.enabled)
  await Promise.allSettled(servers.map((server) => connectServer(server.id, options)))
}

// ---------- CRUD ----------

export type McpAddFailure = 'name' | 'url' | 'limit'

export type McpAddResult =
  | { ok: true; server: McpServerConfig }
  | { ok: false; reason: McpAddFailure }

export const addServer = (input: {
  name: string
  url: string
  token?: string
  transport?: McpTransport
}): McpAddResult => {
  const name = readString(input.name).slice(0, 40)
  const url = readString(input.url)
  const token = readString(input.token)
  if (name === '') {
    return { ok: false, reason: 'name' }
  }
  if (!isMcpUrlAllowed(url)) {
    return { ok: false, reason: 'url' }
  }
  if (useMcp.getState().servers.length >= MAX_MCP_SERVERS) {
    return { ok: false, reason: 'limit' }
  }
  const server: McpServerConfig = {
    id: newId(),
    name,
    url,
    transport: input.transport === 'sse' ? 'sse' : 'http',
    ...(token ? { token } : {}),
    enabled: true,
  }
  const servers = [...useMcp.getState().servers, server]
  useMcp.setState({ servers })
  persist(servers)
  return { ok: true, server }
}

/** 改地址 / 令牌 / 传输要先断开：旧连接里的工具属于另一台服务器 */
export const updateServer = (id: string, patch: Partial<Omit<McpServerConfig, 'id'>>): boolean => {
  const current = useMcp.getState().servers.find((server) => server.id === id)
  if (!current) {
    return false
  }
  if (patch.url !== undefined && !isMcpUrlAllowed(readString(patch.url))) {
    return false
  }
  disconnectServer(id)
  const servers = useMcp
    .getState()
    .servers.map((server) =>
      server.id === id
        ? { ...server, ...patch, id, name: readString(patch.name ?? server.name) || server.name }
        : server
    )
  useMcp.setState({ servers })
  persist(servers)
  return true
}

export const setServerEnabled = (id: string, enabled: boolean) => {
  if (!enabled) {
    disconnectServer(id)
  }
  const servers = useMcp
    .getState()
    .servers.map((server) => (server.id === id ? { ...server, enabled } : server))
  useMcp.setState({ servers })
  persist(servers)
}

export const removeServer = (id: string) => {
  disconnectServer(id)
  const states: Record<string, McpServerState> = {}
  for (const [key, value] of Object.entries(useMcp.getState().states)) {
    if (key !== id) {
      states[key] = value
    }
  }
  const servers = useMcp.getState().servers.filter((server) => server.id !== id)
  useMcp.setState({ servers, states })
  persist(servers)
}

/** 某台服务器当前状态（UI 与诊断用） */
export const mcpServerState = (id: string): McpServerState =>
  useMcp.getState().states[id] ?? emptyState

// 浏览器环境下开机自动连接已启用的服务器（纯前端没有后端可托管，只能在前台保持连接）。
// 放在 queueMicrotask 里，避免模块加载阶段就把请求发出去；node 测试环境无 window，不会触发。
if (typeof window !== 'undefined') {
  queueMicrotask(() => {
    void connectEnabledServers().catch(() => undefined)
  })
}
