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
        source: 'export const streamMessage = (...args) => globalThis.summaryTestStream(...args)',
      }
    }
    if (url.startsWith(src.href) && /\.(txt|md)$/.test(url)) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
      }
    }
    return next(url, context)
  },
})

const { compressSession, cancelAllCompressions } =
  await import('../src/services/chat/compression.ts')
const { clearLedger } = await import('../src/services/chat/usageLedger.ts')
const { resetDailyUsage } = await import('../src/services/chat/dailyUsage.ts')
hooks.deregister()

const rounds = (id) => ({
  id,
  messages: [
    { id: 'q0', role: 'user', content: '第一轮提问' },
    { id: 'q1', role: 'user', content: '第二轮提问' },
    { id: 'q2', role: 'user', content: '第三轮提问' },
    { id: 'q3', role: 'user', content: '第四轮提问' },
    { id: 'q4', role: 'user', content: '第五轮提问' },
  ],
})

/** 每次请求只回一段正文，并记录请求体用于断言提示词结构 */
const answerWith = (texts) => {
  const bodies = []
  let calls = 0
  globalThis.summaryTestStream = async function* (_key, body) {
    bodies.push(body)
    const text = texts[Math.min(calls, texts.length - 1)]
    calls += 1
    yield { type: 'content_block_start', content_block: { type: 'text', text: '' } }
    yield { type: 'content_block_delta', delta: { type: 'text_delta', text } }
  }
  return { bodies, calls: () => calls }
}

beforeEach(() => {
  clearLedger()
  resetDailyUsage()
  cancelAllCompressions()
})

test('retries once when the model continues the dialogue, then keeps the summary', async () => {
  const stream = answerWith([
    '用户：她推开门。\n助手：屋里空无一人。',
    '1. 目标：推进剧情\n2. 已确认：门已打开',
  ])
  const outcome = await compressSession(rounds('retry'), 'test-key', 'zh-CN')

  assert.equal(stream.calls(), 2)
  assert.equal(outcome.ok, true)
  assert.equal(outcome.compression.summary, '1. 目标：推进剧情\n2. 已确认：门已打开')
  assert.equal(outcome.compression.rounds, 3)
  assert.ok((outcome.compression.transcriptTokens ?? 0) > 0)
  assert.ok((outcome.compression.savedTokens ?? 0) > 0)

  // 第一次是普通指令，第二次带“上一次续写了对话”的严格提示
  assert.doesNotMatch(stream.bodies[0].messages[0].content, /上一次的回答续写了对话/)
  assert.match(stream.bodies[1].messages[0].content, /上一次的回答续写了对话/)
  // 两次都是「记录在前、指令在后」
  for (const body of stream.bodies) {
    const content = body.messages[0].content
    assert.ok(content.indexOf('</transcript>') < content.indexOf('目标与约束'))
  }
})

test('refuses to save a continuation when the retry is also dialogue', async () => {
  const stream = answerWith(['用户：那我们走吧。\n助手：好。', '用户：等一下。\n助手：怎么了？'])
  const outcome = await compressSession(rounds('refuse'), 'test-key', 'zh-CN')

  assert.equal(stream.calls(), 2)
  assert.deepEqual(outcome, { ok: false, reason: 'notSummary' })
})

test('accepts a bullet summary without retrying', async () => {
  const stream = answerWith(['1. Goals: ship the login fix\n2. Confirmed: keep the old endpoint'])
  const outcome = await compressSession(rounds('accept'), 'test-key', 'en-US')

  assert.equal(stream.calls(), 1)
  assert.equal(outcome.ok, true)
  assert.equal(
    outcome.compression.summary,
    '1. Goals: ship the login fix\n2. Confirmed: keep the old endpoint'
  )
  assert.match(stream.bodies[0].system, /never continue the dialogue/)
})
