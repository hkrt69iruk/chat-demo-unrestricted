import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
}
globalThis.__API_ORIGIN__ = 'https://api.deepseek.com'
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
  load(url, context, next) {
    if (url.endsWith('.txt') && url.startsWith(src.href)) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
      }
    }
    return next(url, context)
  },
})
const settings = await import('../src/services/settings.ts')
const { streamMessage, verifyApiKey, uploadFile, streamBetaFim } =
  await import('../src/services/api/client.ts')
const { fetchBalance } = await import('../src/services/api/balance.ts')
const { transcribe } = await import('../src/services/api/speech.ts')
const { fetchRemoteModels, readCachedModels } = await import('../src/services/api/models.ts')
const { buildProviderRequest } = await import('../src/services/api/providerStream.ts')
const { normalizeProviderUrl } = await import('../src/services/api/provider.ts')
const body = {
  model: 'test-model',
  system: 'System',
  messages: [{ role: 'user', content: 'Hi' }],
  thinking: { type: 'disabled' },
  max_tokens: 100,
}
let calls
beforeEach(() => {
  settings.setApiKeyStorage('session')
  storage.clear()
  settings.useSettings.setState({
    apiProvider: 'deepseek',
    apiKey: null,
    officialApiKey: null,
    otherApiKey: null,
    apiKeyStorage: 'persistent',
    model: 'deepseek-flash',
    officialModel: 'deepseek-flash',
    otherModel: '',
    credentialRevision: 0,
    providerConfigPersistent: true,
    providerConfig: { protocol: 'chat-completions', baseUrl: '' },
  })
  calls = []
})
const configure = (protocol = 'chat-completions') => {
  settings.setApiProvider('other')
  settings.setProviderConfig({ protocol, baseUrl: 'https://provider.test/v1' })
  settings.setApiKey('custom-key')
  settings.setModel('test-model')
}
const mockSse = (frames) => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null })
    const text = frames
      .map((frame) => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`)
      .join('')
    // Deliberately split UTF-8/event boundaries.
    const bytes = new TextEncoder().encode(text)
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 7) {
            controller.enqueue(bytes.slice(i, i + 7))
          }
          controller.close()
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    )
  }
}
const collect = async (requestBody = body, signal = new AbortController().signal) => {
  const events = []
  for await (const event of streamMessage(
    settings.useSettings.getState().apiKey,
    requestBody,
    signal
  )) {
    events.push(event)
  }
  return events
}
const textOf = (events, type = 'text_delta') =>
  events
    .filter((event) => event.type === 'content_block_delta' && event.delta.type === type)
    .map((event) => event.delta.text ?? event.delta.thinking)
    .join('')

test('official credentials and models are independent and restored when switching', () => {
  settings.setApiKey('official-key')
  settings.setModel('official-model')
  configure()
  assert.equal(storage.get('chat-demo:api-key'), 'official-key')
  assert.equal(storage.get('chat-demo:other-api-key'), 'custom-key')
  settings.setApiProvider('deepseek')
  assert.equal(settings.useSettings.getState().apiKey, 'official-key')
  assert.equal(settings.useSettings.getState().model, 'official-model')
  settings.setApiProvider('other')
  assert.equal(settings.useSettings.getState().apiKey, 'custom-key')
  assert.equal(settings.useSettings.getState().model, 'test-model')
  settings.setProviderConfig({ protocol: 'responses', baseUrl: 'https://different.test/v1' })
  assert.equal(settings.useSettings.getState().apiKey, null)
  assert.equal(settings.useSettings.getState().model, '')
  assert.equal(storage.has('chat-demo:other-api-key'), false)
})
test('session preference removes both saved keys and survives provider switches', () => {
  settings.setApiKey('official-key')
  configure()
  assert.equal(settings.setApiKeyStorage('session'), true)
  assert.equal(storage.has('chat-demo:api-key'), false)
  assert.equal(storage.has('chat-demo:other-api-key'), false)
  settings.setApiProvider('deepseek')
  assert.equal(settings.useSettings.getState().apiKey, 'official-key')
  settings.setApiProvider('other')
  settings.setApiKey('memory-custom')
  assert.equal(storage.has('chat-demo:other-api-key'), false)
  assert.equal(settings.setApiKeyStorage('persistent'), true)
  assert.equal(storage.get('chat-demo:api-key'), 'official-key')
  assert.equal(storage.get('chat-demo:other-api-key'), 'memory-custom')
})
test('Chat Completions normalizes text, reasoning, usage and fragmented tools', async () => {
  configure()
  mockSse([
    {
      id: 'chat-1',
      choices: [
        {
          delta: {
            reasoning_content: '想',
            content: '你好',
            tool_calls: [
              { index: 0, id: 'call-1', function: { name: 'lookup', arguments: '{"x":' } },
            ],
          },
        },
      ],
    },
    {
      choices: [
        {
          delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] },
          finish_reason: 'tool_calls',
        },
      ],
    },
    {
      choices: [],
      usage: {
        prompt_tokens: 10,
        prompt_tokens_details: { cached_tokens: 3 },
        completion_tokens: 4,
      },
    },
    '[DONE]',
  ])
  const events = await collect()
  assert.equal(calls[0].url, 'https://provider.test/v1/chat/completions')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer custom-key')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(calls[0].body.messages[0].role, 'system')
  assert.equal(textOf(events), '你好')
  assert.equal(textOf(events, 'thinking_delta'), '想')
  assert.equal(
    events
      .filter(
        (event) => event.type === 'content_block_delta' && event.delta.type === 'input_json_delta'
      )
      .map((event) => event.delta.partial_json)
      .join(''),
    '{"x":1}'
  )
  assert.equal(events.at(-2).delta.stop_reason, 'tool_use')
  assert.equal(events.at(-2).usage.input_tokens, 7)
  assert.equal(events.at(-2).usage.cache_read_input_tokens, 3)
  assert.equal(events.at(-1).type, 'message_stop')
})
test('Responses uses input/instructions and normalized tool arguments and usage', async () => {
  configure('responses')
  mockSse([
    { type: 'response.created', response: { id: 'r-1', model: 'test-model' } },
    { type: 'response.reasoning_summary_text.delta', output_index: 0, delta: 'Think' },
    { type: 'response.output_text.delta', output_index: 1, delta: 'Answer' },
    {
      type: 'response.output_item.added',
      item: { type: 'function_call', id: 'fc-1', call_id: 'call-1', name: 'lookup', arguments: '' },
    },
    { type: 'response.function_call_arguments.delta', item_id: 'fc-1', delta: '{"x":1}' },
    { type: 'response.completed', response: { usage: { input_tokens: 12, output_tokens: 5 } } },
  ])
  const events = await collect()
  assert.equal(calls[0].url, 'https://provider.test/v1/responses')
  assert.equal(calls[0].body.instructions, 'System')
  assert.deepEqual(calls[0].body.input, [{ role: 'user', content: 'Hi' }])
  assert.equal(textOf(events), 'Answer')
  assert.equal(events.at(-2).usage.output_tokens, 5)
  assert.equal(events.at(-2).delta.stop_reason, 'tool_use')
})
test('Anthropic uses Messages headers, max_tokens and preserves native events', async () => {
  configure('anthropic')
  mockSse([
    {
      type: 'message_start',
      message: { id: 'msg-1', model: 'test-model', usage: { input_tokens: 3, output_tokens: 0 } },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Think' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 2 },
    },
    { type: 'message_stop' },
  ])
  const events = await collect()
  assert.equal(calls[0].url, 'https://provider.test/v1/messages')
  assert.equal(calls[0].init.headers['x-api-key'], 'custom-key')
  assert.equal(calls[0].init.headers['anthropic-version'], '2023-06-01')
  assert.equal(calls[0].body.max_tokens, 100)
  assert.equal(calls[0].body.safety_check, undefined)
  assert.equal(textOf(events, 'thinking_delta'), 'Think')
  assert.equal(events.at(-1).type, 'message_stop')
})
test('Gemini uses model path/header, roles, thoughts, function calls and usage', async () => {
  configure('gemini')
  mockSse([
    {
      candidates: [
        {
          content: {
            parts: [
              { text: 'Think', thought: true },
              { text: 'Answer' },
              { functionCall: { name: 'lookup', args: { x: 1 } } },
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 10,
        cachedContentTokenCount: 2,
        candidatesTokenCount: 4,
        thoughtsTokenCount: 1,
      },
    },
  ])
  const events = await collect()
  assert.equal(
    calls[0].url,
    'https://provider.test/v1/models/test-model:streamGenerateContent?alt=sse'
  )
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'custom-key')
  assert.equal(calls[0].body.contents[0].role, 'user')
  assert.equal(textOf(events), 'Answer')
  assert.equal(textOf(events, 'thinking_delta'), 'Think')
  assert.equal(events.at(-2).usage.output_tokens, 5)
  assert.equal(events.at(-2).delta.stop_reason, 'tool_use')
})
test('tool histories translate into protocol-specific result/call representations', () => {
  const toolBody = {
    ...body,
    messages: [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'c1', name: 'lookup', input: { x: 1 } }],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'c1', content: 'result' },
          { type: 'text', text: 'next' },
        ],
      },
    ],
    tools: [
      { name: 'lookup', description: 'Lookup', input_schema: { type: 'object', properties: {} } },
    ],
  }
  for (const protocol of ['chat-completions', 'responses', 'anthropic', 'gemini']) {
    const wire = buildProviderRequest({ protocol, baseUrl: 'https://provider.test/v1' }, toolBody)
    assert.ok(JSON.stringify(wire.body).includes('result'))
    assert.ok(JSON.stringify(wire.body).includes('lookup'))
  }
})
test('all official-only paths fail before fetching with custom credentials', async () => {
  configure()
  globalThis.fetch = async () => {
    assert.fail('custom key sent to an official endpoint')
  }
  await assert.rejects(verifyApiKey('custom-key'), /only available/)
  await assert.rejects(fetchBalance('custom-key', new AbortController().signal), /only available/)
  await assert.rejects(
    uploadFile('custom-key', new File(['x'], 'x.txt'), 'user_data'),
    /only available/
  )
  await assert.rejects(transcribe('custom-key', new Blob(['x'])), /only available/)
  await assert.rejects(async () => {
    for await (const _ of streamBetaFim(
      'custom-key',
      { model: 'deepseek-flash', prompt: 'x', stream: true },
      new AbortController().signal
    )) {
      void _
    }
  }, /only available/)
  await assert.rejects(
    collect({
      ...body,
      messages: [
        {
          role: 'user',
          content: [{ type: 'image', source: { type: 'file', file_id: 'official-file' } }],
        },
      ],
    }),
    /files/
  )
})
test('truncated, malformed and failed provider streams fail explicitly', async () => {
  configure()
  mockSse([{ choices: [{ delta: { content: 'partial' } }] }])
  await assert.rejects(collect(), /before completion/)
  mockSse(['not-json'])
  await assert.rejects(collect(), /Invalid JSON/)
  mockSse([{ error: { message: 'bad key' } }])
  await assert.rejects(collect(), /bad key/)
  settings.setProviderConfig({ protocol: 'responses', baseUrl: 'https://provider.test/v1' })
  settings.setApiKey('custom-key')
  mockSse([{ type: 'response.failed', response: { error: { message: 'failed' } } }])
  await assert.rejects(collect(), /failed/)
})
test('models use selected protocol and isolated caches, never official fallback', async () => {
  for (const protocol of ['chat-completions', 'responses', 'anthropic', 'gemini']) {
    configure(protocol)
    assert.equal(readCachedModels(), null)
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init })
      return Response.json(
        protocol === 'gemini'
          ? { models: [{ name: 'models/gemini-test', displayName: 'Gemini Test' }] }
          : { data: [{ id: protocol }] }
      )
    }
    const result = await fetchRemoteModels('custom-key')
    assert.equal(result[0].id, protocol === 'gemini' ? 'gemini-test' : protocol)
    assert.deepEqual(readCachedModels(), result)
    assert.equal(calls.at(-1).url, 'https://provider.test/v1/models')
  }
  globalThis.fetch = async () => {
    calls.push({ failed: true })
    return new Response('', { status: 404 })
  }
  const count = calls.length
  await assert.rejects(fetchRemoteModels('custom-key'), /404/)
  assert.equal(calls.length, count + 1)
})
test('official keeps original endpoint, authentication and Messages payload', async () => {
  settings.setApiKey('official-key')
  mockSse([
    { type: 'message_start', message: { id: 'official', model: 'deepseek-flash' } },
    { type: 'message_stop' },
  ])
  await collect({ ...body, model: 'deepseek-flash', safety_check: { level: 'high' } })
  assert.equal(calls[0].url, 'https://api.deepseek.com/anthropic/v1/messages')
  assert.equal(calls[0].init.headers['x-api-key'], 'official-key')
  assert.deepEqual(calls[0].body.safety_check, { level: 'high' })
})
test('URL normalization accepts bases/full endpoints and rejects embedded secrets', () => {
  assert.equal(
    normalizeProviderUrl('https://provider.test/v1/chat/completions'),
    'https://provider.test/v1'
  )
  assert.equal(
    normalizeProviderUrl('https://provider.test/v1beta/'),
    'https://provider.test/v1beta'
  )
  for (const url of [
    'javascript:foo',
    'https://key@provider.test',
    'https://provider.test?key=secret',
    'https://provider.test#secret',
  ]) {
    assert.throws(() => normalizeProviderUrl(url))
  }
})

test('custom configuration reloads while session-only keys never reload', async () => {
  configure('gemini')
  const saved = await import('../src/services/settings.ts?provider-reload=persistent')
  assert.equal(saved.useSettings.getState().apiProvider, 'other')
  assert.equal(saved.useSettings.getState().apiKey, 'custom-key')
  assert.equal(saved.useSettings.getState().model, 'test-model')
  assert.equal(saved.useSettings.getState().providerConfig.protocol, 'gemini')
  assert.equal(settings.setApiKeyStorage('session'), true)
  const session = await import('../src/services/settings.ts?provider-reload=session')
  assert.equal(session.useSettings.getState().apiProvider, 'other')
  assert.equal(session.useSettings.getState().apiKey, null)
  assert.equal(session.useSettings.getState().otherApiKey, null)
})
test('old tabs cannot bind their key to a different stored provider configuration', () => {
  configure()
  storage.set(
    'chat-demo:provider-config',
    JSON.stringify({ protocol: 'responses', baseUrl: 'https://different.test/v1' })
  )
  assert.throws(() => settings.setApiKey('old-tab-key'), /another tab/)
  assert.equal(storage.get('chat-demo:other-api-key'), 'custom-key')
})
test('Gemini thought signatures survive tool round trips', async () => {
  configure('gemini')
  mockSse([
    {
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: { name: 'lookup', args: { x: 1 } },
                thoughtSignature: 'opaque-signature',
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
    },
  ])
  const events = await collect()
  const call = events.find(
    (event) => event.type === 'content_block_start' && event.content_block.type === 'tool_use'
  ).content_block
  assert.equal(call.thoughtSignature, 'opaque-signature')
  const wire = buildProviderRequest(settings.useSettings.getState().providerConfig, {
    ...body,
    messages: [
      { role: 'assistant', content: [{ ...call, input: { x: 1 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: 'ok' }] },
    ],
  })
  assert.equal(wire.body.contents[0].parts[0].thoughtSignature, 'opaque-signature')
})
test('HTTP and wrong-content-type errors are explicit; aborted streams do not succeed', async () => {
  configure()
  globalThis.fetch = async () => Response.json({ error: { message: 'Denied' } }, { status: 401 })
  await assert.rejects(collect(), /Denied/)
  globalThis.fetch = async () => Response.json({ unexpected: true })
  await assert.rejects(collect(), /server-sent event/)
  const controller = new AbortController()
  controller.abort(new DOMException('Stopped', 'AbortError'))
  mockSse([{ choices: [{ delta: { content: 'text' }, finish_reason: 'stop' }] }])
  await assert.rejects(collect(body, controller.signal), /Stopped/)
})
test('stale custom key cannot be sent after switching back to Official', async () => {
  configure()
  settings.setApiProvider('deepseek')
  globalThis.fetch = async () => assert.fail('stale key must not leave the browser')
  await assert.rejects(async () => {
    for await (const _ of streamMessage('custom-key', body, new AbortController().signal)) {
      void _
    }
  }, /changed/)
  await assert.rejects(fetchBalance('custom-key', new AbortController().signal), /changed/)
})
test('Anthropic default output accommodates thinking and invalid explicit limits fail locally', () => {
  const config = { protocol: 'anthropic', baseUrl: 'https://provider.test/v1' }
  const request = {
    ...body,
    max_tokens: undefined,
    thinking: { type: 'enabled', budget_tokens: 8000 },
    temperature: 0.3,
  }
  const wire = buildProviderRequest(config, request)
  assert.equal(wire.body.max_tokens, 9024)
  assert.equal(wire.body.temperature, undefined)
  assert.throws(
    () => buildProviderRequest(config, { ...request, max_tokens: 4000 }),
    /greater than/
  )
})

test('native Anthropic normal chat defaults omit incompatible sampling across model families', async () => {
  configure('anthropic')
  for (const model of [
    'claude-sonnet-4-5',
    'claude-sonnet-4-6',
    'claude-opus-4-7',
    'claude-opus-5-5',
    'gateway-model',
  ]) {
    for (const enabled of [false, true]) {
      mockSse([{ type: 'message_stop' }])
      const state = settings.useSettings.getState()
      await collect({
        ...body,
        model,
        max_tokens: undefined,
        temperature: state.temperature,
        top_p: state.topP,
        thinking: enabled ? { type: 'enabled', budget_tokens: 2048 } : { type: 'disabled' },
      })
      const payload = calls.at(-1).body
      assert.equal(payload.temperature, undefined)
      assert.equal(payload.top_p, undefined)
      assert.equal(payload.model, model)
      if (enabled) {
        assert.equal(
          payload.thinking.type,
          ['claude-sonnet-4-6', 'claude-opus-4-7', 'claude-opus-5-5'].includes(model)
            ? 'adaptive'
            : 'enabled'
        )
      }
    }
  }
})

test('native Anthropic cumulative partial usage retains initial cache/input counters', async () => {
  configure('anthropic')
  mockSse([
    {
      type: 'message_start',
      message: {
        id: 'm',
        usage: { input_tokens: 11, cache_read_input_tokens: 3, output_tokens: 0 },
      },
    },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ])
  const events = await collect()
  assert.deepEqual(events.find((e) => e.type === 'message_delta').usage, {
    input_tokens: 11,
    cache_read_input_tokens: 3,
    cache_creation_input_tokens: 0,
    output_tokens: 7,
  })
  assert.equal(events[0].message.usage.output_tokens, 0)
})

test('native Anthropic tool continuation preserves signed/redacted thinking and original ordered text/tools', async () => {
  const { createToolContinuation } = await import('../src/services/api/toolContinuation.ts')
  configure('anthropic')
  const original = [
    { type: 'thinking', thinking: 'opaque summary', signature: 'signed' },
    { type: 'redacted_thinking', data: 'encrypted' },
    { type: 'text', text: 'Checking' },
    { type: 'tool_use', id: 't1', name: 'lookup', input: { q: 'a' } },
  ]
  mockSse([
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'opaque summary' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'signature_delta', signature: 'signed' },
    },
    { type: 'content_block_start', index: 1, content_block: original[1] },
    { type: 'content_block_start', index: 2, content_block: original[2] },
    { type: 'content_block_start', index: 3, content_block: { ...original[3], input: {} } },
    {
      type: 'content_block_delta',
      index: 3,
      delta: { type: 'input_json_delta', partial_json: '{"q":"a"}' },
    },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
    { type: 'message_stop' },
  ])
  const continuation = createToolContinuation()
  for (const event of await collect()) {
    continuation.observe(event)
  }
  assert.deepEqual(continuation.content(), original)
  mockSse([{ type: 'message_stop' }])
  await collect({
    ...body,
    messages: [
      ...body.messages,
      { role: 'assistant', content: continuation.content() },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    ],
  })
  assert.deepEqual(calls.at(-1).body.messages[1].content, original)
  const invalid = createToolContinuation()
  invalid.observe({ type: 'content_block_start', index: 0, content_block: original[3] })
  invalid.observe({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'input_json_delta', partial_json: '{' },
  })
  assert.throws(() => invalid.content(), SyntaxError)
})

test('Gemini unsuccessful finishes never authorize tool execution', async () => {
  configure('gemini')
  for (const [finish, expected] of [
    ['MAX_TOKENS', 'max_tokens'],
    ['SAFETY', 'refusal'],
    ['RECITATION', 'refusal'],
    ['STOP', 'tool_use'],
  ]) {
    mockSse([
      {
        candidates: [
          {
            content: { parts: [{ functionCall: { name: 'lookup', args: {} } }] },
            finishReason: finish,
          },
        ],
      },
    ])
    assert.equal(
      (await collect()).find((e) => e.type === 'message_delta').delta.stop_reason,
      expected
    )
  }
  mockSse([
    {
      candidates: [
        {
          content: { parts: [{ functionCall: { name: 'lookup' } }] },
          finishReason: 'MALFORMED_FUNCTION_CALL',
        },
      ],
    },
  ])
  await assert.rejects(collect(), /Gemini generation failed/)
})

test('storage toggles reject stale custom identities even with Official active', () => {
  configure()
  settings.setApiKeyStorage('session')
  settings.setApiProvider('deepseek')
  storage.set(
    'chat-demo:provider-config',
    JSON.stringify({ protocol: 'anthropic', baseUrl: 'https://new.test/v1' })
  )
  assert.equal(settings.setApiKeyStorage('persistent'), false)
  assert.equal(storage.get('chat-demo:other-api-key'), undefined)
  assert.equal(settings.useSettings.getState().apiKeyStorage, 'session')
})

test('provider and credential persistence failures retain coherent old state', () => {
  configure()
  const previous = settings.useSettings.getState()
  const original = globalThis.localStorage.setItem
  globalThis.localStorage.setItem = (key, value) => {
    if (key === 'chat-demo:provider-config') {
      throw new Error('QuotaExceededError')
    }
    original(key, value)
  }
  try {
    assert.throws(
      () => settings.setProviderConfig({ protocol: 'anthropic', baseUrl: 'https://new.test/v1' }),
      /persist/
    )
    assert.equal(settings.useSettings.getState(), previous)
    assert.equal(storage.get('chat-demo:other-api-key'), 'custom-key')
  } finally {
    globalThis.localStorage.setItem = original
  }
  globalThis.localStorage.setItem = () => {
    throw new Error('QuotaExceededError')
  }
  try {
    assert.throws(() => settings.setApiKey('replacement'), /persist/)
    assert.equal(settings.useSettings.getState().apiKey, 'custom-key')
    settings.setModel('memory-model')
    settings.setApiProvider('deepseek')
    settings.setApiProvider('other')
    assert.equal(settings.useSettings.getState().model, 'memory-model')
  } finally {
    globalThis.localStorage.setItem = original
  }
})

test('blocked storage permits clean session-only configuration, key and independent models', () => {
  settings.setApiKeyStorage('session')
  const original = globalThis.localStorage
  globalThis.localStorage = {
    getItem() {
      throw new Error('SecurityError')
    },
    setItem() {
      throw new Error('SecurityError')
    },
    removeItem() {
      throw new Error('SecurityError')
    },
  }
  try {
    settings.setApiProvider('other')
    settings.setProviderConfig({ protocol: 'responses', baseUrl: 'https://session.test/v1' })
    settings.setApiKey('session-key')
    settings.setModel('manual-model')
    settings.setApiProvider('deepseek')
    settings.setModel('official-memory-model')
    settings.setApiProvider('other')
    assert.equal(settings.useSettings.getState().model, 'manual-model')
    assert.equal(settings.useSettings.getState().apiKey, 'session-key')
    settings.setApiProvider('deepseek')
    assert.equal(settings.useSettings.getState().model, 'official-memory-model')
  } finally {
    globalThis.localStorage = original
  }
})

test('model fetch results are invalidated by credential changes with same endpoint', async () => {
  configure()
  let resolve
  globalThis.fetch = () =>
    new Promise((done) => {
      resolve = done
    })
  const old = fetchRemoteModels('custom-key')
  settings.setApiKey('new-key')
  resolve(new Response(JSON.stringify({ data: [{ id: 'old-only' }] })))
  await assert.rejects(old, /credential changed/)
  assert.equal(readCachedModels(), null)
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ id: 'new-only' }] }))
  await fetchRemoteModels('new-key')
  assert.equal(readCachedModels()[0].id, 'new-only')
  settings.setApiKey('third-key')
  assert.equal(readCachedModels(), null)
  assert.equal(
    [...storage.keys()].some((k) => k.includes('models-cache')),
    false
  )
})

// Execute the real credential hook with a minimal deterministic hook scheduler.
// Only UI hooks/i18n are substituted; validation, verification and settings are real.
let hookRuntime
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/settings/useApiKeyForm.ts')) {
      const sources = {
        react: `export const useState = (...args) => globalThis.__providerHook.useState(...args); export const useRef = (...args) => globalThis.__providerHook.useRef(...args); export const useEffect = (...args) => globalThis.__providerHook.useEffect(...args);`,
        '../../i18n/index.js': `export const useTranslate = () => (key, args) => args?.message ?? key;`,
        '../../services/settings.js': `export const useSettings = Object.assign(selector => selector(globalThis.__providerSettings.useSettings.getState()), { getState: () => globalThis.__providerSettings.useSettings.getState() }); export const setApiKey = key => globalThis.__providerSettings.setApiKey(key);`,
      }
      if (sources[specifier]) {
        return {
          url: 'data:text/javascript,' + encodeURIComponent(sources[specifier]),
          shortCircuit: true,
        }
      }
    }
    return next(specifier, context)
  },
})
globalThis.__providerSettings = settings
const { useApiKeyForm } = await import('../src/components/settings/useApiKeyForm.ts')
const mountForm = (draft) => {
  const slots = []
  let cursor = 0
  let queued = []
  hookRuntime = {
    useState(initial) {
      const i = cursor++
      slots[i] ??= { value: initial }
      return [
        slots[i].value,
        (value) => {
          slots[i].value = value
        },
      ]
    },
    useRef(initial) {
      const i = cursor++
      slots[i] ??= { current: initial }
      return slots[i]
    },
    useEffect(effect, dependencies) {
      const i = cursor++
      if (!slots[i] || dependencies.some((value, n) => value !== slots[i].dependencies[n])) {
        slots[i]?.cleanup?.()
        slots[i] = { dependencies }
        queued.push(() => {
          slots[i].cleanup = effect()
        })
      }
    },
  }
  const render = () => {
    globalThis.__providerHook = hookRuntime
    cursor = 0
    const result = useApiKeyForm(undefined, draft)
    const effects = queued
    queued = []
    effects.forEach((effect) => effect())
    return result
  }
  render()
  return {
    render,
    enter(value) {
      render().setValue(value)
      return render()
    },
    unmount() {
      slots.forEach((slot) => slot?.cleanup?.())
    },
  }
}

test('credential form blocks invalid or uncommitted endpoint drafts on every submit path', async () => {
  configure()
  for (const draft of [
    'https://different.test/v1?secret=x',
    'https://different.test/v1',
    'not a URL',
  ]) {
    const mounted = mountForm(draft)
    await mounted.enter('key-for-visible-endpoint').submit()
    assert.equal(settings.useSettings.getState().apiKey, 'custom-key')
    assert.ok(mounted.render().error)
    mounted.unmount()
  }
  const mounted = mountForm('https://provider.test/v1')
  await mounted.enter('valid-new-key').submit()
  assert.equal(settings.useSettings.getState().apiKey, 'valid-new-key')
  mounted.unmount()
})

test('pending credential verification cannot save after unmount, newer key or provider switch', async () => {
  for (const change of ['unmount', 'new-key', 'provider']) {
    settings.setApiProvider('deepseek')
    settings.setApiKey('existing-official')
    let resolve
    let signal
    globalThis.fetch = (url, init) => {
      signal = init.signal
      return new Promise((done) => {
        resolve = done
      })
    }
    const mounted = mountForm()
    const submission = mounted.enter('stale-key').submit()
    assert.ok(resolve)
    if (change === 'unmount') {
      mounted.unmount()
    }
    if (change === 'new-key') {
      settings.setApiKey('newer-key')
    }
    if (change === 'provider') {
      settings.setApiProvider('other')
    }
    if (change !== 'unmount') {
      mounted.render()
    }
    assert.equal(signal.aborted, true)
    resolve(new Response('{}'))
    await submission
    assert.equal(
      settings.useSettings.getState().officialApiKey,
      change === 'new-key' ? 'newer-key' : 'existing-official'
    )
    mounted.unmount()
  }
})

test('known stored credentials fail closed when storage later becomes inaccessible', () => {
  configure()
  settings.setApiProvider('deepseek')
  settings.setApiKey('official-saved')
  const original = globalThis.localStorage
  globalThis.localStorage = {
    getItem() {
      throw new Error('SecurityError')
    },
    setItem() {
      throw new Error('SecurityError')
    },
    removeItem() {
      throw new Error('SecurityError')
    },
  }
  try {
    assert.equal(settings.setApiKeyStorage('session'), false)
    assert.throws(
      () => settings.setProviderConfig({ protocol: 'responses', baseUrl: 'https://blocked.test' }),
      /SecurityError/
    )
    assert.equal(settings.useSettings.getState().providerConfig.baseUrl, 'https://provider.test/v1')
  } finally {
    globalThis.localStorage = original
  }
})

test('reset clears both in-memory model selections without changing credentials', () => {
  settings.setModel('official-manual')
  configure()
  settings.resetSettings()
  assert.equal(settings.useSettings.getState().model, '')
  settings.setApiProvider('deepseek')
  assert.equal(settings.useSettings.getState().model, 'deepseek-flash')
  settings.setApiProvider('other')
  assert.equal(settings.useSettings.getState().model, '')
  assert.equal(settings.useSettings.getState().apiKey, 'custom-key')
})

test('Official model fallback stops before sending an outdated credential again', async () => {
  settings.setApiKey('official-A')
  let resolve
  let count = 0
  globalThis.fetch = () => {
    count++
    return new Promise((done) => {
      resolve = done
    })
  }
  const pending = fetchRemoteModels('official-A')
  settings.setApiKey('official-B')
  resolve(new Response('{}', { status: 401 }))
  await assert.rejects(pending, /credential changed/)
  assert.equal(count, 1)
})

test('late config failure restores removed key and model before publishing state', () => {
  configure()
  const previous = settings.useSettings.getState()
  const original = globalThis.localStorage.setItem
  globalThis.localStorage.setItem = (key, value) => {
    if (key === 'chat-demo:provider-config') {
      assert.equal(storage.has('chat-demo:other-api-key'), false)
      throw new Error('quota')
    }
    original(key, value)
  }
  try {
    assert.throws(
      () => settings.setProviderConfig({ protocol: 'responses', baseUrl: 'https://new.test' }),
      /persist/
    )
    assert.equal(settings.useSettings.getState(), previous)
    assert.equal(storage.get('chat-demo:other-api-key'), 'custom-key')
    assert.equal(storage.get('chat-demo:other-model'), 'test-model')
  } finally {
    globalThis.localStorage.setItem = original
  }
})

test('custom model network failures expose localized guidance without diagnosing CORS', async () => {
  configure()
  const { ApiError } = await import('../src/services/api/transport.ts')
  const { translate } = await import('../src/i18n/index.ts')
  globalThis.fetch = async (url) => {
    calls.push(url)
    throw new TypeError('Load failed')
  }
  const error = await fetchRemoteModels('custom-key').catch((cause) => cause)
  assert.ok(error instanceof ApiError)
  assert.equal(error.kind, 'network')
  assert.equal(error.status, undefined)
  assert.deepEqual(error.localMessage, { key: 'apiCustomNetworkFailed' })
  assert.equal(calls.length, 1)
  for (const [locale, expected] of [
    ['en-US', /Possible causes.*CORS.*network.*certificate.*mixed content.*you control/],
    ['zh-CN', /可能原因.*CORS.*网络.*证书.*混合内容.*自己控制/],
  ]) {
    settings.useSettings.setState({ locale })
    assert.match(translate(error.localMessage.key), expected)
  }
})

test('custom model timeout has separate guidance, including while reading the body', async (t) => {
  configure()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const readingBody of [false, true]) {
    globalThis.fetch = async (_url, { signal }) => {
      const pending = new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
      return readingBody ? { ok: true, json: () => pending } : pending
    }
    const pending = fetchRemoteModels('custom-key').catch((cause) => cause)
    await Promise.resolve()
    t.mock.timers.tick(8000)
    const error = await pending
    assert.equal(error.kind, 'network')
    assert.deepEqual(error.localMessage, { key: 'apiCustomModelsTimeout' })
    assert.equal(error.status, undefined)
  }
})

test('custom model HTTP failures retain status and only 404/405 suggest manual IDs', async () => {
  configure()
  for (const status of [404, 405, 401, 429, 500]) {
    globalThis.fetch = async (url) => {
      calls.push(url)
      return new Response('', { status })
    }
    const error = await fetchRemoteModels('custom-key').catch((cause) => cause)
    assert.equal(error.kind, 'http')
    assert.equal(error.status, status)
    if (status === 404 || status === 405) {
      assert.deepEqual(error.localMessage, {
        key: 'apiCustomModelsUnavailable',
        params: { status },
      })
    } else {
      assert.equal(error.localMessage, undefined)
      assert.equal(error.message, `HTTP ${status}`)
    }
  }
  assert.equal(calls.length, 5)
})

test('official model network failures keep raw errors and existing fallback attempts', async () => {
  settings.setApiKey('official-key')
  const original = new TypeError('Load failed')
  globalThis.fetch = async (url) => {
    calls.push(url)
    throw original
  }
  assert.equal(await fetchRemoteModels('official-key').catch((cause) => cause), original)
  assert.equal(calls.length, 2)
})

test('custom chat network failures are actionable while official and abort errors stay intact', async () => {
  configure()
  const original = new TypeError('Load failed')
  globalThis.fetch = async () => { throw original }
  const custom = await collect().catch((cause) => cause)
  assert.equal(custom.kind, 'network')
  assert.deepEqual(custom.localMessage, { key: 'apiCustomNetworkFailed' })

  const controller = new AbortController()
  const stopped = new DOMException('Stopped', 'AbortError')
  globalThis.fetch = async () => {
    controller.abort(stopped)
    throw stopped
  }
  assert.equal(await collect(body, controller.signal).catch((cause) => cause), stopped)

  settings.setApiProvider('deepseek')
  settings.setApiKey('official-key')
  globalThis.fetch = async () => { throw original }
  const official = await collect().catch((cause) => cause)
  assert.equal(official.kind, 'network')
  assert.equal(official.message, 'Load failed')
  assert.equal(official.localMessage, undefined)
})


test('chat notices preserve custom connection guidance instead of generic network blame', async () => {
  const { describeReply } = await import('../src/services/chat/describe.ts')
  const { translate } = await import('../src/i18n/index.ts')
  const reply = { status: 'error', blocks: [], error: {
    kind: 'network', message: 'Load failed', localMessage: { key: 'apiCustomNetworkFailed' },
  } }
  assert.equal(describeReply(reply).text, translate('apiCustomNetworkFailed'))
  assert.notEqual(describeReply(reply).text, translate('commonNetworkErrorToast'))
  delete reply.error.localMessage
  assert.equal(describeReply(reply).text, translate('commonNetworkErrorToast'))
  reply.error.localMessage = { key: 'unknownFutureMessage' }
  assert.equal(describeReply(reply).text, translate('commonNetworkErrorToast'))
})
