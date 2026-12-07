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

const { renderMacro, stripMacro, hasMacro, splitParams } =
  await import('../src/services/tavern/macro.ts')

const ctx = {
  charName: 'Aria',
  userName: 'Bob',
  persona: '冷静的剑士',
  scenario: '雨夜的酒馆',
  lastMessage: '最后一句话',
}

const constRng = (v) => () => v

const seqRng = (values) => {
  let i = 0
  return () => {
    const v = values[i % values.length]
    i += 1
    return v === undefined ? 0 : v
  }
}

// ---------- 上下文变量族 ----------

test('变量族：char/user/persona/scenario/lastmessage 取 ctx', () => {
  assert.equal(renderMacro('{{char}} 对 {{user}} 说', ctx), 'Aria 对 Bob 说')
  assert.equal(
    renderMacro('{{persona}}｜{{scenario}}｜{{lastmessage}}', ctx),
    '冷静的剑士｜雨夜的酒馆｜最后一句话'
  )
  assert.equal(renderMacro('{{char}}{{char}}', ctx), 'AriaAria')
})

test('变量族：字段缺省按空串处理', () => {
  const bare = { charName: 'X', userName: 'Y' }
  assert.equal(renderMacro('[{{persona}}][{{scenario}}][{{lastmessage}}]', bare), '[][][]')
  assert.equal(renderMacro('a{{char}}b', { charName: '', userName: 'Y' }), 'ab')
  assert.equal(renderMacro('{{user}}', {}), '')
  assert.equal(renderMacro('{{char}}!{{user}}?', undefined), '!?')
})

test('rng 缺省与坏注入：回退 Math.random，结果仍合法', () => {
  for (const bad of [null, undefined, 0, 'x']) {
    const hit = renderMacro('{{random::a::b}}', ctx, bad)
    assert.ok(hit === 'a' || hit === 'b')
    const face = Number(renderMacro('{{roll::1d6}}', ctx, bad))
    assert.ok(Number.isInteger(face) && face >= 1 && face <= 6, `骰点越界: ${face}`)
  }
})

test('指令名大小写不敏感，{{ 与内容之间允许空格', () => {
  assert.equal(renderMacro('{{ CHAR }}', ctx), 'Aria')
  assert.equal(renderMacro('{{Char}}/{{USER}}/{{LastMessage}}', ctx), 'Aria/Bob/最后一句话')
  assert.equal(renderMacro('{{ Upper :: aria }}', ctx), 'ARIA')
  assert.equal(renderMacro('{{  NEWLINE  }}', ctx), '\n')
})

test('无宏 / 普通文本原样返回', () => {
  assert.equal(renderMacro('', ctx), '')
  assert.equal(renderMacro('普通文本 {} 单括号 { }', ctx), '普通文本 {} 单括号 { }')
  assert.equal(renderMacro('100% {{char}} 收到', ctx), '100% Aria 收到')
})

// ---------- 时间族（本地时间，星期输出英文缩写） ----------

test('时间族：time=HH:MM、date=YYYY-MM-DD、weekday=英文缩写且与 date 自洽', () => {
  const rendered = renderMacro('{{date}}|{{weekday}}|{{time}}', ctx)
  const parts = rendered.split('|')
  assert.equal(parts.length, 3)
  const [date, weekday, time] = parts
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(time, /^\d{2}:\d{2}$/)
  assert.ok(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].includes(weekday))
  const nums = date.split('-').map(Number)
  const probe = new Date(nums[0], nums[1] - 1, nums[2])
  assert.equal(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][probe.getDay()], weekday)
  assert.equal(String(probe.getFullYear()).padStart(4, '0'), date.split('-')[0])
  assert.match(
    renderMacro('{{TIME}} {{Date}} {{WEEKDAY}}', ctx),
    /^\d{2}:\d{2} \d{4}-\d{2}-\d{2} (Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/
  )
})

// ---------- random / pick ----------

test('random：rng 固定序列下均匀取一，越界与非数输入被夹取', () => {
  assert.equal(renderMacro('{{random::a::b::c}}', ctx, constRng(0)), 'a')
  assert.equal(renderMacro('{{random::a::b::c}}', ctx, constRng(0.5)), 'b')
  assert.equal(renderMacro('{{random::a::b::c}}', ctx, constRng(0.999)), 'c')
  assert.equal(renderMacro('{{random::a::b::c}}', ctx, constRng(5)), 'c')
  assert.equal(renderMacro('{{random::a::b::c}}', ctx, constRng(-3)), 'a')
  assert.equal(renderMacro('{{random::a::b::c}}', ctx, constRng(Number.NaN)), 'a')
  assert.equal(renderMacro('{{random::solo}}', ctx, constRng(0.7)), 'solo')
  assert.equal(renderMacro('{{ pick :: p :: q }}', ctx, constRng(0)), 'p')
})

test('random/pick：无候选时整条原样保留', () => {
  assert.equal(renderMacro('{{random}}', ctx, constRng(0)), '{{random}}')
  assert.equal(renderMacro('前{{pick}}后', ctx, constRng(0)), '前{{pick}}后')
})

test('pick：与 random 同语义，每次渲染重新掷', () => {
  const rng = seqRng([0, 0.999])
  assert.equal(renderMacro('{{pick::x::y}}', ctx, rng), 'x')
  assert.equal(renderMacro('{{pick::x::y}}', ctx, rng), 'y')
  const rng2 = seqRng([0, 0.999])
  assert.equal(renderMacro('{{random::x::y}}', ctx, rng2), 'x')
  assert.equal(renderMacro('{{random::x::y}}', ctx, rng2), 'y')
})

test('random：缺省 rng 走 Math.random，取值合法且覆盖两个候选', () => {
  const seen = new Set()
  for (let i = 0; i < 200; i++) {
    const hit = renderMacro('{{random::a::b}}', ctx)
    assert.ok(hit === 'a' || hit === 'b', `意外取值: ${hit}`)
    seen.add(hit)
  }
  assert.equal(seen.size, 2)
})

// ---------- roll ----------

test('roll：注入固定序列验证骰点', () => {
  assert.equal(renderMacro('{{roll::2d6+1}}', ctx, seqRng([0.5, 0.5])), '9')
  assert.equal(renderMacro('{{roll::d20}}', ctx, constRng(0.9999999)), '20')
  assert.equal(renderMacro('{{roll::3d8}}', ctx, seqRng([0, 0, 0])), '3')
  assert.equal(renderMacro('{{roll::3d8}}', ctx, seqRng([0, 0.5, 1])), '14')
  assert.equal(renderMacro('掷出 {{roll::1D6}} 点', ctx, constRng(0)), '掷出 1 点')
  assert.equal(renderMacro('{{roll:: 2d6 + 1 }}', ctx, seqRng([0.5, 0.5])), '9')
})

test('roll：X 夹到 1..100、Y 夹到 2..1000，修饰值支持负号', () => {
  assert.equal(renderMacro('{{roll::200d6}}', ctx, constRng(0)), '100')
  assert.equal(renderMacro('{{roll::0d6}}', ctx, constRng(0)), '1')
  assert.equal(renderMacro('{{roll::2d0}}', ctx, constRng(0)), '2')
  assert.equal(renderMacro('{{roll::2d10000}}', ctx, constRng(0)), '2')
  assert.equal(renderMacro('{{roll::1d1}}', ctx, constRng(0)), '1')
  assert.equal(renderMacro('{{roll::2d6-3}}', ctx, seqRng([0.5, 0.5])), '5')
  assert.equal(renderMacro('{{roll::2d6+0}}', ctx, seqRng([0.5, 0.5])), '8')
})

test('roll：非法骰子表达式整条原样保留', () => {
  for (const bad of ['abc', '2w6', 'd', '2d', '1.5d6', 'd6d6', '2d6::3', '']) {
    assert.equal(renderMacro(`{{roll::${bad}}}`, ctx, constRng(0)), `{{roll::${bad}}}`)
  }
  assert.equal(renderMacro('{{roll}}', ctx, constRng(0)), '{{roll}}')
  assert.equal(renderMacro('{{roll::2d6::extra}}', ctx, constRng(0)), '{{roll::2d6::extra}}')
})

// ---------- 文本变换族 ----------

test('文本变换：lower / upper / caps / trim', () => {
  assert.equal(renderMacro('{{lower::HeLLo World}}', ctx), 'hello world')
  assert.equal(renderMacro('{{upper::你好 a}}', ctx), '你好 A')
  assert.equal(renderMacro('{{caps::hello world}}', ctx), 'Hello World')
  assert.equal(renderMacro('{{trim::   pad   }}', ctx), 'pad')
  assert.equal(renderMacro('{{trim::{{char}}   }}', ctx), 'Aria')
  assert.equal(renderMacro('{{upper::{{user}} rocks}}', ctx), 'BOB ROCKS')
})

test('文本变换：:: 是参数分隔，单 : 保留在正文里', () => {
  assert.equal(renderMacro('{{lower::A::B}}', ctx), 'a::b')
  assert.equal(renderMacro('{{upper::tip: https://x}}', ctx), 'TIP: HTTPS://X')
})

test('caps：串首与空白后大写，撇号不触发额外大写', () => {
  assert.equal(renderMacro('{{caps::once upon a time}}', ctx), 'Once Upon A Time')
  assert.equal(renderMacro("{{caps::it's me}}", ctx), "It's Me")
  assert.equal(renderMacro("{{caps::o'clock}}", ctx), "O'clock")
  assert.equal(renderMacro('{{caps::RAIN y}}', ctx), 'Rain Y')
  assert.equal(renderMacro('{{caps::雨夜 酒馆}}', ctx), '雨夜 酒馆')
  assert.equal(renderMacro('{{caps::}}', ctx), '')
})

test('slice：起止下标、负下标、下标非法或不足整条保留', () => {
  assert.equal(renderMacro('{{slice::hello world::2::5}}', ctx), 'llo')
  assert.equal(renderMacro('{{slice::hello::2}}', ctx), 'llo')
  assert.equal(renderMacro('{{slice::hello world::-5}}', ctx), 'world')
  assert.equal(renderMacro('{{slice::hello::0::3}}!', ctx), 'hel!')
  assert.equal(renderMacro('{{slice::http://x::0::4}}', ctx), 'http')
  assert.equal(renderMacro('{{slice::{{char}}::0::3}}', ctx), 'Ari')
  assert.equal(renderMacro('{{slice::hello}}', ctx), '{{slice::hello}}')
  assert.equal(renderMacro('{{slice::hello::x}}', ctx), '{{slice::hello::x}}')
  assert.equal(renderMacro('{{slice::hello::1.5::3}}', ctx), '{{slice::hello::1.5::3}}')
})

test('空白/换行族：newline / space / empty', () => {
  assert.equal(renderMacro('a{{newline}}b', ctx), 'a\nb')
  assert.equal(renderMacro('a{{space}}b', ctx), 'a b')
  assert.equal(renderMacro('a{{empty}}b', ctx), 'ab')
  assert.equal(renderMacro('{{char}}{{newline}}{{user}}', ctx), 'Aria\nBob')
})

// ---------- 注释 ----------

test('注释：// 与 /* */ 整段删除，可跨行、可含 ::', () => {
  assert.equal(renderMacro('x{{// 这是注释}}y', ctx), 'xy')
  assert.equal(renderMacro('a{{// 第一行\n第二行}}b', ctx), 'ab')
  assert.equal(renderMacro('p{{/* hidden */}}q', ctx), 'pq')
  assert.equal(renderMacro('m{{// a::b}}n', ctx), 'mn')
  assert.equal(renderMacro('{{//只有注释}}', ctx), '')
})

test('注释：内层先算，注释里的已知宏展开后整段消失', () => {
  assert.equal(renderMacro('q{{// see {{char}} here}}r', ctx), 'qr')
  assert.equal(renderMacro('k{{// {{unknown}} }}z', ctx), 'k{{// {{unknown}} }}z')
})

// ---------- 嵌套 / 保留策略 ----------

test('嵌套：内层先算，多层与同行多宏', () => {
  assert.equal(renderMacro('{{upper::{{char}}}}', ctx), 'ARIA')
  assert.equal(renderMacro('{{lower::{{upper::Ab}}}}', ctx), 'ab')
  assert.equal(renderMacro('A{{slice::{{upper::hello}}::0::3}}B', ctx), 'AHELB')
  assert.equal(renderMacro('{{upper::{{slice::{{char}}::0::2}}}}', ctx), 'AR')
  assert.equal(renderMacro('{{char}}-{{user}}-{{char}}', ctx), 'Aria-Bob-Aria')
  assert.equal(renderMacro('{{upper::{{random::ab::cd}}}}', ctx, constRng(0)), 'AB')
  assert.equal(renderMacro('{{trim::  {{upper::{{char}}}}  }}', ctx), 'ARIA')
})

test('未知指令整条原样保留（ST 行为）', () => {
  assert.equal(renderMacro('{{unknown}}', ctx), '{{unknown}}')
  assert.equal(renderMacro('hi {{foo::1::2}} there', ctx), 'hi {{foo::1::2}} there')
  // 2.7.47：{{personality}} 从「未知指令」升格为卡字段宏（缺字段按空串）；
  // {{description}} 仍归上下文模板消费，宏层保持原样保留。
  assert.equal(renderMacro('{{description}} 与 {{personality}}', ctx), '{{description}} 与 ')
  assert.equal(
    renderMacro('{{description}}｜{{personality}}', { ...ctx, personality: '冷静' }),
    '{{description}}｜冷静'
  )
  assert.equal(renderMacro('{{upper::{{unknown}}}}', ctx), '{{upper::{{unknown}}}}')
  assert.equal(renderMacro('{{char}} 和 {{nope}}', ctx), 'Aria 和 {{nope}}')
})

test('未闭合的 {{ 与空宏段原样保留', () => {
  assert.equal(renderMacro('{{char', ctx), '{{char')
  assert.equal(renderMacro('Hello {{user', ctx), 'Hello {{user')
  assert.equal(renderMacro('a{{}}b', ctx), 'a{{}}b')
  assert.equal(renderMacro('}}{{char}}', ctx), '}}Aria')
  assert.equal(renderMacro('{{char}} 未完 {{user', ctx), 'Aria 未完 {{user')
})

test('嵌套轮次上限：40 层只展开 32 层，残留宏原样留下', () => {
  const base = 'abcdefghij'.repeat(5)
  const deep = '{{slice::'.repeat(40) + base + '::1}}'.repeat(40)
  const out = renderMacro(deep, ctx)
  assert.equal(out, '{{slice::'.repeat(8) + base.slice(32) + '::1}}'.repeat(8))
  assert.equal((out.match(/{{slice::/g) || []).length, 8)
  const shallow = '{{slice::'.repeat(5) + base + '::1}}'.repeat(5)
  assert.equal(renderMacro(shallow, ctx), base.slice(5))
})

test('数据里的宏只展开到轮次上限，不会失控', () => {
  const out = renderMacro('{{char}}', { charName: '{{char}}x', userName: '' })
  assert.equal(out, '{{char}}' + 'x'.repeat(32))
  assert.equal(hasMacro(out), true)
})

// ---------- stripMacro / hasMacro / splitParams ----------

test('stripMacro：已知、未知、嵌套、未闭合一律清空（长度预算用）', () => {
  assert.equal(stripMacro('Hi {{char}} and {{user}}!'), 'Hi  and !')
  assert.equal(stripMacro('{{upper::{{char}}}} done'), ' done')
  assert.equal(stripMacro('{{unknown}}x{{oops'), 'x')
  assert.equal(stripMacro('{{random::a::b}}z{{slice::y::1}}'), 'z')
  assert.equal(stripMacro('plain'), 'plain')
  assert.equal(stripMacro(''), '')
  assert.equal(stripMacro('a{{// 注释\n第二行}}b'), 'ab')
  assert.equal(stripMacro('{{char}}').length, 0)
  assert.equal(stripMacro('{{char}} 与一段真实文本'), ' 与一段真实文本')
  assert.equal(stripMacro('{{roll::2d6+1}}{{random::a::b::c}}统计正文'), '统计正文')
})

test('hasMacro：出现 {{ 即为真（未闭合也算），无宏为假', () => {
  assert.equal(hasMacro('{{char}}'), true)
  assert.equal(hasMacro('{{char'), true)
  assert.equal(hasMacro('x{{ y'), true)
  assert.equal(hasMacro('plain'), false)
  assert.equal(hasMacro(''), false)
  assert.equal(hasMacro('}}'), false)
  assert.equal(hasMacro('{single}'), false)
})

test('splitParams：只按 :: 切，单 : 不切', () => {
  assert.deepEqual(splitParams('a::b:c::d'), ['a', 'b:c', 'd'])
  assert.deepEqual(splitParams('char'), ['char'])
  assert.deepEqual(splitParams(''), [''])
  assert.deepEqual(splitParams('a::::b'), ['a', '', 'b'])
  assert.deepEqual(splitParams('url::https://example.com::1'), ['url', 'https://example.com', '1'])
  assert.deepEqual(splitParams('roll::2d6+1'), ['roll', '2d6+1'])
})

/* ---------------- 2.7.47 宏包补全：charIfNotUser / identity / desc / personality / month / year / isotime / status ---------------- */

test('{{charIfNotUser}}：卡名与用户名不同返回卡名，相同返回空串', () => {
  assert.equal(renderMacro('{{charIfNotUser}}', { charName: 'Aria', userName: 'Bob' }), 'Aria')
  assert.equal(renderMacro('{{charIfNotUser}}', { charName: 'Bob', userName: 'Bob' }), '')
  assert.equal(renderMacro('{{charIfNotUser}} 说', { charName: '', userName: 'Bob' }), ' 说')
  // 大小写不敏感 + 空格容错
  assert.equal(renderMacro('{{ CharIfNotUser }}', { charName: 'A', userName: 'B' }), 'A')
})

test('{{identity}}：性别 + 身份短语；卡没有性格时回落名字', () => {
  assert.equal(
    renderMacro('{{identity}}', { charName: '白露', personality: '寡言，重诺', gender: '女' }),
    '女，寡言，重诺'
  )
  assert.equal(renderMacro('{{identity}}', { charName: '白露', personality: '' }), '白露')
  assert.equal(
    renderMacro('{{identity}}', { charName: '白露', personality: '  ', gender: ' ' }),
    '白露'
  )
  // 显式 identity 优先于组装
  assert.equal(
    renderMacro('{{identity}}', { charName: '白露', personality: '寡言', identity: '伞匠' }),
    '伞匠'
  )
})

test('{{desc}} 与 {{personality}}：取卡字段，缺省空串', () => {
  // 既有 ctx 没有 desc/personality 字段 → 按空串兜底，不抛异常
  assert.equal(renderMacro('{{desc}}', ctx), '')
  assert.equal(renderMacro('{{personality}}', ctx), '')
  assert.equal(
    renderMacro('{{desc}}/{{personality}}', {
      charName: 'A',
      userName: 'B',
      desc: '描述正文',
      personality: '性格正文',
    }),
    '描述正文/性格正文'
  )
  assert.equal(renderMacro('[{{desc}}][{{personality}}]', { charName: 'A', userName: 'B' }), '[][]')
})

test('{{desc}} 不劫持模板标记 {{description}}（交给上下文模板消费）', () => {
  const out = renderMacro('{{description}}', { charName: 'A', userName: 'B', desc: 'D' })
  assert.equal(out, '{{description}}')
})

test('{{status}}：取卡状态条，缺省空串', () => {
  assert.equal(
    renderMacro('状态：{{status}}', { charName: 'A', userName: 'B', status: '好感 12' }),
    '状态：好感 12'
  )
  assert.equal(renderMacro('状态：{{status}}', { charName: 'A', userName: 'B' }), '状态：')
})

test('{{month}}/{{year}}/{{isotime}} 与日期宏同源（数值形状稳定）', () => {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  assert.equal(renderMacro('{{month}}', ctx), pad(now.getMonth() + 1))
  assert.equal(renderMacro('{{year}}', ctx), String(now.getFullYear()))
  const iso = renderMacro('{{isotime}}', ctx)
  assert.match(iso, /^\d{2}:\d{2}:\d{2}$/)
  assert.equal(iso.slice(0, 5), `${pad(now.getHours())}:${pad(now.getMinutes())}`)
})

test('新宏参与嵌套与剥离：{{upper::{{identity}}}} 渲染，stripMacro 一并清掉', () => {
  const scope = { charName: 'Aria', userName: 'Bob', personality: 'calm' }
  assert.equal(renderMacro('{{upper::{{identity}}}}', scope), 'CALM')
  assert.equal(stripMacro('{{identity}}{{desc}}{{status}}{{charIfNotUser}}'), '')
  assert.equal(hasMacro('{{isotime}}'), true)
})
