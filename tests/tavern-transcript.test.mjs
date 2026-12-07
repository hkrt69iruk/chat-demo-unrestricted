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

const { buildTavernHtmlTranscript, escapeHtml, transcriptFilename } =
  await import('../src/services/tavern/transcript.ts')

const turns = [
  { name: '白露', role: 'assistant', text: '雨停了。{{user}} 你来正好。', at: 1700000000000 },
  { name: '沈砚', role: 'user', text: '伞修好了？', at: 1700000060000 },
  { name: '', role: 'assistant', text: '<i>点头</i>\n"手稿"留给你', at: 1700000120000 },
]

test('escapeHtml：五种字符全转义，正文永不作为标记解析', () => {
  assert.equal(
    escapeHtml('<a href="x">&\'</a>'),
    '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;'
  )
  assert.equal(escapeHtml(undefined), '')
  assert.equal(escapeHtml(null), '')
  assert.equal(escapeHtml(42), '42')
})

test('buildTavernHtmlTranscript：自包含文档（内联样式、零外链、零脚本）', () => {
  const html = buildTavernHtmlTranscript({
    title: '雨巷',
    charNames: ['白露'],
    userName: '沈砚',
    turns,
    generatedAt: 1700000200000,
  })
  assert.ok(html.startsWith('<!DOCTYPE html>'))
  assert.ok(html.includes('<title>雨巷</title>'))
  assert.ok(html.includes('<style>'))
  assert.ok(!/<script/i.test(html), '不得含脚本')
  assert.ok(!/src=/i.test(html), '不得引用外部资源')
  assert.ok(!/href=/i.test(html), '不得有外链')
  assert.ok(html.includes('雨停了。{{user}} 你来正好。'), '正文按落库原文输出，不再渲染宏')
  assert.ok(html.includes('<i>点头</i>') === false, '尖括号必须转义')
  assert.ok(html.includes('&quot;手稿&quot;'))
  assert.ok(html.includes('<br>'), '换行保留')
})

test('buildTavernHtmlTranscript：气泡带角色名与时间，无名回落到标签', () => {
  const html = buildTavernHtmlTranscript({
    title: 'T',
    charNames: ['白露'],
    userName: '沈砚',
    turns,
    generatedAt: 1700000200000,
  })
  assert.ok(html.includes('<span class="name">白露</span>'))
  assert.ok(html.includes('<span class="name">沈砚</span>'))
  assert.match(html, /class="turn user"/)
  assert.match(html, /class="turn assistant"/)
  // 第三条没有名字 → 回落角色标签名
  assert.equal(html.split('class="name"').length - 1, turns.length)
  assert.match(html, /2023-\d\d-\d\d \d\d:/)
})

test('buildTavernHtmlTranscript：自定义标签走 i18n，空 turn 列表出占位', () => {
  const html = buildTavernHtmlTranscript({
    title: 'Empty',
    charNames: ['白露'],
    turns: [{ name: 'x', role: 'user', text: '   ' }],
    labels: {
      characters: 'CAST',
      persons: 'YOU',
      generated: 'at',
      turns: 'msgs',
      empty: 'NOTHING',
    },
    generatedAt: 1700000200000,
  })
  assert.ok(html.includes('CAST'))
  assert.ok(html.includes('YOU'))
  assert.ok(
    html.includes('at 2023-'),
    html.slice(html.indexOf('at 2023-'), html.indexOf('at 2023-') + 24)
  )
  assert.ok(html.includes('msgs'))
  assert.ok(html.includes('NOTHING'), '仅空白正文的 turn 被过滤后出空占位')
})

test('buildTavernHtmlTranscript：标题/名字里的 HTML 被转义，不破坏文档', () => {
  const html = buildTavernHtmlTranscript({
    title: '<img src=x onerror=alert(1)>',
    charNames: ['<b>'],
    turns: [{ name: '<i>', role: 'user', text: 'ok', at: 1700000000000 }],
  })
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(!html.includes('<img'))
  assert.ok(!html.includes('<b>'))
  assert.ok(!html.includes('<i>'))
})

test('transcriptFilename：非法字符并下划线，中文保留，带日期后缀', () => {
  const name = transcriptFilename('雨巷 / 白露: 副本?.html', 1700000000000)
  assert.ok(name.endsWith('.html'))
  assert.ok(name.startsWith('雨巷_白露_副本_html'), name)
  assert.ok(!/[\\/:*?"<>|]/.test(name), name)
  assert.match(transcriptFilename('', 1700000000000), /^tavern-\d{4}-\d{2}-\d{2}\d{4}\.html$/)
  assert.equal(transcriptFilename('   ', 1700000000000).startsWith('tavern-'), true)
})
