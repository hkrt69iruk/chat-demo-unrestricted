import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
})

const src = new URL('../src/', import.meta.url)
const client = new URL('services/api/client.ts', src)
const hooks = registerHooks({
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
    if (url === client.href) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export const streamMessage = (...args) => globalThis.chatUsageTestStream(...args)',
      }
    }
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

const { createRequestUsageRecorder, clearLedger, ledgerSeries, useLedger } =
  await import('../src/services/chat/usageLedger.ts')
const { resetDailyUsage, useDailyUsage } = await import('../src/services/chat/dailyUsage.ts')
const { cancelAllCompressions, cancelCompression, compressSession, isCompressing } =
  await import('../src/services/chat/compression.ts')
hooks.deregister()

const usage = (input, output) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: 2,
  cache_creation_input_tokens: 3,
})
const start = (usage) => ({ type: 'message_start', message: { usage } })
const end = (usage, reason = 'end_turn') => ({
  type: 'message_delta',
  delta: { stop_reason: reason },
  usage,
})
const model = 'deepseek-flash'
const today = () => ledgerSeries(useLedger.getState().days, 1)[0]
const session = (id) => ({
  id,
  messages: Array.from({ length: 5 }, (_, index) => ({
    id: `message-${index}`,
    role: 'user',
    content: `Question ${index}`,
  })),
})

beforeEach(() => {
  clearLedger()
  resetDailyUsage()
})

test('bill a tool round once even when stopping or retrying before fresh usage', () => {
  const details = { sessionId: 'tool-session', pages: 4 }
  const toolRound = createRequestUsageRecorder(model, details)
  toolRound.observe(start(usage(6, 0)))
  toolRound.observe(end(usage(6, 7), 'tool_use'))
  toolRound.record()
  toolRound.record()
  const retry = createRequestUsageRecorder(model, details)
  retry.observe(start(undefined))
  retry.record()

  assert.equal(today().requests, 1)
  assert.equal(today().input, 6)
  assert.equal(today().output, 7)
  assert.equal(today().pages, 4)
  assert.equal(useDailyUsage.getState().totalTokens, 18)

  const nextRound = createRequestUsageRecorder(model, details)
  nextRound.observe(end(usage(6, 7)))
  nextRound.record()
  assert.equal(today().sessions['tool-session'].requests, 2)
  assert.equal(
    today().hourly.reduce((sum, count) => sum + count, 0),
    2
  )
  assert.equal(useDailyUsage.getState().totalTokens, 36)
})

test('bill compression under the session and the model that produced the summary', async () => {
  globalThis.chatUsageTestStream = async function* (_key, body) {
    assert.equal(body.model, model)
    yield start(usage(15, 0))
    yield { type: 'content_block_start', content_block: { type: 'text', text: 'A summary' } }
    yield end(usage(15, 6))
  }
  const outcome = await compressSession(session('summary-session'), 'test-key', 'en')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.compression.summary, 'A summary')
  assert.equal(today().sessions['summary-session'].requests, 1)
  assert.equal(today().models[model].output, 6)
  assert.equal(today().pages, 0)
  assert.equal(useDailyUsage.getState().totalTokens, 26)
})

test('abort an in-flight compression, retain reported usage, and release the busy state', async () => {
  const started = Promise.withResolvers()
  globalThis.chatUsageTestStream = async function* (_key, _body, signal) {
    yield start(usage(15, 0))
    yield { type: 'content_block_start', content_block: { type: 'text', text: 'Partial summary' } }
    await new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      started.resolve()
    })
  }
  const target = session('cancel-session')
  const pending = compressSession(target, 'test-key', 'en')
  await started.promise
  assert.equal(isCompressing(target.id), true)
  assert.deepEqual(await compressSession(target, 'test-key', 'en'), { ok: false, reason: 'busy' })
  cancelCompression(target.id)
  assert.deepEqual(await pending, { ok: false, reason: 'error' })
  assert.equal(isCompressing(target.id), false)
  assert.equal(today().sessions[target.id].requests, 1)
  assert.equal(useDailyUsage.getState().totalTokens, 20)
})

test('caller signals and bulk cancellation stop compression without inventing usage', async () => {
  const firstStarted = Promise.withResolvers()
  const secondStarted = Promise.withResolvers()
  const starts = [firstStarted, secondStarted]
  let calls = 0
  globalThis.chatUsageTestStream = async function* (_key, _body, signal) {
    const started = starts[calls++]
    yield start(undefined)
    await new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      started.resolve()
    })
  }
  const alreadyAborted = new AbortController()
  alreadyAborted.abort()
  const first = session('first')
  assert.deepEqual(await compressSession(first, 'test-key', 'en', alreadyAborted.signal), {
    ok: false,
    reason: 'error',
  })
  assert.equal(calls, 0)

  const controller = new AbortController()
  const pendingFirst = compressSession(first, 'test-key', 'en', controller.signal)
  const pendingSecond = compressSession(session('second'), 'test-key', 'en')
  await Promise.all([firstStarted.promise, secondStarted.promise])
  controller.abort()
  assert.equal((await pendingFirst).ok, false)
  cancelAllCompressions()
  assert.equal((await pendingSecond).ok, false)
  assert.equal(today().requests, 0)
  assert.equal(useDailyUsage.getState().totalTokens, 0)
})
