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
  ST_CHAT_VERSION,
  ST_MESSAGE_TYPE,
  parseStChat,
  serializeStChat,
  serializeStChatObject,
  createStHeader,
  stMessagesToTurns,
  turnsToStMessages,
} = await import('../src/services/tavern/stchat.ts')

const HEADER = JSON.stringify({
  header: {
    user_name: '沈砚',
    character_name: '白露',
    create_date: '2024-03-01T10:00:00.000Z',
    last_mes_id: 1,
    chat_metadata: { integrity: '32-abcd' },
    note: '|||',
  },
  version: 4,
})

const MES_1 = JSON.stringify({
  name: '白露',
  is_user: false,
  send_date: '2024-03-01T10:00:05.000Z',
  mes: '雨停了，你来得正好。',
  gen_id: 0,
  extra: { token_count: 12 },
})

const MES_2 = JSON.stringify({
  name: '沈砚',
  is_user: true,
  send_date: '2024-03-01T10:01:00.000Z',
  mes: '我带了你爱的桂花糕。',
  gen_id: 0,
})

const SAMPLE = [HEADER, MES_1, MES_2].join('\n')

test('parseStChat：header 与消息逐行解析', () => {
  const chat = parseStChat(SAMPLE)
  assert.ok(chat)
  assert.equal(chat.header.user_name, '沈砚')
  assert.equal(chat.header.character_name, '白露')
  assert.equal(chat.header.create_date, '2024-03-01T10:00:00.000Z')
  assert.equal(chat.header.last_mes_id, 1)
  assert.deepEqual(chat.header.chat_metadata, { integrity: '32-abcd' })
  assert.equal(chat.header.note, '|||')
  assert.equal(chat.messages.length, 2)
  assert.deepEqual(chat.messages[0], {
    name: '白露',
    is_user: false,
    send_date: '2024-03-01T10:00:05.000Z',
    mes: '雨停了，你来得正好。',
    gen_id: 0,
    extra: { token_count: 12 },
  })
  assert.deepEqual(chat.messages[1], {
    name: '沈砚',
    is_user: true,
    send_date: '2024-03-01T10:01:00.000Z',
    mes: '我带了你爱的桂花糕。',
    gen_id: 0,
  })
})

test('parseStChat：空行、坏 JSON、非对象行、噪声对象行一律跳过', () => {
  const messy = [
    '',
    '   ',
    HEADER,
    'this is not json',
    '{"broken": ',
    '[1,2,3]',
    '"just a string"',
    '42',
    '{"unrelated":true}',
    MES_1,
    '',
    MES_2,
  ].join('\n')
  const chat = parseStChat(messy)
  assert.ok(chat)
  assert.equal(chat.messages.length, 2)
  assert.equal(chat.messages[0].mes, '雨停了，你来得正好。')
  assert.equal(chat.messages[1].is_user, true)
})

test('parseStChat：char_name 变体字段与缺失 header 的参数兜底', () => {
  const variant = [
    JSON.stringify({
      header: { user_name: 'Leo', char_name: '绫华', chat_metadata: { tag: 'x' } },
      version: 4,
    }),
    MES_1,
  ].join('\n')
  const parsed = parseStChat(variant)
  assert.equal(parsed.header.character_name, '绫华')
  assert.equal(parsed.header.user_name, 'Leo')
  assert.equal(parsed.header.create_date, '')
  assert.equal(parsed.header.last_mes_id, 0)

  const metadataVariant = [
    JSON.stringify({
      header: { user_name: 'Leo', chat_metadata: { char_name: '夜兰' } },
      version: 4,
    }),
  ].join('\n')
  assert.equal(parseStChat(metadataVariant).header.character_name, '夜兰')

  const headerless = [MES_1, MES_2].join('\n')
  const fallback = parseStChat(headerless, { userName: '路人', characterName: '阿蕉' })
  assert.equal(fallback.header.character_name, '阿蕉')
  assert.equal(fallback.header.user_name, '路人')
  assert.equal(fallback.header.last_mes_id, 1)
  assert.equal(fallback.messages.length, 2)
  assert.equal(fallback.messages[0].name, '白露')
})

test('parseStChat：无 header 时消息名回落到 fallback / header 名', () => {
  const anonymous = JSON.stringify({
    is_user: false,
    send_date: '2024-03-02T00:00:00.000Z',
    mes: '无名的开场。',
    gen_id: 3,
  })
  const chat = parseStChat(anonymous, { userName: 'U', characterName: 'C' })
  assert.equal(chat.header.character_name, 'C')
  assert.equal(chat.messages[0].name, 'C')
  assert.equal(chat.messages[0].gen_id, 3)
})

test('parseStChat：坏输入返回 null；is_user 宽松取值', () => {
  assert.equal(parseStChat(''), null)
  assert.equal(parseStChat('   \n\n'), null)
  assert.equal(parseStChat('not json at all\nnor this'), null)
  assert.equal(parseStChat('[[1,2],[3]]'), null)
  const loose = [
    HEADER,
    JSON.stringify({ is_user: 'true', mes: 'a', send_date: '', gen_id: 0 }),
    JSON.stringify({ is_user: 1, mes: 'b', send_date: '', gen_id: 1 }),
    JSON.stringify({ is_user: false, mes: 'c', send_date: '', gen_id: 2, type: 1 }),
  ].join('\n')
  const chat = parseStChat(loose)
  assert.deepEqual(
    chat.messages.map((m) => m.is_user),
    [true, true, false],
  )
  assert.equal(chat.messages.length, 3)
  assert.equal(chat.messages[2].type, ST_MESSAGE_TYPE.SYSTEM)
})

test('serializeStChat：两次序列化完全一致，round-trip 幂等', () => {
  const chat = parseStChat(SAMPLE)
  const once = serializeStChat(chat.header, chat.messages)
  const twice = serializeStChat(chat.header, chat.messages)
  assert.equal(once, twice)
  assert.equal(once.endsWith('\n'), true)
  assert.equal(once.split('\n').filter((line) => line !== '').length, 3)
  const reparsed = parseStChat(once)
  assert.deepEqual(reparsed, chat)
  assert.equal(serializeStChat(reparsed.header, reparsed.messages), once)
  assert.equal(JSON.parse(once.split('\n')[0]).version, ST_CHAT_VERSION)
})

test('serializeStChat：send_date 原样保留（含非 ISO 的历史格式）', () => {
  const legacy = [
    HEADER,
    JSON.stringify({
      name: '白露',
      is_user: false,
      send_date: '3/1/2024, 6:00:05 PM',
      mes: '老格式时间戳。',
      gen_id: 0,
    }),
  ].join('\n')
  const chat = parseStChat(legacy)
  assert.equal(chat.messages[0].send_date, '3/1/2024, 6:00:05 PM')
  const out = serializeStChat(chat.header, chat.messages)
  assert.equal(parseStChat(out).messages[0].send_date, '3/1/2024, 6:00:05 PM')
  assert.equal(out.includes('3/1/2024, 6:00:05 PM'), true)
})

test('serializeStChat：header 缺字段与空消息列表', () => {
  const out = serializeStChat({ user_name: 'U', character_name: 'C', create_date: '', last_mes_id: -1 }, [])
  const lines = out.trim().split('\n')
  assert.equal(lines.length, 1)
  const wire = JSON.parse(lines[0])
  assert.equal(wire.version, 4)
  assert.equal(wire.header.last_mes_id, -1)
  assert.equal('chat_metadata' in wire.header, false)
  assert.equal('note' in wire.header, false)
  const empty = parseStChat(out)
  assert.deepEqual(empty.messages, [])
})

test('serializeStChat：extra 只在有 token_count 时写出，type 按需保留', () => {
  const header = createStHeader({ userName: 'U', characterName: 'C', createDate: 'now' })
  const out = serializeStChat(header, [
    { name: 'C', is_user: false, send_date: 's', mes: 'm', gen_id: 0, extra: {} },
    { name: 'C', is_user: false, send_date: 's2', mes: 'm2', gen_id: 0, extra: { token_count: 7 } },
    { name: 'C', is_user: false, send_date: 's3', mes: 'm3', gen_id: 0, type: 4 },
  ])
  const lines = out.trim().split('\n').slice(1).map((line) => JSON.parse(line))
  assert.deepEqual(lines[0].extra, {})
  assert.equal(lines[0].type, undefined)
  assert.deepEqual(lines[1].extra, { token_count: 7 })
  assert.equal(lines[2].type, 4)
  assert.equal(lines[2].is_user, false)
  assert.equal(header.last_mes_id, -1)
  assert.equal(header.note, '|||')
  assert.equal(serializeStChatObject({ header, messages: [] }).startsWith('{"header":'), true)
})

test('stMessagesToTurns：连续同角色合并、空 mes 跳过、系统注记跳过', () => {
  const chat = parseStChat(SAMPLE)
  const messages = [
    ...chat.messages,
    { name: '白露', is_user: false, send_date: 'd', mes: '   ', gen_id: 1 },
    { name: '白露', is_user: false, send_date: 'd', mes: '第二段。', gen_id: 1 },
    { name: 'System', is_user: false, send_date: 'd', mes: '这是一条系统注记', gen_id: 1, type: ST_MESSAGE_TYPE.SYSTEM },
    { name: '白露', is_user: false, send_date: 'd', mes: '第三段。', gen_id: 1 },
    { name: '沈砚', is_user: true, send_date: 'd', mes: '连发一', gen_id: 2 },
    { name: '沈砚', is_user: true, send_date: 'd', mes: '连发二', gen_id: 2 },
  ]
  const turns = stMessagesToTurns(messages, '白露', '沈砚')
  assert.deepEqual(turns, [
    { role: 'assistant', content: '雨停了，你来得正好。', name: '白露' },
    { role: 'user', content: '我带了你爱的桂花糕。', name: '沈砚' },
    { role: 'assistant', content: '第二段。\n第三段。', name: '白露' },
    { role: 'user', content: '连发一\n连发二', name: '沈砚' },
  ])
  assert.deepEqual(stMessagesToTurns([], 'C', 'U'), [])
})

test('stMessagesToTurns：name 缺失时用 cardName / userName 兜底', () => {
  const turns = stMessagesToTurns(
    [
      { name: '', is_user: false, send_date: 'd', mes: '开场', gen_id: 0 },
      { name: '旁白君', is_user: true, send_date: 'd', mes: '提问', gen_id: 1 },
      { name: '  ', is_user: true, send_date: 'd', mes: '补充', gen_id: 1 },
      { name: '白露', is_user: false, send_date: 'd', mes: '叙述', gen_id: 2, type: ST_MESSAGE_TYPE.NARRATION },
    ],
    '白露',
    '沈砚',
  )
  assert.deepEqual(turns.map((t) => [t.role, t.name]), [
    ['assistant', '白露'],
    ['user', '旁白君'],
    ['assistant', '白露'],
  ])
  assert.equal(turns[1].content, '提问\n补充')
})

test('turnsToStMessages：is_user / name / send_date / gen_id 分组', () => {
  const messages = turnsToStMessages(
    [
      { role: 'assistant', content: '开场白' },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '回复一' },
      { role: 'assistant', content: '回复二' },
      { role: 'user', content: '再问' },
      { role: 'assistant', content: '再答' },
      { role: 'assistant', content: '   ' },
    ],
    { characterName: '白露', userName: '沈砚', sendDateBase: '2024-03-01T10:00:00.000Z' },
  )
  assert.equal(messages.length, 6)
  assert.deepEqual(
    messages.map((m) => [m.name, m.is_user, m.gen_id]),
    [
      ['白露', false, 0],
      ['沈砚', true, 1],
      ['白露', false, 1],
      ['白露', false, 1],
      ['沈砚', true, 2],
      ['白露', false, 2],
    ],
  )
  assert.equal(messages[0].send_date, '2024-03-01T10:00:00.000Z')
  assert.equal(messages[2].send_date, '2024-03-01T10:00:02.000Z')
})

test('turnsToStMessages：genIdPrefix 数字与字符串、system 轮转 type 1', () => {
  const turns = [
    { role: 'user', content: 'a', name: 'U' },
    { role: 'assistant', content: 'b', name: 'C' },
  ]
  const numeric = turnsToStMessages(turns, { genIdPrefix: 100 })
  assert.deepEqual(
    numeric.map((m) => m.gen_id),
    [100, 100],
  )
  const seededA = turnsToStMessages(turns, { genIdPrefix: 'chat-7', sendDateBase: 1700000000000 })
  const seededB = turnsToStMessages(turns, { genIdPrefix: 'chat-7', sendDateBase: 1700000000000 })
  assert.deepEqual(seededA, seededB)
  assert.equal(seededA[0].gen_id >= 0, true)
  assert.equal(seededA[0].gen_id < 100000, true)
  // user 轮与其 AI 回复共享 gen_id（ST 的生成分组语义）
  assert.equal(seededA[1].gen_id, seededA[0].gen_id)
  const nextRound = turnsToStMessages([...turns, { role: 'user', content: 'c' }], {
    genIdPrefix: 'chat-7',
    sendDateBase: 1700000000000,
  })
  assert.equal(nextRound[2].gen_id, seededA[0].gen_id + 1)
  const system = turnsToStMessages([{ role: 'system', content: '注记' }], { characterName: 'C' })
  assert.equal(system[0].type, ST_MESSAGE_TYPE.SYSTEM)
  assert.equal(system[0].is_user, false)
  assert.equal(system[0].name, 'C')
  assert.deepEqual(turnsToStMessages([]), [])
})

test('turns → ST 消息 → turns 往返一致', () => {
  const turns = [
    { role: 'assistant', content: '开场白', name: '白露' },
    { role: 'user', content: '你好', name: '沈砚' },
    { role: 'assistant', content: '你来了。\n外面下雨。', name: '白露' },
  ]
  const messages = turnsToStMessages(turns, { characterName: '白露', userName: '沈砚' })
  assert.deepEqual(stMessagesToTurns(messages, '白露', '沈砚'), turns)
  const chat = serializeStChat(createStHeader({ userName: '沈砚', characterName: '白露' }), messages)
  const back = stMessagesToTurns(parseStChat(chat).messages, '白露', '沈砚')
  assert.deepEqual(back, turns)
})
