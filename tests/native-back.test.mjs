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

const { registerBackHandler, fireNativeBack } = await import('../src/services/nativeBack.ts')

test('返回栈按后激活优先消费，消费后其余层不受影响', () => {
  const order = []
  const releaseBottom = registerBackHandler(() => {
    order.push('bottom')
    return true
  })
  const releaseTop = registerBackHandler(() => {
    order.push('top')
    return false
  })
  assert.equal(fireNativeBack(), true)
  assert.deepEqual(order, ['top', 'bottom'])
  releaseTop()
  releaseBottom()
  assert.equal(fireNativeBack(), false)
})

test('处理器抛错不会挡住更底层的浮层', () => {
  let bottomFired = false
  const releaseBottom = registerBackHandler(() => {
    bottomFired = true
    return true
  })
  const releaseBroken = registerBackHandler(() => {
    throw new Error('boom')
  })
  assert.equal(fireNativeBack(), true)
  assert.equal(bottomFired, true)
  releaseBroken()
  releaseBottom()
})

test('全部处理器返回 false 时返回 false（交给网页历史或退出）', () => {
  const release = registerBackHandler(() => false)
  assert.equal(fireNativeBack(), false)
  release()
})
