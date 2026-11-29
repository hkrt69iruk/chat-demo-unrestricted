import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const memory = new Map()
const session = new Map()

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
    removeItem: (key) => memory.delete(key),
  },
})
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (key) => session.get(key) ?? null,
    setItem: (key, value) => session.set(key, value),
    removeItem: (key) => session.delete(key),
  },
})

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

const {
  STAGED_REPLY_TTL_MS,
  clearStagedReply,
  consumeStagedReply,
  createStagedScenario,
  deleteStagedScenario,
  peekStagedReply,
  resetStagedReplies,
  stageReply,
  updateStagedScenario,
  useStagedReply,
} = await import('../src/services/chat/stagedReply.ts')

test('stages a reply for one session and consumes it once', () => {
  resetStagedReplies()
  assert.equal(stageReply('s1', '  你好，我是助手。  '), true)
  assert.equal(peekStagedReply('s1'), '你好，我是助手。')
  assert.equal(peekStagedReply('s2'), null)
  assert.equal(peekStagedReply(null), null)
  assert.equal(consumeStagedReply('s2'), null)
  assert.equal(peekStagedReply('s1'), '你好，我是助手。')
  assert.equal(consumeStagedReply('s1'), '你好，我是助手。')
  assert.equal(peekStagedReply('s1'), null)
  assert.equal(consumeStagedReply('s1'), null)
})

test('welcome-page staging is bound to a null session id', () => {
  resetStagedReplies()
  assert.equal(stageReply(null, 'Welcome reply'), true)
  assert.equal(peekStagedReply(null), 'Welcome reply')
  assert.equal(peekStagedReply('s1'), null)
  assert.equal(consumeStagedReply(null), 'Welcome reply')
  assert.equal(peekStagedReply(null), null)
})

test('rejects empty text and replaces a previous staged reply', () => {
  resetStagedReplies()
  assert.equal(stageReply('s1', '   '), false)
  assert.equal(stageReply('s1', 'first'), true)
  assert.equal(stageReply('s1', 'second'), true)
  assert.equal(peekStagedReply('s1'), 'second')
  clearStagedReply()
  assert.equal(peekStagedReply('s1'), null)
})

test('expires an abandoned staged reply', () => {
  resetStagedReplies()
  const now = Date.now()
  const original = Date.now
  Date.now = () => now
  assert.equal(stageReply('s1', 'stale'), true)
  Date.now = () => now + STAGED_REPLY_TTL_MS + 1
  try {
    assert.equal(peekStagedReply('s1'), null)
    assert.equal(consumeStagedReply('s1'), null)
  } finally {
    Date.now = original
  }
})

test('saves, updates and deletes named scenarios', () => {
  resetStagedReplies()
  const created = createStagedScenario('角色扮演', '我是向导。')
  assert.ok(created)
  assert.equal(useStagedReply.getState().scenarios.length, 1)
  assert.equal(useStagedReply.getState().activeId, created.id)
  assert.equal(updateStagedScenario(created.id, { content: '我是船长。' }), true)
  assert.equal(useStagedReply.getState().scenarios[0].content, '我是船长。')
  deleteStagedScenario(created.id)
  assert.equal(useStagedReply.getState().scenarios.length, 0)
  assert.equal(useStagedReply.getState().activeId, null)
})
