/**
 * MCP 数据类型（浏览器版）。
 *
 * Adapted from DeepSeek-Agent (MIT, Copyright (c) 2026 DeepSeek)
 * source: src/services/agent/mcp/types.ts
 *
 * 移植时按本项目「纯前端、无后端」的约束做了裁剪：
 * 浏览器连不了 stdio，只保留 Streamable HTTP 与传统的 HTTP+SSE 两种远程传输；
 * 因此去掉 command / args / env 等由桌面端托管的字段，改为单个 Bearer Token。
 */

/** 远程传输类型：http = Streamable HTTP（POST，响应可能是 SSE）；sse = 传统 HTTP+SSE 长连接 */
export type McpTransport = 'http' | 'sse'

export type McpServerConfig = {
  id: string
  name: string
  transport: McpTransport
  /** 服务器地址，必须 http(s):// */
  url: string
  /** 可选 Bearer Token，只写本机 localStorage，不进分享 / 导出 */
  token?: string
  enabled: boolean
}

export type McpToolInfo = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** 服务器声明的行为提示：只读工具可以不弹确认 */
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean }
}

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; mimeType?: string; text?: string; blob?: string } }

export type McpCallResult = {
  content: McpContent[]
  isError?: boolean
}

export type McpServerStatus = 'idle' | 'connecting' | 'ready' | 'error'

export type McpServerState = {
  status: McpServerStatus
  error?: string
  /** tools/list 的缓存，断开时清空 */
  tools: McpToolInfo[]
  /** 服务器 initialize 回显的名字与版本 */
  serverName?: string
  version?: string
  /** 工具数超过上限被截断时记录下来，设置页提示用户 */
  truncated?: number
}

/** 单个服务器最多下发的工具数：防止第三方服务器一把灌进几百个工具撑爆上下文 */
export const MAX_MCP_SERVER_TOOLS = 40

/** 最多接入的服务器数量 */
export const MAX_MCP_SERVERS = 8
