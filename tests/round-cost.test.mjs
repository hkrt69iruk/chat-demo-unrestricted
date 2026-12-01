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

const { roundCostFor } = await import('../src/services/chat/roundCost.ts')
hooks.deregister()

const usage = {
  input_tokens: 100,
  cache_read_input_tokens: 200,
  cache_creation_input_tokens: 0,
  output_tokens: 50,
}
// 2026-11-30 是周一；北京时间 10:00 为高峰，08:00 为空闲
const peak = new Date('2026-11-30T02:00:00Z')
const offPeak = new Date('2026-11-30T00:00:00Z')

const reply = (patch = {}) => ({
  id: 'm1',
  role: 'assistant',
  createdAt: offPeak.getTime(),
  model: 'deepseek-flash',
  prefix: true,
  status: 'done',
  blocks: [],
  usage,
  ...patch,
})

test('本轮费用按高峰 / 空闲区分，单位是元', () => {
  const off = roundCostFor(reply())
  const on = roundCostFor(reply({ createdAt: peak.getTime() }))
  assert.equal(on.peak, true)
  assert.equal(off.peak, false)
  // (200 * 0.02 + 100 * 1 + 50 * 4) / 1e6，高峰 ×2
  assert.ok(Math.abs(off.cost - 0.000304) < 1e-12)
  assert.ok(Math.abs(on.cost - 0.000608) < 1e-12)
  assert.equal(off.input, 100)
  assert.equal(off.cacheRead, 200)
  assert.equal(off.output, 50)
  assert.equal(off.contextTokens, 300)
})

test('缓存未命中与命中分行，写入缓存按未命中价计入输入', () => {
  const round = roundCostFor(
    reply({ usage: { ...usage, input_tokens: 100, cache_creation_input_tokens: 100 } })
  )
  assert.equal(round.input, 200)
  const miss = round.rows.find((row) => row.key === 'miss')
  const hit = round.rows.find((row) => row.key === 'hit')
  const output = round.rows.find((row) => row.key === 'output')
  assert.equal(miss.tokens, 200)
  assert.equal(miss.price, 1)
  assert.equal(hit.tokens, 200)
  assert.equal(hit.price, 0.02)
  assert.equal(output.tokens, 50)
  assert.equal(output.price, 4)
  // 明细行金额之和就是总费用
  assert.ok(Math.abs(round.cost - round.rows.reduce((sum, row) => sum + row.amount, 0)) < 1e-12)
  assert.ok(Math.abs(round.cost - 0.000404) < 1e-12)
})

test('本地模型、预设回复与关键词拒答免费', () => {
  const local = roundCostFor(reply({ model: 'webllm/Llama-3.2-1B-Instruct-q4f32_1-MLC' }))
  assert.equal(local.free, 'local')
  assert.equal(local.cost, 0)
  assert.ok(local.rows.every((row) => row.amount === 0))

  const staged = roundCostFor(reply({ model: 'deepseek-flash', usage: undefined, localReply: 'staged' }))
  assert.equal(staged.free, 'staged')
  assert.equal(staged.cost, 0)
  assert.equal(staged.rows.length, 0)

  const refusal = roundCostFor(
    reply({ model: 'deepseek-flash', usage: undefined, localReply: 'refusal' })
  )
  assert.equal(refusal.free, 'refusal')
  assert.equal(refusal.cost, 0)
  assert.equal(refusal.rows.length, 0)
})

test('周末按空闲价', () => {
  const weekend = new Date('2026-12-05T02:00:00Z')
  const round = roundCostFor(reply({ createdAt: weekend.getTime() }))
  assert.equal(round.peak, false)
  assert.ok(Math.abs(round.cost - 0.000304) < 1e-12)
})

test('没有用量的普通回复不会凭空产生费用', () => {
  const round = roundCostFor(reply({ usage: undefined }))
  assert.equal(round.cost, 0)
  assert.equal(round.rows.length, 0)
  assert.equal(round.free, null)
})
