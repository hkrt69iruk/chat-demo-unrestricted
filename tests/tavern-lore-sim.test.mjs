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

const { normalizeBook, normalizeEntry, estimateTokens } =
  await import('../src/services/tavern/worldbook.ts')
const { simulateWorldInfo, formatTurnReport, parseSimTranscript } =
  await import('../src/services/tavern/loreSim.ts')

const entry = (raw = {}) => normalizeEntry({ id: 'e', keys: [], content: '正文', ...raw })
const book = (entries = [], extra = {}) => normalizeBook({ id: 'b', name: '书', entries, ...extra })
const U = (content) => ({ role: 'user', content })
const A = (content) => ({ role: 'assistant', content })
const reasons = (turn) => turn.activated.map((a) => `${a.entryId}:${a.reason}`).join(',')
const skipOf = (turn, id) => turn.skipped.find((s) => s.entryId === id)
const ids = (turn) => turn.activated.map((a) => a.entryId).join(',')

// ---------- 基础扫描 ----------

test('单轮关键词命中：reason keyword、key/matchedIn/recursive/injectedTokens 齐全', () => {
  const b = book([{ id: 'k1', keys: ['森林'], content: '树木的描述', comment: '森林场景' }])
  const results = simulateWorldInfo({ books: [b], messages: [U('我走进森林')] })
  assert.equal(results.length, 1)
  assert.equal(results[0].index, 0)
  assert.equal(reasons(results[0]), 'k1:keyword')
  const a = results[0].activated[0]
  assert.equal(a.key, '森林')
  assert.equal(a.matchedIn, 0)
  assert.equal(a.recursive, false)
  assert.equal(a.comment, '森林场景')
  assert.equal(results[0].injectedTokens, estimateTokens('树木的描述'))
})

test('常量条目每轮必中：reason constant、key 空串，未命中条目记 no-match', () => {
  const b = book([
    { id: 'c', keys: [], content: '世界观', constant: true, order: 10 },
    { id: 'n', keys: ['不存在词'], content: 'x' },
  ])
  const results = simulateWorldInfo({ books: [b], messages: [U('a'), A('b')] })
  assert.equal(results.length, 2)
  assert.equal(reasons(results[0]), 'c:constant')
  assert.equal(reasons(results[1]), 'c:constant')
  assert.equal(results[0].activated[0].key, '')
  assert.equal(results[0].activated[0].matchedIn, 0)
  assert.equal(skipOf(results[0], 'n').reason, 'no-match')
})

test('扫描深度窗口边界：scanDepth=2 时上一轮消息仍在窗口，滑出后 no-match', () => {
  const b = book([{ id: 'k', keys: ['钥匙'], content: 'x' }], { scanDepth: 2 })
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('拿到 钥匙'), A('好的'), A('继续'), A('结束')],
  })
  assert.equal(reasons(results[0]), 'k:keyword')
  assert.equal(results[0].activated[0].matchedIn, 0)
  // 第 2 轮窗口含 msg0，仍能命中且 matchedIn 定位到真实命中消息
  assert.equal(reasons(results[1]), 'k:keyword')
  assert.equal(results[1].activated[0].matchedIn, 0)
  // 第 3 轮窗口滑出 msg0
  assert.equal(results[2].activated.length, 0)
  assert.equal(skipOf(results[2], 'k').reason, 'no-match')
  assert.equal(skipOf(results[2], 'k').detail.includes('最近 2 轮'), true)
  assert.equal(results[3].activated.length, 0)
})

test('scanDepthOverride：覆盖书自身 scanDepth，老消息重新可见', () => {
  const b = book([{ id: 'k', keys: ['钥匙'], content: 'x' }], { scanDepth: 1 })
  const msgs = [U('有 钥匙'), A('a1'), A('a2')]
  assert.equal(simulateWorldInfo({ books: [b], messages: msgs })[2].activated.length, 0)
  const wide = simulateWorldInfo({ books: [b], messages: msgs, scanDepthOverride: 3 })
  assert.equal(reasons(wide[2]), 'k:keyword')
  assert.equal(wide[2].activated[0].matchedIn, 0)
})

test('递归两轮链：A→B→C 带出且 trace.recursive 标记，D 超出轮数上限不触发', () => {
  const entries = [
    { id: 'A', keys: ['起因'], content: '提到 连锁' },
    { id: 'B', keys: ['连锁'], content: '提到 更深' },
    { id: 'C', keys: ['更深'], content: '提到 终结' },
    { id: 'D', keys: ['终结'], content: '不该出现' },
  ]
  const b = book(entries, { recursive: true })
  const results = simulateWorldInfo({ books: [b], messages: [U('这里 起因 出现了')] })
  const act = results[0].activated
  assert.deepEqual(
    act.map((x) => x.entryId),
    ['A', 'B', 'C']
  )
  assert.equal(act[0].recursive, false)
  assert.equal(act[1].recursive, true)
  assert.equal(act[2].recursive, true)
  assert.equal(
    act.every((x) => x.reason === 'keyword'),
    true
  )
  assert.equal(skipOf(results[0], 'D').reason, 'no-match')
})

test('递归开关：book.recursive 关闭时无回灌；SimOptions.recursion 双向覆盖', () => {
  const entries = [
    { id: 'A', keys: ['起因'], content: '提到 连锁' },
    { id: 'B', keys: ['连锁'], content: 'x' },
  ]
  const flat = book(entries, { recursive: false })
  const rec = book(entries, { recursive: true })
  assert.equal(ids(simulateWorldInfo({ books: [flat], messages: [U('起因')] })[0]), 'A')
  assert.equal(
    ids(simulateWorldInfo({ books: [flat], messages: [U('起因')], recursion: true })[0]),
    'A,B'
  )
  assert.equal(
    ids(simulateWorldInfo({ books: [rec], messages: [U('起因')], recursion: false })[0]),
    'A'
  )
})

// ---------- 概率 ----------

test('概率固定 rng 命中：roll ≤ probability 正常激活', () => {
  const b = book([{ id: 'p', keys: ['骰'], content: 'x', probability: 50 }])
  const results = simulateWorldInfo({ books: [b], messages: [U('骰')], rng: () => 0.4 })
  assert.equal(reasons(results[0]), 'p:keyword')
})

test('概率固定 rng 未中：skipped probability，detail 含掷出值与阈值', () => {
  const b = book([{ id: 'p', keys: ['骰'], content: 'x', probability: 50 }])
  const results = simulateWorldInfo({ books: [b], messages: [U('骰')], rng: () => 0.9 })
  assert.equal(results[0].activated.length, 0)
  const sk = skipOf(results[0], 'p')
  assert.equal(sk.reason, 'probability')
  assert.equal(sk.detail.includes('90.0'), true)
  assert.equal(sk.detail.includes('50'), true)
})

test('概率只在关键词/delay 命中掷骰：constant 与 sticky 不消耗 rng，每轮同条目只掷一次', () => {
  let calls = 0
  const rng = () => {
    calls++
    return 0.99
  }
  const b = book(
    [
      { id: 'c', keys: [], content: 'x', constant: true, probability: 50 },
      { id: 'k', keys: ['猫'], content: 'y', probability: 50 },
    ],
    { scanDepth: 1 }
  )
  const results = simulateWorldInfo({ books: [b], messages: [U('猫'), U('喂')], rng })
  assert.equal(reasons(results[0]), 'c:constant')
  assert.equal(skipOf(results[0], 'k').reason, 'probability')
  assert.equal(reasons(results[1]), 'c:constant')
  assert.equal(skipOf(results[1], 'k').reason, 'no-match')
  assert.equal(calls, 1)
})

// ---------- sticky ----------

test('sticky 持续与到期：命中轮 keyword，随后 sticky 轮 matchedIn 记真实命中轮，窗口外回到 no-match', () => {
  const b = book([{ id: 's', keys: ['猫'], content: 'x', sticky: 2 }], { scanDepth: 1 })
  const results = simulateWorldInfo({ books: [b], messages: [U('猫'), U('喂'), U('嗯'), U('哈')] })
  assert.equal(reasons(results[0]), 's:keyword')
  assert.equal(reasons(results[1]), 's:sticky')
  assert.equal(reasons(results[2]), 's:sticky')
  assert.equal(results[1].activated[0].matchedIn, 0)
  assert.equal(results[2].activated[0].matchedIn, 0)
  assert.equal(results[2].activated[0].key, '猫')
  assert.equal(results[3].activated.length, 0)
  assert.equal(skipOf(results[3], 's').reason, 'no-match')
})

test('sticky 与 cooldown 并存时 sticky 优先：冷却让位于粘性存续期', () => {
  const b = book([{ id: 'sc', keys: ['雷'], content: 'x', sticky: 1, cooldown: 3 }], {
    scanDepth: 1,
  })
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('雷'), U('a'), U('b'), U('c'), U('d')],
  })
  assert.equal(reasons(results[0]), 'sc:keyword')
  assert.equal(reasons(results[1]), 'sc:sticky')
  for (const t of [2, 3, 4]) {
    assert.equal(skipOf(results[t], 'sc').reason, 'cooldown')
  }
  assert.equal(skipOf(results[2], 'sc').detail.includes('还需 3 轮'), true)
  assert.equal(skipOf(results[4], 'sc').detail.includes('还需 1 轮'), true)
})

// ---------- cooldown ----------

test('cooldown 休眠与恢复：激活后休眠 N 轮，到期重新命中', () => {
  const b = book([{ id: 'cd', keys: ['技能'], content: 'x', cooldown: 1 }], { scanDepth: 1 })
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('技能'), U('冷却'), U('等待'), U('技能')],
  })
  assert.equal(reasons(results[0]), 'cd:keyword')
  assert.equal(skipOf(results[1], 'cd').reason, 'cooldown')
  assert.equal(skipOf(results[2], 'cd').reason, 'no-match')
  assert.equal(reasons(results[3]), 'cd:keyword')
})

test('cooldown 对 constant 同样生效：休眠期常量条目也记 skipped cooldown', () => {
  const b = book([{ id: 'kc', keys: [], content: 'x', constant: true, cooldown: 2 }], {
    scanDepth: 1,
  })
  const results = simulateWorldInfo({ books: [b], messages: [U('a'), U('b'), U('c'), U('d')] })
  assert.equal(reasons(results[0]), 'kc:constant')
  assert.equal(skipOf(results[1], 'kc').reason, 'cooldown')
  assert.equal(skipOf(results[2], 'kc').reason, 'cooldown')
  assert.equal(reasons(results[3]), 'kc:constant')
})

// ---------- delay ----------

test('delay 到点：挂起期完全无痕，到点 reason delay 注入，matchedIn 记命中轮', () => {
  const b = book([{ id: 'd', keys: ['钩子'], content: 'x', delay: 2 }], { scanDepth: 1 })
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('钩子'), U('a'), U('b'), U('c')],
  })
  assert.equal(results[0].activated.length, 0)
  assert.equal(skipOf(results[0], 'd'), undefined)
  assert.equal(skipOf(results[1], 'd'), undefined)
  assert.equal(reasons(results[2]), 'd:delay')
  assert.equal(results[2].activated[0].matchedIn, 0)
  assert.equal(results[2].activated[0].key, '钩子')
  assert.equal(skipOf(results[3], 'd').reason, 'no-match')
})

test('delay 挂起期间再命中不重复排期；掷骰推迟到到期轮，未中后可再次排期', () => {
  const b = book([{ id: 'd2', keys: ['x'], content: 'c', delay: 1, probability: 50 }], {
    scanDepth: 2,
  })
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('x'), U('x'), U('x')],
    rng: () => 0.9,
  })
  assert.equal(skipOf(results[0], 'd2'), undefined)
  assert.equal(skipOf(results[1], 'd2').reason, 'probability')
  assert.equal(skipOf(results[2], 'd2'), undefined)
  assert.equal(results[2].activated.length, 0)
})

// ---------- group 竞争 ----------

test('group 权重竞争：高权重胜出 reason group，败者 skipped group-lost', () => {
  const b = book([
    {
      id: 'low',
      keys: ['猫'],
      content: 'a',
      group: '登场',
      groupWeight: 30,
      order: 90,
      comment: '低权重',
    },
    {
      id: 'high',
      keys: ['猫'],
      content: 'b',
      group: '登场',
      groupWeight: 80,
      order: 10,
      comment: '高权重',
    },
  ])
  const results = simulateWorldInfo({ books: [b], messages: [U('猫')] })
  assert.equal(reasons(results[0]), 'high:group')
  const lost = skipOf(results[0], 'low')
  assert.equal(lost.reason, 'group-lost')
  assert.equal(lost.detail.includes('组「登场」竞争落选'), true)
  assert.equal(lost.detail.includes('高权重'), true)
  assert.equal(results[0].skipped.length, 1)
})

test('group 同权重按 order 降、同 order 按原序胜出', () => {
  const byOrder = book([
    { id: 'o1', keys: ['x'], content: 'a', group: 'g', order: 20 },
    { id: 'o2', keys: ['x'], content: 'b', group: 'g', order: 10 },
  ])
  const r1 = simulateWorldInfo({ books: [byOrder], messages: [U('x')] })
  assert.equal(reasons(r1[0]), 'o1:group')
  assert.equal(skipOf(r1[0], 'o2').reason, 'group-lost')
  const bySeq = book([
    { id: 'a1', keys: ['x'], content: 'a', group: 'g' },
    { id: 'a2', keys: ['x'], content: 'b', group: 'g' },
  ])
  const r2 = simulateWorldInfo({ books: [bySeq], messages: [U('x')] })
  assert.equal(reasons(r2[0]), 'a1:group')
  assert.equal(skipOf(r2[0], 'a2').reason, 'group-lost')
})

test('group 单候选无竞争：reason 保持 keyword', () => {
  const b = book([{ id: 'solo', keys: ['x'], content: 'a', group: 'g' }])
  const results = simulateWorldInfo({ books: [b], messages: [U('x')] })
  assert.equal(reasons(results[0]), 'solo:keyword')
})

test('group 跨递归轮：本轮已激活的组，后续轮命中的同组条目直接落败', () => {
  const b = book(
    [
      { id: 'A', keys: ['起因'], content: '提到 连锁', group: '触发组', comment: '甲' },
      { id: 'B', keys: ['连锁'], content: 'x', group: '触发组', comment: '乙' },
    ],
    { recursive: true }
  )
  const results = simulateWorldInfo({ books: [b], messages: [U('起因')] })
  assert.equal(reasons(results[0]), 'A:keyword')
  const lost = skipOf(results[0], 'B')
  assert.equal(lost.reason, 'group-lost')
  assert.equal(lost.detail.includes('本轮已由「甲」激活'), true)
})

// ---------- 预算 ----------

test('预算截断：order 降序吃预算，超预算及其后同书条目全部 skipped budget', () => {
  const b = book([
    { id: 'e1', keys: ['x'], content: '一二三', order: 90 },
    { id: 'e2', keys: ['x'], content: '四五六七八', order: 50 },
    { id: 'e3', keys: ['x'], content: '九', order: 10 },
  ])
  const results = simulateWorldInfo({ books: [b], messages: [U('x')], budgetOverride: 6 })
  assert.equal(reasons(results[0]), 'e1:keyword')
  assert.equal(skipOf(results[0], 'e2').reason, 'budget')
  assert.equal(skipOf(results[0], 'e3').reason, 'budget')
  assert.equal(skipOf(results[0], 'e3').detail.includes('耗尽'), true)
  assert.equal(results[0].injectedTokens, 3)
})

test('预算按书独立：书一耗尽不影响书二；超预算明细带书名', () => {
  const b1 = book([{ id: 'f1', keys: ['x'], content: '一二三' }], { id: 'b1', name: '书一' })
  const b2 = book([{ id: 'f2', keys: ['x'], content: '四五六七' }], { id: 'b2', name: '书二' })
  const both = simulateWorldInfo({ books: [b1, b2], messages: [U('x')], budgetOverride: 4 })
  assert.equal(reasons(both[0]), 'f1:keyword,f2:keyword')
  const tight = simulateWorldInfo({ books: [b1, b2], messages: [U('x')], budgetOverride: 3 })
  assert.equal(reasons(tight[0]), 'f1:keyword')
  assert.equal(skipOf(tight[0], 'f2').reason, 'budget')
  assert.equal(skipOf(tight[0], 'f2').detail.includes('书二'), true)
})

test('概率未中不占预算，其后低优先级条目仍可入预算', () => {
  const seq = [0.99, 0.01]
  const b = book([
    { id: 'hi', keys: ['x'], content: '一二三', order: 90, probability: 50 },
    { id: 'lo', keys: ['x'], content: '四五六', order: 10 },
  ])
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('x')],
    rng: () => seq.shift() ?? 0.5,
    budgetOverride: 3,
  })
  assert.equal(skipOf(results[0], 'hi').reason, 'probability')
  assert.equal(reasons(results[0]), 'lo:keyword')
  assert.equal(results[0].injectedTokens, 3)
})

// ---------- 顺序与时间线 ----------

test('activated 稳定排序：order 降序 → 原序；skipped 按原序', () => {
  const b = book([
    { id: 'A', keys: ['x'], content: 'a', order: 5 },
    { id: 'B', keys: ['x'], content: 'b', order: 9 },
    { id: 'C', keys: ['x'], content: 'c', order: 9 },
    { id: 'D', keys: ['x'], content: 'd', order: 5 },
  ])
  const results = simulateWorldInfo({ books: [b], messages: [U('x')] })
  assert.equal(ids(results[0]), 'B,C,A,D')
})

test('多轮时间线：sticky+cooldown 组合跨轮（命中→粘性→冷却→再命中→粘性）', () => {
  const b = book([{ id: 't', keys: ['灵猫'], content: 'x', sticky: 1, cooldown: 1 }], {
    scanDepth: 1,
  })
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('灵猫'), U('a'), U('b'), U('灵猫'), U('c')],
  })
  assert.equal(reasons(results[0]), 't:keyword')
  assert.equal(reasons(results[1]), 't:sticky')
  assert.equal(skipOf(results[2], 't').reason, 'cooldown')
  assert.equal(reasons(results[3]), 't:keyword')
  assert.equal(results[3].activated[0].matchedIn, 3)
  assert.equal(reasons(results[4]), 't:sticky')
  assert.equal(results[4].activated[0].matchedIn, 3)
})

test('disabled 条目每轮 skipped disabled，永不激活', () => {
  const b = book([
    { id: 'off', keys: ['x'], content: 'a', enabled: false },
    { id: 'on', keys: ['x'], content: 'b' },
  ])
  const results = simulateWorldInfo({ books: [b], messages: [U('x'), U('x')] })
  assert.equal(reasons(results[0]), 'on:keyword')
  assert.equal(skipOf(results[0], 'off').reason, 'disabled')
  assert.equal(skipOf(results[1], 'off').reason, 'disabled')
  assert.equal(skipOf(results[0], 'off').detail.includes('未启用'), true)
})

test('空输入：无消息返回空数组；无书时逐轮空结果', () => {
  assert.deepEqual(simulateWorldInfo({ books: [book([entry()])], messages: [] }), [])
  const results = simulateWorldInfo({ books: [], messages: [U('x'), A('y')] })
  assert.equal(results.length, 2)
  assert.deepEqual(results[0].activated, [])
  assert.deepEqual(results[0].skipped, [])
  assert.equal(results[0].injectedTokens, 0)
  assert.equal(results[1].index, 1)
})

test('rng 缺省用 Math.random：概率条目正常跑完不抛错', () => {
  const b = book([{ id: 'p', keys: ['骰'], content: 'x', probability: 50 }])
  const results = simulateWorldInfo({ books: [b], messages: [U('骰')] })
  assert.equal(results.length, 1)
  const total = results[0].activated.length + results[0].skipped.length
  assert.equal(total, 1)
  if (results[0].activated.length === 1) {
    assert.equal(results[0].activated[0].reason, 'keyword')
  } else {
    assert.equal(results[0].skipped[0].reason, 'probability')
  }
})

test('关键词宏：{{char}}/{{user}} 按名字替换后再匹配', () => {
  const b = book([{ id: 'm', keys: ['{{char}}'], content: 'x' }])
  const noName = simulateWorldInfo({ books: [b], messages: [U('爱丽丝来了')] })
  assert.equal(skipOf(noName[0], 'm').reason, 'no-match')
  const withName = simulateWorldInfo({
    books: [b],
    messages: [U('爱丽丝来了')],
    charName: '爱丽丝',
  })
  assert.equal(reasons(withName[0]), 'm:keyword')
  assert.equal(withName[0].activated[0].key, '爱丽丝')
})

// ---------- parseSimTranscript ----------

test('parseSimTranscript：英文前缀 U:/A: 与全称 user:/Assistant:', () => {
  const m = parseSimTranscript('U: 你好\nA: 你也好\nuser: 再会\nAssistant: 拜拜')
  assert.deepEqual(m, [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '你也好' },
    { role: 'user', content: '再会' },
    { role: 'assistant', content: '拜拜' },
  ])
})

test('parseSimTranscript：中文前缀（全角/半角冒号）、续行并入、空前缀行保留', () => {
  const m = parseSimTranscript(
    '用户：今天天气不错\n助手：是呢，风和日丽\nU: 补充\n接上一行的内容\nA:'
  )
  assert.deepEqual(m, [
    { role: 'user', content: '今天天气不错' },
    { role: 'assistant', content: '是呢，风和日丽' },
    { role: 'user', content: '补充\n接上一行的内容' },
    { role: 'assistant', content: '' },
  ])
})

test('parseSimTranscript：无前缀按交替推断（首行 user），空文本返回空数组', () => {
  assert.deepEqual(parseSimTranscript('第一句\n第二句\n第三句'), [
    { role: 'user', content: '第一句' },
    { role: 'assistant', content: '第二句' },
    { role: 'user', content: '第三句' },
  ])
  assert.deepEqual(parseSimTranscript(''), [])
  assert.deepEqual(parseSimTranscript('\n \n'), [])
})

// ---------- formatTurnReport ----------

test('formatTurnReport：含轮次标题、条目 comment 与中文原因短语', () => {
  const b = book(
    [
      { id: 'c', keys: [], content: '世界基底', constant: true, comment: '世界观' },
      { id: 'k', keys: ['猫'], content: '一只猫', comment: '猫出场', sticky: 1 },
      { id: 'p', keys: ['骰子'], content: 'x', comment: '运气', probability: 50 },
    ],
    { scanDepth: 2 }
  )
  const results = simulateWorldInfo({
    books: [b],
    messages: [U('猫 骰子'), A('喵')],
    rng: () => 0.9,
  })
  const report = formatTurnReport(results, [b])
  assert.equal(report.includes('世界书触发模拟报告 · 共 2 轮'), true)
  assert.equal(report.includes('第 1 轮'), true)
  assert.equal(report.includes('[世界观] 常驻触发'), true)
  assert.equal(report.includes('[猫出场] 关键词命中「猫」'), true)
  assert.equal(report.includes('[运气] 概率落空'), true)
  assert.equal(report.includes('第 2 轮'), true)
  assert.equal(report.includes('[猫出场] 粘性持续'), true)
  assert.equal(report.includes('命中于第 1 轮'), true)
  assert.equal(report.includes('[世界观]'), true)
})

test('formatTurnReport：空结果标注共 0 轮；无 comment 时标签回退关键词', () => {
  assert.equal(formatTurnReport([], []).includes('共 0 轮'), true)
  const b = book([{ id: 'kk', keys: ['钥匙'], content: 'x' }])
  const results = simulateWorldInfo({ books: [b], messages: [U('钥匙')] })
  const report = formatTurnReport(results, [b])
  assert.equal(report.includes('[钥匙] 关键词命中'), true)
})

// ---------- 端到端冒烟（锁定 books/entries 拍平路径） ----------

test('端到端：转录解析→constant/概率/sticky/组竞争五条目书→逐轮激活→报告', () => {
  const messages = parseSimTranscript('U: 今天下雨了\nA: 我带了伞。\nU: 路边有只猫')
  assert.deepEqual(
    messages.map((m) => m.role),
    ['user', 'assistant', 'user']
  )
  const b = normalizeBook({
    id: 'bk',
    name: '雨日书',
    entries: [
      { id: 'c', keys: [], content: '这是一条常量正文', constant: true, comment: '常量条目' },
      { id: 'p', keys: ['伞'], content: '概率条内容', probability: 50, comment: '概率条目' },
      { id: 's', keys: ['猫'], content: '粘性条内容', sticky: 2, comment: '粘性条目', order: 80 },
      {
        id: 'catA',
        keys: ['猫'],
        content: '甲内容',
        group: '猫系',
        groupWeight: 30,
        comment: '甲',
      },
      {
        id: 'catB',
        keys: ['猫'],
        content: '乙内容',
        group: '猫系',
        groupWeight: 80,
        comment: '乙',
      },
    ],
  })
  const results = simulateWorldInfo({ books: [b], messages, rng: () => 0.1 })
  assert.equal(results.length, 3)
  // 第 1 轮：只有常量必中；其余关键词未命中（rng 未被消耗于掷骰）
  assert.equal(reasons(results[0]), 'c:constant')
  // 第 2 轮：伞命中，rng 0.1 → 掷出 10 ≤ 50 概率通过
  assert.equal(reasons(results[1]), 'c:constant,p:keyword')
  // 第 3 轮：猫命中触发 sticky 条目（order 80 居首）、组竞争乙(w80)胜出甲落败
  assert.equal(reasons(results[2]), 's:keyword,c:constant,p:keyword,catB:group')
  assert.equal(results[2].activated[3].key, '猫')
  assert.equal(skipOf(results[2], 'catA').reason, 'group-lost')
  const report = formatTurnReport(results, [b])
  assert.equal(report.includes('世界书触发模拟报告 · 共 3 轮'), true)
  assert.equal(report.includes('[乙] 组内胜出「猫」'), true)
  assert.equal(report.includes('[甲] 组内落败'), true)
  assert.equal(report.includes('[常量条目] 常驻触发'), true)
})
