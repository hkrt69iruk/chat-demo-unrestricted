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

const { getVisibleMessages, getRequestHistory } = await import('../src/services/chat/branches.ts')
const { normalizeStoredSession } = await import('../src/services/chat/normalizeStoredSession.ts')
const {
  SHARE_MAX_SUMMARY_CHARS,
  SHARE_PAYLOAD_VERSION,
  buildSharePayload,
  decodeSharePayload,
  encodeSharePayload,
  normalizeSharePayload,
  pickShareCompression,
  shareTurns,
} = await import('../src/services/share/payload.ts')

// ---------- 造数据：线性消息 + 可选 pruned 位 ----------

const user = (id, content, extra) => ({
  id,
  role: 'user',
  content,
  files: [],
  createdAt: Number(id.replace(/\D/g, '')) || 1,
  ...extra,
})

const assistant = (id, text, extra) => ({
  id,
  role: 'assistant',
  createdAt: Number(id.replace(/\D/g, '')) || 1,
  model: 'deepseek-chat',
  status: 'done',
  prefix: false,
  blocks: [{ type: 'text', text }],
  ...extra,
})

/** u1 a1 u2 a2 u3 a3 —— 三轮对话 */
const threeRounds = () => [
  user('u1', '第一条提问'),
  assistant('a1', '第一条回答'),
  user('u2', '第二条提问'),
  assistant('a2', '第二条回答'),
  user('u3', '第三条提问'),
  assistant('a3', '第三条回答'),
]

/* ---------------- 需求6：组装过滤 ---------------- */

test('getRequestHistory：pruned 消息不进请求，其余按原顺序保留', () => {
  const messages = threeRounds().map((message) =>
    message.id === 'u2' || message.id === 'a2' ? { ...message, pruned: true } : message
  )
  assert.deepEqual(
    getRequestHistory(messages).map((message) => message.id),
    ['u1', 'a1', 'u3', 'a3']
  )
})

test('getRequestHistory：界面仍看得到被裁剪的消息（展示与请求分叉）', () => {
  const session = {
    id: 's1',
    title: 'T',
    createdAt: 1,
    updatedAt: 1,
    messages: threeRounds().map((message) =>
      message.id === 'a1' ? { ...message, pruned: true } : message
    ),
  }
  const visible = getVisibleMessages(session)
  assert.equal(visible.length, 6, '展示不受裁剪影响')
  assert.equal(
    visible.some((message) => message.id === 'a1'),
    true
  )
  assert.equal(
    getRequestHistory(visible).some((message) => message.id === 'a1'),
    false,
    '请求数组里没有 a1'
  )
  assert.equal(
    getRequestHistory(visible).length,
    5,
    '当轮提问与其余历史照常下发'
  )
})

test('getRequestHistory：旧数据没有 pruned 字段等价未裁剪', () => {
  const messages = threeRounds()
  assert.deepEqual(
    getRequestHistory(messages).map((message) => message.id),
    messages.map((message) => message.id)
  )
  assert.notEqual(getRequestHistory(messages), messages, '返回新数组，调用方改不动会话')
})

test('getRequestHistory：全部裁剪得到空历史（只发当轮提问）', () => {
  const messages = threeRounds().map((message) => ({ ...message, pruned: true }))
  assert.deepEqual(getRequestHistory(messages), [])
})

/* ---------------- 需求6：持久化消毒与缺省兼容 ---------------- */

test('normalizeStoredSession：保留 pruned:true，脏值回落未裁剪', () => {
  const session = {
    id: 's1',
    title: 'T',
    createdAt: 1,
    updatedAt: 1,
    messages: [
      user('u1', 'ok', { pruned: true }),
      user('u2', 'dirty string', { pruned: 'yes' }),
      user('u3', 'dirty number', { pruned: 1 }),
      assistant('a1', 'kept', { pruned: true }),
      assistant('a2', 'dirty object', { pruned: { a: 1 } }),
    ],
  }
  const normalized = normalizeStoredSession(session)
  assert.ok(normalized)
  const byId = new Map(normalized.messages.map((message) => [message.id, message]))
  assert.equal(byId.get('u1').pruned, true)
  assert.equal(byId.get('a1').pruned, true)
  for (const id of ['u2', 'u3', 'a2']) {
    assert.equal('pruned' in byId.get(id), false, `${id} 的非法 pruned 位应被清掉`)
  }
  // 清洗后再次组装：脏值不会被当成裁剪
  assert.deepEqual(
    getRequestHistory(normalized.messages).map((message) => message.id),
    ['u2', 'u3', 'a2']
  )
})

test('normalizeStoredSession：整包旧会话（无 pruned 键）读回后形状不变', () => {
  const session = {
    id: 's2',
    title: '旧会话',
    createdAt: 1,
    updatedAt: 2,
    messages: threeRounds(),
  }
  const normalized = normalizeStoredSession(session)
  assert.ok(normalized)
  assert.equal(normalized.messages.length, 6)
  assert.equal(
    normalized.messages.every((message) => !('pruned' in message)),
    true
  )
  assert.equal(getRequestHistory(normalized.messages).length, 6)
})

/* ---------------- 需求6：prune 与 compression 互不破坏 ---------------- */

test('pruned 与 compressed 共存：摘要覆盖点与裁剪位各自独立生效', () => {
  const compression = {
    summary: '前两轮：讨论了登录逻辑与重试策略',
    upToMessageId: 'a2',
    rounds: 2,
    savedTokens: 800,
    at: 10,
  }
  const session = {
    id: 's3',
    title: '长对话',
    createdAt: 1,
    updatedAt: 20,
    messages: threeRounds().map((message) =>
      // 摘要之后的消息里再手动裁剪一条：两组标记落在不同维度
      message.id === 'u3' ? { ...message, pruned: true } : message
    ),
    compression,
  }
  const normalized = normalizeStoredSession(session)
  assert.ok(normalized)
  // 压缩摘要原样保留，不被裁剪逻辑影响
  assert.deepEqual(normalized.compression, compression)
  // 摘要覆盖点 upToMessageId 指向的消息仍存在（只是不进请求）
  const history = getRequestHistory(getVisibleMessages(normalized))
  assert.equal(
    history.some((message) => message.id === compression.upToMessageId),
    true,
    'upToMessageId 指向的 a2 仍在历史里（未被裁剪）'
  )
  assert.equal(
    history.some((message) => message.id === 'u3'),
    false,
    'u3 被裁剪后不进请求'
  )
  assert.deepEqual(
    history.map((message) => message.id),
    ['u1', 'a1', 'u2', 'a2', 'a3']
  )
  // 取消裁剪即回到请求，压缩摘要不受影响
  const restored = normalized.messages.map((message) => ({ ...message, pruned: undefined }))
  assert.equal(getRequestHistory(restored).length, 6)
  assert.equal(normalized.compression.upToMessageId, 'a2')
})

/* ---------------- 需求5：cs 字段与开关 ---------------- */

const compressionSource = (summary = '摘要正文', upToMessageId = 'a2', rounds = 3) => ({
  summary,
  upToMessageId,
  rounds,
})

test('pickShareCompression：开关关闭时绝不产出 cs（默认不分享摘要）', () => {
  assert.equal(pickShareCompression(compressionSource(), false), undefined)
  assert.equal(pickShareCompression(undefined, true), undefined)
  assert.equal(pickShareCompression(null, true), undefined)
})

test('pickShareCompression：开关开启且有摘要时给出 { s, u, r }', () => {
  assert.deepEqual(pickShareCompression(compressionSource('第一轮要点', 'a9', 4), true), {
    s: '第一轮要点',
    u: 'a9',
    r: 4,
  })
})

test('pickShareCompression：正文截断到 20000 字符，空摘要不附带', () => {
  const long = pickShareCompression(compressionSource('摘'.repeat(30_000)), true)
  assert.ok(long)
  assert.equal(long.s.length, SHARE_MAX_SUMMARY_CHARS)
  assert.equal(SHARE_MAX_SUMMARY_CHARS, 20_000)
  assert.equal(pickShareCompression(compressionSource(''), true), undefined)
  assert.equal(pickShareCompression(compressionSource('   \n '), true), undefined)
})

test('buildSharePayload：带 cs 时字段落盘，不带时键缺席；版本号不 bump', () => {
  const turns = [user('u1', 'hi')].map((message) => ({ r: 'u', x: message.content }))
  const without = buildSharePayload('T', turns, 1)
  assert.equal('cs' in without, false)
  assert.equal(without.v, 3)
  assert.equal(SHARE_PAYLOAD_VERSION, 3)
  const withCs = buildSharePayload('T', turns, 1, undefined, undefined, undefined, {
    s: '摘要',
    u: 'a2',
    r: 2,
  })
  assert.deepEqual(withCs.cs, { s: '摘要', u: 'a2', r: 2 })
  // 编解码往返保留摘要
  const back = decodeSharePayload(encodeSharePayload(withCs))
  assert.ok(back)
  assert.deepEqual(back.cs, { s: '摘要', u: 'a2', r: 2 })
})

test('normalizeSharePayload：消毒 cs，非法类型丢弃；旧载荷完全兼容', () => {
  const base = { t: 'T', at: 1, m: [{ r: 'u', x: 'a' }] }
  // 旧 v1/v2/v3 载荷没有 cs —— 照旧可读且不带该键
  for (const v of [1, 2, 3]) {
    const legacy = normalizeSharePayload({ ...base, v })
    assert.ok(legacy, `v${v} 仍应可读`)
    assert.equal('cs' in legacy, false)
  }
  // cs 不是对象 / 正文非法类型 / 正文空白：整体丢弃
  for (const bad of ['摘要', 7, [], {}, { s: 1 }, { s: [] }, { s: '   ' }, null]) {
    const payload = normalizeSharePayload({ ...base, v: 3, cs: bad })
    assert.ok(payload, 'cs 非法不应让整条载荷失效')
    assert.equal('cs' in payload, false, `非法 cs ${JSON.stringify(bad)} 应被丢弃`)
  }
  // 子字段非法只回落缺省，正文合法就保留
  const partial = normalizeSharePayload({ ...base, v: 3, cs: { s: '正文', u: 42, r: 'x' } })
  assert.deepEqual(partial.cs, { s: '正文', u: '', r: 0 })
  const truncated = normalizeSharePayload({
    ...base,
    v: 3,
    cs: { s: 'x'.repeat(25_000), u: 'id-1', r: -3 },
  })
  assert.ok(truncated)
  assert.equal(truncated.cs.s.length, SHARE_MAX_SUMMARY_CHARS)
  assert.equal(truncated.cs.u, 'id-1')
  assert.equal(truncated.cs.r, 0, '负轮数回落 0')
})

test('需求5 端到端：开关决定摘要是否随链接外发', () => {
  const session = { compression: compressionSource('敏感摘要正文') }
  const turns = [{ r: 'u', x: '提问' }]
  const build = (includeSummary) =>
    buildSharePayload(
      'T',
      turns,
      1,
      undefined,
      undefined,
      undefined,
      pickShareCompression(session.compression, includeSummary)
    )
  assert.equal('cs' in build(false), false, '默认关：摘要不外发')
  const shared = decodeSharePayload(encodeSharePayload(build(true)))
  assert.ok(shared)
  assert.deepEqual(shared.cs, { s: '敏感摘要正文', u: 'a2', r: 3 })
})

test('shareTurns：裁剪位只影响模型请求，不影响分享正文的完整性', () => {
  const messages = threeRounds().map((message) =>
    message.id === 'u2' ? { ...message, pruned: true } : message
  )
  const turns = shareTurns(messages, null)
  assert.deepEqual(
    turns.map((turn) => turn.x),
    ['第一条提问', '第一条回答', '第二条提问', '第二条回答', '第三条提问', '第三条回答']
  )
})

/* ---------------- 需求6：标题请求同口径 ---------------- */

test('collectConversationTitleMessages：被裁剪的提问不参与拟题（同样是发给模型的请求）', async () => {
  const { collectConversationTitleMessages } = await import(
    '../src/services/chat/conversationTitles.ts'
  )
  const session = {
    id: 's4',
    title: '',
    createdAt: 1,
    updatedAt: 2,
    messages: threeRounds().map((message) =>
      message.id === 'u2' ? { ...message, pruned: true } : message
    ),
  }
  assert.deepEqual(
    collectConversationTitleMessages(session).map((item) => item.text),
    ['第一条提问', '第三条提问']
  )
})
