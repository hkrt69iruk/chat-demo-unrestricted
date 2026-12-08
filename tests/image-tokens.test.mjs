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

const { estimateImageTokens, attachmentInputTokens, MAX_IMAGE_TOKENS } = await import(
  '../src/services/chat/imageTokens.ts'
)

test('estimateImageTokens：1024×1024 按官方网格 = 652', () => {
  // padded = ceil(1024/14)*14 = 1036 → 1036/14=74 patch → ceil(74/3)=25 格
  // tokens = 25*(25+1)+2 = 652
  assert.equal(estimateImageTokens(1024, 1024), 652)
})

test('estimateImageTokens：小图先放大到 MIN_PIXELS 再算', () => {
  // 100×100 → 放大到 544×544 → padded 546 → 39 patch → 13 格 → 13*14+2 = 184
  assert.equal(estimateImageTokens(100, 100), 184)
})

test('estimateImageTokens：任何图片不超单图上限 1024', () => {
  for (const [w, h] of [
    [4096, 4096],
    [1380, 3036],
    [8000, 600],
    [600, 8000],
    [2048, 2048],
  ]) {
    const tokens = estimateImageTokens(w, h)
    assert.ok(tokens !== null && tokens <= MAX_IMAGE_TOKENS, `${w}x${h} → ${tokens}`)
  }
})

test('estimateImageTokens：非法尺寸返回 null', () => {
  assert.equal(estimateImageTokens(0, 100), null)
  assert.equal(estimateImageTokens(-5, 100), null)
  assert.equal(estimateImageTokens(Number.NaN, 100), null)
})

test('attachmentInputTokens：图片无宽高按上限封顶（issue #17 回归）', () => {
  // 1.2MB 长截图：旧口径 30 万 token（误触发大输入剥离），新口径 ≤1024
  const big = attachmentInputTokens({ isImage: true, size: 1_200_000 })
  assert.ok(big <= MAX_IMAGE_TOKENS, `got ${big}`)
  assert.equal(big, MAX_IMAGE_TOKENS)
})

test('attachmentInputTokens：图片有宽高走官方换算', () => {
  assert.equal(
    attachmentInputTokens({ isImage: true, size: 9_000_000, width: 1024, height: 1024 }),
    652
  )
})

test('attachmentInputTokens：非图片维持字节口径', () => {
  assert.equal(attachmentInputTokens({ isImage: false, size: 1000 }), 250)
  assert.equal(attachmentInputTokens({ isImage: false, size: 1 }), 1)
})
