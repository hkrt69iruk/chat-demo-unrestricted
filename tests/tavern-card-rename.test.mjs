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

const { countOccurrences, renameInCard, renameInBook, renameEverywhere, findReplace } =
  await import('../src/services/tavern/cardRename.ts')

// ---------- 夹具（字段形状对齐 src/services/tavern/types.ts）----------

const ariaCard = (over = {}) => ({
  id: 'card-1',
  spec: 'v3',
  name: 'Aria',
  description: 'Aria 是法师，Aria 很冷静',
  personality: 'Aria 寡言',
  scenario: 'Aria 的酒馆',
  firstMes: 'Aria 推门进来',
  alternateGreetings: ['Aria 微笑', 'Aria 离开'],
  greetingIndex: 0,
  mesExample: 'Aria: 你好\nUser: 嗨',
  systemPrompt: '扮演 Aria',
  creatorNotes: 'by Aria',
  tags: ['Aria', 'fantasy'],
  avatar: 'data:image/png;base64,Aria',
  bookId: 'book-1',
  createdAt: 1,
  updatedAt: 2,
  ...over,
})

const entry = (over = {}) => ({
  id: 'e1',
  keys: ['Aria', '法师'],
  secondaryKeys: ['Aria 的伞'],
  comment: 'Aria 设定',
  content: 'Aria 住在雨夜城',
  constant: false,
  selective: false,
  caseSensitive: false,
  wholeWord: true,
  useRegex: false,
  order: 10,
  depth: 0,
  position: 'defs',
  enabled: true,
  ...over,
})

const ariaBook = (over = {}) => ({
  id: 'book-1',
  name: 'Aria 世界书',
  entries: [
    entry(),
    entry({ id: 'e2', comment: '地点', keys: ['雨夜城'], secondaryKeys: [], content: '无关条目' }),
  ],
  recursive: false,
  scanDepth: 2,
  budgetTokens: 1000,
  ...over,
})

// ---------- countOccurrences ----------

test('countOccurrences：非重叠计数，大小写敏感', () => {
  assert.equal(countOccurrences('aaa', 'aa'), 1)
  assert.equal(countOccurrences('aaaa', 'aa'), 2)
  assert.equal(countOccurrences('abcabcabc', 'abc'), 3)
  assert.equal(countOccurrences('Aa a', 'a'), 2)
  assert.equal(countOccurrences('雨夜雨夜', '雨夜'), 2)
  assert.equal(countOccurrences('nope', 'x'), 0)
})

test('countOccurrences：空 needle 返回 0，不进入死循环', () => {
  assert.equal(countOccurrences('abc', ''), 0)
  assert.equal(countOccurrences('', ''), 0)
  assert.equal(countOccurrences('', 'a'), 0)
})

// ---------- renameInCard ----------

test('renameInCard：全字段命中数与替换结果', () => {
  const { card, hits } = renameInCard(ariaCard(), 'Aria', '艾瑞亚')
  // name1 + description2 + personality1 + scenario1 + firstMes1 + greetings2
  // + mesExample1 + systemPrompt1 + creatorNotes1 + tags1 = 12
  assert.equal(hits, 12)
  assert.equal(card.name, '艾瑞亚')
  assert.equal(card.description, '艾瑞亚 是法师，艾瑞亚 很冷静')
  assert.equal(card.personality, '艾瑞亚 寡言')
  assert.equal(card.scenario, '艾瑞亚 的酒馆')
  assert.equal(card.firstMes, '艾瑞亚 推门进来')
  assert.deepEqual(card.alternateGreetings, ['艾瑞亚 微笑', '艾瑞亚 离开'])
  assert.equal(card.mesExample, '艾瑞亚: 你好\nUser: 嗨')
  assert.equal(card.systemPrompt, '扮演 艾瑞亚')
  assert.equal(card.creatorNotes, 'by 艾瑞亚')
  assert.deepEqual(card.tags, ['艾瑞亚', 'fantasy'])
  // 非文本字段原样保留
  assert.equal(card.id, 'card-1')
  assert.equal(card.avatar, 'data:image/png;base64,Aria')
  assert.equal(card.bookId, 'book-1')
})

test('renameInCard：返回新对象，入参不被修改', () => {
  const card = ariaCard()
  const snapshot = structuredClone(card)
  const result = renameInCard(card, 'Aria', 'B')
  assert.notEqual(result.card, card)
  assert.deepEqual(card, snapshot)
  assert.equal(card.name, 'Aria')
})

test('renameInCard：from 空 / 全空格 / from===to 原样返回 hits 0', () => {
  const card = ariaCard()
  assert.deepEqual(renameInCard(card, '', 'x'), { card, hits: 0 })
  assert.deepEqual(renameInCard(card, '   ', 'x'), { card, hits: 0 })
  assert.deepEqual(renameInCard(card, 'Aria', 'Aria'), { card, hits: 0 })
  assert.deepEqual(renameInCard(card, ' Aria ', 'Aria'), { card, hits: 0 })
  assert.equal(renameInCard(card, '查无此人', 'x').hits, 0)
})

test('renameInCard：from / to 先 trim 再替换', () => {
  const { card, hits } = renameInCard(ariaCard(), '  Aria  ', ' 艾瑞亚 ')
  assert.equal(hits, 12)
  assert.equal(card.name, '艾瑞亚')
  assert.equal(card.description, '艾瑞亚 是法师，艾瑞亚 很冷静')
})

test('renameInCard：大小写敏感，不误伤 aria', () => {
  const card = ariaCard({ description: 'aria 与 Aria' })
  const { hits, card: next } = renameInCard(card, 'Aria', 'B')
  assert.equal(next.description, 'aria 与 B')
  // 比默认夹具少一次命中（description 从 2 处降到 1 处）
  assert.equal(hits, 11)
})

test('renameInCard：scope.card=false 时不动卡', () => {
  const card = ariaCard()
  const result = renameInCard(card, 'Aria', 'B', { card: false, book: true })
  assert.equal(result.card, card)
  assert.equal(result.hits, 0)
  assert.equal(renameInCard(card, 'Aria', 'B', { card: true, book: false }).hits, 12)
})

// ---------- renameInBook ----------

test('renameInBook：keys 数组逐项替换，副键 / 备注 / 正文 / 书名同步', () => {
  const book = ariaBook()
  const { book: next, hits } = renameInBook(book, 'Aria', '艾瑞亚')
  // 书名1 + e1.keys1 + e1.secondaryKeys1 + e1.comment1 + e1.content1 = 5
  assert.equal(hits, 5)
  assert.equal(next.name, '艾瑞亚 世界书')
  assert.deepEqual(next.entries[0].keys, ['艾瑞亚', '法师'])
  assert.deepEqual(next.entries[0].secondaryKeys, ['艾瑞亚 的伞'])
  assert.equal(next.entries[0].comment, '艾瑞亚 设定')
  assert.equal(next.entries[0].content, '艾瑞亚 住在雨夜城')
  // 未命中的条目保持原引用
  assert.equal(next.entries[1], book.entries[1])
  assert.equal(next.entries[1].content, '无关条目')
})

test('renameInBook：返回新书对象，入参不变', () => {
  const book = ariaBook()
  const snapshot = structuredClone(book)
  const result = renameInBook(book, 'Aria', 'B')
  assert.notEqual(result.book, book)
  assert.notEqual(result.book.entries[0], book.entries[0])
  assert.deepEqual(book, snapshot)
})

test('renameInBook：空 from / 相同两端返回原书引用', () => {
  const book = ariaBook()
  assert.deepEqual(renameInBook(book, ' ', 'x'), { book, hits: 0 })
  assert.deepEqual(renameInBook(book, 'Aria', 'Aria'), { book, hits: 0 })
})

// ---------- renameEverywhere ----------

test('renameEverywhere：卡与书命中数相加，返回可回写的两个对象', () => {
  const card = ariaCard()
  const book = ariaBook()
  const result = renameEverywhere(card, book, 'Aria', '艾瑞亚')
  assert.equal(result.hits, 12 + 5)
  assert.equal(result.card.name, '艾瑞亚')
  assert.equal(result.book.name, '艾瑞亚 世界书')
  assert.notEqual(result.card, card)
  assert.notEqual(result.book, book)
  // 入参零改动
  assert.equal(card.name, 'Aria')
  assert.equal(book.entries[0].content, 'Aria 住在雨夜城')
})

test('renameEverywhere：book 为 null / undefined 时透传 null，只改卡', () => {
  const card = ariaCard()
  const r1 = renameEverywhere(card, null, 'Aria', 'B')
  assert.equal(r1.book, null)
  assert.equal(r1.hits, 12)
  const r2 = renameEverywhere(card, undefined, 'Aria', 'B')
  assert.equal(r2.book, null)
  assert.equal(r2.card.name, 'B')
})

test('renameEverywhere：scope 可按侧关闭', () => {
  const card = ariaCard()
  const book = ariaBook()
  const onlyBook = renameEverywhere(card, book, 'Aria', 'B', { card: false, book: true })
  assert.equal(onlyBook.card, card)
  assert.equal(onlyBook.hits, 5)
  assert.equal(onlyBook.book.entries[0].content, 'B 住在雨夜城')

  const onlyCard = renameEverywhere(card, book, 'Aria', 'B', { card: true, book: false })
  assert.equal(onlyCard.book, book)
  assert.equal(onlyCard.hits, 12)
  assert.equal(onlyCard.card.name, 'B')
})

// ---------- findReplace ----------

test('findReplace：大小写开关', () => {
  assert.deepEqual(findReplace('AaA', 'a', 'b'), { text: 'AbA', hits: 1 })
  assert.deepEqual(findReplace('AaA', 'a', 'b', { caseSensitive: false }), { text: 'bbb', hits: 3 })
})

test('findReplace：all=false 只替换首个命中', () => {
  assert.deepEqual(findReplace('aaa', 'a', 'b', { all: false }), { text: 'baa', hits: 1 })
  assert.deepEqual(findReplace('xx', 'a', 'b', { all: false }), { text: 'xx', hits: 0 })
  assert.deepEqual(findReplace('AaA', 'a', 'b', { all: false, caseSensitive: false }), {
    text: 'baA',
    hits: 1,
  })
})

test('findReplace：非重叠与空串、未命中', () => {
  assert.deepEqual(findReplace('aaaa', 'aa', 'b'), { text: 'bb', hits: 2 })
  assert.deepEqual(findReplace('abc', '', 'x'), { text: 'abc', hits: 0 })
  assert.deepEqual(findReplace('', 'a', 'x'), { text: '', hits: 0 })
})

test('findReplace：正则合法时保留 $1 反向引用', () => {
  const r = findReplace('2026-12-07', '(\\d{4})-(\\d{2})-(\\d{2})', '$3/$2/$1', { regex: true })
  assert.deepEqual(r, { text: '07/12/2026', hits: 1 })

  const multi = findReplace('foo bar foo', 'foo', 'baz', { regex: true })
  assert.deepEqual(multi, { text: 'baz bar baz', hits: 2 })

  const first = findReplace('foo bar foo', 'foo', 'baz', { regex: true, all: false })
  assert.deepEqual(first, { text: 'baz bar foo', hits: 1 })

  const ci = findReplace('Foo foo', 'foo', 'x', { regex: true, caseSensitive: false })
  assert.deepEqual(ci, { text: 'x x', hits: 2 })
})

test('findReplace：非法正则回退字面量匹配，不抛异常', () => {
  assert.deepEqual(findReplace('a(b', '(', 'x', { regex: true }), { text: 'axb', hits: 1 })
  assert.deepEqual(findReplace('a(b(c', '(b', 'x', { regex: true }), { text: 'ax(c', hits: 1 })
  assert.deepEqual(findReplace('a[bc', '[', 'x', { regex: true, all: false }), {
    text: 'axbc',
    hits: 1,
  })
  assert.deepEqual(findReplace('abc', 'a{2,1}', 'x', { regex: true }), { text: 'abc', hits: 0 })
})

test('findReplace：正则模式与字面量模式在普通词上结果一致', () => {
  const text = 'Aria 与 aria，Aria！'
  const a = findReplace(text, 'Aria', 'B', { regex: true })
  const b = findReplace(text, 'Aria', 'B')
  assert.equal(a.text, b.text)
  assert.equal(a.hits, b.hits)
  assert.equal(a.hits, 2)
  assert.equal(a.text, 'B 与 aria，B！')
})
