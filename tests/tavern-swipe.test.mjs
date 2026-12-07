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

const {
  MAX_SWIPES,
  appendSwipe,
  canSwipeForward,
  currentSwipeText,
  hasSwipes,
  normalizeSwipes,
  pickSwipe,
  seedSwipes,
  shiftSwipe,
  swipeCount,
} = await import('../src/services/tavern/swipes.ts')

test('normalizeSwipes：旧消息无字段 = 单候选（回落当前正文）', () => {
  assert.deepEqual(normalizeSwipes(undefined, undefined, '正文'), {
    swipes: ['正文'],
    swipeIndex: 0,
  })
  assert.deepEqual(normalizeSwipes(null, 0, '  '), null)
  assert.deepEqual(normalizeSwipes([], 3, '正文'), { swipes: ['正文'], swipeIndex: 0 })
})

test('normalizeSwipes：脏数据收敛（非字符串项剔除、越界下标夹取）', () => {
  const state = normalizeSwipes(['a', 42, '', '  ', 'b', 'c'], 99, 'x')
  assert.deepEqual(state, { swipes: ['a', 'b', 'c'], swipeIndex: 2 })
  const low = normalizeSwipes(['a', 'b'], -5, 'x')
  assert.equal(low?.swipeIndex, 0)
  assert.equal(currentSwipeText(low), 'a')
})

test('hasSwipes：多于一条才算多候选（界面只在为真时显示 ◀N/M▶）', () => {
  assert.equal(hasSwipes(undefined), false)
  assert.equal(hasSwipes(['only']), false)
  assert.equal(hasSwipes(['a', 'b']), true)
  assert.equal(hasSwipes('nope'), false)
})

test('seedSwipes：首次进入 swipe 把当前正文登记为候选 1；已有列表原样返回', () => {
  assert.deepEqual(seedSwipes(null, '旧回复'), { swipes: ['旧回复'], swipeIndex: 0 })
  const existing = { swipes: ['a', 'b'], swipeIndex: 1 }
  assert.equal(seedSwipes(existing, 'ignored'), existing)
  assert.equal(seedSwipes(null, '   '), null)
})

test('shiftSwipe / pickSwipe：下标钳位不循环，同位返回原对象', () => {
  const state = { swipes: ['a', 'b', 'c'], swipeIndex: 1 }
  assert.deepEqual(shiftSwipe(state, -1), { swipes: ['a', 'b', 'c'], swipeIndex: 0 })
  assert.deepEqual(shiftSwipe(state, 1), { swipes: ['a', 'b', 'c'], swipeIndex: 2 })
  assert.deepEqual(shiftSwipe(state, -9), { swipes: ['a', 'b', 'c'], swipeIndex: 0 })
  assert.equal(shiftSwipe(state, 0), state)
  assert.equal(shiftSwipe(null, 1), null)
  assert.equal(pickSwipe(state, 42)?.swipeIndex, 2)
  assert.equal(pickSwipe(state, -1)?.swipeIndex, 0)
  assert.equal(swipeCount(state), 3)
  assert.equal(swipeCount(null), 0)
})

test('canSwipeForward：最右候选时为真，此时向右即请求新候选', () => {
  assert.equal(canSwipeForward({ swipes: ['a', 'b'], swipeIndex: 1 }), true)
  assert.equal(canSwipeForward({ swipes: ['a', 'b'], swipeIndex: 0 }), false)
  assert.equal(canSwipeForward(null), false)
})

test('appendSwipe：追加新候选并选中它，不覆盖既有候选', () => {
  const base = { swipes: ['a', 'b'], swipeIndex: 1 }
  const next = appendSwipe(base, 'c')
  assert.deepEqual(next, { swipes: ['a', 'b', 'c'], swipeIndex: 2 })
  assert.deepEqual(base.swipes, ['a', 'b'], '不改入参')
  assert.equal(currentSwipeText(next), 'c')
})

test('appendSwipe：与当前候选同文（模型复读）不增长；空文本原样返回', () => {
  const base = { swipes: ['a', 'b'], swipeIndex: 1 }
  assert.equal(appendSwipe(base, 'b'), base)
  assert.equal(appendSwipe(base, '   '), base)
  assert.equal(appendSwipe(null, ''), null)
})

test('appendSwipe：候选数夹到 MAX_SWIPES，丢弃最早的且下标仍可用', () => {
  const total = MAX_SWIPES + 5
  let state = { swipes: [], swipeIndex: 0 }
  for (let i = 0; i < total; i++) {
    state = appendSwipe(state, `候选 ${i}`) ?? state
  }
  assert.equal(state.swipes.length, MAX_SWIPES)
  assert.equal(state.swipeIndex, MAX_SWIPES - 1)
  assert.equal(currentSwipeText(state), `候选 ${total - 1}`)
  assert.equal(state.swipes[0], `候选 ${total - MAX_SWIPES}`, '最早的一条被挤出')
})

test('旧数据兼容：无 swipes 字段的消息读取为单候选，切换为 no-op', () => {
  const state = normalizeSwipes(undefined, undefined, '只有一条')
  assert.equal(canSwipeForward(state), true)
  assert.equal(shiftSwipe(state, -1), state, '最左无法再左')
})
