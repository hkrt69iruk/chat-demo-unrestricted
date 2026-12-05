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

const { applyOutputRegexes, normalizeOutputRegexRule } = await import(
  '../src/services/chat/outputRegex.ts'
)

const rule = (pattern, replacement, flags = 'g', enabled = true, id = 'r') => ({
  id,
  pattern,
  flags,
  replacement,
  enabled,
})

test('基本替换：口头禅整段移除', () => {
  const text = 'She slightly tilts her head and speaks a bit quieter. "Fine," she says.'
  const out = applyOutputRegexes(text, [
    rule('\\bslightly tilts (?:her|his|their) head\\b\\s*', ''),
    rule('speaks a bit quieter', 'goes on'),
  ])
  assert.equal(out, 'She and goes on. "Fine," she says.')
})

test('未启用的规则与空 pattern 不生效', () => {
  assert.equal(applyOutputRegexes('aaa', [rule('a', 'b', 'g', false)]), 'aaa')
  assert.equal(applyOutputRegexes('aaa', [rule('', 'b')]), 'aaa')
})

test('无效正则被跳过，其余规则照常', () => {
  const out = applyOutputRegexes('hello world', [rule('(', 'x'), rule('world', 'there')])
  assert.equal(out, 'hello there')
})

test('默认强制全局替换：flags 缺 g 也全替换', () => {
  const normalized = normalizeOutputRegexRule({ pattern: 'a', replacement: 'b' })
  assert.ok(normalized)
  assert.equal(normalized.flags, 'g')
  assert.equal(applyOutputRegexes('aaa', [normalized]), 'bbb')
})

test('捕获组替换 $1 可用', () => {
  const out = applyOutputRegexes('tilts her head', [rule('tilts (\\w+) head', '$1 nods')])
  assert.equal(out, 'her nods')
})

test('normalize：拒绝空 pattern、超长 pattern、非法 flags 回退 g', () => {
  assert.equal(normalizeOutputRegexRule({ pattern: '', replacement: 'x' }), null)
  assert.equal(normalizeOutputRegexRule({ pattern: 'a'.repeat(501), replacement: '' }), null)
  const weird = normalizeOutputRegexRule({ pattern: 'a', replacement: '', flags: 'z' })
  assert.ok(weird)
  assert.equal(weird.flags, 'g')
  const combined = normalizeOutputRegexRule({ pattern: 'a', replacement: '', flags: 'gi' })
  assert.ok(combined)
  assert.equal(combined.flags, 'gi')
})

test('大小写不敏感标志生效', () => {
  const out = applyOutputRegexes('Slightly TILTS head', [rule('slightly tilts head', '', 'gi')])
  assert.equal(out, '')
})
