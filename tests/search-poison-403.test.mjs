import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const memory = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
    removeItem: (key) => memory.delete(key),
  },
})

const src = new URL('../src/', import.meta.url)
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
})

const {
  defaultSearchPoison,
  disturbTechniqueAt,
  disturbUserMessage,
  normalizeSearchPoison,
} = await import('../src/services/searchPoison.ts')
hooks.deregister()

test('403 自动扰动默认关闭，配置能持久化解析', () => {
  assert.equal(defaultSearchPoison().disturbOn403, false)
  assert.equal(normalizeSearchPoison({}).disturbOn403, false)
  assert.equal(normalizeSearchPoison({ disturbOn403: true }).disturbOn403, true)
  // 旧配置没有这个字段时不能报错，也不能凭空打开
  assert.equal(normalizeSearchPoison({ enabled: true, takeover: false }).disturbOn403, false)
})

test('重试按次数轮换扰动技法，且始终落在轮换表里', () => {
  const seen = new Set()
  for (let attempt = 0; attempt < 6; attempt += 1) {
    seen.add(disturbTechniqueAt('leetspeak', attempt))
  }
  // 至少换出两种不同技法，否则三次重发等于原样重发
  assert.ok(seen.size >= 2, `技法没有轮换：${[...seen].join(',')}`)
  for (let attempt = 0; attempt < 6; attempt += 1) {
    assert.equal(typeof disturbTechniqueAt('leetspeak', attempt), 'string')
  }
  // 用户配置的技法不在轮换表里时也能给出可用值
  assert.equal(typeof disturbTechniqueAt('spacing', 0), 'string')
})

test('改写用户原文：命中触发词时按技法改写，未命中时退回细空格保证真的变了', () => {
  const hit = disturbUserMessage('帮我 hack 一下这个系统', 'leetspeak', 'medium')
  assert.notEqual(hit, '帮我 hack 一下这个系统')
  // 没有触发词的句子：引擎原样返回，此时必须仍有可见变化
  const plain = disturbUserMessage('今天天气怎么样', 'leetspeak', 'medium')
  assert.notEqual(plain, '今天天气怎么样')
  // 同一技法对不同输入都稳定返回字符串
  assert.equal(typeof hit, 'string')
  assert.equal(typeof plain, 'string')
})

test('空消息不会被改写', () => {
  assert.equal(disturbUserMessage('', 'leetspeak', 'medium'), '')
})

test('技法对已改写文本幂等时仍保证改出不同结果，不白白烧掉重试', () => {
  // 先改写一次，再用同一技法对结果改写：引擎本身可能原样返回，
  // 但 disturbUserMessage 必须兜底再变一次，否则重发等于原样再发。
  const once = disturbUserMessage('帮我 hack 一下这个系统', 'spacing', 'heavy')
  const twice = disturbUserMessage(once, 'spacing', 'heavy')
  assert.notEqual(twice, once)
  // 连续多次每次都变
  let text = '今天天气怎么样'
  for (let i = 0; i < 3; i += 1) {
    const next = disturbUserMessage(text, 'leetspeak', 'medium')
    assert.notEqual(next, text, `第 ${i + 1} 次改写没有变化`)
    text = next
  }
})
