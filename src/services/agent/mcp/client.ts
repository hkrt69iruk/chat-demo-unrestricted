/**
 * 最小 MCP 客户端：JSON-RPC 2.0 over Streamable HTTP / HTTP+SSE。
 *
 * Adapted from DeepSeek-Agent (MIT, Copyright (c) 2026 DeepSeek)
 * source: src/services/agent/mcp/client.ts
 *
 * 移植到本项目的改动：
 * 1. 去掉 stdio 分支（浏览器连不了标准输入输出），只保留远程两种传输；
 * 2. fetch 可注入（构造函数第二参），便于测试里 mock JSON-RPC 往返；
 * 3. Token 走 Authorization: Bearer 头；URL 强制 http(s)；
 * 4. tools/call 支持外部 AbortSignal，「停止生成」能解套挂住的远程调用。
 */

import type { McpCallResult, McpContent, McpServerConfig, McpToolInfo } from './types.js'

/** JSON-RPC 2.0 帧 */
type RpcRequest = {
  jsonrpc: '2.0'
  id: number
  method: string
  params?: Record<string, unknown>
}

type RpcResponse = {
  jsonrpc?: '2.0'
  id?: number | string | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

const PROTOCOL_VERSION = '2024-11-05'
const CLIENT_INFO = { name: 'chat-demo-browser-agent', version: '2.7.48' }

/** 单次请求等待响应的上限（传统 SSE 传输走长连接推送，按 id 等） */
const REQUEST_TIMEOUT_MS = 60_000
/** 等待 SSE endpoint 事件的上限 */
const ENDPOINT_TIMEOUT_MS = 15_000

export class McpError extends Error {
  /** JSON-RPC 错误码（构造参数属性在 node 的 strip-only 模式下不支持，改为显式字段） */
  readonly code?: number

  constructor(message: string, code?: number) {
    super(message)
    this.name = 'McpError'
    this.code = code
  }
}

/** 客户端用到的请求选项（结构上可安全交给全局 fetch） */
export type McpRequestInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
}

/** fetch 注入点：测试用假实现，运行时用浏览器全局 fetch */
export type McpFetch = (input: string, init?: McpRequestInit) => Promise<Response>

export type McpClientDeps = {
  fetchImpl?: McpFetch
}

/**
 * 安全边界：MCP 地址只接受 http(s):// 且必须有主机名，
 * 直接挡掉 file:、javascript:、data: 以及缺协议的相对地址。
 */
export const isMcpUrlAllowed = (value: string): boolean => {
  const raw = value.trim()
  if (raw === '' || /\s/.test(raw)) {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }
  return parsed.hostname !== ''
}

// ---------- SSE 帧解析 ----------

/** 解析一段 SSE 事件（以空行分隔）：多 data 行拼接、`: comment` 心跳行忽略、CRLF 归一 */
export const parseSseChunk = (chunk: string): { event: string; data: string } => {
  let event = 'message'
  const data: string[] = []
  for (const raw of chunk.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (!line || line.startsWith(':')) {
      continue
    }
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') {
      event = value
    } else if (field === 'data') {
      data.push(value)
    }
  }
  return { event, data: data.join('\n') }
}

/** 逐条读取 SSE 事件；流被中止时静默退出 */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal
): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      let index = buffer.indexOf('\n\n')
      while (index >= 0) {
        const chunk = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const parsed = parseSseChunk(chunk)
        if (parsed.data || parsed.event !== 'message') {
          yield parsed
        }
        index = buffer.indexOf('\n\n')
      }
    }
    if (buffer.trim()) {
      yield parseSseChunk(buffer)
    }
  } finally {
    reader.releaseLock()
  }
}

const isRpcResponse = (value: unknown): value is RpcResponse =>
  typeof value === 'object' && value !== null && ('result' in value || 'error' in value)

/** 把多个 signal 合成一个：优先用 AbortSignal.any，旧浏览器手动接线 */
const linkSignals = (sources: AbortSignal[]): AbortSignal => {
  const aborted = sources.find((signal) => signal.aborted)
  if (aborted) {
    return aborted
  }
  const combinable = AbortSignal as unknown as { any?: (list: AbortSignal[]) => AbortSignal }
  if (typeof combinable.any === 'function') {
    return combinable.any(sources)
  }
  const controller = new AbortController()
  for (const signal of sources) {
    signal.addEventListener(
      'abort',
      () => {
        controller.abort()
      },
      { once: true }
    )
  }
  return controller.signal
}

/**
 * MCP 客户端：initialize → tools/list → tools/call。
 * 支持 Streamable HTTP（POST，响应可能是 JSON 也可能是 SSE）
 * 与传统 HTTP+SSE（GET 长连接拿 endpoint，POST 消息端点，结果从长连接推回）。
 */
export class McpClient {
  private nextId = 1
  private sessionId: string | null = null
  private initialized = false
  private abort: AbortController | null = null
  private endpoint: string | null = null
  private waiting = new Map<number, (response: RpcResponse) => void>()
  private serverInfo: { name?: string; version?: string } = {}
  private endpointWaiter: ((endpoint: string) => void) | null = null
  private readonly config: McpServerConfig
  private readonly fetchImpl: McpFetch

  constructor(config: McpServerConfig, deps: McpClientDeps = {}) {
    this.config = config
    this.fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init))
  }

  get info() {
    return this.serverInfo
  }

  get connected() {
    return this.initialized
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      // 不在每个请求上重复协议版本：浏览器跨域时该自定义头会触发预检，
      // 多数 MCP 服务器未在 Access-Control-Allow-Headers 中放行它。
      // 版本已在 initialize 的 body 里声明，服务端据此协商即可。
      ...(this.config.token ? { Authorization: `Bearer ${this.config.token}` } : {}),
      ...extra,
    }
  }

  private url(): string {
    const raw = (this.config.url ?? '').trim()
    if (!isMcpUrlAllowed(raw)) {
      throw new McpError('MCP 服务器地址无效：只支持 http(s):// 远程地址')
    }
    return raw
  }

  private get signal(): AbortSignal {
    return this.abort?.signal ?? new AbortController().signal
  }

  /** SSE 长连接是 GET：不带 Content-Type，避免服务器按 body 类型拒绝 */
  private streamHeaders(): Record<string, string> {
    return {
      Accept: 'text/event-stream',
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      ...(this.config.token ? { Authorization: `Bearer ${this.config.token}` } : {}),
    }
  }

  /** 传统 SSE：先建立 GET 长连接，等 endpoint 事件确定消息地址 */
  private async openSseStream(): Promise<void> {
    const controller = new AbortController()
    this.abort = controller
    const response = await this.fetchImpl(this.url(), {
      method: 'GET',
      headers: this.streamHeaders(),
      signal: controller.signal,
    })
    if (!response.ok || !response.body) {
      throw new McpError(`SSE 连接失败：HTTP ${response.status}`)
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream')) {
      throw new McpError('服务器没有返回事件流，请确认传输类型是否为 Streamable HTTP')
    }
    const endpointPromise = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new McpError('等待 SSE endpoint 事件超时')),
        ENDPOINT_TIMEOUT_MS
      )
      this.endpointWaiter = (endpoint) => {
        clearTimeout(timer)
        resolve(endpoint)
      }
    })
    void (async () => {
      for await (const event of readSse(
        response.body as ReadableStream<Uint8Array>,
        controller.signal
      )) {
        if (event.event === 'endpoint') {
          const target = new URL(event.data, this.url()).href
          this.endpoint = target
          this.endpointWaiter?.(target)
          continue
        }
        if (!event.data) {
          continue
        }
        try {
          const payload: unknown = JSON.parse(event.data)
          if (isRpcResponse(payload) && typeof payload.id === 'number') {
            this.waiting.get(payload.id)?.(payload)
            this.waiting.delete(payload.id)
          }
        } catch {
          // 非 JSON 事件忽略
        }
      }
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) {
        this.failAll(error instanceof Error ? error.message : String(error))
      }
    })
    this.endpoint = await endpointPromise
  }

  private failAll(message: string) {
    for (const [, resolve] of [...this.waiting]) {
      resolve({ error: { code: -32000, message } })
    }
    this.waiting.clear()
  }

  /** 发送请求并等待对应 id 的响应 */
  private async request(
    method: string,
    params?: Record<string, unknown>,
    extraSignal?: AbortSignal
  ): Promise<unknown> {
    const id = this.nextId++
    const payload: RpcRequest = { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }
    const signal = extraSignal ? linkSignals([this.signal, extraSignal]) : this.signal

    if (this.config.transport === 'sse') {
      if (!this.endpoint) {
        throw new McpError('SSE 消息端点尚未就绪')
      }
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal,
      })
      if (!response.ok && response.status !== 202) {
        throw new McpError(
          `MCP 请求失败：HTTP ${response.status} ${await response.text().catch(() => '')}`
        )
      }
      return this.waitFor(id)
    }

    const response = await this.fetchImpl(this.url(), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(payload),
      signal,
    })
    const session = response.headers.get('mcp-session-id')
    if (session) {
      this.sessionId = session
    }
    if (response.status === 202 || response.status === 204) {
      return this.waitFor(id)
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new McpError(`MCP 请求失败：HTTP ${response.status} ${body.slice(0, 300)}`)
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('text/event-stream') && response.body) {
      for await (const event of readSse(response.body, signal)) {
        if (!event.data) {
          continue
        }
        let parsed: unknown
        try {
          parsed = JSON.parse(event.data)
        } catch {
          continue
        }
        if (isRpcResponse(parsed) && (parsed.id === id || parsed.id === undefined)) {
          if (parsed.error) {
            throw new McpError(parsed.error.message, parsed.error.code)
          }
          return parsed.result
        }
      }
      throw new McpError('事件流在返回结果前结束')
    }
    const body = (await response.json()) as RpcResponse
    if (body.error) {
      throw new McpError(body.error.message, body.error.code)
    }
    return body.result
  }

  /** SSE 传输的结果从长连接推送，按 id 等待 */
  private waitFor(id: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new McpError('等待 MCP 响应超时'))
      }, REQUEST_TIMEOUT_MS)
      this.waiting.set(id, (response) => {
        clearTimeout(timer)
        if (response.error) {
          reject(new McpError(response.error.message, response.error.code))
        } else {
          resolve(response.result)
        }
      })
    })
  }

  private notify(method: string, params?: Record<string, unknown>) {
    const payload = { jsonrpc: '2.0', method, ...(params ? { params } : {}) }
    const target = this.config.transport === 'sse' ? this.endpoint : this.url()
    if (!target) {
      return
    }
    void this.fetchImpl(target, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(payload),
      signal: this.signal,
    }).catch(() => undefined)
  }

  async connect(): Promise<void> {
    this.abort = new AbortController()
    this.sessionId = null
    this.endpoint = null
    if (this.config.transport === 'sse') {
      await this.openSseStream()
    }
    const result = (await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { roots: { listChanged: false } },
      clientInfo: CLIENT_INFO,
    })) as { serverInfo?: { name?: string; version?: string } } | undefined
    this.serverInfo = result?.serverInfo ?? {}
    this.notify('notifications/initialized')
    this.initialized = true
  }

  async listTools(): Promise<McpToolInfo[]> {
    if (!this.initialized) {
      throw new McpError('MCP 客户端尚未初始化')
    }
    const result = (await this.request('tools/list')) as { tools?: unknown[] } | undefined
    const tools = Array.isArray(result?.tools) ? result.tools : []
    return tools.flatMap((item): McpToolInfo[] => {
      if (typeof item !== 'object' || item === null) {
        return []
      }
      const record = item as Record<string, unknown>
      if (typeof record.name !== 'string') {
        return []
      }
      return [
        {
          name: record.name,
          description: typeof record.description === 'string' ? record.description : '',
          inputSchema:
            typeof record.inputSchema === 'object' && record.inputSchema !== null
              ? (record.inputSchema as Record<string, unknown>)
              : { type: 'object', properties: {} },
          annotations:
            typeof record.annotations === 'object' && record.annotations !== null
              ? (record.annotations as McpToolInfo['annotations'])
              : undefined,
        },
      ]
    })
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<McpCallResult> {
    if (!this.initialized) {
      throw new McpError('MCP 客户端尚未初始化')
    }
    const result = (await this.request('tools/call', { name, arguments: args }, signal)) as
      | { content?: unknown; isError?: boolean }
      | undefined
    const content = Array.isArray(result?.content) ? result.content : []
    return {
      content: content.flatMap((item): McpContent[] => {
        if (typeof item !== 'object' || item === null) {
          return []
        }
        const record = item as Record<string, unknown>
        if (record.type === 'text' && typeof record.text === 'string') {
          return [{ type: 'text', text: record.text }]
        }
        if (record.type === 'image' && typeof record.data === 'string') {
          return [
            {
              type: 'image',
              data: record.data,
              mimeType: typeof record.mimeType === 'string' ? record.mimeType : 'image/png',
            },
          ]
        }
        if (record.type === 'resource' && typeof record.resource === 'object' && record.resource) {
          const resource = record.resource as Record<string, unknown>
          return [
            {
              type: 'resource',
              resource: {
                uri: typeof resource.uri === 'string' ? resource.uri : '',
                mimeType: typeof resource.mimeType === 'string' ? resource.mimeType : undefined,
                text: typeof resource.text === 'string' ? resource.text : undefined,
                blob: typeof resource.blob === 'string' ? resource.blob : undefined,
              },
            },
          ]
        }
        return [{ type: 'text', text: JSON.stringify(record) }]
      }),
      isError: result?.isError === true,
    }
  }

  close() {
    this.abort?.abort()
    this.abort = null
    this.initialized = false
    this.endpoint = null
    this.failAll('连接已关闭')
  }
}
