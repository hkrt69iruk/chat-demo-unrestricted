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
  normalizeRegexScript,
  compileRegex,
  renderSubstitute,
  applyRegexToText,
  depthInRange,
  applyPromptRegex,
  applyResponseRegex,
  regexScriptSummary,
} = await import('../src/services/tavern/regex.ts')

/** 固定宏上下文（renderSubstitute / apply* 全部用它验证宏） */
const ctx = {
  charName: 'Aria',
  userName: 'Bob',
  persona: '冷静的剑士',
  scenario: '雨夜的酒馆',
  lastMessage: '最后一句话',
}

/** 脚本夹具：字段全给，测试只覆盖关心的项 */
const script = (over = {}) => ({
  id: 'rx-fixture',
  name: 'fixture',
  enabled: true,
  pattern: 'a',
  flags: 'g',
  substitute: 'b',
  scope: 'both',
  placement: 'promptSend',
  minDepth: -1,
  maxDepth: -1,
  matchWholeMessage: false,
  ...over,
})

const run = (text, scripts, scope = 'prompt') => applyRegexToText(text, scripts, { scope, ctx })

// ---------- normalizeRegexScript ----------

test('normalize：合法脚本逐字段保留', () => {
  const raw = {
    id: 'rx-1',
    name: '去口癖',
    enabled: false,
    pattern: 'foo(\\d+)',
    flags: 'gi',
    substitute: 'bar$1',
    scope: 'prompt',
    placement: 'display',
    minDepth: 1,
    maxDepth: 3,
    matchWholeMessage: true,
  }
  assert.deepEqual(normalizeRegexScript(raw), raw)
  assert.deepEqual(normalizeRegexScript({ ...raw, scope: 'response' }), {
    ...raw,
    scope: 'response',
  })
})

test('normalize：缺省字段回落（enabled=true / both / promptSend / 深度-1 / 不整条匹配）', () => {
  const hit = normalizeRegexScript({ pattern: 'x' })
  assert.equal(hit.name, '')
  assert.equal(hit.enabled, true)
  assert.equal(hit.pattern, 'x')
  assert.equal(hit.flags, '')
  assert.equal(hit.substitute, '')
  assert.equal(hit.scope, 'both')
  assert.equal(hit.placement, 'promptSend')
  assert.equal(hit.minDepth, -1)
  assert.equal(hit.maxDepth, -1)
  assert.equal(hit.matchWholeMessage, false)
  assert.ok(hit.id.startsWith('rx-'), `id 应以 rx- 开头: ${hit.id}`)
})

test('normalize：pattern 非字符串 / 空 / 纯空白 → null，非对象输入 → null', () => {
  for (const bad of ['', '   ', '\n\t ', undefined, null, 123, {}, [], true, Symbol('s')]) {
    assert.equal(normalizeRegexScript({ pattern: bad }), null, `pattern=${String(bad)} 应判非法`)
  }
  for (const bad of [null, undefined, 'text', 42, true, NaN, () => {}]) {
    assert.equal(normalizeRegexScript(bad), null, `非对象输入应返回 null: ${String(bad)}`)
  }
  // 有 pattern 的数组仍按对象处理（trim 判空只看 pattern 本身）
  assert.equal(normalizeRegexScript({ pattern: ' x ', flags: 'g' }).pattern, ' x ')
})

test('normalize：flags 只留 gimsuy、按首次出现去重、脏值丢弃', () => {
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: 'gig' }).flags, 'gi')
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: 'gimsuygimsuy' }).flags, 'gimsuy')
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: 'ugy' }).flags, 'ugy')
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: 'GIMSUY' }).flags, '')
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: 'dqpaz' }).flags, '')
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: 123 }).flags, '')
  assert.equal(normalizeRegexScript({ pattern: 'a', flags: null }).flags, '')
  assert.equal(normalizeRegexScript({ pattern: 'a' }).flags, '')
})

test('normalize：深度钳到 0..DEPTH_MAX，-1 保留「不限」，缺省按 -1', () => {
  assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: 999 }).minDepth, 20)
  assert.equal(normalizeRegexScript({ pattern: 'a', maxDepth: 999 }).maxDepth, 20)
  assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: -99 }).minDepth, 0)
  assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: 2.4 }).minDepth, 2)
  assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: 2.6 }).minDepth, 3)
  assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: '3' }).minDepth, 3)
  assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: -1 }).minDepth, -1)
  assert.equal(normalizeRegexScript({ pattern: 'a', maxDepth: 0 }).maxDepth, 0)
  for (const bad of [undefined, null, '', 'x', NaN, Infinity, {}]) {
    assert.equal(normalizeRegexScript({ pattern: 'a', minDepth: bad }).minDepth, -1)
    assert.equal(normalizeRegexScript({ pattern: 'a', maxDepth: bad }).maxDepth, -1)
  }
})

test('normalize：scope / placement 非法回落 both / promptSend', () => {
  for (const bad of ['foo', 'PROMPT', 'Prompt', '', null, undefined, 1, {}]) {
    assert.equal(normalizeRegexScript({ pattern: 'a', scope: bad }).scope, 'both')
    assert.equal(normalizeRegexScript({ pattern: 'a', placement: bad }).placement, 'promptSend')
  }
  assert.equal(normalizeRegexScript({ pattern: 'a', scope: 'prompt' }).scope, 'prompt')
  assert.equal(normalizeRegexScript({ pattern: 'a', scope: 'response' }).scope, 'response')
  assert.equal(normalizeRegexScript({ pattern: 'a', scope: 'both' }).scope, 'both')
  assert.equal(normalizeRegexScript({ pattern: 'a', placement: 'display' }).placement, 'display')
  assert.equal(
    normalizeRegexScript({ pattern: 'a', placement: 'promptSend' }).placement,
    'promptSend'
  )
})

test('normalize：id 缺省自动生成且唯一，给了 id 就保留', () => {
  const a = normalizeRegexScript({ pattern: 'x' })
  const b = normalizeRegexScript({ pattern: 'x' })
  assert.match(a.id, /^rx-[0-9a-z]+$/)
  assert.notEqual(a.id, b.id)
  assert.equal(normalizeRegexScript({ pattern: 'x', id: 'rx-keep' }).id, 'rx-keep')
  assert.equal(normalizeRegexScript({ pattern: 'x', id: 123 }).id, '123')
  assert.ok(normalizeRegexScript({ pattern: 'x', id: '' }).id.startsWith('rx-'))
  assert.ok(normalizeRegexScript({ pattern: 'x', id: null }).id.startsWith('rx-'))
})

test('normalize：pattern / substitute / name 按上限裁剪', () => {
  const long = normalizeRegexScript({
    pattern: 'a'.repeat(2500),
    substitute: 's'.repeat(5000),
    name: 'n'.repeat(300),
  })
  assert.equal(long.pattern.length, 2000)
  assert.equal(long.substitute.length, 4000)
  assert.equal(long.name.length, 200)
  assert.equal(normalizeRegexScript({ pattern: 'a', substitute: 42 }).substitute, '42')
  assert.equal(normalizeRegexScript({ pattern: 'a', substitute: null }).substitute, '')
})

test('normalize：布尔字段兜底（enabled 缺省 true，matchWholeMessage 缺省 false）', () => {
  assert.equal(normalizeRegexScript({ pattern: 'a', enabled: false }).enabled, false)
  assert.equal(normalizeRegexScript({ pattern: 'a', enabled: 'false' }).enabled, false)
  assert.equal(normalizeRegexScript({ pattern: 'a', enabled: 0 }).enabled, false)
  assert.equal(normalizeRegexScript({ pattern: 'a', enabled: 'yes' }).enabled, true)
  assert.equal(normalizeRegexScript({ pattern: 'a', matchWholeMessage: 1 }).matchWholeMessage, true)
  assert.equal(
    normalizeRegexScript({ pattern: 'a', matchWholeMessage: 'true' }).matchWholeMessage,
    true
  )
  assert.equal(
    normalizeRegexScript({ pattern: 'a', matchWholeMessage: null }).matchWholeMessage,
    false
  )
})

// ---------- compileRegex ----------

test('compileRegex：按 pattern + flags 构造，不强加 g', () => {
  const g = compileRegex(script({ pattern: 'a+', flags: 'g' }))
  assert.equal(g.source, 'a+')
  assert.equal(g.flags, 'g')
  assert.equal(g.global, true)
  const noG = compileRegex(script({ pattern: 'a+', flags: '' }))
  assert.equal(noG.global, false)
  assert.equal(noG.flags, '')
  const im = compileRegex(script({ pattern: 'x', flags: 'im' }))
  assert.equal(im.ignoreCase, true)
  assert.equal(im.multiline, true)
})

test('compileRegex：非法正则返回 null 而不抛', () => {
  for (const bad of ['(', '[a-', '*', 'a{2,1}', '\\', '(?<x>a)(?<x>b)']) {
    assert.equal(compileRegex(script({ pattern: bad })), null, `应判非法: ${bad}`)
  }
  assert.equal(compileRegex(script({ pattern: '' })), null)
  assert.equal(compileRegex({}), null)
  assert.equal(compileRegex(null), null)
  assert.equal(compileRegex(undefined), null)
})

test('compileRegex：脏 flags 被过滤掉而不是直接抛，合法部分保留', () => {
  const hit = compileRegex(script({ pattern: 'a', flags: 'gq' }))
  assert.equal(hit.flags, 'g')
  assert.equal(compileRegex(script({ pattern: 'a', flags: 'G' })).flags, '')
})

test('compileRegex：matchWholeMessage 用 ^(?:pattern)$ 锚定整条', () => {
  const re = compileRegex(script({ pattern: 'hello', flags: 'g', matchWholeMessage: true }))
  assert.equal(re.source, '^(?:hello)$')
  const group = compileRegex(script({ pattern: 'a|b', flags: 'g', matchWholeMessage: true }))
  assert.equal(group.source, '^(?:a|b)$')
  // 捕获组序号不被包裹层占用：$1 仍指向用户写的组
  const cap = compileRegex(script({ pattern: '(\\w+) (\\w+)', matchWholeMessage: true }))
  assert.equal('hi bob'.replace(cap, '$2-$1'), 'bob-hi')
})

test('compileRegex + 替换：整条匹配才替换，子串不命中；m 标志按行锚定', () => {
  const whole = [script({ pattern: 'hello', flags: 'g', substitute: 'X', matchWholeMessage: true })]
  assert.equal(run('hello', whole), 'X')
  assert.equal(run('say hello now', whole), 'say hello now')
  assert.equal(run('hellohello', whole), 'hellohello')
  assert.equal(run('hello\nworld', whole), 'hello\nworld')
  const multi = [
    script({
      pattern: 'hello',
      flags: 'gm',
      substitute: 'X',
      matchWholeMessage: true,
    }),
  ]
  assert.equal(run('hello\nworld', multi), 'X\nworld')
  assert.equal(run('say hello\nhello', multi), 'say hello\nX')
  // 关掉 matchWholeMessage 就是普通子串替换
  const sub = [script({ pattern: 'hello', flags: 'g', substitute: 'X' })]
  assert.equal(run('say hello now', sub), 'say X now')
})

// ---------- renderSubstitute ----------

test('renderSubstitute：宏按 ctx 渲染（含嵌套与大小写不敏感）', () => {
  assert.equal(renderSubstitute('{{user}} → {{char}}', ctx), 'Bob → Aria')
  assert.equal(renderSubstitute('{{ USER }} said hi', ctx), 'Bob said hi')
  assert.equal(renderSubstitute('{{upper::{{char}}}}!', ctx), 'ARIA!')
  assert.equal(renderSubstitute('{{scenario}}', ctx), '雨夜的酒馆')
  assert.equal(renderSubstitute('{{nope}}', ctx), '{{nope}}')
  assert.equal(renderSubstitute('{{user}}', { charName: '', userName: '' }), '')
})

test('renderSubstitute：$1 / $& / $$ 等反向引用不被宏渲染破坏', () => {
  assert.equal(renderSubstitute('$1 $2 $& $` $$ $10', ctx), '$1 $2 $& $` $$ $10')
  assert.equal(renderSubstitute('{{user}}:$1', ctx), 'Bob:$1')
  assert.equal(renderSubstitute('', ctx), '')
  assert.equal(renderSubstitute(null, ctx), '')
  assert.equal(renderSubstitute(undefined, ctx), '')
  assert.equal(renderSubstitute('plain', undefined), 'plain')
})

test('renderSubstitute + replace：宏与反向引用混用', () => {
  const scripts = [script({ pattern: 'hi (\\w+)', flags: 'g', substitute: '{{user}} said $1' })]
  assert.equal(run('hi world', scripts), 'Bob said world')
  const whole = [script({ pattern: '\\s+', flags: 'g', substitute: '{{space}}' })]
  assert.equal(run('a  b', whole), 'a b')
  const dollar = [script({ pattern: 'x', flags: 'g', substitute: '$$&$&' })]
  assert.equal(run('x', dollar), '$&x')
})

// ---------- applyRegexToText ----------

test('applyRegexToText：单脚本替换，g 全替换、无 g 只替换首个', () => {
  assert.equal(run('foo foo', [script({ pattern: 'foo', substitute: 'bar' })]), 'bar bar')
  assert.equal(
    run('foo foo', [script({ pattern: 'foo', flags: '', substitute: 'bar' })]),
    'bar foo'
  )
  assert.equal(run('AAA', [script({ pattern: 'a', flags: 'gi', substitute: 'b' })]), 'bbb')
  assert.equal(run('no match', [script({ pattern: 'zzz' })]), 'no match')
})

test('applyRegexToText：多脚本链式，顺序决定结果', () => {
  const ab = script({ id: 'ab', pattern: 'a', substitute: 'b' })
  const bc = script({ id: 'bc', pattern: 'b', substitute: 'c' })
  assert.equal(run('a a', [ab, bc]), 'c c')
  assert.equal(run('a a', [bc, ab]), 'b b')
  const three = [
    script({ pattern: 'one', substitute: 'two' }),
    script({ pattern: 'two', substitute: 'three' }),
    script({ pattern: 'three', substitute: '3' }),
  ]
  assert.equal(run('one', three), '3')
})

test('applyRegexToText：scope 过滤（prompt 脚本不作用于 response，反之亦然）', () => {
  const promptOnly = [script({ pattern: 'x', substitute: 'P', scope: 'prompt' })]
  const responseOnly = [script({ pattern: 'x', substitute: 'R', scope: 'response' })]
  assert.equal(run('x', promptOnly, 'prompt'), 'P')
  assert.equal(run('x', promptOnly, 'response'), 'x')
  assert.equal(run('x', responseOnly, 'response'), 'R')
  assert.equal(run('x', responseOnly, 'prompt'), 'x')
})

test('applyRegexToText：scope=both 同时作用两侧', () => {
  const both = [script({ pattern: 'x', substitute: 'B', scope: 'both' })]
  assert.equal(run('x', both, 'prompt'), 'B')
  assert.equal(run('x', both, 'response'), 'B')
  // scope 脏值不覆盖任何一侧（归一化才是入口）
  const dirty = [script({ pattern: 'x', substitute: 'D', scope: 'anything' })]
  assert.equal(run('x', dirty, 'prompt'), 'x')
  assert.equal(run('x', dirty, 'response'), 'x')
})

test('applyRegexToText：enabled=false 跳过', () => {
  const off = [script({ pattern: 'x', substitute: 'Y', enabled: false })]
  assert.equal(run('x', off), 'x')
  const mixed = [
    script({ pattern: 'x', substitute: 'Y', enabled: false }),
    script({ pattern: 'x', substitute: 'Z', enabled: true }),
  ]
  assert.equal(run('x', mixed), 'Z')
})

test('applyRegexToText：非法正则整条跳过、不抛，其余脚本照常', () => {
  const scripts = [
    script({ pattern: '(', substitute: 'BAD' }),
    script({ pattern: 'a', substitute: 'ok' }),
    script({ pattern: '', substitute: 'BAD' }),
    null,
    script({ pattern: 'ok', flags: 'g', substitute: 'done' }),
  ]
  assert.equal(run('a', scripts), 'done')
})

test('applyRegexToText：空 / 非法 text 与空脚本列表直接返回', () => {
  const one = [script({ pattern: 'a', substitute: 'b' })]
  assert.equal(run('', one), '')
  assert.equal(applyRegexToText(null, one, { scope: 'prompt', ctx }), '')
  assert.equal(applyRegexToText(42, one, { scope: 'prompt', ctx }), '')
  assert.equal(applyRegexToText(undefined, one, { scope: 'response', ctx }), '')
  assert.equal(run('abc', []), 'abc')
  assert.equal(applyRegexToText('abc', null, { scope: 'prompt', ctx }), 'abc')
  // opts 缺 scope 时按 prompt 处理（脚本 scope=both 仍然命中）
  assert.equal(applyRegexToText('abc', one, {}), 'bbc')
})

test('applyRegexToText：省略 ctx 时宏渲染为空串，不抛异常', () => {
  const scripts = [script({ pattern: 'NAME', flags: 'g', substitute: '{{user}}' })]
  assert.equal(applyRegexToText('NAME', scripts, { scope: 'prompt' }), '')
  assert.equal(applyRegexToText('NAME', scripts, { scope: 'prompt', ctx }), 'Bob')
})

// ---------- depthInRange ----------

test('depthInRange：min/max 均为 -1 时不限深度', () => {
  const open = script({ minDepth: -1, maxDepth: -1 })
  for (const depth of [0, 1, 7, 20, 999]) {
    assert.equal(depthInRange(depth, open), true, `depth=${depth} 应命中`)
  }
})

test('depthInRange：闭区间边界命中，越界不命中', () => {
  const range = script({ minDepth: 1, maxDepth: 3 })
  assert.equal(depthInRange(0, range), false)
  assert.equal(depthInRange(1, range), true)
  assert.equal(depthInRange(2, range), true)
  assert.equal(depthInRange(3, range), true)
  assert.equal(depthInRange(4, range), false)
  const single = script({ minDepth: 2, maxDepth: 2 })
  assert.equal(depthInRange(1, single), false)
  assert.equal(depthInRange(2, single), true)
  assert.equal(depthInRange(3, single), false)
})

test('depthInRange：单侧不限 + 倒挂区间 + 非法 depth', () => {
  const maxOnly = script({ minDepth: -1, maxDepth: 2 })
  assert.equal(depthInRange(0, maxOnly), true)
  assert.equal(depthInRange(2, maxOnly), true)
  assert.equal(depthInRange(3, maxOnly), false)
  const minOnly = script({ minDepth: 2, maxDepth: -1 })
  assert.equal(depthInRange(1, minOnly), false)
  assert.equal(depthInRange(2, minOnly), true)
  assert.equal(depthInRange(99, minOnly), true)
  const inverted = script({ minDepth: 5, maxDepth: 1 })
  assert.equal(depthInRange(3, inverted), false)
  for (const bad of [NaN, Infinity, -Infinity, '1', null, undefined]) {
    assert.equal(depthInRange(bad, maxOnly), false, `非法 depth 应为 false: ${String(bad)}`)
  }
  assert.equal(depthInRange(0, null), false)
})

// ---------- applyPromptRegex ----------

/** 5 条对话：user 在 0/2/4，深度依次 4/2/0 */
const chat = () => [
  { role: 'user', content: 'a', name: 'u0' },
  { role: 'assistant', content: 'a', name: 'a1' },
  { role: 'user', content: 'a', name: 'u2' },
  { role: 'assistant', content: 'a', name: 'a3' },
  { role: 'user', content: 'a', name: 'u4' },
]

test('applyPromptRegex：只改 user，assistant / system 内容与引用都不动', () => {
  const messages = [
    { role: 'system', content: 'x' },
    { role: 'user', content: 'x' },
    { role: 'assistant', content: 'x' },
  ]
  const out = applyPromptRegex(messages, [script({ pattern: 'x', substitute: 'Y' })], ctx)
  assert.deepEqual(
    out.map((m) => m.content),
    ['x', 'Y', 'x']
  )
  assert.equal(out[0], messages[0])
  assert.equal(out[2], messages[2])
  assert.notEqual(out[1], messages[1])
})

test('applyPromptRegex：深度按「距最后一条」计算，最后一条 depth=0', () => {
  const onlyNewest = [script({ pattern: 'a', substitute: 'N', maxDepth: 0 })]
  const out = applyPromptRegex(chat(), onlyNewest, ctx)
  assert.deepEqual(
    out.map((m) => m.content),
    ['a', 'a', 'a', 'a', 'N']
  )
  const onlyDepth2 = [script({ pattern: 'a', substitute: 'D2', minDepth: 2, maxDepth: 2 })]
  assert.deepEqual(
    applyPromptRegex(chat(), onlyDepth2, ctx).map((m) => m.content),
    ['a', 'a', 'D2', 'a', 'a']
  )
  const fromDepth1 = [script({ pattern: 'a', substitute: 'F', minDepth: 1 })]
  assert.deepEqual(
    applyPromptRegex(chat(), fromDepth1, ctx).map((m) => m.content),
    ['F', 'a', 'F', 'a', 'a']
  )
})

test('applyPromptRegex：不改入参（原数组、原对象、原字段全保留）', () => {
  const messages = chat()
  const before = JSON.parse(JSON.stringify(messages))
  const out = applyPromptRegex(
    messages,
    [script({ pattern: 'a', flags: 'g', substitute: 'Q' })],
    ctx
  )
  assert.notEqual(out, messages)
  assert.deepEqual(messages, before)
  assert.deepEqual(out[4], { role: 'user', content: 'Q', name: 'u4' })
  assert.equal(messages[4].content, 'a')
  assert.equal(out.length, messages.length)
})

test('applyPromptRegex：无匹配脚本时仍返回新数组，元素引用不变', () => {
  const messages = chat()
  const displayOnly = [script({ pattern: 'a', substitute: 'X', placement: 'display' })]
  const out = applyPromptRegex(messages, displayOnly, ctx)
  assert.notEqual(out, messages)
  assert.deepEqual(out, messages)
  for (let i = 0; i < messages.length; i += 1) {
    assert.equal(out[i], messages[i])
  }
  assert.deepEqual(applyPromptRegex([], [script()], ctx), [])
  assert.deepEqual(applyPromptRegex(null, [script()], ctx), [])
})

test('applyPromptRegex：多脚本按序链式，各自判深度', () => {
  const messages = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'a' },
    { role: 'user', content: 'a' },
  ]
  const scripts = [
    script({ id: 's1', pattern: 'a', substitute: 'b', minDepth: -1, maxDepth: -1 }),
    script({ id: 's2', pattern: 'b', substitute: 'c', minDepth: 2, maxDepth: -1 }),
  ]
  const out = applyPromptRegex(messages, scripts, ctx)
  assert.deepEqual(
    out.map((m) => m.content),
    ['c', 'a', 'b']
  )
})

test('applyPromptRegex：placement=display / scope=response / enabled=false 都不参与出站改写', () => {
  const messages = [{ role: 'user', content: 'a' }]
  const off = [
    script({ pattern: 'a', substitute: 'X', placement: 'display' }),
    script({ pattern: 'a', substitute: 'X', scope: 'response' }),
    script({ pattern: 'a', substitute: 'X', enabled: false }),
  ]
  assert.deepEqual(
    applyPromptRegex(messages, off, ctx).map((m) => m.content),
    ['a']
  )
  const on = [
    script({ pattern: 'a', substitute: 'P', scope: 'prompt' }),
    script({ pattern: 'P', substitute: 'B', scope: 'both' }),
  ]
  assert.deepEqual(
    applyPromptRegex(messages, on, ctx).map((m) => m.content),
    ['B']
  )
})

test('applyPromptRegex：替换模板里的宏生效，非法正则跳过', () => {
  const messages = [
    { role: 'user', content: 'me' },
    { role: 'user', content: 'bad' },
  ]
  const scripts = [
    script({ pattern: '(', substitute: 'X' }),
    script({ pattern: 'me', flags: 'g', substitute: '{{user}}+{{char}}' }),
  ]
  assert.deepEqual(
    applyPromptRegex(messages, scripts, ctx).map((m) => m.content),
    ['Bob+Aria', 'bad']
  )
})

// ---------- applyResponseRegex ----------

test('applyResponseRegex：response 与 both 生效，prompt 不生效，placement 不参与过滤', () => {
  const scripts = [
    script({ id: 'r', pattern: '</?think>', flags: 'g', substitute: '', scope: 'response' }),
    script({ id: 'b', pattern: 'Aria', flags: 'g', substitute: '{{char}}!', scope: 'both' }),
    script({ id: 'p', pattern: 'Bob', flags: 'g', substitute: 'NOPE', scope: 'prompt' }),
    script({ id: 'd', pattern: 'x', flags: 'g', substitute: 'D', placement: 'display' }),
    script({ id: 'off', pattern: 'keep', flags: 'g', substitute: 'GONE', enabled: false }),
  ]
  const out = applyResponseRegex('<think>Aria</think> Bob x keep', scripts, ctx)
  assert.equal(out, 'Aria! Bob D keep')
  assert.equal(applyResponseRegex('abc', [], ctx), 'abc')
  assert.equal(applyResponseRegex('', scripts, ctx), '')
  assert.equal(applyResponseRegex('abc', null, ctx), 'abc')
})

test('applyResponseRegex：链式顺序 + matchWholeMessage 整条锚定', () => {
  const scripts = [
    script({ pattern: 'hi', flags: 'g', substitute: 'hello' }),
    script({ pattern: 'hello', flags: 'g', substitute: 'yo', matchWholeMessage: true }),
  ]
  assert.equal(applyResponseRegex('hi', scripts, ctx), 'yo')
  assert.equal(applyResponseRegex('hi there', scripts, ctx), 'hello there')
})

// ---------- regexScriptSummary ----------

test('regexScriptSummary：/pattern/flags → substitute，超长截断', () => {
  assert.equal(
    regexScriptSummary(script({ pattern: 'foo', flags: 'gi', substitute: 'bar' })),
    '/foo/gi → bar'
  )
  assert.equal(
    regexScriptSummary(script({ pattern: 'foo', flags: '', substitute: '' })),
    '/foo/ → '
  )
  const long = regexScriptSummary(script({ pattern: 'p', flags: 'g', substitute: 'x'.repeat(30) }))
  assert.equal(long, `/p/g → ${'x'.repeat(20)}…`)
  assert.equal(long.length, '/p/g → '.length + 21)
  assert.equal(
    regexScriptSummary(script({ pattern: 'p', flags: 'g', substitute: 'x'.repeat(20) })),
    `/p/g → ${'x'.repeat(20)}`
  )
  assert.equal(regexScriptSummary(null), '')
})

test('端到端：normalize → 出站改写 → 回复改写（含深度与宏）', () => {
  const rawScripts = [
    {
      name: '自称替换',
      pattern: 'ASSISTANT',
      flags: 'gi',
      substitute: '{{char}}',
      scope: 'response',
      placement: 'promptSend',
    },
    {
      name: '最近一条提问补前缀',
      pattern: '^(.*)$',
      flags: 'g',
      substitute: '[{{user}}] $1',
      scope: 'prompt',
      placement: 'promptSend',
      maxDepth: 0,
      matchWholeMessage: false,
    },
    { pattern: '', flags: 'g', substitute: 'BAD' },
  ]
  const scripts = rawScripts.map(normalizeRegexScript).filter((s) => s !== null)
  // 空 pattern 在归一化阶段就被丢弃（非法正则则留到 compileRegex 阶段跳过）
  assert.equal(scripts.length, 2)
  const messages = [
    { role: 'user', content: 'old question' },
    { role: 'assistant', content: 'ASSISTANT reply' },
    { role: 'user', content: 'new question' },
  ]
  const outbound = applyPromptRegex(messages, scripts, ctx)
  assert.deepEqual(
    outbound.map((m) => m.content),
    ['old question', 'ASSISTANT reply', '[Bob] new question']
  )
  assert.equal(messages[2].content, 'new question')
  assert.equal(applyResponseRegex(outbound[1].content, scripts, ctx), 'Aria reply')
  // 非法正则能过归一化（pattern 非空即可），但在编译阶段被跳过，不影响其余脚本
  const withBad = [
    ...scripts,
    normalizeRegexScript({ pattern: '(', flags: 'g', substitute: 'BAD' }),
  ]
  assert.equal(withBad.length, 3)
  assert.equal(applyResponseRegex('Aria reply', withBad, ctx), 'Aria reply')
})
