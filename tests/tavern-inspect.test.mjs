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

const { loreHitStats, personaSource, swipeSummary, lastAssistantText } = await import(
  '../src/services/tavern/inspect.ts'
)

const estimate = (text) => Math.ceil(text.length / 2)

const book = (id, name, entries) => ({
  id,
  name,
  scanDepth: 2,
  budgetTokens: 1024,
  recursive: false,
  entries,
})

const entry = (over) => ({
  id: 'e1',
  keys: ['伞'],
  secondaryKeys: [],
  comment: '油纸伞',
  content: '桐油纸为面。',
  constant: false,
  selective: false,
  caseSensitive: false,
  wholeWord: true,
  useRegex: false,
  order: 100,
  depth: 0,
  position: 'defs',
  enabled: true,
  ...over,
})

// ---------- loreHitStats ----------

test('loreHitStats：逐条重放统计命中与样例关键词', () => {
  const books = [book('b1', '旧城', [entry({}), entry({ id: 'e2', keys: ['桥'], comment: '桥' })])]
  const stats = loreHitStats(books, ['我买了一把伞', '桥上有雨', '伞和桥都在'], estimate)
  const e1 = stats.find((s) => s.entryId === 'e1')
  const e2 = stats.find((s) => s.entryId === 'e2')
  assert.equal(e1.hits, 2, '伞命中两条')
  assert.deepEqual(e1.matched, ['伞'])
  assert.equal(e2.hits, 2, '桥命中两条')
  assert.equal(e1.bookName, '旧城')
  assert.equal(e1.position, 'defs')
})

test('loreHitStats：常量条目每轮必中、禁用条目零命中、空行跳过', () => {
  const books = [
    book(
      'b1',
      '旧城',
      [
        entry({ id: 'c1', keys: [], constant: true, comment: '基调' }),
        entry({ id: 'x1', keys: ['雨'], enabled: false }),
      ]
    ),
  ]
  const stats = loreHitStats(books, ['下雨了', '', '又下雨'], estimate)
  assert.equal(stats.find((s) => s.entryId === 'c1').hits, 2)
  assert.equal(stats.find((s) => s.entryId === 'x1').hits, 0)
})

test('loreHitStats：at-depth 条目透出位置与深度', () => {
  const books = [book('b1', 'B', [entry({ id: 'd1', keys: ['义肢'], position: 'depth', depth: 3 })])]
  const stats = loreHitStats(books, ['义肢是黄铜的'], estimate)
  const d1 = stats.find((s) => s.entryId === 'd1')
  assert.equal(d1.position, 'depth')
  assert.equal(d1.depth, 3)
})

// ---------- personaSource ----------

test('personaSource：四级来源与失效回落', () => {
  const personas = [{ id: 'ps-1', name: '旅人', description: 'PERSONA-LIB' }]
  const roles = { 'role-x': { name: '夜航星', prompt: 'ROLE-PROMPT' } }
  const lookup = (id) => roles[id]
  assert.equal(
    personaSource({ cardId: 'c', persona: '就地文本' }, personas, lookup).kind,
    'inline'
  )
  const role = personaSource({ cardId: 'c', personaId: 'role:role-x' }, personas, lookup)
  assert.equal(role.kind, 'role')
  assert.equal(role.text, 'ROLE-PROMPT')
  assert.ok(role.label.includes('夜航星'))
  const gone = personaSource({ cardId: 'c', personaId: 'role:deleted' }, personas, lookup)
  assert.equal(gone.kind, 'none')
  const lib = personaSource({ cardId: 'c', personaId: 'ps-1' }, personas, lookup)
  assert.equal(lib.kind, 'tavern')
  assert.equal(lib.text, 'PERSONA-LIB')
  const glob = personaSource({ cardId: 'c' }, personas, lookup)
  assert.equal(glob.kind, 'global')
})

test('personaSource：就地文本优先于 personaId', () => {
  const r = personaSource(
    { cardId: 'c', persona: 'A', personaId: 'ps-1' },
    [{ id: 'ps-1', name: 'P', description: 'B' }],
    () => undefined
  )
  assert.equal(r.kind, 'inline')
})

// ---------- swipeSummary / lastAssistantText ----------

const assistant = (over) => ({
  id: 'a1',
  role: 'assistant',
  createdAt: 1,
  model: 'deepseek-chat',
  prefix: true,
  status: 'done',
  blocks: [{ type: 'text', text: '回复正文' }],
  ...over,
})

test('swipeSummary：多候选计数与最近下标', () => {
  const messages = [
    { id: 'u1', role: 'user', content: '问', createdAt: 0 },
    assistant({}),
    assistant({ id: 'a2', swipes: ['一', '二', '三'], swipeIndex: 2 }),
    assistant({ id: 'a3', swipes: ['甲', '乙'] }),
  ]
  const s = swipeSummary(messages)
  assert.equal(s.multi, 2)
  assert.equal(s.total, 5)
  assert.equal(s.latest, '1 / 2')
})

test('swipeSummary：越界下标钳到上限、无候选显示 —', () => {
  const s = swipeSummary([assistant({ swipes: ['一', '二'], swipeIndex: 9 })])
  assert.equal(s.latest, '2 / 2')
  assert.equal(swipeSummary([assistant({})]).latest, '—')
})

test('lastAssistantText：取最近一条有正文的回复', () => {
  assert.equal(lastAssistantText([assistant({})]), '回复正文')
  assert.equal(
    lastAssistantText([assistant({}), assistant({ id: 'a2', blocks: [] })]),
    '回复正文'
  )
  assert.equal(lastAssistantText([]), '')
})
