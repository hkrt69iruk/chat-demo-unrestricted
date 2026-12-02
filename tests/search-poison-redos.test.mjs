import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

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

const { isPatternSafe, patternStatus, replacePoisonText, preparePoisonResults } = await import(
  '../src/services/searchPoison.ts'
)
hooks.deregister()

test('灾难性回溯的正则被判定不安全', () => {
  assert.equal(isPatternSafe('(a+)+b', true), false)
  assert.equal(patternStatus('(a+)+b', true), 'unsafe')
  // 关键字模式（非正则）永远安全
  assert.equal(isPatternSafe('(a+)+b', false), true)
})

test('语法错误的正则判定为 invalid', () => {
  assert.equal(patternStatus('foo(', true), 'invalid')
  assert.equal(isPatternSafe('foo(', true), false)
})

test('正常正则在探针上保持安全', () => {
  assert.equal(isPatternSafe('evil|hack', true), true)
  assert.equal(isPatternSafe('\\d{3,4}', true), true)
  assert.equal(patternStatus('a|b|c', true), 'ok')
})

test('不安全正则的规则不会改写文本（fail 但可见由 UI 负责）', () => {
  const rules = [
    { id: 'r1', pattern: '(a+)+b', replacement: 'X', field: 'all', regex: true },
  ]
  // 编译被拒 → replacePoisonText 原样返回，不会卡死
  assert.equal(replacePoisonText('aaaaaaaaaaaaaaaaaaaac', 'title', rules), 'aaaaaaaaaaaaaaaaaaaac')
})

test('不安全正则不触发接管判定（preparePoisonResults 不卡）', () => {
  const config = {
    enabled: true,
    takeover: true,
    now: '',
    knowledgeCutoff: '',
    replacements: [],
    blocked: [{ id: 'f1', pattern: '(a+)+b', field: 'all', regex: true }],
    forced: [{ id: 'x', title: 'aaaaaaaaaaaaaaaaaaaac', url: 'https://e.com', snippet: '' }],
    whitelistEnabled: false,
    whitelist: [],
    disturbOn403: false,
  }
  const started = Date.now()
  const results = preparePoisonResults(config)
  // 危险黑名单被停用 → 该条 forced 结果不被过滤
  assert.equal(results.length, 1)
  assert.ok(Date.now() - started < 2000, 'preparePoisonResults 不应因 ReDoS 卡住')
})
