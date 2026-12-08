import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const src = new URL('../src/', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL?.startsWith(src.href) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const target = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
      if (existsSync(target)) {
        return next(target.href, context)
      }
    }
    return next(specifier, context)
  },
})

// ---------- localStorage stub ----------

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  configurable: true,
})

const { parseSseChunk, readSse, isMcpUrlAllowed, McpClient, McpError } =
  await import('../src/services/agent/mcp/client.ts')
const {
  useMcp,
  addServer,
  removeServer,
  setServerEnabled,
  connectServer,
  connectEnabledServers,
  updateServer,
  disconnectServer,
  mcpServerState,
  reloadServers,
  mcpAgentTools,
  mcpToolFallback,
  mcpResultToText,
  mcpSchemaSummary,
  mcpToolId,
  callMcpTool,
  MCP_TOOL_PREFIX,
} = await import('../src/services/agent/mcp/store.ts')
const { allAgentTools } = await import('../src/services/agent/tools.ts')

// ---------- 假 MCP 服务器（JSON-RPC 往返） ----------

const headersOf = (extra = {}) => {
  const map = {}
  for (const [key, value] of Object.entries(extra)) {
    map[key.toLowerCase()] = value
  }
  return { get: (key) => map[String(key).toLowerCase()] ?? null }
}

const streamOf = (text) =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })

const jsonResponse = (payload, { status = 200, headers = {} } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: headersOf({ 'content-type': 'application/json', ...headers }),
  json: async () => payload,
  text: async () => JSON.stringify(payload),
  body: null,
})

const sseResponse = (frames, { status = 200, headers = {} } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: headersOf({ 'content-type': 'text/event-stream', ...headers }),
  json: async () => {
    throw new Error('SSE 响应没有 JSON 体')
  },
  text: async () => frames,
  body: streamOf(frames),
})

const accepted = () => ({
  ok: true,
  status: 202,
  headers: headersOf(),
  json: async () => ({}),
  text: async () => '',
  body: null,
})

/**
 * options:
 * - tools: tools/list 返回内容
 * - callResult: tools/call 的 result
 * - callRpcError: tools/call 直接回 JSON-RPC error
 * - sse: 用 SSE 帧回包（Streamable HTTP 的流式响应）
 * - initializeResult / initStatus: 握手覆写
 */
const mockMcp = (options = {}) => {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const payload = typeof init.body === 'string' && init.body !== '' ? JSON.parse(init.body) : null
    calls.push({ url, init, payload })
    if (!payload || typeof payload.method !== 'string' || payload.id === undefined) {
      return accepted()
    }
    if (payload.method === 'initialize') {
      if (options.initStatus && options.initStatus !== 200) {
        return { ...jsonResponse({}, { status: options.initStatus }), text: async () => 'nope' }
      }
      const result = options.initializeResult ?? {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'mock-mcp', version: '9.9.9' },
        capabilities: { tools: {} },
      }
      if (options.sse) {
        return sseResponse(options.sse)
      }
      return jsonResponse(
        { jsonrpc: '2.0', id: payload.id, result },
        { headers: { 'mcp-session-id': 'sess-42' } }
      )
    }
    if (payload.method === 'tools/list') {
      return jsonResponse({
        jsonrpc: '2.0',
        id: payload.id,
        result: {
          tools: options.tools ?? [
            {
              name: 'echo',
              description: '回显文本',
              inputSchema: {
                type: 'object',
                properties: { text: { type: 'string' } },
                required: ['text'],
              },
            },
          ],
        },
      })
    }
    if (payload.method === 'tools/call') {
      if (options.callRpcError) {
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, error: options.callRpcError })
      }
      return jsonResponse({
        jsonrpc: '2.0',
        id: payload.id,
        result: options.callResult ?? { content: [{ type: 'text', text: '工具结果' }] },
      })
    }
    return jsonResponse({
      jsonrpc: '2.0',
      id: payload.id,
      error: { code: -32601, message: 'method not found' },
    })
  }
  return { fetchImpl, calls }
}

const reset = () => {
  for (const server of [...useMcp.getState().servers]) {
    removeServer(server.id)
  }
  storage.clear()
  useMcp.setState({ servers: [], states: {} })
}

// ---------- URL 校验 ----------

test('URL 校验：只接受 http(s)，拒绝 file/javascript/data/相对地址', () => {
  assert.equal(isMcpUrlAllowed('https://mcp.example.com/mcp'), true)
  assert.equal(isMcpUrlAllowed('http://127.0.0.1:3000/sse'), true)
  assert.equal(isMcpUrlAllowed('  https://a.test  '), true)
  assert.equal(isMcpUrlAllowed('file:///etc/passwd'), false)
  assert.equal(isMcpUrlAllowed('javascript:alert(1)'), false)
  assert.equal(isMcpUrlAllowed('data:text/html,<script>'), false)
  assert.equal(isMcpUrlAllowed('mcp://localhost'), false)
  assert.equal(isMcpUrlAllowed('//mcp.example.com'), false)
  // WHATWG 会把 https:///x 的主机段解析成 x（不是空主机），按解析结果放行；缺主机则直接抛错
  assert.equal(isMcpUrlAllowed('https:///no-host'), true)
  assert.equal(isMcpUrlAllowed('https://'), false)
  assert.equal(isMcpUrlAllowed('about:blank'), false)
  assert.equal(isMcpUrlAllowed(''), false)
  assert.equal(isMcpUrlAllowed('https://a.test /mcp'), false)
})

// ---------- SSE 帧解析 ----------

test('SSE 帧：多 data 行拼接、: 心跳注释忽略、CRLF 归一', () => {
  const multi = parseSseChunk('event: message\ndata: {"a":\ndata: 1}\n')
  assert.equal(multi.event, 'message')
  assert.equal(multi.data, '{"a":\n1}')

  const heartbeat = parseSseChunk(': keep-alive\n\n')
  assert.equal(heartbeat.event, 'message')
  assert.equal(heartbeat.data, '')

  const crlf = parseSseChunk('event: endpoint\r\ndata: /messages/?id=7\r\n')
  assert.equal(crlf.event, 'endpoint')
  assert.equal(crlf.data, '/messages/?id=7')
})

test('readSse：跨 chunk 边界、心跳行与 CRLF 空行分隔都能出帧', async () => {
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder()
      controller.enqueue(
        encoder.encode(': ping\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0","id":1,\r\n')
      )
      controller.enqueue(encoder.encode('data: "result":{"ok":true}}\r\n\r\n'))
      controller.close()
    },
  })
  const events = []
  for await (const event of readSse(stream, new AbortController().signal)) {
    events.push(event)
  }
  assert.equal(events.length, 1)
  assert.equal(events[0].event, 'message')
  assert.deepEqual(JSON.parse(events[0].data), { jsonrpc: '2.0', id: 1, result: { ok: true } })
})

// ---------- initialize 握手 ----------

test('initialize 握手：声明协议版本、带上 Bearer Token、回读 serverInfo 并发出 initialized 通知', async () => {
  const mock = mockMcp()
  const client = new McpClient(
    {
      id: 's1',
      name: 'S1',
      url: 'https://mcp.example.com/mcp',
      transport: 'http',
      token: 'tk-1',
      enabled: true,
    },
    { fetchImpl: mock.fetchImpl }
  )
  await client.connect()
  assert.equal(client.connected, true)
  assert.deepEqual(client.info, { name: 'mock-mcp', version: '9.9.9' })

  const init = mock.calls[0]
  assert.equal(init.payload.method, 'initialize')
  assert.equal(init.payload.jsonrpc, '2.0')
  assert.equal(init.payload.params.protocolVersion, '2024-11-05')
  assert.equal(init.payload.params.clientInfo.name, 'chat-demo-browser-agent')
  assert.equal(init.init.headers.Authorization, 'Bearer tk-1')
  assert.equal(init.init.headers.Accept.includes('text/event-stream'), true)

  const notify = mock.calls.find(
    (call) => call.payload === null || call.payload?.method === 'notifications/initialized'
  )
  assert.ok(notify, '应发出 notifications/initialized')
  // 会话头在 initialize 之后回带
  assert.equal(mock.calls[1].init.headers['Mcp-Session-Id'], 'sess-42')
})

test('initialize 走 SSE 响应：多 data 帧解析出结果', async () => {
  const frames =
    ': hi\n\ndata: {"jsonrpc":"2.0","id":1,\ndata: "result":{"serverInfo":{"name":"sse-mcp"}}}\n\n'
  const mock = mockMcp({ sse: frames })
  const client = new McpClient(
    { id: 's2', name: 'S2', url: 'https://mcp.example.com/mcp', transport: 'http', enabled: true },
    { fetchImpl: mock.fetchImpl }
  )
  await client.connect()
  assert.deepEqual(client.info, { name: 'sse-mcp' })
})

test('HTTP 错误与非法地址：握手失败不崩，报错可读', async () => {
  const mock = mockMcp({ initStatus: 502 })
  const client = new McpClient(
    { id: 's3', name: 'S3', url: 'https://mcp.example.com/mcp', transport: 'http', enabled: true },
    { fetchImpl: mock.fetchImpl }
  )
  await assert.rejects(
    () => client.connect(),
    (error) => {
      assert.ok(error instanceof McpError)
      assert.match(error.message, /HTTP 502/)
      return true
    }
  )

  const bad = new McpClient(
    { id: 's4', name: 'S4', url: 'file:///tmp/mcp', transport: 'http', enabled: true },
    { fetchImpl: mock.fetchImpl }
  )
  await assert.rejects(() => bad.connect(), /只支持 http\(s\)/)
})

// ---------- tools/list 解析 ----------

test('tools/list：坏条目丢掉，schema / annotations 归一', async () => {
  const tools = [
    {
      name: 'echo',
      description: '回显',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      annotations: { readOnlyHint: true },
    },
    { name: 'no_schema' },
    { description: '缺名字' },
    'not-an-object',
    { name: 'bad_schema', inputSchema: 'string' },
  ]
  const mock = mockMcp({ tools })
  const client = new McpClient(
    { id: 's5', name: 'S5', url: 'https://mcp.example.com/mcp', transport: 'http', enabled: true },
    { fetchImpl: mock.fetchImpl }
  )
  await client.connect()
  const list = await client.listTools()
  assert.deepEqual(
    list.map((tool) => tool.name),
    ['echo', 'no_schema', 'bad_schema']
  )
  assert.deepEqual(list[0].annotations, { readOnlyHint: true })
  assert.deepEqual(list[1].inputSchema, { type: 'object', properties: {} })
  assert.deepEqual(list[2].inputSchema, { type: 'object', properties: {} })
})

// ---------- tools/call 结果与错误 ----------

test('tools/call：文本 / 图片 / 资源统一文本化，isError 透传', async () => {
  const mock = mockMcp({
    callResult: {
      content: [
        { type: 'text', text: '第一段' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'file://a.txt', text: '资源正文' } },
        {
          type: 'resource',
          resource: { uri: 'bin://x', mimeType: 'application/pdf', blob: 'QUJD' },
        },
        { type: 'unknown_kind', foo: 1 },
      ],
      isError: true,
    },
  })
  const client = new McpClient(
    { id: 's6', name: 'S6', url: 'https://mcp.example.com/mcp', transport: 'http', enabled: true },
    { fetchImpl: mock.fetchImpl }
  )
  await client.connect()
  const result = await client.callTool('echo', { text: 'hi' })
  const text = mcpResultToText(result)
  assert.equal(text.isError, true)
  assert.match(text.content, /第一段/)
  assert.match(text.content, /图片结果：image\/png/)
  assert.match(text.content, /资源正文/)
  assert.match(text.content, /资源 bin:\/\/x：application\/pdf/)
  assert.match(text.content, /\{"type":"unknown_kind","foo":1\}/)

  const call = mock.calls.find((item) => item.payload?.method === 'tools/call')
  assert.deepEqual(call.payload.params, { name: 'echo', arguments: { text: 'hi' } })
})

test('tools/call：JSON-RPC error 变成错误文本，不抛异常打断会话', async () => {
  const mock = mockMcp({ callRpcError: { code: -32603, message: '内部错误' } })
  const client = new McpClient(
    { id: 's7', name: 'S7', url: 'https://mcp.example.com/mcp', transport: 'http', enabled: true },
    { fetchImpl: mock.fetchImpl }
  )
  await client.connect()
  await assert.rejects(() => client.callTool('echo', {}), /内部错误/)
  // store 层：同样的失败回错误文本
  const added = addServer({ name: 'S7', url: 'https://mcp.example.com/mcp' })
  assert.equal(added.ok, true)
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  const tools = mcpAgentTools().filter((tool) =>
    tool.id.startsWith(`${MCP_TOOL_PREFIX}${added.server.id}__`)
  )
  const result = await callMcpTool(tools[0].id, {})
  assert.equal(result.isError, true)
  assert.match(result.content, /MCP 工具调用失败：内部错误/)
  removeServer(added.server.id)
})

test('空内容回包：给出占位文本而不是空字符串', () => {
  assert.deepEqual(mcpResultToText({ content: [] }), { content: '（MCP 工具没有返回内容）' })
  assert.equal(
    mcpResultToText({ content: [{ type: 'text', text: '   ' }] }).content,
    '（MCP 工具没有返回内容）'
  )
})

// ---------- 命名、去重与上限 ----------

test('命名 mcp__<serverId>__<tool>：非法字符转下划线，冲突自动加序号', async () => {
  reset()
  assert.equal(mcpToolId('srv-1', 'fs/read'), 'mcp__srv-1__fs_read')
  assert.equal(mcpToolId('srv-1', 'a.b?c'), 'mcp__srv-1__a_b_c')

  const tools = [
    { name: 'a/b', description: '斜杠', inputSchema: { type: 'object', properties: {} } },
    { name: 'a_b', description: '下划线', inputSchema: { type: 'object', properties: {} } },
  ]
  const mock = mockMcp({ tools })
  const added = addServer({ name: 'dedupe', url: 'https://mcp.example.com/mcp' })
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  const ids = mcpAgentTools()
    .filter((tool) => tool.id.startsWith(`${MCP_TOOL_PREFIX}${added.server.id}__`))
    .map((tool) => tool.id)
  assert.equal(new Set(ids).size, 2, `工具名要互不重复：${ids.join(', ')}`)
  assert.ok(ids.some((id) => id.endsWith('__a_b')))
  const routed = await Promise.all(ids.map((id) => callMcpTool(id, {})))
  for (const item of routed) {
    assert.notEqual(item.isError, true)
  }
  const sentNames = mock.calls
    .filter((call) => call.payload?.method === 'tools/call')
    .map((call) => call.payload.params.name)
  assert.deepEqual(sentNames.sort(), ['a/b', 'a_b'], '下发的原始工具名要保留')
})

test('上限钳制：单服务器 40 个工具、8 台服务器', async () => {
  reset()
  const many = Array.from({ length: 55 }, (unused, index) => ({
    name: `tool_${index}`,
    description: `第 ${index} 个`,
    inputSchema: { type: 'object', properties: {} },
  }))
  const mock = mockMcp({ tools: many })
  const added = addServer({ name: 'many', url: 'https://mcp.example.com/mcp' })
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  const state = mcpServerState(added.server.id)
  assert.equal(state.tools.length, 40)
  assert.equal(state.truncated, 15)
  assert.equal(mcpAgentTools().filter((tool) => tool.id.includes(added.server.id)).length, 40)

  for (let index = 0; index < 8; index += 1) {
    const result = addServer({ name: `s${index}`, url: `https://mcp${index}.example.com/mcp` })
    assert.equal(result.ok, index < 7, `第 ${index + 1} 台应当${index < 7 ? '成功' : '被拒'}`)
    if (!result.ok) {
      assert.equal(result.reason, 'limit')
    }
  }
  assert.equal(useMcp.getState().servers.length, 8)
})

test('schema 摘要与透传：参数名 / 必填 / 类型写进描述，properties 原样进请求 schema', async () => {
  reset()
  const schema = {
    type: 'object',
    properties: {
      query: { type: 'string', description: '关键词' },
      limit: { type: 'number' },
      weird: {},
    },
    required: ['query'],
  }
  const mock = mockMcp({ tools: [{ name: 'search', description: '搜索', inputSchema: schema }] })
  const added = addServer({ name: 'search-server', url: 'https://mcp.example.com/mcp' })
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  const tool = mcpAgentTools()[0]
  assert.equal(tool.inputSchema.type, 'object')
  assert.deepEqual(tool.inputSchema.properties, schema.properties)
  assert.deepEqual(tool.inputSchema.required, ['query'])
  assert.match(tool.description, /搜索/)
  assert.match(tool.description, /来源：MCP 服务器「search-server」/)
  assert.match(mcpSchemaSummary(schema), /\*query:string, limit:number, weird:any/)
  assert.equal(mcpSchemaSummary({}), '无参数')
  assert.equal(tool.requiresApproval, true, '第三方工具默认需要确认')
  removeServer(added.server.id)
})

// ---------- 注册进本项目工具表 ----------

test('MCP 工具并入 allAgentTools，断开后消失，断开名留下兜底提示', async () => {
  reset()
  const mock = mockMcp({
    tools: [{ name: 'echo', description: '回显', inputSchema: { type: 'object', properties: {} } }],
  })
  const added = addServer({ name: 'bridge', url: 'https://mcp.example.com/mcp' })
  const qualified = mcpToolId(added.server.id, 'echo')
  assert.equal(
    allAgentTools().some((tool) => tool.id === qualified),
    false
  )
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  const found = allAgentTools().find((tool) => tool.id === qualified)
  assert.ok(found, '连接后 MCP 工具应出现在注册表里')
  assert.equal(found.risk, 'network')
  const run = await found.run(
    {},
    { signal: new AbortController().signal, locale: 'zh-CN', progress: () => {} }
  )
  assert.equal(run.content, '工具结果')

  disconnectServer(added.server.id)
  assert.equal(mcpServerState(added.server.id).status, 'idle')
  assert.equal(
    allAgentTools().some((tool) => tool.id === qualified),
    false
  )
  const fallback = mcpToolFallback(qualified)
  assert.ok(fallback, 'mcp__ 前缀的名字要有兜底工具')
  const result = await fallback.run(
    {},
    { signal: new AbortController().signal, locale: 'zh-CN', progress: () => {} }
  )
  assert.equal(result.isError, true)
  assert.match(result.content, /未连接或已断开/)
  assert.equal(mcpToolFallback('get_weather'), undefined, '非 mcp 名字不做兜底')
})

test('未连接 / 名字不合法的 MCP 调用只回文本，不抛异常', async () => {
  reset()
  const bad = await callMcpTool('mcp__ghost', {})
  assert.equal(bad.isError, true)
  assert.match(bad.content, /不合法/)
  const gone = await callMcpTool('mcp__ghost__tool', {})
  assert.equal(gone.isError, true)
  assert.match(gone.content, /不可用/)
})

// ---------- store CRUD 持久化 ----------

test('store CRUD：写本机 localStorage，坏数据读回时被丢弃', () => {
  reset()
  const added = addServer({
    name: '本地',
    url: 'https://mcp.local.test/sse',
    token: 'secret-1',
    transport: 'sse',
  })
  assert.equal(added.ok, true)
  const raw = storage.get('chat-demo:mcp-servers')
  assert.ok(raw, '配置要落盘')
  const saved = JSON.parse(raw)
  assert.equal(saved.length, 1)
  assert.deepEqual(
    {
      name: saved[0].name,
      url: saved[0].url,
      token: saved[0].token,
      transport: saved[0].transport,
      enabled: saved[0].enabled,
    },
    {
      name: '本地',
      url: 'https://mcp.local.test/sse',
      token: 'secret-1',
      transport: 'sse',
      enabled: true,
    }
  )
  assert.match(added.server.id, /^mcp-/)

  // 读回：合法条目保留，file: / 缺名字 / 非对象条目一律丢掉
  storage.set(
    'chat-demo:mcp-servers',
    JSON.stringify([
      { id: 'ok-1', name: 'OK', url: 'https://a.test/mcp' },
      { id: 'bad-1', name: 'BAD', url: 'javascript:alert(1)' },
      { id: 'bad-2', url: 'https://b.test/mcp' },
      42,
    ])
  )
  const reloaded = reloadServers()
  assert.equal(reloaded.length, 1)
  assert.equal(reloaded[0].id, 'ok-1')
  assert.equal(reloaded[0].transport, 'http')
  assert.equal(reloaded[0].enabled, true)
  assert.equal(reloaded[0].token, undefined)
  assert.equal(useMcp.getState().servers.length, 1)

  // 存储坏了：读回空列表而不是抛异常
  storage.set('chat-demo:mcp-servers', '{bad json')
  assert.deepEqual(reloadServers(), [])
  storage.set('chat-demo:mcp-servers', '"not-an-array"')
  assert.deepEqual(reloadServers(), [])

  const disabled = addServer({ name: '停用', url: 'https://c.test/mcp' })
  setServerEnabled(disabled.server.id, false)
  assert.equal(
    JSON.parse(storage.get('chat-demo:mcp-servers')).find((item) => item.id === disabled.server.id)
      .enabled,
    false
  )

  removeServer(disabled.server.id)
  const left = JSON.parse(storage.get('chat-demo:mcp-servers'))
  assert.equal(
    left.some((item) => item.id === disabled.server.id),
    false
  )
  assert.equal(mcpServerState(disabled.server.id).status, 'idle')
})

test('localStorage 不可用时只在内存生效', () => {
  reset()
  const original = storage.set
  storage.set = () => {
    throw new Error('QuotaExceeded')
  }
  const added = addServer({ name: '内存', url: 'https://mem.test/mcp' })
  assert.equal(added.ok, true)
  assert.equal(
    useMcp.getState().servers.some((item) => item.id === added.server.id),
    true
  )
  assert.equal(storage.get('chat-demo:mcp-servers'), undefined)
  storage.set = original
})

test('停用或地址不合法时不会建立连接', async () => {
  reset()
  const mock = mockMcp()
  const added = addServer({ name: '停', url: 'https://off.test/mcp' })
  setServerEnabled(added.server.id, false)
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  assert.equal(mcpServerState(added.server.id).status, 'error')
  assert.match(mcpServerState(added.server.id).error, /已停用/)
  assert.equal(mock.calls.length, 0)

  storage.set(
    'chat-demo:mcp-servers',
    JSON.stringify([{ id: 'raw-1', name: '坏地址', url: 'https://raw.test/mcp', enabled: true }])
  )
  useMcp.setState({
    servers: [
      { id: 'raw-1', name: '坏地址', url: 'file:///tmp/mcp', transport: 'http', enabled: true },
    ],
  })
  await connectServer('raw-1', { fetchImpl: mock.fetchImpl })
  assert.equal(mcpServerState('raw-1').status, 'error')
  assert.match(mcpServerState('raw-1').error, /地址无效/)
  assert.equal(mock.calls.length, 0)
})

test('传统 SSE 传输：GET 拿 endpoint，POST 发消息，结果从长连接推回', async () => {
  reset()
  const calls = []
  let push = null
  const body = new ReadableStream({
    start(controller) {
      push = controller
    },
  })
  const encoder = new TextEncoder()
  const frame = (text) => encoder.encode(text)
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'GET') {
      calls.push({ url, init })
      return {
        ok: true,
        status: 200,
        headers: headersOf({ 'content-type': 'text/event-stream' }),
        json: async () => ({}),
        text: async () => '',
        body,
      }
    }
    const payload = init.body ? JSON.parse(init.body) : null
    calls.push({ url, init, payload })
    return accepted()
  }
  const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const added = addServer({ name: 'legacy', url: 'https://legacy.test/sse', transport: 'sse' })
  const connecting = connectServer(added.server.id, { fetchImpl })
  await tick(5)
  push.enqueue(frame(': ping\r\n\r\nevent: endpoint\r\ndata: /messages/?session=9\r\n\r\n'))
  await tick(30)
  push.enqueue(
    frame('data: {"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"legacy"}}}\r\n\r\n')
  )
  await tick(30)
  push.enqueue(frame('data: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"ping"}]}}\r\n\r\n'))
  await connecting
  assert.equal(mcpServerState(added.server.id).status, 'ready')
  assert.equal(mcpAgentTools().length, 1)
  assert.equal(mcpServerState(added.server.id).serverName, 'legacy')
  const posted = calls.find(
    (call) => call.init.method === 'POST' && call.payload?.method === 'initialize'
  )
  assert.equal(
    posted.url,
    'https://legacy.test/messages/?session=9',
    'SSE 传输要 POST 到 endpoint 事件给出的地址'
  )
  assert.equal(posted.init.headers['Mcp-Session-Id'], undefined)
  removeServer(added.server.id)
})

test('updateServer：改地址要重新校验，改完强制断开旧连接', async () => {
  reset()
  const mock = mockMcp()
  const added = addServer({ name: 'edit', url: 'https://old.test/mcp' })
  await connectServer(added.server.id, { fetchImpl: mock.fetchImpl })
  assert.equal(mcpServerState(added.server.id).status, 'ready')

  assert.equal(updateServer(added.server.id, { url: 'javascript:alert(1)' }), false)
  assert.equal(updateServer(added.server.id, { url: 'file:///tmp/x' }), false)
  assert.equal(updateServer(added.server.id, { url: 'https://new.test/mcp', token: 'tk' }), true)

  const servers = useMcp.getState().servers
  assert.equal(servers[0].url, 'https://new.test/mcp')
  assert.equal(JSON.parse(storage.get('chat-demo:mcp-servers'))[0].token, 'tk', '改动要落盘')
  assert.equal(mcpServerState(added.server.id).status, 'idle', '改地址后旧连接必须断开')
  assert.equal(mcpAgentTools().length, 0, '旧服务器的工具不能继续下发')
  assert.equal(updateServer('not-exists', { name: 'x' }), false)
})

test('connectEnabledServers：只连启用的服务器，单台失败不影响其他台', async () => {
  reset()
  const good = mockMcp({ tools: [{ name: 'ping', description: '', inputSchema: {} }] })
  const a = addServer({ name: 'A', url: 'https://a.test/mcp' })
  const b = addServer({ name: 'B', url: 'https://b.test/mcp' })
  setServerEnabled(b.server.id, false)
  await connectEnabledServers({ fetchImpl: good.fetchImpl })
  assert.equal(mcpServerState(a.server.id).status, 'ready')
  assert.equal(mcpServerState(b.server.id).status, 'idle')
  assert.equal(mcpAgentTools().length, 1)
  // inputSchema 缺 properties 时补空对象，不把这个工具丢掉
  assert.deepEqual(mcpAgentTools()[0].inputSchema, { type: 'object', properties: {} })

  const broken = mockMcp({ initStatus: 500 })
  const c = addServer({ name: 'C', url: 'https://c.test/mcp' })
  await connectEnabledServers({ fetchImpl: broken.fetchImpl })
  assert.equal(mcpServerState(c.server.id).status, 'error')
  assert.match(mcpServerState(c.server.id).error, /HTTP 500/)
  // 批量连接是「重连所有启用的服务器」：A 也换了假 fetch 所以一并失败，旧工具不能残留
  assert.equal(mcpServerState(a.server.id).status, 'error')
  assert.equal(mcpAgentTools().length, 0, '失败的服务器要清掉自己的工具路由')
  removeServer(a.server.id)
  removeServer(b.server.id)
  removeServer(c.server.id)
})

test('SSE 传输没有 endpoint 事件时报错而不是挂住', async () => {
  reset()
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'GET') {
      return {
        ok: true,
        status: 200,
        headers: headersOf({ 'content-type': 'application/json' }),
        json: async () => ({}),
        text: async () => '',
        body: null,
      }
    }
    return accepted()
  }
  const added = addServer({ name: 'no-endpoint', url: 'https://x.test/sse', transport: 'sse' })
  await connectServer(added.server.id, { fetchImpl })
  const state = mcpServerState(added.server.id)
  assert.equal(state.status, 'error')
  assert.match(state.error, /没有返回事件流|SSE/)
  assert.equal(mcpAgentTools().length, 0)
  removeServer(added.server.id)
})
