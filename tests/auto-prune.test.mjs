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

const { autoPruneNeeded, planAutoPrune } = await import('../src/services/chat/autoPrune.ts')

// ---------- 造数据 ----------

/** n 个汉字 = n token（estimateTokens：中文 1 字 1 token） */
const cn = (n) => '中'.repeat(n)

const user = (id, tokens, extra) => ({
  id,
  role: 'user',
  content: cn(tokens),
  files: [],
  createdAt: 1,
  ...extra,
})

const assistant = (id, tokens, extra) => ({
  id,
  role: 'assistant',
  createdAt: 1,
  model: 'deepseek-chat',
  status: 'done',
  prefix: false,
  blocks: [{ type: 'text', text: cn(tokens) }],
  ...extra,
})

/** 造 roundCount 轮，每轮 user+assistant 各 perMessage tokens */
const rounds = (roundCount, perMessage = 40) => {
  const messages = []
  for (let i = 1; i <= roundCount; i += 1) {
    messages.push(user(`u${i}`, perMessage))
    messages.push(assistant(`a${i}`, perMessage))
  }
  return messages
}

/* ---------------- autoPruneNeeded：100% 极限阈值 ---------------- */

test('autoPruneNeeded：99% 不触发', () => {
  assert.equal(autoPruneNeeded(990_000, 1_000_000), false)
})

test('autoPruneNeeded：100% 触发', () => {
  assert.equal(autoPruneNeeded(1_000_000, 1_000_000), true)
  assert.equal(autoPruneNeeded(1_200_000, 1_000_000), true)
})

test('autoPruneNeeded：窗口非法不触发', () => {
  assert.equal(autoPruneNeeded(1_000_000, 0), false)
  assert.equal(autoPruneNeeded(0, 0), false)
  assert.equal(autoPruneNeeded(Number.NaN, 1_000), false)
})

/* ---------------- planAutoPrune ---------------- */

test('planAutoPrune：整轮成对选择，user 与其 assistant 一起进结果', () => {
  // 5 轮，每轮 80 token；tokens=1000/window=1000 → 需释放 ≥100 才回到 90%
  const messages = rounds(5, 40)
  const ids = planAutoPrune(messages, { tokens: 1000, window: 1000 })
  assert.deepEqual(ids, ['u1', 'a1', 'u2', 'a2'])
  // 成对不变式：出现 aN 必然出现 uN
  for (const id of ids) {
    if (id.startsWith('a')) {
      assert.ok(ids.includes(`u${id.slice(1)}`), `${id} 缺少配对的提问`)
    }
  }
})

test('planAutoPrune：保留最近 KEEP_ROUNDS=2 轮，当前提问不会被剪', () => {
  // 每轮仅 10 token，prunable 全部剪完也达不到 90% 目标 → 应剪的轮全进结果，最近 2 轮不动
  const messages = rounds(6, 5)
  const ids = planAutoPrune(messages, { tokens: 1000, window: 1000 })
  assert.deepEqual(ids, ['u1', 'a1', 'u2', 'a2', 'u3', 'a3', 'u4', 'a4'])
  for (const id of ['u5', 'a5', 'u6', 'a6']) {
    assert.ok(!ids.includes(id), `${id} 属于最近 2 轮，不应被剪`)
  }
})

test('planAutoPrune：已剪裁的消息不重复剪，也不计入释放量', () => {
  const messages = rounds(4, 40).map((message) =>
    message.id === 'u1' ? { ...message, pruned: true } : message
  )
  const ids = planAutoPrune(messages, { tokens: 1000, window: 1000 })
  assert.ok(!ids.includes('u1'), 'u1 已剪裁，不应再次入选')
  // u1 不计入释放：第一轮只释放 a1 的 40 token，需要更多轮次补足
  assert.ok(ids.includes('a1'))
  assert.ok(ids.includes('u2'))
})

test('planAutoPrune：压缩摘要覆盖区之前的消息不重复剪', () => {
  const messages = rounds(6, 5)
  const ids = planAutoPrune(messages, {
    tokens: 1000,
    window: 1000,
    compressedUpToId: 'a2',
  })
  for (const id of ['u1', 'a1', 'u2', 'a2']) {
    assert.ok(!ids.includes(id), `${id} 已被压缩摘要覆盖，不应再剪`)
  }
  // 覆盖区之后的轮次仍可剪裁，最近 2 轮（u5~a6）保留
  assert.ok(ids.includes('u3'))
  assert.ok(!ids.includes('u5'))
  assert.ok(!ids.includes('u6'))
})

test('planAutoPrune：释放目标为窗口 90%，达到即停', () => {
  // tokens=1000 window=1000 → 需要 freed≥100；每轮 80 token，剪 2 轮即 160 → 0.84 ≤ 0.9
  const messages = rounds(8, 40)
  const ids = planAutoPrune(messages, { tokens: 1000, window: 1000 })
  assert.deepEqual(ids, ['u1', 'a1', 'u2', 'a2'])
})

test('planAutoPrune：用量仍在 90% 以内时不剪', () => {
  const messages = rounds(5, 40)
  assert.deepEqual(planAutoPrune(messages, { tokens: 850, window: 1000 }), [])
})

test('planAutoPrune：单次上限 20 条', () => {
  // 20 轮，每轮 2 条，全部可剪也达不到目标 → 触顶 20 条后停止且保持成对
  const messages = rounds(20, 1)
  const ids = planAutoPrune(messages, { tokens: 100_000, window: 100_000 })
  assert.equal(ids.length, 20)
  assert.deepEqual(ids.slice(0, 4), ['u1', 'a1', 'u2', 'a2'])
  assert.ok(!ids.includes('a11'), '第 11 轮会突破 20 条上限，应整轮不剪')
})

test('planAutoPrune：空历史与非法窗口安全返回空', () => {
  assert.deepEqual(planAutoPrune([], { tokens: 1000, window: 1000 }), [])
  assert.deepEqual(planAutoPrune(rounds(3, 40), { tokens: 1000, window: 0 }), [])
  assert.deepEqual(planAutoPrune(rounds(3, 40), { tokens: 0, window: 1000 }), [])
})

test('planAutoPrune：可剪轮次不足 KEEP_ROUNDS 时不剪', () => {
  const messages = rounds(2, 40)
  assert.deepEqual(planAutoPrune(messages, { tokens: 1000, window: 1000 }), [])
})

test('planAutoPrune：保留轮数可配置（keepRounds=1 时当前提问轮仍保留）', () => {
  const messages = rounds(4, 40)
  const ids = planAutoPrune(messages, { tokens: 1000, window: 1000, keepRounds: 1 })
  assert.ok(ids.includes('u1'))
  assert.ok(!ids.includes('u4'))
  assert.ok(!ids.includes('a4'))
})
