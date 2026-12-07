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
  timePointLabel,
  resultsUpTo,
  storyOf,
  worldLinesOf,
  protagonistCandidates,
  castOf,
  buildStyleTemplates,
  assembleByRules,
  buildGenInput,
  summarizeOutcome,
  loreEntriesFrom,
  visibleAppearances,
} = await import('../src/services/tavern/novelWizard.ts')

const plans = [
  { label: '第 1～3 章', chapterStart: 0, chapterEnd: 2, startOffset: 0, endOffset: 100, chars: 100, estTokens: 75 },
  { label: '第 4～6 章', chapterStart: 3, chapterEnd: 5, startOffset: 0, endOffset: 100, chars: 100, estTokens: 75 },
  { label: '第 7 章', chapterStart: 6, chapterEnd: 6, startOffset: 0, endOffset: 100, chars: 100, estTokens: 75 },
]
const mkResult = (order, label, summary, chars, world) => ({
  chunkId: `c${order}`,
  order,
  label,
  extraction: { summary, characters: chars, world, error: undefined },
})
const mkEntity = (over = {}) => ({
  id: 'character:白露',
  kind: 'character',
  name: '白露',
  keys: ['character:白露'],
  aliases: ['伞匠'],
  mentions: [
    { chunkId: 'c0', order: 0, label: '第 1～3 章', item: { name: '白露', kind: 'character', aliases: [], gender: '女', description: '伞匠', traits: ['寡言'], relations: [], notes: [], importance: 5 } },
    { chunkId: 'c1', order: 1, label: '第 4～6 章', item: { name: '白露', kind: 'character', aliases: [], gender: '女', description: '伞匠', traits: ['寡言'], relations: [], notes: [], importance: 4 } },
  ],
  appearances: 2,
  importance: 5,
  weight: 90,
  gender: '女',
  description: '雨巷尽头的伞匠',
  traits: ['寡言'],
  relations: [{ name: '沈砚', relation: '主顾' }],
  notes: ['左手黄铜义肢'],
  ...over,
})

test('timePointLabel：中间块/末块/空计划', () => {
  assert.ok(timePointLabel(plans, 0).includes('第 1～3 章'))
  assert.equal(timePointLabel(plans, 2), '全书结尾')
  assert.equal(timePointLabel([], 5), '全书')
})

test('resultsUpTo：含边界、越界全量', () => {
  const results = [mkResult(0, 'a', 's0', [], []), mkResult(1, 'b', 's1', [], []), mkResult(2, 'c', 's2', [], [])]
  assert.equal(resultsUpTo(results, 1).length, 2)
  assert.equal(resultsUpTo(results, -1).length, 3)
  assert.equal(resultsUpTo(results, 99).length, 3)
})

test('storyOf/worldLinesOf：顺序、去重、截断', () => {
  const results = [
    mkResult(0, '第 1 段', '初入旧城', [], ['旧城多雨', '伞价三文']),
    mkResult(1, '第 2 段', '', [], ['旧城多雨']),
    mkResult(2, '第 3 段', '义肢之谜', [], []),
  ]
  const story = storyOf(results)
  assert.ok(story.includes('【第 1 段】初入旧城'))
  assert.ok(!story.includes('【第 2 段】'))
  assert.ok(story.includes('【第 3 段】义肢之谜'))
  assert.equal(worldLinesOf(results), '旧城多雨\n伞价三文')
  const big = [mkResult(0, 'x', 'y'.repeat(9000), [], [])]
  assert.ok(storyOf(big).length <= 8000)
})

test('protagonistCandidates：时间点过滤 + 隐藏排除 + 权重排序', () => {
  const early = mkEntity()
  const late = mkEntity({
    id: 'character:青梧', name: '青梧', keys: ['character:青梧'], weight: 95,
    mentions: [{ chunkId: 'c2', order: 2, label: '第 7 章', item: { name: '青梧', kind: 'character', aliases: [], gender: '', description: '', traits: [], relations: [], notes: [], importance: 3 } }],
  })
  const results = [mkResult(0, 'a', 's', [], []), mkResult(1, 'b', 's', [], []), mkResult(2, 'c', 's', [], [])]
  const overrides = { merges: [], splits: [], renames: {}, hidden: [], selected: null }
  const all = protagonistCandidates([late, early], results, overrides)
  assert.equal(all[0].name, '青梧', '权重高者在前')
  const tp = protagonistCandidates([late, early], resultsUpTo(results, 1), overrides)
  assert.deepEqual(tp.map((e) => e.name), ['白露'], '青梧未出场排除')
  const hidden = { ...overrides, hidden: ['character:白露'] }
  assert.deepEqual(protagonistCandidates([early], results, hidden), [])
})

test('castOf：排除主角、身份行、上限', () => {
  const a = mkEntity()
  const b = mkEntity({ id: 'character:沈砚', name: '沈砚', keys: ['character:沈砚'], description: '游历旅人\n第二行' })
  const overrides = { merges: [], splits: [], renames: {}, hidden: [], selected: null }
  const results = [mkResult(0, 'a', 's', [], [])]
  const cast = castOf([a, b], results, a.id, overrides)
  assert.equal(cast, '沈砚：游历旅人')
  assert.equal(castOf([a], results, a.id, overrides), '')
})

test('buildStyleTemplates：四种写法骨架非空且各异', () => {
  const styles = buildStyleTemplates()
  assert.equal(styles.length, 4)
  const labels = styles.map((x) => x.label)
  assert.ok(labels.includes('纯文本') && labels.includes('YAML') && labels.includes('W++') && labels.includes('XML'))
  for (const style of styles) {
    assert.ok(style.skeleton.includes('示例角色'))
  }
  assert.notEqual(styles[0].skeleton, styles[1].skeleton)
})

test('assembleByRules character：无 AI 出卡含名字/时间点/出处', () => {
  const entity = mkEntity()
  const results = [mkResult(0, '第 1 段', '初入旧城', [], ['旧城多雨'])]
  const out = assembleByRules({
    mode: 'character', novelTitle: '雨巷', entity, entities: [entity],
    results, plans, tpIndex: 0, userRole: '旅人', style: 'yaml',
  })
  assert.equal(out.card.name, '白露')
  assert.ok(out.card.description.includes('旧城'))
  assert.ok(out.card.scenario.includes('雨巷'))
  assert.ok(out.card.creatorNotes.includes('规则组装'))
  assert.ok(out.card.firstMes.includes('{{user}}'))
})

test('assembleByRules world：叙述者卡 + 其他实体进 entries', () => {
  const main = mkEntity()
  const other = mkEntity({ id: 'character:沈砚', name: '沈砚', keys: ['character:沈砚'] })
  const results = [mkResult(0, '第 1 段', 's', [], ['旧城多雨'])]
  const out = assembleByRules({
    mode: 'world', novelTitle: '雨巷', entity: undefined, entities: [main, other],
    results, plans, tpIndex: 0,
  })
  assert.equal(out.card.name, '雨巷')
  assert.ok((out.card.personality ?? '').includes('叙述'))
  assert.equal(out.entries.length, 2, '两实体都进世界书条目')
  assert.ok(out.entries.every((entry) => entry.content !== ''))
})

test('buildGenInput：全字段组装', () => {
  const entity = mkEntity()
  const results = [mkResult(0, '第 1 段', 's0', [], ['w0'])]
  const overrides = { merges: [], splits: [], renames: {}, hidden: [], selected: null }
  const input = buildGenInput({
    mode: 'character', novelTitle: '雨巷', entity, entities: [entity],
    results, plans, tpIndex: 0, userRole: '旅人',
    style: buildStyleTemplates()[1], greetings: 3, overrides,
  })
  assert.equal(input.mode, 'character')
  assert.ok(input.timePoint.includes('第 1 段') || input.timePoint.includes('之后'))
  assert.equal(input.userRole, '旅人')
  assert.equal(input.greetings, 3)
  assert.equal(input.style.label, 'YAML')
  assert.ok(input.story.includes('s0'))
})

test('loreEntriesFrom：前情提要首位常量 + 键数裁剪', () => {
  const entries = [
    { title: '油纸伞', keys: Array.from({ length: 30 }, (_, i) => `k${i}`), content: 'x'.repeat(9000) },
  ]
  const out = loreEntriesFrom(entries, '故事至此……', (i) => `id-${i}`)
  assert.equal(out[0].comment, '前情提要')
  assert.equal(out[0].constant, true)
  assert.equal(out[1].keys.length, 20)
  assert.equal(out[1].content.length, 8000)
  const noStory = loreEntriesFrom(entries, '', (i) => `id-${i}`)
  assert.equal(noStory[0].comment, '油纸伞')
})

test('summarizeOutcome/visibleAppearances：结果页数据', () => {
  const outcome = summarizeOutcome(
    [{ name: '白露', entries: 3, mode: 'character' }, { name: '雨巷', entries: 5, mode: 'world' }],
    ['青梧'], plans, 1
  )
  assert.equal(outcome.totalEntries, 8)
  assert.equal(outcome.failed.length, 1)
  assert.ok(outcome.timePoint.includes('第 4～6 章'))
  assert.equal(visibleAppearances(mkEntity(), [mkResult(0, 'a', 's', [], [])]), 1)
})
