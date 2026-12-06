import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
})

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
  base64ToBytes,
  buildCardPng,
  buildPngChunk,
  bytesToBase64,
  cardToCharaSpec,
  characterBookToLoreBook,
  crc32,
  entryProbability,
  isPng,
  loreEntriesToSpec,
  normalizeCard,
  parseCardBytes,
  pngToAvatarDataUrl,
  readPngChunks,
  svgAvatar,
} = await import('../src/services/tavern/chara.ts')
const { TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')

// ---------- 测试用的最小 PNG 构造（手写 IHDR/IDAT/IEND + 自己的 CRC32 追加 tEXt） ----------

const encoder = new TextEncoder()
const enc = (text) => encoder.encode(text)
const MAGIC = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const NUL = '\u0000'

const cat = (...parts) => {
  let size = 0
  for (const part of parts) {
    size += part.length
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const u32 = (value) =>
  Uint8Array.from([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255])
const ascii = (text) => Uint8Array.from(Array.from(text, (ch) => ch.charCodeAt(0) & 255))
const latin = (bytes) => String.fromCharCode.apply(null, Array.from(bytes))

/** chunk 布局：4 字节大端长度 + 4 字节类型 + 数据 + 4 字节 CRC（CRC 覆盖类型 + 数据） */
const chunkOf = (type, data = new Uint8Array(0)) =>
  cat(u32(data.length), ascii(type), data, u32(crc32(cat(ascii(type), data))))

const textChunk = (keyword, text) =>
  chunkOf('tEXt', cat(ascii(keyword), Uint8Array.from([0]), ascii(text)))

const ihdr = chunkOf('IHDR', cat(u32(8), u32(8), Uint8Array.from([8, 6, 0, 0, 0])))
const idat = chunkOf('IDAT', Uint8Array.from([0x78, 0x01, 0x01, 0x00, 0xfe, 0xff, 0, 0, 0, 0, 0]))
const iend = chunkOf('IEND')

const minimalPng = (...extra) => cat(MAGIC, ihdr, ...extra, idat, iend)

const b64 = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64')

const cardChunks = (bytes) =>
  readPngChunks(bytes).filter((item) => {
    if (item.type !== 'tEXt' || !item.crcOk) {
      return false
    }
    const sep = item.data.indexOf(0)
    if (sep <= 0) {
      return false
    }
    const keyword = latin(item.data.subarray(0, sep))
    return keyword === 'chara' || keyword === 'ccv3'
  })

const v2Card = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: '阿莉雅',
    description: '雨夜的信使',
    personality: '谨慎',
    scenario: '旧城',
    first_mes: '你来啦。',
    mes_example: '{{user}}: 早\n{{char}}: 早。',
    creator_notes: '测试卡',
    system_prompt: '你是阿莉雅',
    alternate_greetings: ['另一条开场', '再一条'],
    tags: ['雨', '信使'],
  },
}

const coreOf = (card) => ({
  spec: card.spec,
  name: card.name,
  description: card.description,
  personality: card.personality,
  scenario: card.scenario,
  firstMes: card.firstMes,
  mesExample: card.mesExample,
  systemPrompt: card.systemPrompt,
  creatorNotes: card.creatorNotes,
  alternateGreetings: card.alternateGreetings,
  tags: card.tags,
  avatar: card.avatar,
})

const svgOf = (name) =>
  decodeURIComponent(svgAvatar(name).replace('data:image/svg+xml;charset=utf-8,', ''))

// ---------- 1-3. 底层工具 ----------

test('isPng：认魔数；截断、JSON、错头都是 false', () => {
  assert.equal(isPng(minimalPng()), true)
  assert.equal(isPng(enc('{"name":"甲"}')), false)
  assert.equal(isPng(MAGIC.subarray(0, 6)), false)
  assert.equal(isPng(cat(ascii('\x89PNGabc'), new Uint8Array(20))), false)
  assert.equal(isPng(new Uint8Array(0)), false)
})

test('crc32：表格法与已知向量一致', () => {
  assert.equal(crc32(new Uint8Array(0)), 0)
  assert.equal(crc32(enc('123456789')), 0xcbf43926)
  assert.equal(crc32(enc('a')), 0xe8b7be43)
  assert.equal(crc32(enc('The quick brown fox jumps over the lazy dog')), 0x414fa339)
})

test('buildPngChunk / readPngChunks：块布局、偏移与 CRC 校验位', () => {
  const bytes = minimalPng(textChunk('chara', 'aGk='))
  const chunks = readPngChunks(bytes)
  assert.deepEqual(
    chunks.map((item) => item.type),
    ['IHDR', 'tEXt', 'IDAT', 'IEND']
  )
  assert.equal(
    chunks.every((item) => item.crcOk),
    true
  )
  const text = chunks[1]
  assert.equal(text.data.length, 'chara'.length + 1 + 'aGk='.length)
  assert.equal(text.end - text.start, 12 + text.data.length)
  assert.equal(readPngChunks(enc('nope')).length, 0)
  const broken = Uint8Array.from(bytes)
  broken[text.end - 1] ^= 0xff
  const reread = readPngChunks(broken)
  assert.equal(reread.length, 4)
  assert.equal(reread[1].crcOk, false)
  assert.equal(reread[0].crcOk, true)
  assert.deepEqual(Array.from(buildPngChunk('IEND', new Uint8Array(0))), Array.from(iend))
})

test('base64：编解码与 Buffer 对齐，坏输入返回 null', () => {
  const bytes = enc('角色卡\u0001ÿ')
  assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'))
  assert.deepEqual(Array.from(base64ToBytes(bytesToBase64(bytes))), Array.from(bytes))
  assert.deepEqual(Array.from(base64ToBytes(' BA== ')), [4])
  assert.deepEqual(Array.from(base64ToBytes('YQ==')), Array.from(enc('a')))
  assert.equal(base64ToBytes('####'), null)
  assert.equal(base64ToBytes('a'), null)
  assert.equal(base64ToBytes(''), null)
})

// ---------- 4-6. 解析 + 归一化 ----------

test('parseCardBytes：PNG v2 chara 块（base64 JSON）解析并保留整份 PNG', () => {
  const png = minimalPng(textChunk('chara', b64(v2Card)))
  const parsed = parseCardBytes(png)
  assert.equal(parsed.card.spec, 'chara_card_v2')
  assert.equal(parsed.card.data.name, '阿莉雅')
  assert.equal(parsed.png.length, png.length)
  assert.deepEqual(Array.from(parsed.png), Array.from(png))
})

test('normalizeCard：v2 包裹 → TavernCard，snake→camel，avatar 留空', () => {
  const parsed = parseCardBytes(minimalPng(textChunk('chara', b64(v2Card))))
  const card = normalizeCard(parsed.card)
  assert.equal(card.spec, 'v2')
  assert.equal(card.name, '阿莉雅')
  assert.equal(card.firstMes, '你来啦。')
  assert.equal(card.mesExample, '{{user}}: 早\n{{char}}: 早。')
  assert.equal(card.creatorNotes, '测试卡')
  assert.equal(card.systemPrompt, '你是阿莉雅')
  assert.deepEqual(card.alternateGreetings, ['另一条开场', '再一条'])
  assert.deepEqual(card.tags, ['雨', '信使'])
  assert.equal(card.avatar, '')
  assert.equal(card.bookId, undefined)
  assert.equal(typeof card.id, 'string')
  assert.ok(card.id.startsWith('card-'))
  assert.equal(typeof card.createdAt, 'number')
  assert.equal(card.createdAt, card.updatedAt)
})

test('normalizeCard：v1 顶层字段、数字兜底、逗号串 tags、example_message 当开场白', () => {
  const card = normalizeCard({
    name: '鲍里斯',
    description: '守夜人',
    personality: 123,
    example_message: '嗯。',
    mes_example: '旧版示例',
    creator_notes: 'v1 卡',
    alternate_greetings: '单条也算',
    tags: 'a, b;;c\n d ',
  })
  assert.equal(card.spec, 'v1')
  assert.equal(card.firstMes, '嗯。')
  assert.equal(card.mesExample, '旧版示例')
  assert.equal(card.personality, '123')
  assert.equal(card.creatorNotes, 'v1 卡')
  assert.equal(card.systemPrompt, '')
  assert.deepEqual(card.tags, ['a', 'b', 'c', 'd'])
  assert.deepEqual(card.alternateGreetings, ['单条也算'])
})

test('normalizeCard：v3 / 裸 json 记来源，坏输入返回 null', () => {
  assert.equal(
    normalizeCard({ spec: 'chara_card_v3', spec_version: '3.0', data: { name: '丙' } }).spec,
    'v3'
  )
  assert.equal(normalizeCard({ name: '裸卡', description: '无包裹' }).spec, 'json')
  assert.equal(normalizeCard({ data: { first_mes: '只有旧键' } }).spec, 'v1')
  assert.equal(normalizeCard(null), null)
  assert.equal(normalizeCard('阿莉雅'), null)
  assert.equal(normalizeCard([]), null)
  assert.equal(normalizeCard({}), null)
  assert.equal(normalizeCard({ spec: 'chara_card_v2', data: {} }), null)
  assert.equal(normalizeCard({ tags: [] }), null)
})

// ---------- 7-9. 导出往返 ----------

test('PNG 往返：parse → normalize → buildCardPng → parse 内容一致', () => {
  const png = minimalPng(textChunk('chara', b64(v2Card)))
  const first = normalizeCard(parseCardBytes(png).card)
  const rebuilt = buildCardPng(png, first)
  assert.equal(isPng(rebuilt), true)
  assert.deepEqual(
    readPngChunks(rebuilt).map((item) => item.type),
    ['IHDR', 'IDAT', 'tEXt', 'IEND']
  )
  assert.equal(
    readPngChunks(rebuilt).every((item) => item.crcOk),
    true
  )
  assert.equal(cardChunks(rebuilt).length, 1)
  const again = normalizeCard(parseCardBytes(rebuilt).card)
  assert.deepEqual(coreOf(again), coreOf(first))
  assert.equal(first.spec, 'v2')
  assert.equal(again.spec, 'v2')
})

test('buildCardPng：旧的 chara / ccv3 块被删掉，新块插在 IEND 之前', () => {
  const png = minimalPng(
    textChunk('chara', b64({ name: '老卡' })),
    textChunk('ccv3', 'bm90IGpzb24='),
    textChunk('Software', 'Paint')
  )
  assert.equal(cardChunks(png).length, 2)
  const card = normalizeCard(parseCardBytes(png).card)
  assert.equal(card.name, '老卡')
  const rebuilt = buildCardPng(png, card)
  const chunks = readPngChunks(rebuilt)
  assert.equal(cardChunks(rebuilt).length, 1)
  assert.equal(chunks[chunks.length - 1].type, 'IEND')
  assert.equal(chunks[chunks.length - 2].type === 'tEXt', true)
  assert.ok(
    chunks.some(
      (item) => item.type === 'tEXt' && latin(item.data).startsWith(`Software${NUL}Paint`)
    )
  )
  assert.equal(normalizeCard(parseCardBytes(rebuilt).card).name, '老卡')
})

test('buildCardPng：spec v3 或带世界书走 ccv3，否则 chara', () => {
  const png = minimalPng()
  const v2 = normalizeCard(v2Card)
  const v3 = normalizeCard({
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: { name: '丙', first_mes: '嗨' },
  })
  const made = characterBookToLoreBook({ entries: [{ keys: ['雨'], content: '下雨了' }] }, '丙')
  const book = {
    id: made.bookId,
    name: '雨书',
    entries: made.entries,
    recursive: false,
    scanDepth: 2,
    budgetTokens: 1024,
  }
  const keywordOf = (bytes) => {
    const list = cardChunks(bytes)
    const data = list[list.length - 1].data
    return latin(data.subarray(0, data.indexOf(0)))
  }
  assert.equal(keywordOf(buildCardPng(png, v2)), 'chara')
  assert.equal(keywordOf(buildCardPng(png, v3)), 'ccv3')
  assert.equal(keywordOf(buildCardPng(png, v2, book)), 'ccv3')
  const withBook = parseCardBytes(buildCardPng(png, v2, book))
  assert.equal(withBook.card.spec, 'chara_card_v3')
  assert.equal(withBook.card.spec_version, '3.0')
  assert.equal(withBook.card.data.character_book.entries[0].keys[0], '雨')
})

test('ccv3 优先于 chara；坏 ccv3 退回 chara', () => {
  const both = minimalPng(
    textChunk('chara', b64({ name: '老卡' })),
    textChunk('ccv3', b64({ name: '新卡', description: 'v3 优先' }))
  )
  assert.equal(normalizeCard(parseCardBytes(both).card).name, '新卡')
  const broken = minimalPng(
    textChunk('chara', b64({ name: '老卡' })),
    textChunk('ccv3', '@@@坏 base64@@@')
  )
  assert.equal(normalizeCard(parseCardBytes(broken).card).name, '老卡')
})

// ---------- 10-12. JSON 导入与坏输入 ----------

test('parseCardBytes：非 PNG 按 UTF-8 JSON 导入，png 为 undefined', () => {
  const parsed = parseCardBytes(enc(JSON.stringify({ name: '甲', description: '纯 JSON 卡' })))
  assert.equal(parsed.png, undefined)
  const card = normalizeCard(parsed.card)
  assert.equal(card.spec, 'json')
  assert.equal(card.avatar, '')
  assert.ok(svgAvatar(card.name).startsWith('data:image/svg+xml'))
})

test('parseCardBytes：坏输入抛中文 Error', () => {
  assert.throws(() => parseCardBytes(new Uint8Array(0)), /文件为空/)
  assert.throws(() => parseCardBytes(enc('根本不是 JSON')), /角色卡 JSON 解析失败/)
  assert.throws(() => parseCardBytes(enc(JSON.stringify([1, 2, 3]))), /JSON 顶层不是对象/)
  assert.throws(() => parseCardBytes(enc(JSON.stringify({ foo: 1 }))), /没有可识别的角色卡字段/)
  assert.throws(() => parseCardBytes(cat(MAGIC, ascii('\x00\x00\x00\x04BREF'))), /结构损坏/)
  assert.throws(() => parseCardBytes(minimalPng()), /缺少 chara \/ ccv3 tEXt 块/)
  assert.throws(() => parseCardBytes(minimalPng(textChunk('chara', '###bad###'))), /角色卡数据损坏/)
  assert.throws(
    () => parseCardBytes(minimalPng(textChunk('chara', b64('只是一个字符串')))),
    /角色卡数据损坏/
  )
  assert.throws(() => buildCardPng(enc('{}'), normalizeCard(v2Card)), /导出失败/)
})

test('parseCardBytes：非 tEXt 块、无关关键字、坏 CRC 的块一律跳过', () => {
  const asRaw = chunkOf('ZZZZ', ascii(b64({ name: '不该被读' })))
  const wrongKeyword = textChunk('Comment', b64({ name: '也不该被读' }))
  const badCrc = Uint8Array.from(textChunk('chara', b64({ name: 'CRC 坏了' })))
  badCrc[badCrc.length - 1] ^= 0x01
  const png = minimalPng(asRaw, wrongKeyword, badCrc)
  assert.equal(
    readPngChunks(png).some((item) => item.type === 'ZZZZ'),
    true
  )
  assert.equal(cardChunks(png).length, 0)
  assert.throws(() => parseCardBytes(png), /缺少 chara \/ ccv3 tEXt 块/)
  const noSeparator = chunkOf('tEXt', ascii('chara-without-nul'))
  assert.throws(() => parseCardBytes(minimalPng(noSeparator)), /缺少 chara \/ ccv3 tEXt 块/)
})

// ---------- 13-15. 世界书 ----------

const specBook = {
  name: '雾城',
  description: '',
  scan_depth: 3,
  token_budget: 2048,
  recursive_scanning: 1,
  entries: [
    {
      keys: ['雾', 'mist'],
      secondary_keys: ['城'],
      comment: '地点',
      content: '雾从河面漫上来。',
      constant: 0,
      selective: 1,
      insertion_order: 15,
      enabled: true,
      position: 0,
      case_sensitive: 0,
      match_whole_words: 1,
      use_regex: 0,
    },
    { keys: [], content: '常量条目', constant: 1, position: 1, insertion_order: 5 },
    { keys: ['钟楼'], content: '按深度注入', position: 2, depth: 7, probability: 40 },
    { keys: ['广场'], content: '扁平列表', position: 3, enabled: false },
    { keys: ['空正文'], content: '   ' },
    '不是对象',
  ],
}

test('characterBookToLoreBook：字段映射、数字 0/1 布尔、空正文条目丢弃', () => {
  const result = characterBookToLoreBook(specBook, '阿莉雅')
  assert.match(result.bookId, /^book-[0-9a-f]{8}$/)
  assert.equal(result.entries.length, 4)
  assert.deepEqual(
    result.entries.map((entry) => entry.id),
    [0, 1, 2, 3].map((i) => `${result.bookId}-e${i}`)
  )
  const first = result.entries[0]
  assert.deepEqual(first.keys, ['雾', 'mist'])
  assert.deepEqual(first.secondaryKeys, ['城'])
  assert.equal(first.comment, '地点')
  assert.equal(first.content, '雾从河面漫上来。')
  assert.equal(first.constant, false)
  assert.equal(first.selective, true)
  assert.equal(first.order, 15)
  assert.equal(first.caseSensitive, false)
  assert.equal(first.wholeWord, true)
  assert.equal(first.useRegex, false)
  assert.equal(first.position, 'defs')
  assert.equal(first.enabled, true)
  assert.equal(entryProbability(first), 100)
  assert.equal(result.entries[1].constant, true)
  assert.equal(result.entries[1].keys.length, 0)
  assert.equal(result.entries[3].enabled, false)
  assert.equal(result.entries[3].position, 'defs')
})

test('characterBookToLoreBook：position 2 → depth（缺省 4），其余 defs；数字位置也认', () => {
  const result = characterBookToLoreBook(specBook, '阿莉雅')
  assert.equal(result.entries[2].position, 'depth')
  assert.equal(result.entries[2].depth, 7)
  assert.equal(entryProbability(result.entries[2]), 40)
  assert.equal(result.entries[0].depth, 4)
  const clamped = characterBookToLoreBook(
    {
      entries: [
        { keys: ['x'], content: 'y', position: '2', depth: 999 },
        { keys: ['z'], content: 'w', position: 2, depth: -3 },
        { keys: ['q'], content: 'r', position: '2', depth: 'abc' },
      ],
    },
    '甲'
  )
  assert.deepEqual(
    clamped.entries.map((entry) => entry.depth),
    [TAVERN_LIMITS.DEPTH_MAX, 0, 4]
  )
  assert.equal(
    clamped.entries.every((entry) => entry.position === 'depth'),
    true
  )
})

test('characterBookToLoreBook：非法输入 null；条目 / 键 / 正文按上限裁剪', () => {
  assert.equal(characterBookToLoreBook(null, 'x'), null)
  assert.equal(characterBookToLoreBook('x', 'x'), null)
  assert.equal(characterBookToLoreBook([], 'x'), null)
  assert.equal(characterBookToLoreBook({ entries: 'no' }, 'x'), null)
  assert.equal(characterBookToLoreBook({ entries: [1, 2, 3] }, 'x').entries.length, 0)
  const many = characterBookToLoreBook(
    {
      entries: Array.from({ length: 700 }, (_, i) => ({ keys: [`k${i}`], content: `c${i}` })),
    },
    '甲'
  )
  assert.equal(many.entries.length, TAVERN_LIMITS.ENTRIES_PER_BOOK)
  const fat = characterBookToLoreBook(
    {
      entries: [
        {
          keys: Array.from({ length: 40 }, (_, i) => 'x'.repeat(200) + i),
          content: 'y'.repeat(20000),
        },
      ],
    },
    '甲'
  ).entries[0]
  assert.equal(fat.keys.length, TAVERN_LIMITS.KEYS_PER_ENTRY)
  assert.equal(fat.keys[0].length, TAVERN_LIMITS.KEY)
  assert.equal(fat.content.length, TAVERN_LIMITS.ENTRY_CONTENT)
})

test('cardToCharaSpec / loreEntriesToSpec：LoreEntry 反向映射回 chara spec', () => {
  const card = normalizeCard({
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: { name: '阿莉雅', description: '雨夜的信使', first_mes: '你来啦。' },
  })
  const book = characterBookToLoreBook(specBook, '阿莉雅')
  const lore = {
    id: book.bookId,
    name: '雾城',
    entries: book.entries,
    recursive: true,
    scanDepth: 3,
    budgetTokens: 2048,
  }
  const spec = cardToCharaSpec(card, lore, 'v3')
  assert.equal(spec.spec, 'chara_card_v3')
  assert.equal(spec.spec_version, '3.0')
  assert.equal(spec.data.name, '阿莉雅')
  assert.equal(spec.data.first_mes, '你来啦。')
  assert.equal(spec.data.creator_notes, '')
  assert.equal(spec.data.post_history_instructions, '')
  assert.deepEqual(
    spec.data.character_book.entries.map((entry) => entry.position),
    [0, 0, 2, 0]
  )
  assert.deepEqual(spec.data.character_book.entries[0].keys, ['雾', 'mist'])
  assert.deepEqual(spec.data.character_book.entries[0].secondary_keys, ['城'])
  assert.equal(spec.data.character_book.entries[0].insertion_order, 15)
  assert.equal(spec.data.character_book.entries[0].match_whole_words, true)
  assert.equal(spec.data.character_book.entries[0].use_regex, false)
  assert.equal(spec.data.character_book.entries[0].case_sensitive, false)
  assert.equal(spec.data.character_book.entries[0].probability, 100)
  assert.equal(spec.data.character_book.entries[2].depth, 7)
  assert.equal(spec.data.character_book.entries[2].probability, 40)
  assert.equal(spec.data.character_book.name, '雾城')
  assert.equal(spec.data.character_book.scan_depth, 3)
  assert.equal(spec.data.character_book.token_budget, 2048)
  assert.equal(spec.data.character_book.recursive_scanning, true)
  assert.equal(loreEntriesToSpec(book.entries).length, 4)
  const v2 = cardToCharaSpec(card, null, 'v2')
  assert.equal(v2.spec, 'chara_card_v2')
  assert.equal(v2.spec_version, '2.0')
  assert.equal(v2.data.character_book, undefined)
})

test('世界书随 PNG 往返：ccv3 + character_book 条目一致', () => {
  const card = normalizeCard({
    spec: 'chara_card_v3',
    data: { name: '阿莉雅', description: '信使', character_book: specBook },
  })
  const book = characterBookToLoreBook(specBook, '阿莉雅')
  assert.equal(card.bookId, book.bookId)
  const lore = {
    id: book.bookId,
    name: '雾城',
    entries: book.entries,
    recursive: false,
    scanDepth: 2,
    budgetTokens: 1024,
  }
  const png = buildCardPng(minimalPng(), card, lore)
  const parsed = parseCardBytes(png)
  const again = normalizeCard(parsed.card)
  assert.equal(again.spec, 'v3')
  assert.equal(again.bookId, card.bookId)
  assert.deepEqual(coreOf(again), coreOf(card))
  assert.deepEqual(
    characterBookToLoreBook(parsed.card.data.character_book, again.name).entries,
    book.entries
  )
})

// ---------- 16. 裁剪上限 ----------

test('normalizeCard：全部字段裁剪到 TAVERN_LIMITS', () => {
  const card = normalizeCard({
    name: 'n'.repeat(500),
    description: 'd'.repeat(40000),
    personality: 'p'.repeat(40000),
    scenario: 's'.repeat(40000),
    first_mes: 'f'.repeat(40000),
    mes_example: 'm'.repeat(40000),
    system_prompt: 'x'.repeat(40000),
    creator_notes: 'c'.repeat(40000),
    alternate_greetings: Array.from({ length: 12 }, () => 'g'.repeat(40000)),
    tags: Array.from({ length: 25 }, (_, i) => `t${i}`.padEnd(90, 'x')),
  })
  assert.equal(TAVERN_LIMITS.NAME, 200)
  assert.equal(TAVERN_LIMITS.FIELD, 30000)
  assert.equal(card.name.length, TAVERN_LIMITS.NAME)
  assert.equal(card.description.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.personality.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.scenario.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.firstMes.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.mesExample.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.systemPrompt.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.creatorNotes.length, TAVERN_LIMITS.FIELD)
  assert.equal(card.alternateGreetings.length, TAVERN_LIMITS.GREETINGS)
  assert.equal(card.alternateGreetings[0].length, TAVERN_LIMITS.FIELD)
  assert.equal(card.tags.length, TAVERN_LIMITS.TAGS)
  assert.equal(card.tags[0].length, TAVERN_LIMITS.TAG)
  const exported = cardToCharaSpec(card)
  assert.equal(exported.data.name.length, TAVERN_LIMITS.NAME)
  assert.equal(exported.data.alternate_greetings.length, TAVERN_LIMITS.GREETINGS)
})

test('normalizeCard：greetingIndex 夹在附加开场白范围内', () => {
  const over = normalizeCard({ name: '甲', alternate_greetings: ['一', '二'], greeting_index: 9 })
  assert.equal(over.greetingIndex, 2)
  assert.equal(
    normalizeCard({ name: '甲', alternate_greetings: ['一'], greeting_index: 0 }).greetingIndex,
    undefined
  )
  assert.equal(
    normalizeCard({ name: '甲', alternate_greetings: ['一', '二'], greeting_index: 2 })
      .greetingIndex,
    2
  )
})

// ---------- 17-18. 头像 ----------

test('pngToAvatarDataUrl：PNG 原样 base64，解回字节一致', () => {
  const png = minimalPng(textChunk('chara', b64(v2Card)))
  const url = pngToAvatarDataUrl(png)
  assert.match(url, /^data:image\/png;base64,/)
  const back = base64ToBytes(url.slice('data:image/png;base64,'.length))
  assert.deepEqual(Array.from(back), Array.from(png))
})

test('svgAvatar：稳定、含名字首字、圆角底色、不超 1000 字符', () => {
  const one = svgAvatar('阿莉雅')
  assert.equal(one, svgAvatar('阿莉雅'))
  assert.notEqual(one, svgAvatar('鲍里斯'))
  assert.match(one, /^data:image\/svg\+xml;charset=utf-8,/)
  assert.ok(one.length <= 1000, `svgAvatar 长度 ${one.length} 超过 1000`)
  const svg = svgOf('阿莉雅')
  assert.ok(svg.includes('<svg '))
  assert.ok(/rx="\d+"/.test(svg))
  assert.ok(/stop-color="#[0-9a-f]{6}"/.test(svg))
  assert.ok(svg.includes('阿莉'))
  assert.ok(svgOf('<&">x').includes('&lt;&amp;'))
  assert.ok(svgOf('').includes('>?</text>'))
  assert.ok(svgOf('   ').includes('>?</text>'))
  assert.ok(svgOf('A').includes('A</text>'))
})
