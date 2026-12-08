/**
 * 2.7.49 酒馆深度移植第四波（需求1-4）单测：ST settings 导出的 regex_scripts 映射。
 * 覆盖：对象映射 / 数组两种形态、非法正则跳过并计数、substitute=replace、
 * scope 由 promptOnly/markdownOnly 推断、placement 默认出站、/re/flags 字面量拆解、
 * 深度透传与上限钳制、条数上限。
 */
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

const { parseStRegexScripts } = await import('../src/services/tavern/regexImport.ts')
const { TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')

test('parseStRegexScripts：对象映射形态（settings.regex_scripts）', () => {
  const settings = {
    theme: 'dark',
    regex_scripts: {
      'a1': {
        id: 'a1',
        name: '去掉引号',
        pattern: '"([^"]*)"',
        replace: '$1',
        minDepth: -1,
        maxDepth: -1,
        markdownOnly: false,
        promptOnly: true,
        runOnEdit: true,
        triggers: [],
      },
      'b2': {
        id: 'b2',
        name: '隐藏思考',
        pattern: '<think[ng]>.+?</think[ng]>',
        replace: '',
        markdownOnly: true,
        promptOnly: false,
      },
    },
  }
  const out = parseStRegexScripts(settings)
  assert.equal(out.total, 2)
  assert.equal(out.skipped, 0)
  assert.deepEqual(
    out.scripts.map((item) => item.name),
    ['去掉引号', '隐藏思考']
  )
  const [first, second] = out.scripts
  // id 加 st: 前缀，重复导入覆盖同一条
  assert.equal(first.id, 'st:a1')
  assert.equal(first.substitute, '$1', 'substitute ← replace')
  assert.equal(first.pattern, '"([^"]*)"')
  // promptOnly → 只管出站用户消息
  assert.equal(first.scope, 'prompt')
  assert.equal(first.placement, 'promptSend')
  assert.equal(first.enabled, true)
  assert.equal(first.matchWholeMessage, false)
  // markdownOnly → 只改界面显示的回复
  assert.equal(second.scope, 'response')
  assert.equal(second.placement, 'display')
  assert.equal(second.minDepth, -1, '-1 = 不限深度')
  assert.equal(second.maxDepth, -1)
})

test('parseStRegexScripts：数组形态 + 两个别名键位', () => {
  const out = parseStRegexScripts({
    regexScripts: [
      { id: 'x', name: 'A', pattern: 'foo', replace: 'bar' },
      { id: 'y', name: 'B', pattern: 'baz', substitute: 'qux' },
    ],
  })
  assert.equal(out.scripts.length, 2)
  assert.equal(out.scripts[1].substitute, 'qux')
  const bare = parseStRegexScripts([{ name: 'C', pattern: 'cc', replace: '' }])
  assert.equal(bare.total, 1, '直接给脚本数组也能读')
  assert.equal(bare.scripts[0].name, 'C')
})

test('parseStRegexScripts：/re/flags 字面量拆出标志', () => {
  const out = parseStRegexScripts({ regex_scripts: [{ id: 'r', pattern: '/\\(.*?\\)/gi', replace: '' }] })
  assert.equal(out.scripts.length, 1)
  assert.equal(out.scripts[0].pattern, '\\(.*?\\)')
  assert.equal(out.scripts[0].flags, 'gi')
  // 标志白名单之外的字符由 normalizeRegexScript 过滤（ST 常带 a / d）
  const odd = parseStRegexScripts({ regex_scripts: [{ id: 'q', pattern: '/a/gxad', replace: '' }] })
  assert.equal(odd.scripts[0].flags, 'gad'.split('').filter((ch) => TAVERN_LIMITS.REGEX_FLAGS.includes(ch)).join(''))
})

test('parseStRegexScripts：非法正则 / 空 pattern 跳过并计数', () => {
  const out = parseStRegexScripts({
    regex_scripts: {
      ok: { id: 'ok', name: '可用', pattern: 'a+', replace: 'b' },
      bad: { id: 'bad', name: '括号不配对', pattern: '(unclosed', replace: 'b' },
      quant: { id: 'quant', name: '量词开头', pattern: '*oops', replace: 'b' },
      empty: { id: 'empty', name: '空', pattern: '   ', replace: 'b' },
      missing: { id: 'missing', name: '没有 pattern' },
      nope: 'not-an-object',
      backref: { id: 'backref', name: '反向引用', pattern: '(a)', replace: '$1$2' },
    },
  })
  assert.equal(out.total, 7)
  assert.equal(out.skipped, 5, '五条非法')
  assert.deepEqual(
    out.scripts.map((item) => item.id),
    ['st:ok', 'st:backref']
  )
})

test('parseStRegexScripts：脏输入一律空结果，不抛异常', () => {
  for (const value of [null, undefined, 0, 'json', [], {}, { regex_scripts: null }, { regex_scripts: 'x' }]) {
    const out = parseStRegexScripts(value)
    assert.deepEqual(out, { scripts: [], skipped: 0, total: 0 }, `值 ${JSON.stringify(value)}`)
  }
})

test('parseStRegexScripts：depth 越界钳制 + 条数上限计入 skipped', () => {
  const out = parseStRegexScripts({
    regex_scripts: [
      { id: 'd1', pattern: 'a', replace: '', minDepth: 999, maxDepth: -5 },
      { id: 'd2', pattern: 'b', replace: '' },
    ],
  })
  assert.equal(out.scripts[0].minDepth, TAVERN_LIMITS.DEPTH_MAX)
  assert.equal(out.scripts[0].maxDepth, 0, '负数（除 -1）夹到 0')
  const capped = parseStRegexScripts(
    { regex_scripts: [{ id: '1', pattern: 'a' }, { id: '2', pattern: 'b' }, { id: '3', pattern: 'c' }] },
    2
  )
  assert.equal(capped.scripts.length, 2)
  assert.equal(capped.skipped, 1, '装不下的算跳过，回报口径一致')
  const noRoom = parseStRegexScripts({ regex_scripts: [{ id: '1', pattern: 'a' }] }, 0)
  assert.equal(noRoom.scripts.length, 0)
  assert.equal(noRoom.skipped, 1)
})

test('parseStRegexScripts：enabled/disabled 两种停用写法都认', () => {
  const out = parseStRegexScripts({
    regex_scripts: [
      { id: 'e1', pattern: 'a', enabled: false },
      { id: 'e2', pattern: 'b', disabled: true },
      { id: 'e3', pattern: 'c' },
    ],
  })
  assert.deepEqual(
    out.scripts.map((item) => item.enabled),
    [false, false, true]
  )
})
