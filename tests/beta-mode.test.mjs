import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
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
  load(url, context, next) {
    if (url.startsWith(src.href) && url.endsWith('.txt')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
      }
    }
    return next(url, context)
  },
})

// client.ts 在模块顶层读取构建期注入的 __API_ORIGIN__
const { parseBetaChunk, toMessageUsage } = await import('../src/services/api/beta.ts')
const { normalizeStoredSession } = await import('../src/services/chat/normalizeStoredSession.ts')

test('parseBetaChunk maps chat deltas, reasoning and the finish chunk', () => {
  assert.deepEqual(parseBetaChunk('{"choices":[{"delta":{"content":"你好"}}]}'), [
    { type: 'text', text: '你好' },
  ])
  assert.deepEqual(
    parseBetaChunk('{"choices":[{"delta":{"reasoning_content":"想","content":null}}]}'),
    [{ type: 'reasoning', text: '想' }]
  )
  const done = parseBetaChunk(
    '{"choices":[{"text":"","finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":11,"total_tokens":18,"prompt_cache_hit_tokens":2,"prompt_cache_miss_tokens":5,"prompt_tokens_details":{"cached_tokens":2}}}'
  )
  assert.equal(done.length, 1)
  assert.equal(done[0].type, 'finish')
  assert.equal(done[0].reason, 'stop')
  assert.deepEqual(done[0].usage, {
    input_tokens: 5,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 2,
    output_tokens: 11,
  })
})

test('parseBetaChunk maps FIM text chunks and ignores DONE / junk', () => {
  assert.deepEqual(parseBetaChunk('{"choices":[{"text":"return a","index":0}]}'), [
    { type: 'text', text: 'return a' },
  ])
  assert.deepEqual(parseBetaChunk('[DONE]'), [])
  assert.deepEqual(parseBetaChunk('not json'), [])
})

test('toMessageUsage buckets cache, derives miss and surfaces safety tokens', () => {
  assert.deepEqual(
    toMessageUsage({
      prompt_tokens: 10,
      completion_tokens: 4,
      prompt_cache_hit_tokens: 6,
      prompt_cache_miss_tokens: 4,
      completion_tokens_details: { reasoning_tokens: 2, safety_tokens: 3 },
    }),
    {
      input_tokens: 4,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 6,
      output_tokens: 4,
      output_tokens_details: { safety_tokens: 3 },
    }
  )
  // 缺 hit/miss 明细时退回 cached_tokens + 减法
  assert.deepEqual(
    toMessageUsage({
      prompt_tokens: 10,
      completion_tokens: 4,
      prompt_tokens_details: { cached_tokens: 7 },
    }),
    {
      input_tokens: 3,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 7,
      output_tokens: 4,
    }
  )
})

const baseSession = {
  id: 's',
  title: '',
  createdAt: 1,
  updatedAt: 2,
  messages: [],
}

test('normalizeStoredSession validates betaMode and strips junk fim/beta fields', () => {
  assert.equal(normalizeStoredSession({ ...baseSession, betaMode: 'prefix' }).betaMode, 'prefix')
  assert.equal(normalizeStoredSession({ ...baseSession, betaMode: 'fim' }).betaMode, 'fim')
  assert.equal('betaMode' in normalizeStoredSession({ ...baseSession, betaMode: 'weird' }), false)
  assert.equal('betaMode' in normalizeStoredSession(baseSession), false)

  const userOk = normalizeStoredSession({
    ...baseSession,
    messages: [{ id: 'u', role: 'user', content: 'a', files: [], createdAt: 1, fimSuffix: 'x' }],
  })
  assert.equal(userOk.messages[0].fimSuffix, 'x')
  const userBad = normalizeStoredSession({
    ...baseSession,
    messages: [{ id: 'u', role: 'user', content: 'a', files: [], createdAt: 1, fimSuffix: 7 }],
  })
  assert.equal('fimSuffix' in userBad.messages[0], false)

  const assistantOk = normalizeStoredSession({
    ...baseSession,
    messages: [
      {
        id: 'a',
        role: 'assistant',
        createdAt: 1,
        status: 'done',
        blocks: [],
        prefix: true,
        betaPrefix: 'def f():',
      },
    ],
  })
  assert.equal(assistantOk.messages[0].betaPrefix, 'def f():')
  const assistantEmpty = normalizeStoredSession({
    ...baseSession,
    messages: [
      {
        id: 'a',
        role: 'assistant',
        createdAt: 1,
        status: 'done',
        blocks: [],
        prefix: true,
        betaPrefix: '',
      },
    ],
  })
  assert.equal('betaPrefix' in assistantEmpty.messages[0], false)
})
