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
  DEFAULT_MAIN_PROMPT,
  PART_LABELS,
  assembleContext,
  normalizePart,
  normalizeTemplate,
  defaultContextTemplate,
  reorderParts,
  togglePart,
  setPartCustom,
  movePart,
} = await import('../src/services/tavern/contextTemplate.ts')

const { DEFAULT_CONTEXT_PARTS, TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')

/** 每个部件填 '@id@' 形式的唯一标记，便于断言组装顺序 */
const markedContent = (extra = {}) => ({
  main: '@main@',
  worldBefore: '@worldBefore@',
  charDescription: '@charDescription@',
  charPersonality: '@charPersonality@',
  scenario: '@scenario@',
  persona: '@persona@',
  worldAfter: '@worldAfter@',
  exampleMessages: '@exampleMessages@',
  authorNote: '@authorNote@',
  jailbreak: '@jailbreak@',
  ...extra,
})

/** 抽取输出中各标记的出现顺序 → ['main','worldBefore',…] */
const seq = (text) => [...text.matchAll(/@[A-Za-z]+@/g)].map((m) => m[0].slice(1, -1))

const tpl = (parts) => ({ id: 'tpl-test', name: 't', parts })
const json = (value) => JSON.parse(JSON.stringify(value))
const DEFAULT_SEQ = [
  'main',
  'worldBefore',
  'charDescription',
  'charPersonality',
  'scenario',
  'persona',
  'worldAfter',
  'exampleMessages',
  'authorNote',
]

// ---------- assembleContext：默认与顺序 ----------

test('assembleContext：template 为 null 时按 DEFAULT_CONTEXT_PARTS 组装全部启用部件且顺序正确', () => {
  const out = assembleContext(null, markedContent())
  assert.deepEqual(seq(out), DEFAULT_SEQ)
  const viaUndefined = assembleContext(undefined, markedContent())
  assert.deepEqual(seq(viaUndefined), DEFAULT_SEQ)
})

test('assembleContext：parts 空数组 / parts 非数组的坏模板都回退默认部件表', () => {
  const empty = assembleContext(tpl([]), markedContent())
  assert.deepEqual(seq(empty), DEFAULT_SEQ)
  const broken = assembleContext({ id: 't', name: 'n', parts: 'nope' }, markedContent())
  assert.deepEqual(seq(broken), DEFAULT_SEQ)
  const dflt = defaultContextTemplate()
  assert.deepEqual(seq(assembleContext(dflt, markedContent())), DEFAULT_SEQ)
})

test('assembleContext：jailbreak 默认关闭，即使有内容也不出现', () => {
  const out = assembleContext(null, markedContent())
  assert.ok(!out.includes('@jailbreak@'))
  assert.equal(seq(out).length, 9)
})

test('assembleContext：开启 jailbreak 后出现在末尾（默认 order 90 最大）', () => {
  const t = defaultContextTemplate()
  t.parts = t.parts.map((p) => (p.id === 'jailbreak' ? { ...p, enabled: true } : p))
  const out = assembleContext(t, markedContent())
  assert.deepEqual(seq(out), [...DEFAULT_SEQ, 'jailbreak'])
})

test('assembleContext：order 重排生效（小者在前，与数组顺序无关）', () => {
  const t = tpl([
    { id: 'scenario', enabled: true, order: 0 },
    { id: 'main', enabled: true, order: 5 },
    { id: 'charDescription', enabled: true, order: 3 },
  ])
  assert.deepEqual(seq(assembleContext(t, markedContent())), [
    'scenario',
    'charDescription',
    'main',
  ])
})

test('assembleContext：enabled=false 跳过；enabled 缺省视为开启', () => {
  const t = tpl([
    { id: 'main', enabled: true, order: 0 },
    { id: 'charDescription', enabled: false, order: 10 },
    { id: 'scenario', enabled: true, order: 20 },
  ])
  assert.deepEqual(seq(assembleContext(t, markedContent())), ['main', 'scenario'])
  const noFlag = assembleContext(tpl([{ id: 'persona', order: 0 }]), markedContent())
  assert.equal(noFlag, '@persona@')
})

test('assembleContext：content 为空（含纯空白）的部件整体跳过，不留分隔符空洞', () => {
  const out = assembleContext(null, markedContent({ scenario: '', persona: '   ' }))
  assert.deepEqual(seq(out), [
    'main',
    'worldBefore',
    'charDescription',
    'charPersonality',
    'worldAfter',
    'exampleMessages',
    'authorNote',
  ])
  assert.ok(out.includes('@charPersonality@\n\n@worldAfter@'))
  assert.ok(!out.includes('\n\n\n'))
})

test('assembleContext：多部件同 order 时按 DEFAULT_CONTEXT_PARTS 固有次序稳定裁决', () => {
  const t = tpl([
    { id: 'scenario', enabled: true, order: 5 },
    { id: 'charDescription', enabled: true, order: 5 },
    { id: 'main', enabled: true, order: 5 },
  ])
  assert.deepEqual(seq(assembleContext(t, markedContent())), [
    'main',
    'charDescription',
    'scenario',
  ])
})

test('assembleContext：全部部件禁用 → 空串', () => {
  const t = tpl(DEFAULT_CONTEXT_PARTS.map((p) => ({ ...p, enabled: false })))
  assert.equal(assembleContext(t, markedContent()), '')
})

test('assembleContext：重复 id 去重，保留第一个部件', () => {
  const t = tpl([
    { id: 'main', enabled: true, order: 0, custom: 'FIRST-MAIN' },
    { id: 'main', enabled: true, order: 10, custom: 'SECOND-MAIN' },
    { id: 'scenario', enabled: true, order: 20 },
  ])
  const out = assembleContext(t, { scenario: '@scenario@' })
  assert.equal(out, 'FIRST-MAIN\n\n@scenario@')
})

// ---------- assembleContext：main / custom 取文 ----------

test('assembleContext：main 用 custom 覆盖（content.main 为空时），content 非空时 content 优先', () => {
  const t = tpl([{ id: 'main', enabled: true, order: 0, custom: 'CUSTOM-MAIN' }])
  assert.equal(assembleContext(t, {}), 'CUSTOM-MAIN')
  assert.equal(assembleContext(t, { main: 'CONTENT-MAIN' }), 'CONTENT-MAIN')
  const customBlank = tpl([{ id: 'main', enabled: true, order: 0, custom: '   ' }])
  assert.equal(assembleContext(customBlank, {}).startsWith('You are {{char}}'), true)
})

test('assembleContext：main 无 content 无 custom 时回落 DEFAULT_MAIN_PROMPT', () => {
  const t = tpl([{ id: 'main', enabled: true, order: 0 }])
  assert.equal(assembleContext(t, {}), DEFAULT_MAIN_PROMPT)
  // 默认模板 + 全空 content：其余部件全部跳过，只剩 DEFAULT_MAIN_PROMPT
  assert.equal(assembleContext(null, {}), DEFAULT_MAIN_PROMPT)
  // content 整个缺省（JS 调用方传 undefined）同样安全回落
  assert.equal(assembleContext(null, undefined), DEFAULT_MAIN_PROMPT)
  assert.ok(DEFAULT_MAIN_PROMPT.includes('{{char}}'))
  assert.ok(DEFAULT_MAIN_PROMPT.includes('{{user}}'))
})

test('assembleContext：jailbreak/authorNote 优先 custom，custom 空退 content，都空跳过', () => {
  const t = tpl([
    { id: 'authorNote', enabled: true, order: 0, custom: 'CUSTOM-NOTE' },
    { id: 'jailbreak', enabled: true, order: 10 },
  ])
  assert.equal(assembleContext(t, markedContent()), 'CUSTOM-NOTE\n\n@jailbreak@')
  const blankCustom = tpl([{ id: 'authorNote', enabled: true, order: 0, custom: '  ' }])
  assert.equal(assembleContext(blankCustom, { authorNote: '@authorNote@' }), '@authorNote@')
  const both = tpl([{ id: 'jailbreak', enabled: true, order: 0 }])
  assert.equal(assembleContext(both, {}), '')
  // 非 main/jailbreak/authorNote 的部件不消费 custom
  const ignored = tpl([{ id: 'scenario', enabled: true, order: 0, custom: 'NOPE' }])
  assert.equal(assembleContext(ignored, { scenario: '@scenario@' }), '@scenario@')
  assert.equal(assembleContext(ignored, {}), '')
})

// ---------- assembleContext：headers / separator / 空行 ----------

test('assembleContext：sectionHeaders=true 时每段前加 [标签] 行', () => {
  const t = tpl([
    { id: 'charDescription', enabled: true, order: 0 },
    { id: 'worldBefore', enabled: true, order: 10 },
  ])
  const out = assembleContext(t, markedContent(), { sectionHeaders: true })
  assert.equal(
    out,
    '[Character Description]\n@charDescription@\n\n[World Info (Before)]\n@worldBefore@'
  )
  const mainOut = assembleContext(null, {}, { sectionHeaders: true })
  assert.ok(mainOut.startsWith(`[${PART_LABELS.main}]\n`))
  assert.ok(mainOut.includes(`[${PART_LABELS.authorNote}]`) === false)
})

test('assembleContext：sectionHeaders 缺省/false 时无标签行', () => {
  const out = assembleContext(null, markedContent())
  assert.ok(!out.includes('[Character Description]'))
  assert.ok(!out.includes('[Main Prompt]'))
  const explicitOff = assembleContext(null, markedContent(), { sectionHeaders: false })
  assert.equal(explicitOff, out)
})

test('assembleContext：separator 自定义（含空串直连）', () => {
  const t = tpl([
    { id: 'main', enabled: true, order: 0 },
    { id: 'scenario', enabled: true, order: 10 },
  ])
  const content = { main: 'A', scenario: 'B' }
  assert.equal(assembleContext(t, content, { separator: '\n---\n' }), 'A\n---\nB')
  assert.equal(assembleContext(t, content, { separator: '' }), 'AB')
  assert.equal(assembleContext(t, content), 'A\n\nB')
  // separator 非字符串 → 回落默认 '\n\n'
  assert.equal(assembleContext(t, content, { separator: 42 }), 'A\n\nB')
})

test('assembleContext：结果过 collapseBlankLines——不留多余空行、无行尾空白、首尾已裁剪', () => {
  const out = assembleContext(
    null,
    markedContent({
      charDescription: '  @charDescription@\n\n\n\nmore  ',
      scenario: '\n\n@scenario@\n\n',
    })
  )
  assert.ok(!out.includes('\n\n\n'))
  assert.equal(out, out.trim())
  assert.ok(!/[ \t]+\n/.test(out))
  assert.ok(!out.includes('\r'))
  assert.ok(out.includes('@charDescription@\n\nmore'))
})

// ---------- normalizePart ----------

test('normalizePart：非对象 / 非法 id → null', () => {
  assert.equal(normalizePart(null), null)
  assert.equal(normalizePart(undefined), null)
  assert.equal(normalizePart('main'), null)
  assert.equal(normalizePart(42), null)
  assert.equal(normalizePart(true), null)
  assert.equal(normalizePart([]), null)
  assert.equal(normalizePart({}), null)
  assert.equal(normalizePart({ id: 'bogus' }), null)
  assert.equal(normalizePart({ id: '' }), null)
  assert.equal(normalizePart({ id: 5 }), null)
})

test('normalizePart：缺省值——enabled true、order 取默认表该 id 的 order、无 custom 键', () => {
  assert.deepEqual(normalizePart({ id: 'scenario' }), { id: 'scenario', enabled: true, order: 40 })
  assert.deepEqual(normalizePart({ id: 'main' }), { id: 'main', enabled: true, order: 0 })
  assert.deepEqual(normalizePart({ id: 'jailbreak' }), {
    id: 'jailbreak',
    enabled: true,
    order: 90,
  })
  assert.equal('custom' in normalizePart({ id: 'main' }), false)
})

test('normalizePart：order/enabled 兜底转换', () => {
  assert.equal(normalizePart({ id: 'persona', order: 7 }).order, 7)
  assert.equal(normalizePart({ id: 'persona', order: '25' }).order, 25)
  assert.equal(normalizePart({ id: 'persona', order: 'abc' }).order, 50)
  assert.equal(normalizePart({ id: 'persona', order: null }).order, 50)
  assert.equal(normalizePart({ id: 'persona', order: NaN }).order, 50)
  assert.equal(normalizePart({ id: 'persona', enabled: false }).enabled, false)
  assert.equal(normalizePart({ id: 'persona', enabled: 'false' }).enabled, false)
  assert.equal(normalizePart({ id: 'persona', enabled: 0 }).enabled, false)
  assert.equal(normalizePart({ id: 'persona', enabled: null }).enabled, true)
})

test('normalizePart：custom 非空才保留——trim、裁剪到 FIELD，空白/非字符串丢弃', () => {
  const long = normalizePart({ id: 'main', custom: 'x'.repeat(TAVERN_LIMITS.FIELD + 500) })
  assert.equal(long.custom.length, TAVERN_LIMITS.FIELD)
  assert.equal(normalizePart({ id: 'main', custom: ' hi ' }).custom, 'hi')
  assert.equal('custom' in normalizePart({ id: 'main', custom: '   ' }), false)
  assert.equal('custom' in normalizePart({ id: 'main', custom: 42 }), false)
  assert.equal('custom' in normalizePart({ id: 'main', custom: null }), false)
})

// ---------- normalizeTemplate ----------

test('normalizeTemplate：坏输入 → null（非对象 / 无 parts 数组）', () => {
  assert.equal(normalizeTemplate(null), null)
  assert.equal(normalizeTemplate(undefined), null)
  assert.equal(normalizeTemplate('x'), null)
  assert.equal(normalizeTemplate(42), null)
  assert.equal(normalizeTemplate([]), null)
  assert.equal(normalizeTemplate({}), null)
  assert.equal(normalizeTemplate({ parts: 'no' }), null)
  assert.equal(normalizeTemplate({ parts: {} }), null)
  assert.equal(normalizeTemplate([{ parts: [] }]), null)
})

test('normalizeTemplate：name 裁剪与兜底、id 保留/生成且唯一', () => {
  const bare = normalizeTemplate({ parts: [] })
  assert.equal(bare.name, 'Template')
  assert.equal(bare.id.startsWith('tpl-'), true)
  assert.deepEqual(bare.parts, [])
  const named = normalizeTemplate({ id: 'keep-me', name: ' My Template ', parts: [] })
  assert.equal(named.id, 'keep-me')
  assert.equal(named.name, 'My Template')
  const long = normalizeTemplate({ name: 'n'.repeat(200), parts: [] })
  assert.equal(long.name.length, TAVERN_LIMITS.TEMPLATE_NAME)
  assert.equal(normalizeTemplate({ name: '   ', parts: [] }).name, 'Template')
  assert.notEqual(normalizeTemplate({ parts: [] }).id, normalizeTemplate({ parts: [] }).id)
})

test('normalizeTemplate：parts 逐项归一化——坏项丢弃、同 id 去重保留第一个、总数 ≤10', () => {
  const t = normalizeTemplate({
    parts: [
      { id: 'main', order: 1 },
      null,
      'bad',
      7,
      { id: 'nope' },
      { id: 'main', order: 2, custom: 'second' },
      { id: 'scenario', custom: ' hi ' },
    ],
  })
  assert.deepEqual(
    t.parts.map((p) => p.id),
    ['main', 'scenario']
  )
  assert.equal(t.parts[0].order, 1)
  assert.equal('custom' in t.parts[0], false)
  assert.deepEqual(t.parts[1], { id: 'scenario', enabled: true, order: 40, custom: 'hi' })
  const many = []
  for (let i = 0; i < 3; i += 1) {
    for (const p of DEFAULT_CONTEXT_PARTS) {
      many.push({ id: p.id })
    }
  }
  assert.equal(normalizeTemplate({ parts: many }).parts.length, DEFAULT_CONTEXT_PARTS.length)
  assert.equal(normalizeTemplate({ parts: many }).parts.length, 10)
})

// ---------- defaultContextTemplate ----------

test('defaultContextTemplate：id/name 固定，parts 深拷贝 DEFAULT_CONTEXT_PARTS 且互不共享', () => {
  const snapshot = json(DEFAULT_CONTEXT_PARTS)
  const a = defaultContextTemplate()
  const b = defaultContextTemplate()
  assert.equal(a.id, 'default')
  assert.equal(a.name, 'Default')
  assert.deepEqual(a.parts, DEFAULT_CONTEXT_PARTS)
  assert.notEqual(a.parts, b.parts)
  assert.notEqual(a.parts[0], b.parts[0])
  a.parts[0].order = 999
  a.parts[0].enabled = false
  a.parts.push({ id: 'main', enabled: true, order: 1 })
  assert.deepEqual(DEFAULT_CONTEXT_PARTS, snapshot)
  assert.deepEqual(b.parts, snapshot)
})

// ---------- 编辑辅助（纯函数，不改入参） ----------

test('reorderParts：移动到目标位并按 0,10,20,… 重排 order，入参不动', () => {
  const parts = defaultContextTemplate().parts
  const snapshot = json(parts)
  const moved = reorderParts(parts, 'jailbreak', 0)
  assert.equal(moved[0].id, 'jailbreak')
  assert.equal(moved[1].id, 'main')
  assert.deepEqual(
    moved.map((p) => p.order),
    [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
  )
  const mid = reorderParts(parts, 'main', 4)
  assert.equal(mid[4].id, 'main')
  assert.equal(mid[0].id, 'worldBefore')
  assert.deepEqual(parts, snapshot)
  assert.notEqual(moved[0], parts[0])
})

test('reorderParts：越界钳制、小数 trunc、未找到 id 原样返回副本', () => {
  const parts = defaultContextTemplate().parts
  assert.equal(reorderParts(parts, 'main', 999)[9].id, 'main')
  assert.equal(reorderParts(parts, 'main', -5)[0].id, 'main')
  assert.equal(reorderParts(parts, 'main', 2.7)[2].id, 'main')
  assert.equal(reorderParts(parts, 'main', NaN)[0].id, 'main')
  const notFound = reorderParts(parts, 'no-such-id', 3)
  assert.deepEqual(notFound, parts)
  assert.notEqual(notFound, parts)
})

test('togglePart：只改目标部件的 enabled，返回新数组，入参不动', () => {
  const parts = defaultContextTemplate().parts
  const off = togglePart(parts, 'scenario', false)
  assert.equal(off.find((p) => p.id === 'scenario').enabled, false)
  assert.equal(parts.find((p) => p.id === 'scenario').enabled, true)
  assert.equal(off.find((p) => p.id === 'main').enabled, true)
  assert.notEqual(off, parts)
  assert.notEqual(
    off.find((p) => p.id === 'scenario'),
    parts.find((p) => p.id === 'scenario')
  )
  const on = togglePart(off, 'scenario', true)
  assert.equal(on.find((p) => p.id === 'scenario').enabled, true)
  const missing = togglePart(parts, 'no-such-id', false)
  assert.deepEqual(missing, parts)
})

test('setPartCustom：设置（trim+裁剪 FIELD）、空串删除字段、其它部件与入参不受影响', () => {
  const parts = defaultContextTemplate().parts
  const snapshot = json(parts)
  const withCustom = setPartCustom(parts, 'main', '  custom text  ')
  const main = withCustom.find((p) => p.id === 'main')
  assert.equal(main.custom, 'custom text')
  assert.equal(main.id, 'main')
  assert.equal(main.enabled, true)
  assert.equal(main.order, 0)
  assert.equal('custom' in withCustom.find((p) => p.id === 'scenario'), false)
  assert.deepEqual(parts, snapshot)
  const cleared = setPartCustom(withCustom, 'main', '')
  assert.equal('custom' in cleared.find((p) => p.id === 'main'), false)
  const blanked = setPartCustom(withCustom, 'main', '   ')
  assert.equal('custom' in blanked.find((p) => p.id === 'main'), false)
  const long = setPartCustom(parts, 'jailbreak', 'y'.repeat(TAVERN_LIMITS.FIELD + 10))
  assert.equal(long.find((p) => p.id === 'jailbreak').custom.length, TAVERN_LIMITS.FIELD)
})

test('movePart：下移/上移一格并回到原位，边界不动，order 重算', () => {
  const parts = defaultContextTemplate().parts
  const snapshot = json(parts)
  const down = movePart(parts, 'main', 1)
  assert.deepEqual(down.map((p) => p.id).slice(0, 3), ['worldBefore', 'main', 'charDescription'])
  assert.deepEqual(
    down.map((p) => p.order),
    [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
  )
  const up = movePart(down, 'main', -1)
  assert.deepEqual(
    up.map((p) => p.id),
    parts.map((p) => p.id)
  )
  const firstUp = movePart(parts, 'main', -1)
  assert.equal(firstUp[0].id, 'main')
  const lastDown = movePart(parts, 'jailbreak', 1)
  assert.equal(lastDown[9].id, 'jailbreak')
  const missing = movePart(parts, 'no-such-id', 1)
  assert.deepEqual(missing, parts)
  assert.deepEqual(parts, snapshot)
})

// ---------- PART_LABELS ----------

test('PART_LABELS：10 个部件全覆盖、非空字符串，规格样例标签精确匹配', () => {
  assert.equal(PART_LABELS.charDescription, 'Character Description')
  assert.equal(PART_LABELS.worldBefore, 'World Info (Before)')
  for (const p of DEFAULT_CONTEXT_PARTS) {
    assert.equal(typeof PART_LABELS[p.id], 'string')
    assert.ok(PART_LABELS[p.id].length > 0)
  }
  assert.equal(Object.keys(PART_LABELS).length, DEFAULT_CONTEXT_PARTS.length)
})
