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
let failWrites = false
let throwOnSubstring = null

Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => {
      if (failWrites) {
        throw new Error('QuotaExceededError')
      }
      if (throwOnSubstring !== null && String(value).includes(throwOnSubstring)) {
        throw new Error('QuotaExceededError')
      }
      storage.set(key, String(value))
    },
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  },
  configurable: true,
})

// ---------- console.warn 捕获 ----------

const warnings = []
// eslint-disable-next-line no-console
console.warn = (...args) => {
  warnings.push(args.map((a) => String(a)).join(' '))
}

const {
  TAVERN_STORAGE_KEY,
  AVATAR_MAX_CHARS,
  useTavern,
  useTavernView,
  normalizeCardInput,
  normalizeBookInput,
  normalizePresetInput,
} = await import('../src/services/tavern/tavernStore.ts')
const { TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')

const L = TAVERN_LIMITS

/** 每个用例前清库 + 重置 store（模块只加载一次，state 是单例） */
function freshDb() {
  storage.clear()
  warnings.length = 0
  failWrites = false
  throwOnSubstring = null
  useTavern.setState({ ready: false, cards: [], books: [], presets: [], persona: '', userName: '' })
  useTavernView.setState({ open: false, tab: 'cards' })
}

const pick = (s) => ({
  cards: s.cards,
  books: s.books,
  presets: s.presets,
  persona: s.persona,
  userName: s.userName,
})

const readStored = () => JSON.parse(storage.get(TAVERN_STORAGE_KEY))

const mkCard = (i) => ({
  id: `c${i}`,
  spec: 'json',
  name: `c${i}`,
  description: '',
  personality: '',
  scenario: '',
  firstMes: '',
  alternateGreetings: [],
  mesExample: '',
  systemPrompt: '',
  creatorNotes: '',
  tags: [],
  avatar: '',
  createdAt: 1000,
  updatedAt: 1000,
})

const mkBook = (i, extra = {}) => ({
  id: `b${i}`,
  name: `b${i}`,
  entries: [],
  recursive: false,
  scanDepth: 2,
  budgetTokens: 1024,
  ...extra,
})

// ---------- normalize ----------

test('normalizeCardInput：坏输入回 null，宽松兜底与逐项裁剪', () => {
  assert.equal(normalizeCardInput(null), null)
  assert.equal(normalizeCardInput('junk'), null)
  assert.equal(normalizeCardInput(42), null)
  const empty = normalizeCardInput({})
  assert.ok(empty && empty.id.length > 0)
  assert.equal(empty.name, '未命名角色卡')
  assert.equal(empty.spec, 'json')
  assert.deepEqual(empty.tags, [])
  assert.deepEqual(empty.alternateGreetings, [])
  assert.equal(empty.avatar, '')
  assert.ok(empty.createdAt > 0)

  const card = normalizeCardInput({
    name: `  ${'名'.repeat(220)}  `,
    spec: 'v9',
    description: 'd'.repeat(L.FIELD + 100),
    personality: 'p'.repeat(L.FIELD + 1),
    scenario: 'x'.repeat(L.FIELD + 5),
    firstMes: 'f'.repeat(L.FIELD + 5),
    systemPrompt: 's'.repeat(L.FIELD + 5),
    creatorNotes: 'c'.repeat(L.FIELD + 5),
    mesExample: 'm'.repeat(L.FIELD + 5),
    alternateGreetings: ['a', '', '  ', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
    greetingIndex: 99,
    tags: Array.from({ length: 25 }, (_, i) => `t${i}${'x'.repeat(70)}`).concat(['t0', '']),
    avatar: 'data:image/png;base64,AAA',
    createdAt: 'abc',
    updatedAt: -5,
    bookId: '  book-1  ',
  })
  assert.equal(card.name.length, L.NAME)
  assert.equal(card.spec, 'json')
  assert.equal(card.description.length, L.FIELD)
  assert.equal(card.personality.length, L.FIELD)
  assert.equal(card.alternateGreetings.length, L.GREETINGS)
  assert.deepEqual(card.alternateGreetings.slice(0, 2), ['a', 'b'])
  assert.equal(card.greetingIndex, L.GREETINGS)
  assert.equal(card.tags.length, L.TAGS)
  assert.ok(card.tags.every((t) => t.length <= L.TAG))
  assert.equal(card.tags.filter((t) => t.startsWith('t0')).length, 1)
  assert.equal(card.avatar, 'data:image/png;base64,AAA')
  assert.ok(card.createdAt >= card.updatedAt)
  assert.equal(card.bookId, 'book-1')
})

test('normalizeBookInput：坏输入回 null，条目裁剪与默认值', () => {
  assert.equal(normalizeBookInput(null), null)
  assert.equal(normalizeBookInput('junk'), null)
  assert.equal(normalizeBookInput(42), null)

  const book = normalizeBookInput({
    name: '世'.repeat(130),
    scanDepth: 99,
    budgetTokens: 'x',
    recursive: 'yes',
    entries: Array.from({ length: 600 }, () => ({
      keys: Array.from({ length: 25 }, (_, j) => `k${j}${'y'.repeat(130)}`).concat(['k0']),
      secondaryKeys: 's1, s2\ns3',
      content: '内'.repeat(L.ENTRY_CONTENT + 10),
      position: 'weird',
      depth: 999,
      order: '7',
    })).concat(['junk', null]),
  })
  assert.equal(book.name.length, L.BOOK_NAME)
  assert.equal(book.scanDepth, 10)
  assert.equal(book.budgetTokens, 1024)
  assert.equal(book.recursive, false)
  assert.equal(book.entries.length, L.ENTRIES_PER_BOOK)
  const e0 = book.entries[0]
  assert.ok(e0.id)
  assert.equal(e0.keys.length, L.KEYS_PER_ENTRY)
  assert.ok(e0.keys.every((k) => k.length <= L.KEY))
  assert.deepEqual(e0.secondaryKeys, ['s1', 's2', 's3'])
  assert.equal(e0.content.length, L.ENTRY_CONTENT)
  assert.equal(e0.position, 'depth')
  assert.equal(e0.depth, L.DEPTH_MAX)
  assert.equal(e0.order, 7)
  assert.equal(e0.wholeWord, true)
  assert.equal(e0.enabled, true)
  assert.equal(e0.constant, false)

  const defs = normalizeBookInput({ name: 'B', entries: [{ position: 'defs', keys: 'a' }] })
  assert.equal(defs.entries[0].position, 'defs')
  assert.deepEqual(defs.entries[0].keys, ['a'])
})

test('normalizePresetInput：数字夹取与非法回退（-1 = 沿用全局）', () => {
  assert.equal(normalizePresetInput(null), null)
  assert.equal(normalizePresetInput('junk'), null)
  const defName = normalizePresetInput({})
  assert.equal(defName.name, '未命名预设')
  assert.ok(defName.id)
  const def = normalizePresetInput({ name: 'x' })
  assert.equal(def.temperature, -1)
  assert.equal(def.topP, -1)
  assert.equal(def.frequencyPenalty, 0)
  assert.equal(def.presencePenalty, 0)
  const clamp = normalizePresetInput({
    name: '  我的预设  ',
    temperature: 9,
    topP: -4,
    frequencyPenalty: '3',
    presencePenalty: NaN,
  })
  assert.equal(clamp.name, '我的预设')
  assert.equal(clamp.temperature, 2)
  assert.equal(clamp.topP, -1)
  assert.equal(clamp.frequencyPenalty, 2)
  assert.equal(clamp.presencePenalty, 0)
  const keep = normalizePresetInput({ name: 'n', temperature: 0.7, topP: 0.9, presencePenalty: -1.5 })
  assert.equal(keep.temperature, 0.7)
  assert.equal(keep.topP, 0.9)
  assert.equal(keep.presencePenalty, -1.5)
})

// ---------- hydrate ----------

test('hydrate：坏 JSON / 非对象整段丢弃回默认，ready=true', () => {
  freshDb()
  storage.set(TAVERN_STORAGE_KEY, '{oops')
  useTavern.getState().hydrate()
  const s = useTavern.getState()
  assert.equal(s.ready, true)
  assert.deepEqual(s.cards, [])
  assert.deepEqual(s.books, [])
  assert.deepEqual(s.presets, [])
  assert.equal(s.persona, '')
  assert.equal(s.userName, '')
  // 无数据也回默认
  freshDb()
  useTavern.getState().hydrate()
  assert.equal(useTavern.getState().ready, true)
  assert.equal(useTavern.getState().cards.length, 0)
})

test('hydrate：脏数据逐项 normalize（上限裁剪、悬空 bookId、坏条目丢弃、v 容错缺失）', () => {
  freshDb()
  storage.set(
    TAVERN_STORAGE_KEY,
    JSON.stringify({
      cards: Array.from({ length: 310 }, (_, i) => mkCard(i)),
      books: [
        mkBook('keep', {
          entries: Array.from({ length: 600 }, (_, i) => ({ id: `e${i}`, keys: [`k${i}`] })),
        }),
        mkBook('bad-entries', { entries: ['junk', null, { keys: [] }] }),
        { name: '  ' },
        { name: '无 id 书' },
        mkBook('dup'),
        mkBook('dup'),
      ],
      presets: Array.from({ length: 45 }, (_, i) => ({ id: `p${i}`, name: `p${i}` })),
      persona: 'p'.repeat(L.PERSONA + 50),
      userName: `  ${'用'.repeat(40)}  `,
    })
  )
  useTavern.getState().hydrate()
  const s = useTavern.getState()
  assert.equal(s.ready, true)
  assert.equal(s.cards.length, L.CARDS)
  assert.equal(s.books.length, 5)
  assert.equal(s.presets.length, L.PRESETS)
  assert.equal(s.persona.length, L.PERSONA)
  assert.equal(s.userName, '用'.repeat(40))
  // dup 去重：同 id 只留一条；6 条书里一条都没丢（空名走默认兜底），但 dup 合并后共 5 条
  assert.equal(s.books.filter((b) => b.id === 'bdup').length, 1)
  assert.equal(s.books.length, 5)
  // 空名书 → 默认名兜底
  assert.ok(s.books.some((b) => b.name === '未命名世界书'))
  // entries 600 → 512；坏条目丢弃后合法条目保留
  assert.equal(s.books.find((b) => b.id === 'bkeep').entries.length, L.ENTRIES_PER_BOOK)
  assert.equal(s.books.find((b) => b.id === 'bbad-entries').entries.length, 1)
  // 上面的存储载荷没有 v 字段 → hydrate 正常读取即证明版本字段容错缺失
})

test('hydrate：卡引用不存在的书时清掉 bookId 引用', () => {
  freshDb()
  storage.set(
    TAVERN_STORAGE_KEY,
    JSON.stringify({
      v: 1,
      cards: [mkCard(0), { ...mkCard(1), bookId: 'blive' }, { ...mkCard(2), bookId: 'bdead' }],
      books: [mkBook('live')],
      presets: [],
    })
  )
  useTavern.getState().hydrate()
  const s = useTavern.getState()
  assert.equal(s.cards.find((c) => c.id === 'c0').bookId, undefined)
  assert.equal(s.cards.find((c) => c.id === 'c1').bookId, 'blive')
  assert.equal('bookId' in s.cards.find((c) => c.id === 'c2'), false)
})

// ---------- card CRUD ----------

test('upsertCard：新增/整卡更新（createdAt 保留），超上限拒绝且不触内存', () => {
  freshDb()
  const first = useTavern.getState().upsertCard({ id: 'k1', name: '阿莉雅', firstMes: '你好' })
  assert.equal(first, true)
  assert.equal(useTavern.getState().cards.length, 1)
  assert.equal(useTavern.getState().getCard('k1').name, '阿莉雅')
  const created = useTavern.getState().getCard('k1').createdAt
  assert.equal(readStored().cards[0].id, 'k1')

  const updated = useTavern.getState().upsertCard({ id: 'k1', name: '阿莉雅·改', description: 'd' })
  assert.equal(updated, true)
  assert.equal(useTavern.getState().cards.length, 1)
  const k1 = useTavern.getState().getCard('k1')
  assert.equal(k1.name, '阿莉雅·改')
  assert.equal(k1.description, 'd')
  assert.equal(k1.firstMes, '') // 整卡替换语义
  assert.equal(k1.createdAt, created)
  assert.ok(k1.updatedAt >= created)

  // 直接灌满到上限（绕过 upsert），再新增应被拒绝
  const many = Array.from({ length: L.CARDS }, (_, i) => normalizeCardInput(mkCard(i)))
  useTavern.setState({ cards: many })
  assert.equal(useTavern.getState().upsertCard({ id: 'overflow', name: '溢出' }), false)
  assert.equal(useTavern.getState().cards.length, L.CARDS)
  assert.equal(useTavern.getState().getCard('overflow'), undefined)
  assert.equal(useTavern.getState().upsertCard(null), false)
})

test('deleteCard：连带删除卡内嵌世界书；共享书保留到最后一个引用消失', () => {
  freshDb()
  useTavern.getState().upsertBook({ id: 'emb', name: '卡内书' })
  useTavern.getState().upsertBook({ id: 'shared', name: '共用书' })
  useTavern.getState().upsertCard({ id: 'ka', name: 'A', bookId: 'emb' })
  useTavern.getState().upsertCard({ id: 'kb', name: 'B', bookId: 'shared' })
  useTavern.getState().upsertCard({ id: 'kc', name: 'C', bookId: 'shared' })

  assert.equal(useTavern.getState().deleteCard('kb'), true)
  assert.ok(useTavern.getState().getBook('shared'), '仍有卡引用时书保留')
  assert.equal(useTavern.getState().deleteCard('ka'), true)
  assert.equal(useTavern.getState().getBook('emb'), undefined, '内嵌书随卡删除')
  assert.ok(useTavern.getState().getBook('shared'), 'kc 还在引用 shared，不应连带删除')
  assert.equal(useTavern.getState().deleteCard('kc'), true)
  assert.equal(useTavern.getState().getBook('shared'), undefined)
  assert.equal(useTavern.getState().deleteCard('nope'), false)
  // 落盘同步：卡与两张书都清空
  const stored = readStored()
  assert.deepEqual(stored.cards, [])
  assert.deepEqual(stored.books, [])
})

// ---------- book CRUD ----------

test('deleteBook：删书并清掉所有 card 的 bookId 引用；upsertBook 走 normalize', () => {
  freshDb()
  useTavern.getState().upsertBook({ id: 'b1', name: '设定集', entries: [{ keys: ['雨'], content: 'x' }] })
  useTavern.getState().upsertCard({ id: 'ka', name: 'A', bookId: 'b1' })
  useTavern.getState().upsertCard({ id: 'kb', name: 'B', bookId: 'b1' })
  assert.equal(useTavern.getState().getBook('b1').entries.length, 1)

  assert.equal(useTavern.getState().deleteBook('b1'), true)
  assert.equal(useTavern.getState().getBook('b1'), undefined)
  const cards = useTavern.getState().cards
  assert.equal(cards.length, 2)
  assert.ok(cards.every((c) => c.bookId === undefined && !('bookId' in c)))
  assert.equal(useTavern.getState().deleteBook('b1'), false)
  assert.equal(readStored().books.length, 0)

  // upsertBook normalize + 上限
  assert.equal(useTavern.getState().upsertBook({ id: 'b2', name: '  新名  ' }), true)
  assert.equal(useTavern.getState().getBook('b2').name, '新名')
  assert.equal(useTavern.getState().upsertBook(null), false)
  useTavern.setState({ books: Array.from({ length: L.BOOKS }, (_, i) => mkBook(i)) })
  assert.equal(useTavern.getState().upsertBook({ id: 'over', name: '溢出' }), false)
  assert.equal(useTavern.getState().books.length, L.BOOKS)
})

// ---------- preset / persona ----------

test('preset CRUD 与 PRESETS 上限', () => {
  freshDb()
  assert.equal(useTavern.getState().upsertPreset({ id: 'p1', name: '采样A', temperature: 1.2 }), true)
  assert.equal(useTavern.getState().getPreset('p1').temperature, 1.2)
  assert.equal(useTavern.getState().upsertPreset({ id: 'p1', name: '采样A2', topP: 0.8 }), true)
  assert.equal(useTavern.getState().presets.length, 1)
  assert.equal(useTavern.getState().getPreset('p1').name, '采样A2')
  assert.equal(useTavern.getState().deletePreset('p1'), true)
  assert.equal(useTavern.getState().getPreset('p1'), undefined)
  assert.equal(useTavern.getState().deletePreset('p1'), false)
  assert.equal(useTavern.getState().upsertPreset('junk'), false)
  useTavern.setState({ presets: Array.from({ length: L.PRESETS }, (_, i) => ({ id: `x${i}`, name: `x${i}`, temperature: -1, topP: -1, frequencyPenalty: 0, presencePenalty: 0 })) })
  assert.equal(useTavern.getState().upsertPreset({ id: 'over', name: '溢出' }), false)
  assert.equal(useTavern.getState().presets.length, L.PRESETS)
})

test('setPersona / setUserName：限长、trim 与落盘', () => {
  freshDb()
  useTavern.getState().setPersona('p'.repeat(L.PERSONA + 100))
  assert.equal(useTavern.getState().persona.length, L.PERSONA)
  useTavern.getState().setUserName('  小明  ')
  assert.equal(useTavern.getState().userName, '小明')
  useTavern.getState().setUserName('名'.repeat(80))
  assert.equal(useTavern.getState().userName.length, L.USER_NAME)
  const stored = readStored()
  assert.equal(stored.persona.length, L.PERSONA)
  assert.equal(stored.userName, '名'.repeat(L.USER_NAME))
})

// ---------- avatar 与持久化降级 ----------

test('avatar：保存前超过 3_000_000 字符降级为空串并 console.warn', () => {
  freshDb()
  const huge = `data:image/png;base64,${'A'.repeat(AVATAR_MAX_CHARS + 1)}`
  const ok = useTavern.getState().upsertCard({ id: 'h', name: '大头贴', avatar: huge })
  assert.equal(ok, true)
  const stored = readStored()
  assert.equal(stored.cards[0].avatar, '')
  assert.ok(warnings.some((w) => w.includes('avatar')), `期望 avatar 告警：${warnings[0] ?? '无'}`)
  // 未超限的 avatar 原样落盘（data URL 直存）
  useTavern.getState().upsertCard({ id: 's', name: '小头像', avatar: 'data:image/png;base64,AAAA' })
  assert.equal(readStored().cards.find((c) => c.id === 's').avatar, 'data:image/png;base64,AAAA')
})

test('persist 配额炸掉：第一轮含 avatar 抛错，清 avatar 重试成功后仍返回 false', () => {
  freshDb()
  throwOnSubstring = 'BIGDATA'
  const withAvatar = useTavern.getState().upsertCard({ id: 'q1', name: 'Q1', avatar: 'data:image/png;xBIGDATA' })
  assert.equal(withAvatar, false, '降级保存视为未完整持久化')
  assert.ok(useTavern.getState().getCard('q1'), '内存态保留')
  let stored = readStored()
  assert.equal(stored.cards[0].avatar, '', '落盘载荷已清掉全部 avatar')

  useTavern.getState().upsertCard({ id: 'q2', name: 'Q2' })
  stored = readStored()
  assert.deepEqual(stored.cards.map((c) => c.id), ['q1', 'q2'], '后续小载荷正常写入')
})

test('persist 全失败：setItem 恒抛错时返回 false，内存态照常更新，恢复后再存成功', () => {
  freshDb()
  failWrites = true
  assert.equal(useTavern.getState().upsertCard({ id: 'm1', name: '记忆卡' }), false)
  assert.equal(useTavern.getState().upsertBook({ id: 'm2', name: '记忆书' }), false)
  assert.equal(useTavern.getState().deleteBook('m2'), false)
  assert.equal(storage.size, 0)
  assert.ok(useTavern.getState().getCard('m1'), '内存态仍更新')
  assert.equal(useTavern.getState().books.length, 0)
  failWrites = false
  assert.equal(useTavern.getState().setUserName('落盘后补'), true)
  assert.equal(readStored().cards[0].id, 'm1')
})

// ---------- export / import ----------

test('export → 清库 → import round-trip 状态一致；坏输入拒绝且不触库', () => {
  freshDb()
  useTavern.getState().upsertCard({
    id: 'r1',
    name: '鲍里斯',
    description: '老水手',
    avatar: 'data:image/png;base64,RAAA',
    tags: ['硬汉', '海'],
    alternateGreetings: ['g1', 'g2'],
    greetingIndex: 1,
    bookId: 'rb',
  })
  useTavern.getState().upsertBook({
    id: 'rb',
    name: '航海设定',
    recursive: true,
    scanDepth: 3,
    budgetTokens: 2048,
    entries: [{ id: 'e1', keys: ['罗盘'], content: '指向家', constant: true, position: 'defs' }],
  })
  useTavern.getState().upsertPreset({ id: 'rp', name: '创作', temperature: 1.1, topP: 0.95 })
  useTavern.getState().setPersona('我是一名记者')
  useTavern.getState().setUserName('船长')

  const before = pick(useTavern.getState())
  const json = useTavern.getState().exportTavern()
  const exported = JSON.parse(json)
  assert.equal(exported.v, 1)

  // 清空并重置
  storage.clear()
  useTavern.setState({ ready: false, cards: [], books: [], presets: [], persona: '', userName: '' })

  // 缺 v 字段也容错
  const noVersion = JSON.parse(json)
  delete noVersion.v
  assert.equal(useTavern.getState().importTavern(JSON.stringify(noVersion)).ok, true)
  assert.deepEqual(pick(useTavern.getState()), before)

  // 完整 round-trip（含落盘内容一致）
  storage.clear()
  useTavern.setState({ cards: [], books: [], presets: [], persona: '', userName: '' })
  assert.equal(useTavern.getState().importTavern(json).ok, true)
  assert.deepEqual(pick(useTavern.getState()), before)
  assert.equal(readStored().cards.length, 1)
  assert.deepEqual(readStored().cards, before.cards)
  assert.equal(useTavern.getState().getCard('r1').greetingIndex, 1)
  assert.equal(useTavern.getState().getBook('rb').entries[0].keys[0], '罗盘')
})

test('importTavern：坏 JSON / 非对象 / 无可导入内容回 reason，不覆盖现有库', () => {
  freshDb()
  useTavern.getState().upsertCard({ id: 'keep', name: '保留卡' })

  const badJson = useTavern.getState().importTavern('{nope')
  assert.equal(badJson.ok, false)
  assert.match(badJson.reason, /JSON 解析失败/)
  const notObject = useTavern.getState().importTavern('[1,2,3]')
  assert.equal(notObject.ok, false)
  assert.match(notObject.reason, /格式不正确/)
  const empty = useTavern.getState().importTavern(JSON.stringify({ v: 1, cards: ['junk', null, 42] }))
  assert.equal(empty.ok, false)
  assert.match(empty.reason, /没有可导入/)
  // 全部失败路径都不触内存
  assert.deepEqual(useTavern.getState().cards.map((c) => c.id), ['keep'])
  // 只有裸对象的导入合法（宽松兜底出默认名）
  assert.equal(useTavern.getState().importTavern(JSON.stringify({ cards: [{ name: '裸卡' }] })).ok, true)
  assert.equal(useTavern.getState().cards.length, 1)
  assert.equal(useTavern.getState().cards[0].name, '裸卡')
})

// ---------- 视图 store ----------

test('useTavernView：open/close 与 tab 切换（不持久化）', () => {
  freshDb()
  assert.deepEqual(pick0(useTavernView.getState()), { open: false, tab: 'cards' })
  useTavernView.getState().openTavern()
  assert.equal(useTavernView.getState().open, true)
  assert.equal(useTavernView.getState().tab, 'cards')
  useTavernView.getState().setTab('books')
  assert.equal(useTavernView.getState().tab, 'books')
  useTavernView.getState().openTavern('presets')
  assert.deepEqual(pick0(useTavernView.getState()), { open: true, tab: 'presets' })
  useTavernView.getState().closeTavern()
  assert.equal(useTavernView.getState().open, false)
  assert.equal(useTavernView.getState().tab, 'presets', '关闭不回退 tab')
  useTavernView.getState().openTavern()
  assert.deepEqual(pick0(useTavernView.getState()), { open: true, tab: 'presets' })
  // 视图状态不落盘
  assert.equal(storage.has(TAVERN_STORAGE_KEY), false)
})

function pick0(s) {
  return { open: s.open, tab: s.tab }
}
