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

const { clipboardErrorText } = await import('../src/utils/clipboard.ts')
hooks.deregister()

test('不支持的读剪贴板环境给出安全上下文提示', () => {
  const text = clipboardErrorText({
    ok: false,
    reason: 'unsupported',
    message: '当前环境不支持剪贴板读取（需要 HTTPS 或 localhost 的安全上下文）',
  })
  assert.match(text, /^读取剪贴板失败：/)
  assert.match(text, /安全上下文/)
})

test('权限被拒绝时提示去网站设置里允许剪贴板', () => {
  const text = clipboardErrorText({
    ok: false,
    reason: 'denied',
    message: 'Read permission denied.',
  })
  assert.match(text, /Read permission denied/)
  assert.match(text, /网站设置/)
  assert.match(text, /权限提示/)
})

test('其他错误保留原始信息并提示页面要在前台', () => {
  const text = clipboardErrorText({
    ok: false,
    reason: 'error',
    message: 'Clipboard read operation is not allowed.',
  })
  assert.match(text, /Clipboard read operation is not allowed/)
  assert.match(text, /页面在前台/)
})
