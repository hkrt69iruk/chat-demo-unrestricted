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
  DEFAULT_TAVERN_TEMPLATE,
  EMPTY_EXAMPLE_PLACEHOLDER,
  assembleCardPrompt,
  buildGreetingText,
  cardToRolePrompt,
  collapseBlankLines,
  findUnknownMarkers,
  injectAtDepth,
} = await import('../src/services/tavern/prompt.ts')
const { TAVERN_TEMPLATE_MARKERS } = await import('../src/services/tavern/types.ts')

const card = {
  name: '白露',
  description: '雨巷尽头的伞匠，左手是黄铜义肢。',
  personality: '寡言，记仇，对桂花糕毫无抵抗力。',
  scenario: '梅雨季的最后一夜，伞铺即将打烊。',
  mesExample: '<START>\n白露：进来，别站在雨里。\n沈砚：打扰了。',
}

const fullCard = {
  id: 'card-1',
  spec: 'v2',
  firstMes: '进来，别站在雨里。',
  alternateGreetings: ['你又来了。', '伞只剩一把了。'],
  mesExample: card.mesExample,
  systemPrompt: '',
  creatorNotes: '',
  tags: ['古风'],
  avatar: '',
  createdAt: 1,
  updatedAt: 1,
}

test('DEFAULT_TAVERN_TEMPLATE：覆盖契约里的全部标记', () => {
  for (const marker of TAVERN_TEMPLATE_MARKERS) {
    assert.equal(DEFAULT_TAVERN_TEMPLATE.includes(marker), true, `缺少标记 ${marker}`)
  }
  assert.equal(DEFAULT_TAVERN_TEMPLATE.includes('{{persona}}'), true)
  assert.deepEqual(findUnknownMarkers(DEFAULT_TAVERN_TEMPLATE), [])
})

test('assembleCardPrompt：全标记替换，{{char}} 留给宏层', () => {
  const template =
    'D={{description}}|P={{personality}}|S={{scenario}}|M={{mesExamples}}|W={{worldBefore}}|X={{persona}}|C={{char}}|U={{user}}'
  const out = assembleCardPrompt({
    template,
    card,
    worldText: '南巷：终年落雨。',
    persona: '怕水的程序员',
    userName: '沈砚',
  })
  assert.equal(
    out,
    `D=${card.description}|P=${card.personality}|S=${card.scenario}|M=${card.mesExample}|W=南巷：终年落雨。|X=怕水的程序员|C={{char}}|U=沈砚`,
  )
})

test('assembleCardPrompt：示例对话为空时占位，重复标记全量替换', () => {
  const out = assembleCardPrompt({
    template: '一处 {{description}} 二处 {{description}}；例：{{mesExamples}}',
    card: { ...card, mesExample: '   ' },
    userName: '',
  })
  assert.match(out, new RegExp(`例：${EMPTY_EXAMPLE_PLACEHOLDER}`))
  assert.equal(out.split(card.description).length - 1, 2)
  assert.equal(out.includes('{{mesExamples}}'), false)
})

test('assembleCardPrompt：worldText 为空时清空标记并归一多余空行', () => {
  const out = assembleCardPrompt({ template: DEFAULT_TAVERN_TEMPLATE, card, userName: '' })
  assert.equal(out.includes('{{worldBefore}}'), false)
  assert.equal(out.includes('{{persona}}'), false)
  assert.equal(/\n{3,}/.test(out), false)
  assert.equal(/[ \t]+\n/.test(out), false)
  assert.equal(out.startsWith('You are {{char}}'), true)
  assert.equal(out.includes(card.description), true)
  assert.equal(out.includes(card.mesExample), true)
})

test('assembleCardPrompt：persona 与 userName 的行为', () => {
  const withPersona = assembleCardPrompt({
    template: DEFAULT_TAVERN_TEMPLATE,
    card,
    worldText: '世界观 A\n世界观 B',
    persona: '习惯把伞反着拿的人',
    userName: '沈砚',
  })
  assert.match(withPersona, /习惯把伞反着拿的人/)
  assert.match(withPersona, /世界观 A/)
  assert.equal(withPersona.includes('{{user}}'), false)
  assert.equal(withPersona.includes('沈砚 steers'), true)
  assert.equal(withPersona.includes('{{char}}'), true)
  const bare = assembleCardPrompt({ template: DEFAULT_TAVERN_TEMPLATE, card, userName: '  ' })
  assert.equal(bare.includes('{{user}}'), true)
})

test('assembleCardPrompt：模板漏写 {{char}} 时用卡名补身份行', () => {
  const bare = assembleCardPrompt({
    template: '设定：{{description}}\n\n\n场景：{{scenario}}',
    card,
    userName: '',
  })
  assert.equal(bare.startsWith('You are 白露.'), true)
  assert.equal(bare.includes('设定：'), true)
  const named = assembleCardPrompt({ template: '白露的独白：{{description}}', card, userName: '' })
  assert.equal(named.includes('You are'), false)
  const withMarker = assembleCardPrompt({ template: '你是{{char}}：{{description}}', card, userName: '' })
  assert.equal(withMarker.startsWith('你是{{char}}'), true)
})

test('assembleCardPrompt：空模板回落默认模板；collapseBlankLines 行为', () => {
  const fallback = assembleCardPrompt({ template: '   ', card, userName: '' })
  assert.equal(fallback.includes('# Writing the reply'), true)
  assert.equal(collapseBlankLines('  a \n\n\n\nb\n\n\n'), 'a\n\nb')
  assert.equal(collapseBlankLines('\r\nx\r\n\r\n\r\ny'), 'x\n\ny')
})

test('injectAtDepth：depth 1 / 2 / 精确落位', () => {
  const messages = [
    { role: 'system', content: 'S' },
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u2' },
  ]
  const makeFresh = (content, role) => ({ role, content })
  assert.deepEqual(
    injectAtDepth(messages, { content: 'NOTE', depth: 1 }, makeFresh).map((m) => m.content),
    ['S', 'u1', 'a1', 'NOTE', 'u2'],
  )
  assert.deepEqual(
    injectAtDepth(messages, { content: 'NOTE', depth: 2 }, makeFresh).map((m) => m.content),
    ['S', 'u1', 'NOTE', 'a1', 'u2'],
  )
  assert.deepEqual(
    injectAtDepth(messages, { content: 'NOTE', depth: 3 }, makeFresh).map((m) => m.content),
    ['S', 'NOTE', 'u1', 'a1', 'u2'],
  )
})

test('injectAtDepth：越界钳到队首之后，非法 depth 按 1', () => {
  const messages = [
    { role: 'system', content: 'S' },
    { role: 'user', content: 'u1' },
  ]
  const makeFresh = (content, role) => ({ role, content })
  for (const depth of [4, 20, 999]) {
    assert.deepEqual(
      injectAtDepth(messages, { content: 'NOTE', depth }, makeFresh).map((m) => m.content),
      ['S', 'NOTE', 'u1'],
      `depth=${depth}`,
    )
  }
  for (const depth of [0, -3, NaN, undefined]) {
    assert.deepEqual(
      injectAtDepth(messages, { content: 'NOTE', depth }, makeFresh).map((m) => m.content),
      ['S', 'NOTE', 'u1'],
      `depth=${depth}`,
    )
  }
  assert.deepEqual(injectAtDepth([], { content: 'NOTE', depth: 5 }, makeFresh), [
    { role: 'system', content: 'NOTE' },
  ])
})

test('injectAtDepth：role 兜底、makeFresh 收到内容、不改动的入参与空注记', () => {
  const seen = []
  const makeFresh = (content, role) => {
    seen.push([content, role])
    return { role, content, id: 'fresh-1' }
  }
  const messages = [
    { role: 'system', content: 'S' },
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: 'a1' },
  ]
  const snapshot = JSON.parse(JSON.stringify(messages))
  const out = injectAtDepth(messages, { content: '深注记', role: 'assistant', depth: 1 }, makeFresh)
  assert.deepEqual(seen, [['深注记', 'assistant']])
  assert.equal(out[2].id, 'fresh-1')
  assert.equal(out.length, 4)
  assert.deepEqual(messages, snapshot)
  const skipped = injectAtDepth(messages, { content: '   ', depth: 1 }, makeFresh)
  assert.deepEqual(skipped, snapshot)
  assert.notEqual(skipped, messages)
  assert.deepEqual(seen, [['深注记', 'assistant']])
  assert.deepEqual(
    injectAtDepth(messages, { content: 'X', depth: 1 }, (content) => ({ role: 'system', content }))[2],
    { role: 'system', content: 'X' },
  )
})

test('cardToRolePrompt：含卡名与设定，{{char}} 落定、{{user}} 留给宏层', () => {
  const out = cardToRolePrompt({ ...fullCard, ...card })
  assert.equal(out.includes('You are 白露'), true)
  assert.equal(out.includes('{{char}}'), false)
  assert.equal(out.includes('{{user}}'), true)
  assert.equal(out.includes(card.description), true)
  assert.equal(out.includes(card.personality), true)
  assert.equal(out.includes(card.scenario), true)
  assert.equal(out.includes(card.mesExample), true)
  assert.equal(out.includes('{{description}}'), false)
  const withWorld = cardToRolePrompt({ ...fullCard, ...card }, '南巷终年落雨')
  assert.match(withWorld, /南巷终年落雨/)
  const overridden = cardToRolePrompt({
    ...fullCard,
    ...card,
    systemPrompt: '扮演 {{char}}。{{description}}｜{{user}}',
  })
  assert.equal(overridden, '扮演 白露。' + card.description + '｜{{user}}')
})

test('buildGreetingText：索引钳制与空输入', () => {
  const greetings = ['第一', '第二', '第三']
  assert.equal(buildGreetingText(greetings, 0), '第一')
  assert.equal(buildGreetingText(greetings, 1), '第二')
  assert.equal(buildGreetingText(greetings, 2), '第三')
  assert.equal(buildGreetingText(greetings, 9), '第三')
  assert.equal(buildGreetingText(greetings, -4), '第一')
  assert.equal(buildGreetingText(greetings, NaN), '第一')
  assert.equal(buildGreetingText(greetings, undefined), '第一')
  assert.equal(buildGreetingText(greetings, 1.7), '第二')
  assert.equal(buildGreetingText([], 0), '')
  assert.equal(buildGreetingText([null, '只有这条'], 0), '只有这条')
  assert.equal(
    buildGreetingText([fullCard.firstMes, ...fullCard.alternateGreetings], fullCard.alternateGreetings.length + 5),
    '伞只剩一把了。',
  )
})

test('findUnknownMarkers：识别未知标记并去重', () => {
  assert.deepEqual(
    findUnknownMarkers('{{description}} {{char}} {{bogus}} {{lastmessage}} {{bogus}} {{ bogus }}'),
    ['{{bogus}}', '{{lastmessage}}'],
  )
  assert.deepEqual(findUnknownMarkers(''), [])
  assert.deepEqual(findUnknownMarkers('{{persona}}'), [])
})
