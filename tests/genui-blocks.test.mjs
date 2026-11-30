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

const { parseGenuiSpec, normalizeGenuiSpec } = await import('../src/services/agent/genui.ts')

const parse = (blocks) => parseGenuiSpec(JSON.stringify({ blocks }))

test('renders the new presentational blocks', () => {
  const result = parse([
    {
      type: 'steps',
      steps: [
        { title: '需求', state: 'done' },
        { title: '开发', state: 'active' },
      ],
    },
    { type: 'timeline', items: [{ title: '发布', time: '2026-11', desc: '首个版本' }] },
    { type: 'quote', text: '保持简单', author: '作者' },
    { type: 'chips', items: [{ label: 'A', tone: 'success' }, { label: 'B' }] },
    { type: 'link', label: '文档', href: 'https://example.com' },
    { type: 'image', src: 'https://example.com/a.png', alt: '图', caption: '说明' },
    {
      type: 'blocks',
      rows: [{ label: '第一行', cells: [{ text: 'A', color: '#4D6BFE' }, { text: 'B' }] }],
      columns: 2,
    },
    { type: 'hero', title: '本月', value: '¥1,280', delta: '+12%', tone: 'success' },
    { type: 'rating', label: '评分', value: 4, max: 5 },
    { type: 'accordion', items: [{ title: '详情', blocks: [{ type: 'text', text: '内容' }] }] },
    { type: 'mermaid', code: 'flowchart LR\n A-->B' },
    { type: 'divider', label: '阶段' },
  ])
  assert.equal('error' in result, false)
  const types = result.spec.blocks.map((block) => block.type)
  assert.deepEqual(types, [
    'steps',
    'timeline',
    'quote',
    'chips',
    'link',
    'image',
    'blocks',
    'hero',
    'rating',
    'accordion',
    'mermaid',
    'divider',
  ])
  const blocks = result.spec.blocks.find((block) => block.type === 'blocks')
  assert.equal(blocks.rows[0].cells[0].color, '#4D6BFE')
})

test('accepts dsh-genui field aliases', () => {
  const result = parse([
    { type: 'text', content: '别名正文' },
    { type: 'badge', label: '标签' },
    { type: 'callout', content: '提示正文' },
    { type: 'code', code: 'print(1)' },
    { type: 'keyValue', pairs: [{ key: '系统', value: 'Linux' }] },
    { type: 'table', headers: ['名称', '数量'], data: [['a', '1']] },
    { type: 'chart', kind: 'bars', labels: ['一', '二'], series: [{ name: 's', data: [1, 2] }] },
    { type: 'grid', cols: 2, items: [{ type: 'stat', label: 'a', value: '1' }] },
    { type: 'card', title: '卡片', items: [{ type: 'text', text: 'x' }] },
  ])
  assert.equal('error' in result, false)
  const blocks = result.spec.blocks
  assert.equal(blocks[0].text, '别名正文')
  assert.equal(blocks[1].text, '标签')
  assert.equal(blocks[2].text, '提示正文')
  assert.equal(blocks[3].text, 'print(1)')
  assert.equal(blocks[4].items[0].key, '系统')
  assert.equal(blocks[5].columns[0], '名称')
  assert.equal(blocks[6].kind, 'bar')
  assert.equal(blocks[7].columns, 2)
  assert.equal(blocks[8].blocks[0].text, 'x')
})

test('a single-series donut falls back to top-level data', () => {
  const result = parse([{ type: 'chart', kind: 'donut', data: [3, 5, 2], name: '占比' }])
  assert.equal('error' in result, false)
  assert.equal(result.spec.blocks[0].kind, 'donut')
  assert.deepEqual(result.spec.blocks[0].series[0].data, [3, 5, 2])
})

test('rejects unsafe urls and colors instead of dropping the whole fence', () => {
  const result = parse([
    { type: 'link', label: '坏链', href: 'javascript:alert(1)' },
    { type: 'image', src: 'data:image/svg+xml;base64,AAAA' },
    { type: 'link', label: '好链', href: 'https://example.com' },
    { type: 'blocks', rows: [{ cells: [{ text: 'A', color: 'red; background:url(x)' }] }] },
  ])
  assert.equal('error' in result, false)
  const types = result.spec.blocks.map((block) => block.type)
  assert.deepEqual(types, ['link', 'blocks'])
  assert.equal(result.spec.blocks[1].rows[0].cells[0].color, undefined)
})

test('normalizes to the whitelist only', () => {
  const result = parse([
    {
      type: 'stat',
      label: '收入',
      value: '1',
      extra: '丢弃',
      onclick: 'alert(1)',
    },
  ])
  assert.equal('error' in result, false)
  const normalized = normalizeGenuiSpec(result.spec)
  assert.doesNotMatch(normalized, /extra|onclick/)
  assert.deepEqual(result.spec.blocks[0], { type: 'stat', label: '收入', value: '1' })
})
