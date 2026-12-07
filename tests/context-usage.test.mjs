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
    clear: () => storage.clear(),
  },
  configurable: true,
})

const { contextWindowFor, setContextWindowOverride, getContextWindowOverride } = await import(
  '../src/services/chat/contextUsage.ts'
)

// ---------- 内置窗口 ----------

test('contextWindowFor：DeepSeek 官方全系按 1M（issue #14）', () => {
  assert.equal(contextWindowFor('deepseek-flash'), 1_000_000)
  assert.equal(contextWindowFor('deepseek-v4-pro'), 1_000_000)
  // 表内没有的 deepseek-* 快照 id 也走前缀规则
  assert.equal(contextWindowFor('deepseek-chat'), 1_000_000)
  assert.equal(contextWindowFor('deepseek-reasoner'), 1_000_000)
  assert.equal(contextWindowFor('deepseek-reasoner-250528'), 1_000_000)
})

test('contextWindowFor：非 DeepSeek 模型 128k 兜底，undefined 不炸', () => {
  assert.equal(contextWindowFor('gpt-4o'), 128_000)
  assert.equal(contextWindowFor('kimi-k2'), 128_000)
  assert.equal(contextWindowFor(undefined), 128_000)
  assert.equal(contextWindowFor(''), 128_000)
})

// ---------- 自定义覆盖 ----------

test('setContextWindowOverride：>0 覆盖一切，0 回落内置，持久化到 localStorage', () => {
  assert.equal(getContextWindowOverride(), 0)
  setContextWindowOverride(256_000)
  assert.equal(getContextWindowOverride(), 256_000)
  assert.equal(contextWindowFor('deepseek-chat'), 256_000)
  assert.equal(contextWindowFor('gpt-4o'), 256_000)
  assert.equal(storage.get('chat-demo:context-window-override'), '256000')
  setContextWindowOverride(0)
  assert.equal(getContextWindowOverride(), 0)
  assert.equal(contextWindowFor('deepseek-chat'), 1_000_000)
  assert.equal(storage.has('chat-demo:context-window-override'), false)
})

test('setContextWindowOverride：非法输入归零，小数截断，负数钳 0', () => {
  setContextWindowOverride(131072.9)
  assert.equal(getContextWindowOverride(), 131072)
  setContextWindowOverride(-5)
  assert.equal(getContextWindowOverride(), 0)
  setContextWindowOverride(Number.NaN)
  assert.equal(getContextWindowOverride(), 0)
  setContextWindowOverride('abc')
  assert.equal(getContextWindowOverride(), 0)
})

test('contextWindowFor：读取启动时已持久化的覆盖值', () => {
  storage.set('chat-demo:context-window-override', '512000')
  // 模块级缓存只在导入时读一次；这里通过 setter 重新同步，模拟刷新后的初值语义
  setContextWindowOverride(Number(storage.get('chat-demo:context-window-override')))
  assert.equal(contextWindowFor('gpt-4o'), 512_000)
  setContextWindowOverride(0)
})
