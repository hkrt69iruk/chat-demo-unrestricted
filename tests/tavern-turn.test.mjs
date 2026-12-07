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
  },
  configurable: true,
})

const { useTavern } = await import('../src/services/tavern/tavernStore.ts')
const {
  planTavernTurn,
  startTavernChatSeed,
  startTavernGroupSeed,
  applyTavernNotes,
  truncateTavernMessages,
  computeTavernContextBudget,
  bindTavernSettings,
} = await import('../src/services/chat/tavernTurn.ts')

/** 每个用例前重置数据层 */
const reset = () => {
  storage.clear()
  useTavern.setState({ cards: [], books: [], presets: [], persona: '', userName: '' })
}

const baseCard = {
  id: 'card-1',
  spec: 'v2',
  name: '白露',
  description: '雨巷尽头的伞匠。',
  personality: '寡言，重诺。',
  scenario: '梅雨季的旧城。',
  firstMes: '雨停了。{{user}}，你来得正好。',
  alternateGreetings: ['第二条问候 {{char}} 说。'],
  mesExample: '<A>修理费三文。</A>',
  systemPrompt: '',
  creatorNotes: '',
  tags: [],
  avatar: '',
  createdAt: 1,
  updatedAt: 1,
}

test('planTavernTurn：卡不存在返回 null', () => {
  reset()
  assert.equal(planTavernTurn({ cardId: 'nope' }, 'hi', [], '我'), null)
})

test('planTavernTurn：系统提示包含卡字段并渲染宏', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  const plan = planTavernTurn({ cardId: 'card-1', userName: '沈砚' }, '伞修好了吗', [], '我')
  assert.ok(plan)
  assert.match(plan.system, /白露/)
  assert.match(plan.system, /雨巷尽头的伞匠/)
  assert.match(plan.system, /沈砚/)
  assert.ok(!plan.system.includes('{{char}}'))
  assert.ok(!plan.system.includes('{{user}}'))
  assert.equal(plan.charName, '白露')
})

test('planTavernTurn：userName 回落到全局与兜底参数', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().setUserName('阿砚')
  const a = planTavernTurn({ cardId: 'card-1' }, 'q', [], '我')
  assert.ok(a && a.system.includes('阿砚'))
  useTavern.getState().setUserName('')
  const b = planTavernTurn({ cardId: 'card-1' }, 'q', [], '兜底名')
  assert.ok(b && b.system.includes('兜底名'))
})

test('planTavernTurn：世界书 defs 关键词触发进系统提示，不触发则无', () => {
  reset()
  useTavern.getState().upsertCard({ ...baseCard, bookId: 'book-1' })
  useTavern.getState().upsertBook({
    id: 'book-1',
    name: '旧城',
    entries: [
      {
        id: 'e1',
        keys: ['伞'],
        secondaryKeys: [],
        comment: '油纸伞',
        content: '油纸伞以桐油纸为面，{{char}} 的手艺全城第一。',
        constant: false,
        selective: false,
        caseSensitive: false,
        wholeWord: true,
        useRegex: false,
        order: 100,
        depth: 4,
        position: 'defs',
        enabled: true,
      },
    ],
    recursive: false,
    scanDepth: 2,
    budgetTokens: 1024,
  })
  const hit = planTavernTurn({ cardId: 'card-1' }, '伞修好了吗', [], '我')
  assert.ok(hit && hit.system.includes('桐油纸'))
  assert.ok(hit && hit.system.includes('白露 的手艺'), 'lore 内容里的宏也要渲染')
  const miss = planTavernTurn({ cardId: 'card-1' }, '今天天气不错', [], '我')
  assert.ok(miss && !miss.system.includes('桐油纸'))
})

test('planTavernTurn：constant 条目每轮必注入', () => {
  reset()
  useTavern.getState().upsertCard({ ...baseCard, bookId: 'book-1' })
  useTavern.getState().upsertBook({
    id: 'book-1',
    name: '基调',
    entries: [
      {
        id: 'e1',
        keys: [],
        secondaryKeys: [],
        comment: '',
        content: '叙述采用第二人称现在时。',
        constant: true,
        selective: false,
        caseSensitive: false,
        wholeWord: true,
        useRegex: false,
        order: 100,
        depth: 0,
        position: 'defs',
        enabled: true,
      },
    ],
    recursive: false,
    scanDepth: 2,
    budgetTokens: 1024,
  })
  const plan = planTavernTurn({ cardId: 'card-1' }, '随便聊聊', [], '我')
  assert.ok(plan && plan.system.includes('第二人称现在时'))
})

test('planTavernTurn：at-depth 条目与作者注进入 notes，深度钳制', () => {
  reset()
  useTavern.getState().upsertCard({ ...baseCard, bookId: 'book-1' })
  useTavern.getState().upsertBook({
    id: 'book-1',
    name: '暗线',
    entries: [
      {
        id: 'e1',
        keys: ['铜'],
        secondaryKeys: [],
        comment: '义肢',
        content: '左手是黄铜义肢。',
        constant: false,
        selective: false,
        caseSensitive: false,
        wholeWord: true,
        useRegex: false,
        order: 100,
        depth: 99,
        position: 'depth',
        enabled: true,
      },
    ],
    recursive: false,
    scanDepth: 2,
    budgetTokens: 1024,
  })
  const plan = planTavernTurn(
    {
      cardId: 'card-1',
      authorNote: { content: '放慢节奏，多留白。', depth: 2, enabled: true },
    },
    '他的铜义肢又疼了',
    [],
    '我'
  )
  assert.ok(plan)
  assert.equal(plan.notes.length, 2)
  const loreNote = plan.notes.find((note) => note.content.includes('黄铜义肢'))
  const author = plan.notes.find((note) => note.content.includes('留白'))
  assert.equal(loreNote?.depth, 20, 'depth 99 钳到 DEPTH_MAX')
  assert.equal(author?.depth, 2)
  assert.match(plan.notesFallback, /黄铜义肢/)
})

test('planTavernTurn：作者注 disabled 或空白不进 notes', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  const plan = planTavernTurn(
    { cardId: 'card-1', authorNote: { content: '  ', depth: 1, enabled: false } },
    'q',
    [],
    '我'
  )
  assert.ok(plan && plan.notes.length === 0)
})

test('planTavernTurn：预设采样覆盖与 -1/0 哨兵', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().upsertPreset({
    id: 'p1',
    name: 'RP',
    temperature: 1.2,
    topP: -1,
    frequencyPenalty: 0.3,
    presencePenalty: 0,
  })
  const plan = planTavernTurn({ cardId: 'card-1', presetId: 'p1' }, 'q', [], '我')
  assert.ok(plan)
  assert.equal(plan.sampling.temperature, 1.2)
  assert.equal(plan.sampling.topP, undefined)
  assert.equal(plan.sampling.frequencyPenalty, 0.3)
  assert.equal(plan.sampling.presencePenalty, undefined)
})

test('startTavernChatSeed：开场白选择、越界钳制与宏渲染', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().setUserName('沈砚')
  const g0 = startTavernChatSeed('card-1')
  assert.equal(g0?.greeting, '雨停了。沈砚，你来得正好。')
  const g1 = startTavernChatSeed('card-1', 1)
  assert.equal(g1?.greeting, '第二条问候 白露 说。')
  const g9 = startTavernChatSeed('card-1', 9)
  assert.equal(g9?.greeting, '第二条问候 白露 说。', '越界钳到最后一条')
  assert.equal(startTavernChatSeed('missing'), null)
  assert.equal(g0?.charName, '白露')
})

test('applyTavernNotes：按深度插入且不改动原数组', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  const plan = planTavernTurn(
    {
      cardId: 'card-1',
      authorNote: { content: 'NOTE-A', depth: 1, enabled: true },
    },
    'q',
    [],
    '我'
  )
  assert.ok(plan)
  const messages = [
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u2' },
  ]
  const next = applyTavernNotes(messages, plan, (content) => ({ role: 'system', content }))
  assert.equal(messages.length, 3, '原数组不动')
  assert.equal(next.length, 4)
  const index = next.findIndex((item) => item.content === 'NOTE-A')
  assert.equal(index, 2, 'depth=1 插到最后一条之前')
})

/* ---------------- 深度移植：群聊 / 模板 / 预算 / 截断 ---------------- */

const bindSettings = (overrides) =>
  bindTavernSettings(() => ({
    tavernScanDepth: 2,
    tavernBudgetPercent: false,
    tavernRecursiveScan: false,
    tavernContextPercent: 80,
    tavernDefaultPresetId: '',
    tavernDefaultTemplateId: '',
    ...overrides,
  }))

const card2 = {
  ...baseCard,
  id: 'card-2',
  name: '青梧',
  description: '守桥的灯匠。',
  personality: '爽朗。',
  firstMes: '桥上见。',
  alternateGreetings: [],
  bookId: undefined,
}

test('群聊：startTavernGroupSeed 需≥2卡，联合名与首卡开场白', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  assert.equal(startTavernGroupSeed(['card-1']), null, '单卡不构成群聊')
  useTavern.getState().upsertCard(card2)
  const seed = startTavernGroupSeed(['card-1', 'card-2'])
  assert.ok(seed)
  assert.equal(seed.charName, '白露、青梧')
  assert.deepEqual(seed.charNames, ['白露', '青梧'])
  assert.deepEqual(seed.cardIds, ['card-1', 'card-2'])
  assert.ok(seed.greeting.includes('雨停了'), '用首卡开场白')
})

test('群聊：planTavernTurn 各卡人格独立成块注入 system', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().upsertCard(card2)
  const plan = planTavernTurn(
    { cardId: 'card-1', cardIds: ['card-1', 'card-2'] },
    '你们好',
    [],
    '我',
    'deepseek-chat'
  )
  assert.ok(plan)
  assert.equal(plan.charName, '白露、青梧')
  assert.deepEqual(plan.charNames, ['白露', '青梧'])
  assert.ok(plan.system.includes('伞匠'), '首卡描述在 system')
  assert.ok(plan.system.includes('灯匠'), '次卡描述在 system')
  assert.ok(plan.system.includes('白露') && plan.system.includes('青梧'), '两卡名分块')
})

test('群聊：cardIds 上限裁到 GROUP_CARDS，缺失 id 跳过', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().upsertCard(card2)
  const plan = planTavernTurn(
    { cardId: 'card-1', cardIds: ['card-1', 'nope', 'card-2'] },
    'q',
    [],
    '我',
    'deepseek-chat'
  )
  assert.ok(plan)
  assert.deepEqual(plan.charNames, ['白露', '青梧'], '缺失 id 被跳过')
})

test('自定义上下文模板：禁用部件后不出现在 system', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().upsertTemplate({
    id: 'tpl-1',
    name: 'NoScenario',
    parts: [
      { id: 'main', enabled: true, order: 0 },
      { id: 'charDescription', enabled: true, order: 10 },
      { id: 'scenario', enabled: false, order: 40 },
    ],
  })
  const plan = planTavernTurn(
    { cardId: 'card-1', templateId: 'tpl-1' },
    'q',
    [],
    '我',
    'deepseek-chat'
  )
  assert.ok(plan)
  assert.ok(plan.system.includes('伞匠'), '启用的描述部件在')
  assert.ok(!plan.system.includes('梅雨季'), '禁用的场景部件不在')
})

test('全局默认模板：meta 未指定时回落 tavernDefaultTemplateId', () => {
  reset()
  bindSettings({ tavernDefaultTemplateId: 'tpl-1' })
  useTavern.getState().upsertCard(baseCard)
  useTavern.getState().upsertTemplate({
    id: 'tpl-1',
    name: 'Only',
    parts: [
      { id: 'main', enabled: true, order: 0, custom: 'CUSTOM-MAIN-ONLY' },
      { id: 'charDescription', enabled: false, order: 10 },
    ],
  })
  const plan = planTavernTurn({ cardId: 'card-1' }, 'q', [], '我', 'deepseek-chat')
  assert.ok(plan)
  assert.ok(plan.system.includes('CUSTOM-MAIN-ONLY'), '用全局默认模板的 main 覆盖')
  assert.ok(!plan.system.includes('伞匠'), '描述部件被模板禁用')
  bindSettings({})
})

test('预算百分比模式：按上下文窗口换算，命中更多 lore', () => {
  reset()
  const bigBook = {
    id: 'book-1',
    name: '大书',
    scanDepth: 2,
    budgetTokens: 50,
    recursive: false,
    entries: [
      {
        id: 'e1',
        keys: ['伞'],
        secondaryKeys: [],
        comment: '',
        content: 'X'.repeat(400),
        constant: false,
        selective: false,
        caseSensitive: false,
        wholeWord: true,
        useRegex: false,
        order: 100,
        depth: 0,
        position: 'defs',
        enabled: true,
      },
    ],
  }
  useTavern.getState().upsertCard({ ...baseCard, bookId: 'book-1' })
  useTavern.getState().upsertBook(bigBook)
  // 固定 50 token 预算：400 字符条目（估算 >50）应被丢弃
  bindSettings({ tavernBudgetPercent: false })
  const fixed = planTavernTurn({ cardId: 'card-1' }, '伞', [], '我', 'deepseek-chat')
  assert.ok(fixed && !fixed.system.includes('XXXX'), '固定小预算丢弃大条目')
  // 百分比模式：50% of 128k 窗口 → 预算巨大，条目入选
  bindSettings({ tavernBudgetPercent: true })
  const pct = planTavernTurn({ cardId: 'card-1' }, '伞', [], '我', 'deepseek-chat')
  assert.ok(pct && pct.system.includes('XXXX'), '百分比预算容纳大条目')
  bindSettings({})
})

test('computeTavernContextBudget：按 tavernContextPercent 缩放', () => {
  reset()
  bindSettings({ tavernContextPercent: 50 })
  const half = computeTavernContextBudget('deepseek-chat')
  bindSettings({ tavernContextPercent: 100 })
  const full = computeTavernContextBudget('deepseek-chat')
  assert.ok(full > half, '百分比越大预算越大')
  assert.equal(Math.round(half * 2), full, '线性关系')
  bindSettings({})
})

test('computeTavernContextBudget：percent=0 关闭截断（预算 0，前缀缓存不滑动）', () => {
  reset()
  bindSettings({ tavernContextPercent: 0 })
  assert.equal(computeTavernContextBudget('deepseek-chat'), 0)
  // 预算 0 时 truncateTavernMessages 原样返回
  const messages = [
    { role: 'system', content: 'SYS' },
    { role: 'user', content: 'A'.repeat(400) },
    { role: 'assistant', content: 'B'.repeat(400) },
    { role: 'user', content: 'C'.repeat(400) },
  ]
  const kept = truncateTavernMessages(messages, 0)
  assert.equal(kept.length, messages.length)
  bindSettings({})
})

test('truncateTavernMessages：超预算从最旧历史截断，保首 system 与末条', () => {
  const messages = [
    { role: 'system', content: 'SYS' },
    { role: 'user', content: 'A'.repeat(100) },
    { role: 'assistant', content: 'B'.repeat(100) },
    { role: 'user', content: 'C'.repeat(100) },
    { role: 'assistant', content: 'D'.repeat(100) },
    { role: 'user', content: '最新提问' },
  ]
  const estimate = (s) => s.length // 1 char = 1 token 便于断言
  // 预算充足：原样返回（同引用）
  const fits = truncateTavernMessages(messages, 100000, estimate)
  assert.equal(fits.length, 6)
  // 预算紧张：丢最旧历史，保留 system(0) 与最后一条
  const tight = truncateTavernMessages(messages, 250, estimate)
  assert.equal(tight[0].content, 'SYS', '首条 system 保留')
  assert.equal(tight[tight.length - 1].content, '最新提问', '末条保留')
  assert.ok(tight.length < 6, '发生了截断')
  assert.equal(messages.length, 6, '入参不被修改')
})

test('truncateTavernMessages：预算非法或消息过少时原样返回', () => {
  const messages = [{ role: 'user', content: 'hi' }]
  assert.equal(truncateTavernMessages(messages, 100).length, 1)
  assert.equal(truncateTavernMessages(messages, -1).length, 1)
  assert.equal(truncateTavernMessages([], 100).length, 0)
})
