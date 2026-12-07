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

// ---------- localStorage stub（tavernStore 落盘用） ----------

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  configurable: true,
})

const { extractStatus, formatStatusBlock, hasStatusBlock, stripStatus, STATUS_MAX_CHARS } =
  await import('../src/services/tavern/tavernStatus.ts')
const { useTavern } = await import('../src/services/tavern/tavernStore.ts')
const { planTavernTurn } = await import('../src/services/chat/tavernTurn.ts')

test('extractStatus：剥离单个状态块并回吐正文', () => {
  const r = extractStatus('雨落在伞面上。<status>好感：3\n地点：旧城</status>')
  assert.equal(r.text, '雨落在伞面上。')
  assert.equal(r.status, '好感：3\n地点：旧城')
  assert.equal(r.changed, true)
})

test('extractStatus：无状态块时原样返回、changed=false', () => {
  const r = extractStatus('没有状态块的普通正文')
  assert.equal(r.text, '没有状态块的普通正文')
  assert.equal(r.status, null)
  assert.equal(r.changed, false)
  assert.equal(extractStatus('').status, null)
  assert.equal(extractStatus(undefined).text, '')
})

test('extractStatus：标签大小写不敏感、带属性、块在中间也剥干净', () => {
  const r = extractStatus('前<STATUS class="x">甲</STATUS>后<Status>乙</status>尾')
  assert.equal(r.text, '前后尾')
  assert.equal(r.status, '甲\n乙', '多块按出现顺序拼接')
  assert.equal(hasStatusBlock('<Status>x'), true)
  assert.equal(hasStatusBlock('普通正文'), false)
  assert.equal(hasStatusBlock(''), false)
})

test('extractStatus：被 max_tokens 截断的开口标签吃掉残段，正文不留半截标签', () => {
  const r = extractStatus('正文到这里。<status>好感：9')
  assert.equal(r.text, '正文到这里。')
  assert.equal(r.status, '好感：9')
})

test('extractStatus：空状态块只清标签；超长状态夹到上限', () => {
  assert.equal(extractStatus('甲<status>  </status>乙').text, '甲乙')
  assert.equal(extractStatus('甲<status>  </status>乙').status, null)
  const long = extractStatus(`<status>${'x'.repeat(STATUS_MAX_CHARS + 500)}</status>`)
  assert.equal(long.status.length, STATUS_MAX_CHARS)
})

test('stripStatus / formatStatusBlock：渲染兜底与注入片段', () => {
  assert.equal(stripStatus('a<status>s</status>'), 'a')
  assert.equal(formatStatusBlock(''), '')
  assert.equal(formatStatusBlock('   '), '')
  assert.equal(formatStatusBlock('好感：3'), '## 当前状态\n好感：3')
  assert.equal(formatStatusBlock('好感：3', '白露'), '## 白露 · 当前状态\n好感：3')
})

/* ---------------- 卡字段落库 + 下一轮回灌 ---------------- */

const baseCard = {
  id: 'card-s',
  spec: 'v2',
  name: '白露',
  description: '雨巷尽头的伞匠。',
  personality: '寡言，重诺。',
  scenario: '梅雨季的旧城。',
  firstMes: '雨停了。',
  alternateGreetings: [],
  mesExample: '',
  systemPrompt: '',
  creatorNotes: '',
  tags: [],
  avatar: '',
  createdAt: 1,
  updatedAt: 1,
}

const reset = () => {
  storage.clear()
  useTavern.setState({ cards: [], books: [], presets: [], persona: '', userName: '' })
}

test('setCardStatus：写入主卡状态、不改 updatedAt、空串清空', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  const before = useTavern.getState().getCard('card-s')?.updatedAt
  assert.equal(useTavern.getState().setCardStatus('card-s', '好感：12'), true)
  const after = useTavern.getState().getCard('card-s')
  assert.equal(after?.status, '好感：12')
  assert.equal(after?.updatedAt, before, '状态是运行时数据，不该顶排序')
  assert.equal(useTavern.getState().setCardStatus('missing', 'x'), false)
  assert.equal(useTavern.getState().setCardStatus('card-s', '   '), true)
  assert.equal(useTavern.getState().getCard('card-s')?.status, '')
})

test('status 往返落库：normalizeCardInput 保留 status 字段', () => {
  reset()
  useTavern.getState().upsertCard({ ...baseCard, status: '地点：旧城' })
  const json = useTavern.getState().exportTavern()
  reset()
  assert.equal(useTavern.getState().importTavern(json).ok, true)
  assert.equal(useTavern.getState().getCard('card-s')?.status, '地点：旧城')
})

test('planTavernTurn：上一轮卡状态喂 {{status}} 宏并注进 system', () => {
  reset()
  useTavern.getState().upsertCard({ ...baseCard, status: '好感：12' })
  const plan = planTavernTurn(
    { cardId: 'card-s', templateId: '', persona: '无' },
    '你好',
    [],
    '沈砚',
    'deepseek-chat'
  )
  assert.ok(plan)
  assert.match(plan.system, /当前状态/)
  assert.ok(plan.system.includes('好感：12'))
  assert.ok(!plan.system.includes('{{status}}'))
})

test('planTavernTurn：模板里显式用了 {{status}} 时不再追加状态段', () => {
  reset()
  useTavern.getState().upsertCard({
    ...baseCard,
    status: '好感：12',
    systemPrompt: '状态：{{status}}',
  })
  const plan = planTavernTurn({ cardId: 'card-s' }, 'q', [], '我', 'deepseek-chat')
  assert.ok(plan)
  assert.ok(plan.system.includes('状态：好感：12'), '宏位已渲染')
  assert.ok(!plan.system.includes('当前状态'), '不重复注入状态段')
  assert.equal(plan.system.split('好感：12').length - 1, 1, '全文只出现一次')
})

test('planTavernTurn：无状态卡时 system 不含状态段（旧行为零变化）', () => {
  reset()
  useTavern.getState().upsertCard(baseCard)
  const plan = planTavernTurn({ cardId: 'card-s' }, 'q', [], '我', 'deepseek-chat')
  assert.ok(plan)
  assert.ok(!plan.system.includes('当前状态'))
})

test('planTavernTurn：{{desc}}/{{personality}}/{{identity}} 从卡字段喂值', () => {
  reset()
  useTavern.getState().upsertCard({
    ...baseCard,
    systemPrompt: 'D={{desc}}|P={{personality}}|I={{identity}}|C={{charIfNotUser}}',
  })
  const plan = planTavernTurn({ cardId: 'card-s', userName: '沈砚' }, 'q', [], '我', 'm')
  assert.ok(plan)
  assert.ok(plan.system.includes('D=雨巷尽头的伞匠。'), plan.system)
  assert.ok(plan.system.includes('P=寡言，重诺。'))
  assert.ok(plan.system.includes('I=寡言，重诺。'))
  assert.ok(plan.system.includes('C=白露'))
})
