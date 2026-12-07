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

const nc = await import('../src/services/tavern/novelCard.ts')
const { TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')

// ---------- 测试用工厂（纯 JS，无 TS 标注） ----------

const ch = (title, text) => ({ title, text, words: text.length })
const sentences = (n) => Array.from({ length: n }, (_, i) => `第${i}句话内容。`).join('')

const ent = (name, kind, over = {}) => ({
  name,
  kind,
  aliases: over.aliases || [],
  gender: over.gender || '',
  description: over.description || '',
  traits: over.traits || [],
  relations: over.relations || [],
  notes: over.notes || [],
  importance: over.importance || 0,
})
const extract = (characters, world = [], summary = '') => ({ summary, characters, world })
const chunk = (chunkId, order, label, characters, world = [], summary = '') => ({
  chunkId,
  order,
  label,
  extraction: extract(characters, world, summary),
})

// ============================================================================
// 一、分块计划
// ============================================================================

test('planChunks：连续短章合并到一块（章节边界）', () => {
  const chapters = [ch('第一章', sentences(30)), ch('第二章', sentences(30))]
  const plans = nc.planChunks(chapters, [0, 1], {})
  assert.equal(plans.length, 1)
  assert.equal(plans[0].chapterStart, 0)
  assert.equal(plans[0].chapterEnd, 1)
  assert.ok(plans[0].chars > 0)
  assert.ok(plans[0].label.includes('～'))
})

test('planChunks：单章超目标切分并对齐句子边界', () => {
  const body = sentences(1200) // 8400 字
  const chapters = [ch('长章', body)]
  const plans = nc.planChunks(chapters, [0], { targetTokens: 1500 })
  assert.ok(plans.length >= 3, `应切成多块，实际 ${plans.length}`)
  for (const p of plans) {
    assert.equal(p.chars, p.endOffset - p.startOffset)
    assert.equal(p.estTokens, Math.round(p.chars * nc.TOKENS_PER_CHAR))
    // 内部切点应回退到句子末尾（前一字符是 。）
    if (p.startOffset > 0) {
      assert.equal(body[p.startOffset - 1], '。', '起点未对齐句子边界')
    }
    if (p.endOffset < body.length) {
      assert.equal(body[p.endOffset - 1], '。', '终点未对齐句子边界')
    }
  }
  // 覆盖整章：首块起点 0，末块终点为整章长度（snap 不吞最后一句）
  assert.equal(plans[0].startOffset, 0)
})

test('planChunks：maxTokens 作为硬上限强制再切', () => {
  const chapters = [ch('章', sentences(1200))]
  const target = nc.planChunks(chapters, [0], {}) // 默认 16000 字/块 → 单块
  assert.equal(target.length, 1)
  const capped = nc.planChunks(chapters, [0], { maxTokens: 2000 })
  assert.ok(capped.length >= 3, `maxTokens 应触发拆分，实际 ${capped.length}`)
})

test('planChunks：两个短章在打包时并入同一块（合并小块）', () => {
  const chapters = [ch('甲', sentences(120)), ch('乙', sentences(120))] // 各约 900 字
  const plans = nc.planChunks(chapters, [0, 1], { targetTokens: 1500 }) // 目标约 2000 字/块
  assert.equal(plans.length, 1, '两块短章应合并成一块')
  assert.equal(plans[0].chapterStart, 0)
  assert.equal(plans[0].chapterEnd, 1)
})

test('planChunks：长章切分保留较小尾块（源 chunk.ts 不做尾部合并）', () => {
  const chapters = [ch('章', sentences(600))] // 5290 字
  const plans = nc.planChunks(chapters, [0], { targetTokens: 1500 }) // 约 2000/块 → 3 块
  assert.equal(plans.length, 3)
  assert.ok(plans.every((p) => p.chars > 0))
  // 最后一块是尾块，通常比前面的小
  assert.ok(plans[plans.length - 1].chars < plans[0].chars)
})

test('snapOffset：回退到最近句子边界，越界钳制', () => {
  const t = '一二三。四五六。七八九'
  assert.equal(nc.snapOffset(t, 0), 0)
  assert.equal(nc.snapOffset(t, 5), 4) // 回退到「一二三。」后
  assert.equal(nc.snapOffset(t, t.length + 99), t.length)
  assert.equal(nc.snapOffset('无标点的一段文字', 5), 5) // 找不到则原样切
})

test('chunkText：拼出带章节标题的正文，跨块标接上文', () => {
  const chapters = [ch('第一章', '开头。'), ch('第二章', '结尾。')]
  const plans = nc.planChunks(chapters, [0, 1], {})
  const text = nc.chunkText(chapters, plans[0])
  assert.ok(text.includes('【第一章】'))
  assert.ok(text.includes('【第二章】'))
  assert.ok(text.includes('开头。'))
})

test('estimateExtraction：估算块数/字数/token/调用数', () => {
  const est = nc.estimateExtraction([{ chars: 2000 }, { chars: 4000 }])
  assert.equal(est.chunks, 2)
  assert.equal(est.chars, 6000)
  assert.equal(est.calls, 2)
  // 2000*0.75+1500 + 4000*0.75+1500 = 1500+1500+3000+1500 = 7500
  assert.equal(est.estTokens, 7500)
})

// ============================================================================
// 二、抽取请求与解析
// ============================================================================

test('buildExtractRequest：系统提示 + 书名 + 花名册 + 正文', () => {
  const req = nc.buildExtractRequest({
    bookTitle: '剑来',
    chunkText: '正文内容',
    roster: '陈平安\n齐静春',
    world: '第 3～5 章',
  })
  assert.equal(req.json, true)
  assert.ok(req.system.includes('小说资料整理员'))
  assert.ok(req.user.includes('《剑来》'))
  assert.ok(req.user.includes('陈平安'))
  assert.ok(req.user.includes('正文内容'))
  assert.ok(req.user.includes('第 3～5 章'))
})

test('buildExtractRequest：无花名册时用占位文案', () => {
  const req = nc.buildExtractRequest({ bookTitle: '', chunkText: 'x' })
  assert.ok(req.user.includes('（还没有）'))
  assert.ok(req.user.includes('《未命名》'))
})

const CLEAN_JSON = JSON.stringify({
  summary: '一段概要',
  characters: [
    {
      name: '林轩',
      kind: 'character',
      aliases: ['小轩', '大人'],
      gender: '男',
      description: '少年剑客',
      traits: ['冷静'],
      relations: [{ name: '苏月', relation: '师妹' }],
      notes: ['初登场'],
      importance: 5,
    },
  ],
  world: ['修真世界'],
})

test('parseExtraction：干净 JSON', () => {
  const r = nc.parseExtraction(CLEAN_JSON)
  assert.equal(r.error, undefined)
  assert.equal(r.summary, '一段概要')
  assert.equal(r.characters[0].name, '林轩')
  assert.equal(r.characters[0].importance, 5)
  assert.deepEqual(r.world, ['修真世界'])
})

test('parseExtraction：代码围栏包裹', () => {
  const r = nc.parseExtraction('```json\n' + CLEAN_JSON + '\n```')
  assert.equal(r.characters[0].name, '林轩')
})

test('parseExtraction：前后废话仍能提取', () => {
  const r = nc.parseExtraction('好的，以下是整理结果：\n' + CLEAN_JSON + '\n希望对你有帮助！')
  assert.equal(r.characters.length, 1)
  assert.equal(r.summary, '一段概要')
})

test('parseExtraction：截断 JSON 尽力恢复', () => {
  const truncated =
    '{"summary":"概","characters":[{"name":"林轩","importance":5},{"name":"苏月","importance":4}],"world":["a"'
  const r = nc.parseExtraction(truncated)
  const names = r.characters.map((c) => c.name)
  assert.ok(names.includes('林轩'), `应恢复出林轩，实际 ${JSON.stringify(names)}`)
})

test('parseExtraction：坏输入返回空结果 + error，不抛', () => {
  let threw = false
  let r
  try {
    r = nc.parseExtraction('对不起，我无法为你处理这段敏感内容。')
  } catch {
    threw = true
  }
  assert.equal(threw, false, 'parseExtraction 不应抛异常')
  assert.equal(r.characters.length, 0)
  assert.ok(r.error && r.error.length > 0, '应带 error 字段')
})

test('parseExtraction：空串返回空 + error', () => {
  const r = nc.parseExtraction('   ')
  assert.equal(r.characters.length, 0)
  assert.ok(r.error)
})

// ============================================================================
// 三、实体合并
// ============================================================================

test('normalizeName：全半角、空白、间隔点、大小写', () => {
  assert.equal(nc.normalizeName('Ａ　Ｂ'), 'ab')
  assert.equal(nc.normalizeName('陈·皮'), '陈皮')
  assert.equal(nc.normalizeName('Alice'), 'alice')
  assert.equal(nc.normalizeName('  林 轩 '), '林轩')
})

test('nameKey：kind 前缀 + 规范化名', () => {
  assert.equal(nc.nameKey('character', ' 林 轩 '), 'character:林轩')
  assert.equal(nc.nameKey('place', 'A 城'), 'place:a城')
})

test('isGenericTerm：泛称与单字判定', () => {
  assert.equal(nc.isGenericTerm('大人'), true)
  assert.equal(nc.isGenericTerm('少女'), true)
  assert.equal(nc.isGenericTerm('甲'), true) // 单字
  assert.equal(nc.isGenericTerm(''), true)
  assert.equal(nc.isGenericTerm('林轩'), false)
})

test('isHonorificKey：姓加客套称呼命中，带官职不命中', () => {
  assert.equal(nc.isHonorificKey('冯大人'), true)
  assert.equal(nc.isHonorificKey('陈小姐'), true)
  assert.equal(nc.isHonorificKey('林轩'), false)
  assert.equal(nc.isHonorificKey('马太守'), false)
})

test('isGenericAlias：泛称/姓加称谓判为通用，专名不判', () => {
  assert.equal(nc.isGenericAlias('大人'), true)
  assert.equal(nc.isGenericAlias('陈大人'), true)
  assert.equal(nc.isGenericAlias('马太守'), true)
  assert.equal(nc.isGenericAlias('林轩'), false)
})

const MERGE_RESULTS = [
  chunk(
    'c1',
    1,
    '第1块',
    [
      ent('林轩', 'character', {
        importance: 5,
        aliases: ['小轩'],
        description: '少年剑客，天资过人，来历颇为神秘',
      }),
      ent('青云宗', 'organization', { description: '修真大宗门' }),
    ],
    ['修真世界']
  ),
  chunk(
    'c2',
    2,
    '第2块',
    [
      ent('小轩', 'character', { importance: 4 }),
      ent('荒野', 'place', { description: '荒山野岭' }),
    ],
    ['灵石为币']
  ),
]

test('mergeEntities：别名跨块归并 + appearances', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  const char = merged.find((e) => e.kind === 'character')
  assert.ok(char, '应有合并后的人物')
  assert.equal(char.name, '林轩')
  assert.equal(char.appearances, 2, '林轩在两块出现')
  assert.ok(char.aliases.includes('小轩'))
  const chars = merged.filter((e) => e.kind === 'character')
  assert.equal(chars.length, 1, '小轩应被并入林轩，只剩一个')
})

test('mergeEntities：排序人物在前', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  assert.equal(merged[0].kind, 'character')
})

test('isRecommended：出场≥2 / 重要人物 / 描述足长', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  const char = merged.find((e) => e.kind === 'character')
  assert.equal(nc.isRecommended(char, 5), true) // appearances 2
  const place = merged.find((e) => e.kind === 'place')
  assert.equal(nc.isRecommended(place, 5), false) // 单块出现 + 描述短
  assert.equal(nc.isRecommended(place, 2), true) // 块数≤2 全选
})

test('mergeEntities：splits 阻止别名合并', () => {
  const overrides = { ...nc.EMPTY_OVERRIDES, splits: [nc.nameKey('character', '小轩')] }
  const merged = nc.mergeEntities(MERGE_RESULTS, overrides)
  const chars = merged.filter((e) => e.kind === 'character')
  assert.equal(chars.length, 2, '拆出后林轩与小轩各自独立')
})

test('setSelected：展开推荐并勾选/取消', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  const place = merged.find((e) => e.kind === 'place')
  const sel = nc.setSelected(nc.EMPTY_OVERRIDES, merged, [place], true, 5)
  assert.ok(sel.selected)
  assert.ok(place.keys.every((k) => sel.selected.includes(k)))
  const unsel = nc.setSelected(sel, merged, [place], false, 5)
  assert.ok(!place.keys.some((k) => unsel.selected.includes(k)))
})

test('setHidden：隐藏与恢复', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  const char = merged.find((e) => e.kind === 'character')
  const hidden = nc.setHidden(nc.EMPTY_OVERRIDES, [char], true)
  assert.ok(char.keys.every((k) => hidden.hidden.includes(k)))
  assert.equal(nc.isHidden(char, hidden), true)
  const shown = nc.setHidden(hidden, [char], false)
  assert.equal(nc.isHidden(char, shown), false)
})

test('mergeOverride：手动合并两个同类对象', () => {
  const results = [
    chunk('c1', 1, '块1', [
      ent('A城', 'place', { description: '一座大城' }),
      ent('B城', 'place', { description: '另一座城' }),
    ]),
  ]
  const merged = nc.mergeEntities(results)
  const places = merged.filter((e) => e.kind === 'place')
  assert.equal(places.length, 2)
  const o = nc.mergeOverride(nc.EMPTY_OVERRIDES, places)
  assert.ok(o.merges.length >= 1)
  assert.equal(o.merges[0][0], places[0].id)
  assert.equal(o.renames[places[0].id], places[0].name)
})

// ============================================================================
// 四、卡生成
// ============================================================================

test('buildNovelCardRequest：character 模式带主角', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  const char = merged.find((e) => e.kind === 'character')
  const req = nc.buildNovelCardRequest({ mode: 'character', bookTitle: '剑来', entity: char })
  assert.equal(req.json, true)
  assert.ok(req.system.includes('单角色卡') || req.system.includes('一个人物'))
  assert.ok(req.user.includes('{{char}}：林轩'))
  assert.ok(req.user.includes('必须用「林轩」'))
})

test('buildNovelCardRequest：world 模式带世界观总述', () => {
  const req = nc.buildNovelCardRequest({
    mode: 'world',
    bookTitle: '剑来',
    worldText: '九州修真世界',
  })
  assert.ok(req.system.includes('世界卡'))
  assert.ok(req.user.includes('九州修真世界'))
  assert.ok(req.user.includes('世界观总述'))
})

const CARD_JSON = JSON.stringify({
  name: '林轩',
  description: '少年剑客',
  personality: '冷静果决',
  scenario: '青云宗山门',
  greeting: '他缓缓转身……',
  alternate_greetings: ['第二开场'],
  mes_example: '<START>',
  creator_notes: '出自剑来',
  tags: ['仙侠', '冷峻'],
  story_so_far: '前情提要看这里',
  worldEntries: [{ title: '苏月', keys: ['苏月'], content: '林轩的师妹' }],
})

test('parseNovelCard：完整结构', () => {
  const d = nc.parseNovelCard(CARD_JSON)
  assert.equal(d.error, undefined)
  assert.equal(d.name, '林轩')
  assert.equal(d.greeting, '他缓缓转身……')
  assert.deepEqual(d.tags, ['仙侠', '冷峻'])
  assert.equal(d.story_so_far, '前情提要看这里')
  assert.equal(d.worldEntries.length, 1)
})

test('parseNovelCard：缺字段兜底为空，坏组合带 error', () => {
  const d = nc.parseNovelCard('{"name":"只给名字"}')
  assert.equal(d.name, '只给名字')
  assert.equal(d.description, '')
  assert.equal(d.worldEntries.length, 0)
  assert.ok(d.error, '缺描述与开场白应有 error')
})

test('parseNovelCard：坏 JSON 不抛，返回空草稿 + error', () => {
  let threw = false
  let d
  try {
    d = nc.parseNovelCard('这不是 JSON')
  } catch {
    threw = true
  }
  assert.equal(threw, false)
  assert.equal(d.name, '')
  assert.ok(d.error)
})

test('toDraftCard：前情提要作为第一条常量条目，可关', () => {
  const d = nc.parseNovelCard(CARD_JSON)
  const on = nc.toDraftCard(d, [], { storyEntry: true })
  assert.equal(on.entries[0].comment, nc.STORY_ENTRY)
  assert.equal(on.entries[0].constant, true)
  assert.deepEqual(on.entries[0].keys, [])
  const off = nc.toDraftCard(d, [], { storyEntry: false })
  assert.ok(!off.entries.some((e) => e.comment === nc.STORY_ENTRY))
})

test('toDraftCard：keys 上限 KEYS_PER_ENTRY，正文裁剪到 FIELD', () => {
  const manyKeys = Array.from({ length: 30 }, (_, i) => `关键${i}`)
  const lore = [{ title: '条目', keys: manyKeys, content: '内容' }]
  const draft = {
    name: 'x',
    description: 'a'.repeat(40000),
    personality: '',
    scenario: '',
    greeting: 'g',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    tags: [],
    story_so_far: '',
    worldEntries: [],
  }
  const out = nc.toDraftCard(draft, lore, { storyEntry: false })
  assert.equal(out.card.description.length, TAVERN_LIMITS.FIELD)
  const entry = out.entries.find((e) => e.comment === '条目')
  assert.equal(entry.keys.length, TAVERN_LIMITS.KEYS_PER_ENTRY)
})

test('toDraftCard：合并 lorebook 与 draft.worldEntries', () => {
  const d = nc.parseNovelCard(CARD_JSON)
  const lore = [{ title: '青云宗', keys: ['青云宗'], content: '宗门' }]
  const out = nc.toDraftCard(d, lore, { storyEntry: true })
  const titles = out.entries.map((e) => e.comment)
  assert.ok(titles.includes('青云宗'))
  assert.ok(titles.includes('苏月')) // 来自 draft.worldEntries
})

// ============================================================================
// 五、世界书整理批次
// ============================================================================

test('entityToItem / worldToItem：产出批次项', () => {
  const merged = nc.mergeEntities(MERGE_RESULTS)
  const char = merged.find((e) => e.kind === 'character')
  const item = nc.entityToItem(char, 0)
  assert.equal(item.id, 'c0')
  assert.equal(item.kind, 'character')
  assert.ok(item.notes.includes('林轩') || item.name === '林轩')
  const w = nc.worldToItem(['修真世界', '灵石为币'])
  assert.equal(w.id, 'w0')
  assert.equal(w.kind, 'world')
  assert.ok(w.notes.includes('修真世界'))
})

test('batchItems：按字数分批边界', () => {
  const small = (n) =>
    Array.from({ length: n }, (_, i) => ({
      id: `c${i}`,
      kind: 'character',
      name: `名${i}`,
      aliases: [],
      notes: 'x'.repeat(3000),
    }))
  assert.equal(nc.batchItems(small(4), 14000).length, 1)
  assert.equal(nc.batchItems(small(5), 14000).length, 2)
  const big = [{ id: 'c0', kind: 'character', name: '大', aliases: [], notes: 'y'.repeat(20000) }]
  assert.equal(nc.batchItems(big, 14000).length, 1, '超大单条自成一批')
})

test('buildConsolidateRequest + parseConsolidation：往返并清洗 keys', () => {
  const items = [
    { id: 'c0', kind: 'character', name: '林轩', aliases: ['小轩'], notes: '少年剑客' },
    { id: 'w0', kind: 'world', name: '世界观', aliases: [], notes: '- 修真世界' },
  ]
  const req = nc.buildConsolidateRequest({ bookTitle: '剑来', items })
  assert.equal(req.json, true)
  assert.ok(req.user.includes('林轩'))
  assert.ok(req.user.includes('世界观'))

  const modelOut = JSON.stringify({
    entries: [
      {
        title: '林轩',
        keys: ['林轩', '小轩', '大人', '冯将军'],
        content: '姓名：林轩\n身份：剑客',
      },
      { title: '世界观', keys: ['随便'], content: '修真世界，灵石为币' },
    ],
  })
  const parsed = nc.parseConsolidation(modelOut)
  const lin = parsed.find((e) => e.title === '林轩')
  assert.ok(lin.keys.includes('林轩'))
  assert.ok(lin.keys.includes('小轩'))
  assert.ok(!lin.keys.includes('大人'), '泛称 key 应被清洗')
  assert.ok(!lin.keys.includes('冯将军'), '姓加称呼 key 应被清洗')
  const world = parsed.find((e) => e.title === '世界观')
  assert.deepEqual(world.keys, [], '世界观 keys 应为空')
})

test('parseConsolidation：坏输入返回空数组，不抛', () => {
  let threw = false
  let r
  try {
    r = nc.parseConsolidation('无法处理')
  } catch {
    threw = true
  }
  assert.equal(threw, false)
  assert.equal(r.length, 0)
})

test('dropSharedKeys：共用语义键去重', () => {
  const entries = [
    { comment: 'A城', keys: ['A城', 'shared', 'onlyA'] },
    { comment: 'shared', keys: ['shared', 'onlyB'] },
  ]
  const out = nc.dropSharedKeys(entries)
  assert.deepEqual(out[0].keys, ['A城', 'onlyA'], 'shared 归给 comment 命中的条目')
  assert.deepEqual(out[1].keys, ['shared', 'onlyB'], 'shared 命中自身保留')
})
