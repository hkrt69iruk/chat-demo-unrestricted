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
  normalizeBook,
  normalizeEntry,
  entryMatches,
  matchLore,
  assembleLore,
  formatLoreBlock,
  bookStats,
  estimateTokens,
} = await import('../src/services/tavern/worldbook.ts')

const entry = (raw = {}) => normalizeEntry({ id: 'e', keys: [], content: '正文', ...raw })
const book = (entries = [], extra = {}) => normalizeBook({ id: 'b', name: '书', entries, ...extra })
const ids = (hits) => hits.map((h) => h.entryId).join(',')

// ---------- 归一化 ----------

test('normalizeEntry：默认值兜底（wholeWord 默认 true，order/depth 0，position defs）', () => {
  const e = normalizeEntry({ id: 'x1', content: 'hello' })
  assert.deepEqual(e.keys, [])
  assert.deepEqual(e.secondaryKeys, [])
  assert.equal(e.comment, '')
  assert.equal(e.constant, false)
  assert.equal(e.selective, false)
  assert.equal(e.caseSensitive, false)
  assert.equal(e.wholeWord, true)
  assert.equal(e.useRegex, false)
  assert.equal(e.order, 0)
  assert.equal(e.depth, 0)
  assert.equal(e.position, 'defs')
  assert.equal(e.enabled, true)
  assert.equal(normalizeEntry({}).content, '')
})

test('normalizeEntry：keys 支持逗号分隔字符串（ST 兼容）、trim、去空、副键别名', () => {
  const e = normalizeEntry({ keys: '猫, 爱丽丝 ,,狗', secondary_keys: 'a,b', content: 'x' })
  assert.deepEqual(e.keys, ['猫', '爱丽丝', '狗'])
  assert.deepEqual(e.secondaryKeys, ['a', 'b'])
  const arr = normalizeEntry({ key: [' red ', 'green'], content: 'x' })
  assert.deepEqual(arr.keys, ['red', 'green'])
})

test('normalizeEntry：keys ≤20 条、单键 ≤120 字符裁剪', () => {
  const many = normalizeEntry({ keys: Array.from({ length: 25 }, (_, i) => `k${i}`), content: 'x' })
  assert.equal(many.keys.length, 20)
  const long = normalizeEntry({ keys: ['x'.repeat(200)], content: 'x' })
  assert.equal(long.keys[0].length, 120)
})

test('normalizeEntry：order 0..999、depth 0..20、content ≤8000 裁剪', () => {
  assert.equal(normalizeEntry({ order: 5000, content: 'x' }).order, 999)
  assert.equal(normalizeEntry({ order: -5, content: 'x' }).order, 0)
  assert.equal(normalizeEntry({ order: 'abc', content: 'x' }).order, 0)
  assert.equal(normalizeEntry({ depth: 99, content: 'x' }).depth, 20)
  assert.equal(normalizeEntry({ depth: -3, content: 'x' }).depth, 0)
  assert.equal(normalizeEntry({ content: 'y'.repeat(10000) }).content.length, 8000)
  assert.equal(normalizeEntry({ content: 123 }).content, '123')
})

test('normalizeEntry：坏输入返回 null', () => {
  assert.equal(normalizeEntry(null), null)
  assert.equal(normalizeEntry(undefined), null)
  assert.equal(normalizeEntry('str'), null)
  assert.equal(normalizeEntry(42), null)
  assert.equal(normalizeEntry(true), null)
  assert.equal(normalizeEntry([1, 2]), null)
})

test('normalizeBook：scanDepth 1..10 默认 2、budgetTokens 100..32000 默认 1024', () => {
  const b = normalizeBook({ entries: [] })
  assert.equal(b.scanDepth, 2)
  assert.equal(b.budgetTokens, 1024)
  assert.equal(b.recursive, false)
  assert.equal(normalizeBook({ entries: [], scanDepth: 0 }).scanDepth, 1)
  assert.equal(normalizeBook({ entries: [], scanDepth: 99 }).scanDepth, 10)
  assert.equal(normalizeBook({ entries: [], budgetTokens: 50 }).budgetTokens, 100)
  assert.equal(normalizeBook({ entries: [], budgetTokens: 1e9 }).budgetTokens, 32000)
})

test('normalizeBook：条目 ≤512、坏条目丢弃、缺 entries/坏输入返回 null', () => {
  const many = Array.from({ length: 600 }, (_, i) => ({ id: `e${i}`, content: 'x' }))
  assert.equal(normalizeBook({ entries: many }).entries.length, 512)
  const mixed = normalizeBook({
    entries: [{ id: 'ok', content: 'x' }, null, 'bad', 7, { id: 'ok2' }],
  })
  assert.deepEqual(
    mixed.entries.map((e) => e.id),
    ['ok', 'ok2']
  )
  const noId = normalizeBook({ entries: [{ content: 'x' }], id: 'bk' })
  assert.equal(noId.entries[0].id, 'entry-0')
  assert.equal(normalizeBook(null), null)
  assert.equal(normalizeBook({}), null)
  assert.equal(normalizeBook('x'), null)
  assert.equal(normalizeBook([{ entries: [] }]), null)
})

// ---------- entryMatches ----------

test('entryMatches：keys 空——非 constant 不中，constant 命中且 key 为空串', () => {
  assert.equal(entryMatches(entry({ keys: [] }), '任何文本'), null)
  assert.deepEqual(entryMatches(entry({ keys: [], constant: true }), '任何文本'), {
    hit: true,
    key: '',
  })
})

test('entryMatches：wholeWord 边界——cat 不中 category/cats/cat_x，独立词命中', () => {
  const cat = entry({ keys: ['cat'] })
  assert.equal(entryMatches(cat, 'a category of arts'), null)
  assert.equal(entryMatches(cat, 'cats and dogs'), null)
  assert.equal(entryMatches(cat, 'cat_x'), null)
  assert.deepEqual(entryMatches(cat, 'the cat.'), { hit: true, key: 'cat' })
  assert.equal(entryMatches(cat, 'Cat at door').key, 'cat')
  assert.equal(entryMatches(cat, 'topcat'), null)
})

test('entryMatches：wholeWord 与 CJK——紧邻中文算边界、紧邻字母不算', () => {
  const alice = entry({ keys: ['爱丽丝'] })
  assert.equal(entryMatches(alice, '我爱爱丽丝呀').key, '爱丽丝')
  assert.equal(entryMatches(alice, 'Hello爱丽丝'), null)
  assert.deepEqual(entryMatches(alice, 'Hello 爱丽丝'), { hit: true, key: '爱丽丝' })
  const cat = entry({ keys: ['cat'] })
  assert.equal(entryMatches(cat, '爱cat').key, 'cat')
  assert.equal(entryMatches(cat, 'cat爱').key, 'cat')
})

test('entryMatches：wholeWord=false 退化为子串匹配', () => {
  const e = entry({ keys: ['cat'], wholeWord: false })
  assert.equal(entryMatches(e, 'category').key, 'cat')
})

test('entryMatches：caseSensitive 两种行为', () => {
  const loose = entry({ keys: ['Alice'] })
  assert.equal(entryMatches(loose, 'hello alice').key, 'Alice')
  const strict = entry({ keys: ['Alice'], caseSensitive: true })
  assert.equal(entryMatches(strict, 'hello alice'), null)
  assert.equal(entryMatches(strict, 'hello Alice').key, 'Alice')
})

test('entryMatches：useRegex 命中、无 flag 且大小写由 caseSensitive 决定', () => {
  const digits = entry({ keys: ['\\d{3}'], useRegex: true })
  assert.equal(entryMatches(digits, 'no number here'), null)
  assert.equal(entryMatches(digits, 'abc 42x'), null)
  assert.equal(entryMatches(digits, 'code 420 here').key, '\\d{3}')
  const upper = entry({ keys: ['HELLO'], useRegex: true })
  assert.equal(entryMatches(upper, 'say hello').key, 'HELLO')
  const strict = entry({ keys: ['HELLO'], useRegex: true, caseSensitive: true })
  assert.equal(entryMatches(strict, 'say hello'), null)
})

test('entryMatches：非法正则退回字面量匹配，不抛错', () => {
  const broken = entry({ keys: ['(unclosed'], useRegex: true, wholeWord: false })
  assert.equal(entryMatches(broken, 'text (unclosed here').key, '(unclosed')
  assert.equal(entryMatches(broken, 'nothing'), null)
  const brokenWord = entry({ keys: ['a+[b'], useRegex: true })
  assert.equal(entryMatches(brokenWord, 'say a+[b now').key, 'a+[b')
  assert.equal(entryMatches(brokenWord, 'xa+[bb'), null)
})

test('entryMatches：selective 主副键组合真值表', () => {
  const e = entry({ keys: ['猫'], secondaryKeys: ['黑'], selective: true })
  assert.equal(entryMatches(e, '那只 黑 色的 猫').key, '猫')
  assert.equal(entryMatches(e, '只有猫没有颜色'), null)
  assert.equal(entryMatches(e, '黑白色调'), null)
  const noSecondary = entry({ keys: ['猫'], selective: true })
  assert.equal(entryMatches(noSecondary, '一只猫').key, '猫')
  const notSelective = entry({ keys: ['猫'], secondaryKeys: ['黑'] })
  assert.equal(entryMatches(notSelective, '白猫').key, '猫')
})

// ---------- matchLore ----------

test('matchLore：跳过禁用条目、constant 必中 key 空串、命中透出 key/bookName', () => {
  const b = book([
    { id: 'off', keys: ['触发词'], content: '禁用', enabled: false },
    { id: 'const', keys: [], content: '常量', constant: true, comment: '世界观', order: 1 },
    { id: 'kw', keys: ['触发词', '备用'], content: '关键词正文' },
  ])
  const hits = matchLore([b], '这里没有关键词')
  assert.equal(ids(hits), 'const')
  assert.equal(hits[0].key, '')
  assert.equal(hits[0].bookName, '书')
  assert.equal(hits[0].comment, '世界观')
  const hits2 = matchLore([b], '提到 触发词 了')
  assert.equal(ids(hits2), 'const,kw')
  const kw = hits2.find((h) => h.entryId === 'kw')
  assert.equal(kw.key, '触发词')
  const alt = matchLore([b], '备用 出现')
  assert.equal(alt.find((h) => h.entryId === 'kw').key, '备用')
})

test('matchLore：order 降序，同 order 按 books 原序再条目原序', () => {
  const b1 = book(
    [
      { id: 'A', keys: ['x'], content: 'a', order: 5 },
      { id: 'B', keys: ['x'], content: 'b', order: 5 },
      { id: 'C', keys: ['x'], content: 'c', order: 9 },
    ],
    { id: 'b1' }
  )
  const b2 = book([{ id: 'D', keys: ['x'], content: 'd', order: 5 }], { id: 'b2' })
  const hits = matchLore([b1, b2], 'x')
  assert.equal(ids(hits), 'C,A,B,D')
  assert.deepEqual(
    hits.map((h) => h.order),
    [9, 5, 5, 5]
  )
})

test('matchLore：去重——同一 entryId 只留第一次（同一本书传两次）', () => {
  const b = book([
    { id: 'E1', keys: ['猫'], content: '一' },
    { id: 'E2', keys: [], content: '二', constant: true },
  ])
  const hits = matchLore([b, b], '猫')
  assert.equal(hits.length, 2)
  assert.equal(new Set(hits.map((h) => h.entryId)).size, 2)
})

test('matchLore：递归激活链 A→B→C 命中，第 3 跳 D 不触发（最多 2 轮迭代）', () => {
  const entries = [
    { id: 'A', keys: ['起因'], content: '引出 连锁' },
    { id: 'B', keys: ['连锁'], content: '引出 更深' },
    { id: 'C', keys: ['更深'], content: '引出 终结' },
    { id: 'D', keys: ['终结'], content: '不该出现' },
  ]
  const rec = book(entries, { recursive: true })
  assert.equal(ids(matchLore([rec], '这里提到 起因 了')), 'A,B,C')
  const flat = book(entries, { recursive: false })
  assert.equal(ids(matchLore([flat], '这里提到 起因 了')), 'A')
})

test('matchLore：递归回环不死循环，同一条目不重复触发', () => {
  const rec = book(
    [
      { id: 'A', keys: ['alpha'], content: 'beta alpha' },
      { id: 'B', keys: ['beta'], content: 'alpha' },
    ],
    { recursive: true }
  )
  const hits = matchLore([rec], 'alpha')
  assert.equal(ids(hits), 'A,B')
  assert.equal(hits.filter((h) => h.entryId === 'A').length, 1)
})

test('matchLore：递归只回灌递归书的正文', () => {
  const recBook = book([{ id: 'A', keys: ['起因'], content: '引出 连锁' }], {
    id: 'r',
    recursive: true,
  })
  const flatBook = book([{ id: 'B', keys: ['连锁'], content: '平书' }], {
    id: 'f',
    recursive: false,
  })
  assert.equal(ids(matchLore([recBook, flatBook], '起因')), 'A,B')
  const onlyFlat = book([{ id: 'A', keys: ['起因'], content: '引出 连锁' }], { recursive: false })
  const catcher = book([{ id: 'B', keys: ['连锁'], content: 'x' }], { recursive: false })
  assert.equal(ids(matchLore([onlyFlat, catcher], '起因')), 'A')
})

test('matchLore：opts.estimate 封顶递归回灌的扫描文本', () => {
  const rec = book(
    [
      { id: 'A', keys: ['起因'], content: '引出 连锁' },
      { id: 'B', keys: ['连锁'], content: '不该激活' },
    ],
    { recursive: true }
  )
  assert.equal(ids(matchLore([rec], '这里提到 起因 了')), 'A,B')
  assert.equal(ids(matchLore([rec], '这里提到 起因 了', { estimate: () => 20000 })), 'A')
})

test('matchLore：opts 预留参数可传（estimate/now），结果不受影响', () => {
  const b = book([{ id: 'K', keys: ['猫'], content: 'miao' }])
  const a = matchLore([b], '猫', { estimate: () => 9999, now: 123 })
  const without = matchLore([b], '猫')
  assert.deepEqual(a, without)
})

// ---------- assembleLore ----------

test('assembleLore：按顺序吃预算，超预算停止并计 dropped，position 分流', () => {
  const hit = (id, content, position = 'defs') => ({
    entryId: id,
    bookName: 'b',
    key: '',
    content,
    position,
    depth: 0,
    order: 0,
  })
  const hits = [hit('1', '猫猫猫猫'), hit('2', '汪汪'), hit('3', '叽叽喳喳'), hit('4', '喵')]
  const res = assembleLore(hits, 26)
  assert.equal(res.defs.length, 2)
  assert.deepEqual(
    res.defs.map((h) => h.entryId),
    ['1', '2']
  )
  assert.equal(res.dropped, 2)
  const mixed = assembleLore([hit('d1', '短', 'depth'), hit('d2', '也短', 'depth')], 100, () => 1)
  assert.deepEqual(
    mixed.depth.map((h) => h.entryId),
    ['d1', 'd2']
  )
  assert.equal(mixed.defs.length, 0)
  assert.equal(mixed.dropped, 0)
})

test('assembleLore：首条即超预算则全部 dropped；空命中/坏预算安全', () => {
  const big = {
    entryId: '1',
    bookName: 'b',
    key: '',
    content: 'x'.repeat(100),
    position: 'defs',
    depth: 0,
    order: 0,
  }
  const small = {
    entryId: '2',
    bookName: 'b',
    key: '',
    content: '短',
    position: 'defs',
    depth: 0,
    order: 0,
  }
  const res = assembleLore([big, small], 20)
  assert.equal(res.defs.length, 0)
  assert.equal(res.dropped, 2)
  assert.deepEqual(assembleLore([], 100), { defs: [], depth: [], dropped: 0 })
  assert.deepEqual(assembleLore([small], NaN), { defs: [], depth: [], dropped: 1 })
  assert.equal(assembleLore([small], 1000).defs.length, 1)
})

// ---------- formatLoreBlock ----------

test('formatLoreBlock：默认 header、空行分隔、comment 前缀、无 comment 不带前缀', () => {
  const hits = [
    {
      entryId: '1',
      bookName: 'b',
      key: 'k',
      content: '金发少女',
      position: 'defs',
      depth: 0,
      order: 0,
      comment: '爱丽丝',
    },
    {
      entryId: '2',
      bookName: 'b',
      key: '',
      content: '无备注正文',
      position: 'defs',
      depth: 0,
      order: 0,
      comment: '',
    },
  ]
  assert.equal(formatLoreBlock(hits), '【世界设定】\n\n[爱丽丝] 金发少女\n\n无备注正文')
  assert.equal(formatLoreBlock(hits, '设定集'), '设定集\n\n[爱丽丝] 金发少女\n\n无备注正文')
  assert.equal(formatLoreBlock(hits, ''), '[爱丽丝] 金发少女\n\n无备注正文')
  assert.equal(formatLoreBlock([]), '')
  const viaMatch = matchLore(
    [book([{ id: '1', keys: ['猫'], content: '正文内容', comment: '猫娘' }])],
    '猫'
  )
  assert.equal(formatLoreBlock(viaMatch), '【世界设定】\n\n[猫娘] 正文内容')
})

// ---------- bookStats / estimateTokens ----------

test('bookStats：total/enabled/constants/regex 统计', () => {
  const b = book([
    { id: '1', keys: ['a'], content: 'x', enabled: true, constant: true },
    { id: '2', keys: ['b'], content: 'y', enabled: false, useRegex: true },
    { id: '3', keys: ['c'], content: 'z', constant: true, useRegex: true },
    { id: '4', keys: ['d'], content: 'w', enabled: false },
  ])
  assert.deepEqual(bookStats(b), { total: 4, enabled: 2, constants: 2, regex: 2 })
  assert.deepEqual(bookStats(null), { total: 0, enabled: 0, constants: 0, regex: 0 })
})

test('estimateTokens：CJK×1 + 其余÷3.5 向上取整', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('你好世界'), 4)
  assert.equal(estimateTokens('abcd'), 2)
  assert.equal(estimateTokens('abcdefg'), 2)
  assert.equal(estimateTokens('你好ab'), 3)
  assert.equal(estimateTokens('こんにちは'), 5)
})

/* ---------------- 2.7.46 运行时扩展：概率 / 包含组 ---------------- */

const timedEntry = (over = {}) => ({
  id: 't1',
  keys: ['猫'],
  secondaryKeys: [],
  comment: '猫条目',
  content: '猫的内容。',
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

const timedBook = (entries) => ({
  id: 'tb',
  name: '测试书',
  entries,
  recursive: false,
  scanDepth: 2,
  budgetTokens: 4000,
})

test('概率：rng 未过线跳过、过线命中；100 必中', () => {
  const book = timedBook([timedEntry({ probability: 50 })])
  const miss = matchLore([book], '一只猫', { rng: () => 0.99 })
  assert.equal(miss.length, 0, '0.99*100=99 >= 50 → 未中')
  const hit = matchLore([book], '一只猫', { rng: () => 0.1 })
  assert.equal(hit.length, 1, '0.1*100=10 < 50 → 命中')
  const always = matchLore([timedBook([timedEntry({ probability: 100 })])], '猫')
  assert.equal(always.length, 1)
})

test('包含组：同组只出一条，组权重高者胜', () => {
  const a = timedEntry({ id: 'ga', comment: 'A', order: 90, group: 'g', groupWeight: 30 })
  const b = timedEntry({ id: 'gb', comment: 'B', order: 100, group: 'g', groupWeight: 80 })
  const hits = matchLore([timedBook([a, b])], '猫')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].entryId, 'gb', '权重 80 胜')
})

test('包含组：权重平局按 order 降序裁决', () => {
  const a = timedEntry({ id: 'ga', comment: 'A', order: 50, group: 'g' })
  const b = timedEntry({ id: 'gb', comment: 'B', order: 120, group: 'g' })
  const hits = matchLore([timedBook([a, b])], '猫')
  assert.equal(hits[0].entryId, 'gb')
})

test('包含组：不同组互不影响；无组条目不受限', () => {
  const a = timedEntry({ id: 'ga', group: 'g1' })
  const b = timedEntry({ id: 'gb', group: 'g2' })
  const c = timedEntry({ id: 'gc' })
  const hits = matchLore([timedBook([a, b, c])], '猫')
  assert.equal(hits.length, 3)
})

test('normalizeEntry：概率/组/粘性等缺省不落键、非法值丢弃、越界钳制', () => {
  const base = normalizeEntry({ id: 'x', keys: 'a', content: 'c' })
  assert.equal('probability' in base, false)
  assert.equal('group' in base, false)
  assert.equal('sticky' in base, false)
  const full = normalizeEntry({
    id: 'x',
    keys: 'a',
    content: 'c',
    probability: 40,
    group: ' g ',
    groupWeight: 60,
    sticky: 3,
    cooldown: 999,
    delay: -5,
  })
  assert.equal(full.probability, 40)
  assert.equal(full.group, 'g')
  assert.equal(full.groupWeight, 60)
  assert.equal(full.sticky, 3)
  assert.equal(full.cooldown, 100, '999 钳到 100')
  assert.equal(full.delay, undefined, '-5 非法 → 不落键')
})
