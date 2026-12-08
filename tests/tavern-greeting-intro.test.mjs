/**
 * 2.7.49 酒馆深度移植第四波（需求1-2）单测：
 * - 开场白选择：greetingChoices / clampGreetingIndex 纯逻辑 + startTavernChatSeed、
 *   startTavernGroupSeed 的真实取文与钳制（含宏渲染）；
 * - 群聊介绍：clampGroupIntro 钳制 + planTavernTurn 里 group.intro 的注入位置
 *   （主提示之后、角色卡组之前）与单卡忽略、超长截断、宏渲染。
 *
 * TS 走 strip-only 加载器（与 tavern-turn.test.mjs 同款 registerHooks + localStorage stub）。
 */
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

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  configurable: true,
})

const { useTavern, greetingChoices, clampGreetingIndex, clampGroupIntro } = await import(
  '../src/services/tavern/tavernStore.ts'
)
const { TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')
const { planTavernTurn, startTavernChatSeed, startTavernGroupSeed } = await import(
  '../src/services/chat/tavernTurn.ts'
)

const reset = () => {
  storage.clear()
  useTavern.setState({ cards: [], books: [], presets: [], persona: '', userName: '' })
}

const card = (over = {}) => ({
  id: 'c1',
  spec: 'v2',
  name: '白露',
  description: '雨巷尽头的伞匠。',
  personality: '寡言，重诺。',
  scenario: '梅雨季的旧城。',
  firstMes: '主开场白：{{user}} 来了。',
  alternateGreetings: ['备选一刻钟后 {{char}} 抬头。', '备选雨停之前 {{user}} 别走。'],
  mesExample: '',
  systemPrompt: '',
  creatorNotes: '',
  tags: [],
  avatar: '',
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

// ---------- 需求1：开场白选择 ----------

test('greetingChoices：主开场白在前，备选按序跟随', () => {
  const list = greetingChoices(card())
  assert.equal(list.length, 3)
  assert.equal(list[0], '主开场白：{{user}} 来了。')
  assert.match(list[2], /雨停之前/)
})

test('greetingChoices：脏卡（缺字段 / 非数组备选）回落一条空文本', () => {
  assert.deepEqual(greetingChoices(null), [''])
  assert.deepEqual(greetingChoices({ firstMes: 'x' }), ['x'])
  assert.deepEqual(greetingChoices({ firstMes: 'x', alternateGreetings: 'nope' }), ['x'])
})

test('clampGreetingIndex：缺省用卡默认，越界夹到端点，非法值回落默认', () => {
  const c = card()
  assert.equal(clampGreetingIndex(c, undefined), 0)
  assert.equal(clampGreetingIndex(c, 1), 1)
  assert.equal(clampGreetingIndex(c, 99), 2, '超出备选数夹到末条')
  assert.equal(clampGreetingIndex(c, -3), 0, '负数夹到 0')
  assert.equal(clampGreetingIndex(c, Number.NaN), 0)
  assert.equal(clampGreetingIndex(c, '2'), 2, '数字字符串可用')
  assert.equal(clampGreetingIndex({ ...c, greetingIndex: 1 }, undefined), 1, '缺省跟随卡默认')
  assert.equal(clampGreetingIndex({ ...c, greetingIndex: 9 }, undefined), 2, '卡默认越界也夹')
  assert.equal(clampGreetingIndex(c, 1.4), 1, '小数取整')
})

test('startTavernChatSeed：按 greetingIndex 取备选开场白并渲染宏', () => {
  reset()
  useTavern.getState().upsertCard(card())
  useTavern.getState().setUserName('沈砚')
  const zero = startTavernChatSeed('c1', 0)
  assert.ok(zero && zero.greeting.startsWith('主开场白：沈砚 来了。'))
  const first = startTavernChatSeed('c1', 1)
  assert.ok(first && first.greeting.includes('一刻钟后 白露 抬头'), '备选 1 = alternateGreetings[0]')
  assert.ok(!first.greeting.includes('{{char}}'), '备选里的宏同样渲染')
  const over = startTavernChatSeed('c1', 42)
  assert.ok(over && over.greeting.includes('雨停之前'), '越界夹到最后一条备选')
})

test('startTavernChatSeed：不传下标时用卡自身 greetingIndex', () => {
  reset()
  useTavern.getState().upsertCard(card({ greetingIndex: 1 }))
  const seed = startTavernChatSeed('c1')
  assert.ok(seed && seed.greeting.includes('一刻钟后'))
})

test('startTavernGroupSeed：群聊首条取第一位卡的所选开场白', () => {
  reset()
  useTavern.getState().upsertCard(card())
  useTavern.getState().upsertCard(card({ id: 'c2', name: '青梧', firstMes: '青梧的主开场白' }))
  const picked = startTavernGroupSeed(['c1', 'c2'], 1)
  assert.ok(picked && picked.greeting.includes('一刻钟后'))
  assert.equal(picked.charName, '白露、青梧')
  const fallback = startTavernGroupSeed(['c1', 'c2'])
  assert.ok(fallback && fallback.greeting.includes('主开场白'))
  assert.equal(startTavernGroupSeed(['c1']), null, '少于两张卡不成群聊')
})

// ---------- 需求2：群聊介绍 ----------

test('clampGroupIntro：trim + 钳到 GROUP_INTRO，非字符串归空', () => {
  assert.equal(clampGroupIntro('  雨天  '), '雨天')
  assert.equal(clampGroupIntro(undefined), '')
  assert.equal(clampGroupIntro(42), '')
  assert.equal(clampGroupIntro('甲'.repeat(3000)).length, TAVERN_LIMITS.GROUP_INTRO)
})

test('planTavernTurn：群聊介绍注入在卡组之前、主提示之后', () => {
  reset()
  useTavern.getState().upsertCard(card())
  useTavern.getState().upsertCard(card({ id: 'c2', name: '青梧', description: '码头药商。' }))
  const plan = planTavernTurn(
    { cardId: 'c1', cardIds: ['c1', 'c2'], userName: '沈砚', groupIntro: '三人同处{{user}}的伞铺。' },
    '晚上好',
    [],
    '我'
  )
  assert.ok(plan)
  const introAt = plan.system.indexOf('## 群聊背景')
  assert.ok(introAt >= 0, '群聊背景段应出现')
  assert.ok(plan.system.indexOf('## 白露') > introAt, '段落位于第一位卡的分块之前')
  assert.ok(plan.system.indexOf('## 青梧') > introAt, '也位于第二位卡之前')
  assert.ok(
    plan.system.indexOf('immersive') < introAt,
    '位于主提示（群指令）之后：见 DEFAULT_MAIN_PROMPT'
  )
  assert.ok(plan.system.includes('三人同处沈砚的伞铺。'), '群聊介绍里的宏被渲染')
  assert.ok(!plan.system.includes('{{user}}'), '不残留未渲染宏')
})

test('planTavernTurn：单卡会话忽略 groupIntro', () => {
  reset()
  useTavern.getState().upsertCard(card())
  const plan = planTavernTurn({ cardId: 'c1', groupIntro: '不该出现的群聊背景' }, 'hi', [], '我')
  assert.ok(plan && !plan.system.includes('群聊背景'))
})

test('planTavernTurn：空白介绍不注入空段，超长介绍被钳制', () => {
  reset()
  useTavern.getState().upsertCard(card())
  useTavern.getState().upsertCard(card({ id: 'c2', name: '青梧' }))
  const blank = planTavernTurn({ cardId: 'c1', cardIds: ['c1', 'c2'], groupIntro: '   \n  ' }, 'hi', [], '我')
  assert.ok(blank && !blank.system.includes('## 群聊背景'))
  const long = '长'.repeat(2600)
  const meta = { cardId: 'c1', cardIds: ['c1', 'c2'], groupIntro: long }
  const plan = planTavernTurn(meta, 'hi', [], '我')
  assert.ok(plan)
  assert.ok(plan.system.includes('长'.repeat(TAVERN_LIMITS.GROUP_INTRO)), '前 2000 字保留')
  assert.ok(!plan.system.includes(long), '超出部分被截断（绕过 store 直接写脏 meta 也兜得住）')
})
