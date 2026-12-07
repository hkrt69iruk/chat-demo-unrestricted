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
  NAME_STYLES,
  QUICK_FIELDS,
  DESCRIPTION_FORMATS,
  BANNED_NAMES,
  FALLBACK_NAME,
  rollName,
  namePool,
  isBannedName,
  buildQuickDescription,
  mergeIntoDescription,
  quickFieldSummary,
  normalizeNameStyle,
  normalizeQuickField,
  quickFieldLabel,
} = await import('../src/services/tavern/cardGen.ts')

const { TAVERN_LIMITS } = await import('../src/services/tavern/types.ts')

const STYLES = ['modern', 'classic', 'japanese', 'fantasy']
const FIELD_KEYS = [
  'appearance',
  'personality',
  'speech',
  'relationship',
  'outfit',
  'abilities',
  'routine',
  'background',
]
const FORMATS = ['plain', 'yaml', 'wpp', 'xml']

const constRng = (v) => () => v

const seqRng = (values) => {
  let i = 0
  return () => {
    const v = values[i % values.length]
    i += 1
    return v === undefined ? 0 : v
  }
}

// ---------- 常量表结构 ----------

test('NAME_STYLES：四风格、value 唯一、中文 label 非空', () => {
  assert.equal(NAME_STYLES.length, 4)
  assert.deepEqual(
    NAME_STYLES.map((s) => s.value),
    STYLES
  )
  assert.deepEqual(
    NAME_STYLES.map((s) => s.label),
    ['现代', '古风', '日式', '西幻']
  )
  assert.equal(new Set(NAME_STYLES.map((s) => s.value)).size, NAME_STYLES.length)
  for (const s of NAME_STYLES) {
    assert.ok(typeof s.label === 'string' && s.label.length > 0, `label 缺失: ${s.value}`)
  }
})

test('QUICK_FIELDS：八栏目、value 唯一、label 与 hint 均非空', () => {
  assert.equal(QUICK_FIELDS.length, 8)
  assert.deepEqual(
    QUICK_FIELDS.map((f) => f.value),
    FIELD_KEYS
  )
  assert.equal(new Set(QUICK_FIELDS.map((f) => f.value)).size, QUICK_FIELDS.length)
  for (const f of QUICK_FIELDS) {
    assert.ok(f.label && f.label.length > 0, `label 缺失: ${f.value}`)
    assert.ok(f.hint && f.hint.length > 0, `hint 缺失: ${f.value}`)
    assert.ok(!f.label.includes('\n'), `label 应为一行: ${f.value}`)
  }
})

test('DESCRIPTION_FORMATS：四写法、value 唯一、label 非空', () => {
  assert.deepEqual(
    DESCRIPTION_FORMATS.map((f) => f.value),
    FORMATS
  )
  assert.equal(new Set(DESCRIPTION_FORMATS.map((f) => f.value)).size, DESCRIPTION_FORMATS.length)
  for (const f of DESCRIPTION_FORMATS) {
    assert.ok(typeof f.label === 'string' && f.label.length > 0, `label 缺失: ${f.value}`)
  }
})

test('BANNED_NAMES：烂俗名清单已搬运（整名 / 中文名 / 西式名三类都在）', () => {
  assert.ok(BANNED_NAMES.includes('顾景琛'))
  assert.ok(BANNED_NAMES.includes('林知夏'))
  assert.ok(BANNED_NAMES.includes('知意'))
  assert.ok(BANNED_NAMES.includes('Elara'))
  assert.ok(BANNED_NAMES.includes('艾拉拉'))
  assert.ok(BANNED_NAMES.length >= 40, `清单太短: ${BANNED_NAMES.length}`)
  assert.equal(new Set(BANNED_NAMES).size, BANNED_NAMES.length, '清单不应有重复项')
})

// ---------- 池子规模 ----------

test('namePool：每风格池子 ≥30，且数组只读、无空名', () => {
  for (const style of STYLES) {
    const pool = namePool(style)
    assert.ok(pool.length >= 30, `${style} 池子只有 ${pool.length} 个`)
    assert.ok(Object.isFrozen(pool), `${style} 池子应冻结`)
    for (const name of pool) {
      assert.ok(typeof name === 'string' && name.trim().length > 0)
    }
    assert.equal(new Set(pool).size, pool.length, `${style} 池子不应有重复名`)
  }
})

test('namePool：同风格两次取用是同一份缓存（不重复计算）', () => {
  assert.equal(namePool('modern'), namePool('modern'))
})

// ---------- rollName 命中池内 ----------

test('rollName modern：固定 rng 命中池内（首/中/末）', () => {
  const pool = namePool('modern')
  assert.equal(rollName('modern', constRng(0)), pool[0])
  assert.equal(rollName('modern', constRng(0.5)), pool[Math.floor(pool.length / 2)])
  assert.equal(rollName('modern', constRng(0.9999999)), pool[pool.length - 1])
  assert.ok(pool.includes('王安然'), '姓氏 × 女名 组合应在池内')
})

test('rollName classic：四字复姓组合也在池内，固定 rng 可复现', () => {
  const pool = namePool('classic')
  assert.equal(rollName('classic', constRng(0)), pool[0])
  assert.ok(pool.includes('慕容婉卿'))
  assert.ok(pool.includes('独孤长风'))
})

test('rollName japanese：固定 rng 命中池内，无分隔符拼接', () => {
  const pool = namePool('japanese')
  const hit = rollName('japanese', constRng(0.31415))
  assert.ok(pool.includes(hit), `未命中池子: ${hit}`)
  assert.ok(pool.includes('佐藤葵'))
  assert.ok(!hit.includes(' '), `日式名不该有空格: ${hit}`)
})

test('rollName fantasy：名在前 + 空格分隔（西式语序）', () => {
  const pool = namePool('fantasy')
  const hit = rollName('fantasy', constRng(0.777))
  assert.ok(pool.includes(hit), `未命中池子: ${hit}`)
  const parts = hit.split(' ')
  assert.equal(parts.length, 2)
  assert.ok(pool.includes('Alice Ashford'), '名在前、姓在后')
})

test('rollName：rng 越界 / 非数 / 抛异常都被兜住，结果仍是池内名', () => {
  const pool = namePool('modern')
  const throwing = () => {
    throw new Error('boom')
  }
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE, -3, 5, 1, throwing]) {
    const hit = rollName('modern', typeof bad === 'function' ? bad : constRng(bad))
    assert.ok(pool.includes(hit), `坏 rng ${String(bad)} 产出非法名: ${hit}`)
  }
  assert.equal(rollName('modern', constRng(1)), pool[0], 'rng=1 应回绕到首位')
})

test('rollName：rng 缺省不炸（默认 Math.random），多次调用都在池内', () => {
  const pool = namePool('fantasy')
  for (let i = 0; i < 40; i++) {
    const hit = rollName('fantasy')
    assert.ok(typeof hit === 'string' && hit.length > 0)
    assert.ok(pool.includes(hit), `默认 rng 产出池外名: ${hit}`)
    assert.equal(isBannedName(hit), false, `默认 rng 产出烂俗名: ${hit}`)
  }
  for (const bad of [null, undefined, 0, 'x', {}]) {
    assert.ok(pool.includes(rollName('fantasy', bad)))
  }
})

test('rollName：未知风格 / 空池返回兜底名', () => {
  assert.equal(rollName('no-such-style'), FALLBACK_NAME)
  assert.equal(rollName(undefined, constRng(0)), FALLBACK_NAME)
  assert.equal(rollName('', constRng(0.4)), FALLBACK_NAME)
  assert.ok(FALLBACK_NAME.length > 0)
})

test('rollName：同一 rng 序列结果确定（无隐藏状态）', () => {
  const seq = [0.123, 0.987, 0.5]
  for (const style of STYLES) {
    assert.equal(rollName(style, seqRng(seq)), rollName(style, seqRng(seq)))
  }
})

// ---------- 烂俗名永不出现 ----------

test('烂俗名永不出现：四风格全池遍历断言', () => {
  const banned = new Set(BANNED_NAMES)
  for (const style of STYLES) {
    const pool = namePool(style)
    for (const name of pool) {
      assert.equal(isBannedName(name), false, `${style} 池内出现烂俗名: ${name}`)
      assert.equal(banned.has(name), false, `${style} 池内命中清单: ${name}`)
    }
    assert.ok(pool.length > 0)
  }
})

test('烂俗名过滤确实生效：林知夏能被组合出来但不在池内', () => {
  const pool = namePool('modern')
  assert.equal(isBannedName('林知夏'), true, '林知夏应在烂俗清单语义内')
  assert.equal(pool.includes('林知夏'), false, '过滤后池子不该再含林知夏')
  assert.ok(pool.includes('林安然'), '同姓的其他名照常保留')
})

test('isBannedName：整名 / 名段 / 西式分段三种命中 + 空值不误伤', () => {
  for (const hit of [
    '顾景琛',
    '陆沉',
    '许诺',
    '沈砚之',
    '慕容北辰',
    'Elara',
    'Elara Thorne',
    '凯尔',
  ]) {
    assert.equal(isBannedName(hit), true, `应判为烂俗: ${hit}`)
  }
  for (const ok of ['', '   ', '王小明', 'Ashford', '慕容长风', '佐藤葵']) {
    assert.equal(isBannedName(ok), false, `不该误伤: ${ok}`)
  }
  assert.equal(isBannedName(null), false)
  assert.equal(isBannedName(undefined), false)
})

// ---------- buildQuickDescription ----------

const full = {
  appearance: '高挑，黑发及肩，琥珀色眼睛，左眼角有泪痣',
  personality: '傲娇，嘴硬心软，生人面前冷淡，熟人面前话很多',
  speech: '说话带刺，爱用反问，自称「本小姐」',
  relationship: '青梅竹马，表面嫌弃实则很在意',
  outfit: '白衬衫配针织开衫，戴一块旧手表',
  abilities: '剑术、医术、占卜',
  routine: '早上练剑；白天在医馆坐诊；晚上独自喝酒',
  background: '出身将门，家道中落后隐姓埋名行医',
}

test('plain：全填时输出「名字，外貌：…」的一行段落，含所有栏目', () => {
  const out = buildQuickDescription('沈青梧', full, 'plain')
  assert.ok(out.startsWith('沈青梧，外貌：高挑'), out.slice(0, 40))
  for (const f of QUICK_FIELDS) {
    assert.ok(out.includes(`${f.label}：`), `缺栏目 ${f.label}`)
  }
  assert.ok(out.includes('傲娇'))
  assert.ok(out.endsWith('。'))
  assert.equal(out.includes('（待补'), false, '全填不该有占位')
  assert.equal(out.includes('\n'), false, 'plain 是一行段落')
})

test('plain：只填部分字段时，未填留占位提示，已填不编造', () => {
  const out = buildQuickDescription(
    '沈青梧',
    { appearance: '银白长发', background: '流浪剑士' },
    'plain'
  )
  assert.ok(out.includes('外貌：银白长发'))
  assert.ok(out.includes('背景：流浪剑士'))
  assert.ok(out.includes('（待补：性格）'), out)
  assert.ok(out.includes('（待补：日常作息）'))
  const placeholders = out.match(/（待补：[^）]+）/g) || []
  assert.equal(placeholders.length, 6, `应有 6 个占位，实得 ${placeholders.length}`)
})

test('plain：值里的换行压成分号，多行内容不破坏段落', () => {
  const out = buildQuickDescription('甲', { routine: '早上练剑\n白天坐诊\n晚上喝酒' }, 'plain')
  assert.ok(out.includes('日常作息：早上练剑；白天坐诊；晚上喝酒'), out)
})

test('yaml：key: value 行 + 名字行 + 列表字段展开成序列', () => {
  const out = buildQuickDescription('沈青梧', full, 'yaml')
  assert.ok(out.startsWith('name: 沈青梧\n'), out.slice(0, 30))
  assert.ok(out.includes('appearance: 高挑，黑发及肩，琥珀色眼睛，左眼角有泪痣\n'))
  assert.ok(out.includes('speech_style: 说话带刺，爱用反问，自称「本小姐」\n'))
  assert.ok(out.includes('relationship_with_{{user}}: 青梅竹马，表面嫌弃实则很在意\n'))
  assert.ok(out.includes('abilities:\n  - 剑术\n  - 医术\n  - 占卜\n'), out)
  assert.ok(out.includes('daily_routine: 早上练剑；白天在医馆坐诊；晚上独自喝酒\n'), out)
  assert.ok(out.endsWith('\n'))
})

test('yaml：值里有换行时写成 | 块标量并整体缩进两格', () => {
  const out = buildQuickDescription('A', { background: '出身将门\n家道中落\n现在隐姓埋名' }, 'yaml')
  assert.ok(out.includes('background: |\n  出身将门\n  家道中落\n  现在隐姓埋名\n'), out)
})

test('yaml：值含冒号 / # / 布尔与数字样式时用引号包裹，保持可解析', () => {
  const out = buildQuickDescription('A', { personality: '口头禅: 嗯？', speech: '2025' }, 'yaml')
  assert.ok(out.includes('personality: "口头禅: 嗯？"'), out)
  assert.ok(out.includes('speech_style: "2025"'), '数字样式要加引号')
  const hash = buildQuickDescription('A', { background: '不写 #tag' }, 'yaml')
  assert.ok(hash.includes('background: "不写 #tag"'), hash)
})

test('yaml：只填部分字段时未填栏留占位提示', () => {
  const out = buildQuickDescription('A', { outfit: '斗篷' }, 'yaml')
  assert.ok(out.includes('outfit: 斗篷\n'))
  assert.ok(out.includes('appearance: （待补：外貌）'), out)
  assert.ok(out.includes('abilities: （待补：能力）'))
})

test('wpp：[ 名字 ↔ 栏目 : {…} ] 骨架，多值用 + 连接，内层双引号降级', () => {
  const out = buildQuickDescription('沈青梧', full, 'wpp')
  assert.ok(out.startsWith('[ 沈青梧\n'), out.slice(0, 20))
  assert.ok(out.includes('↔ 外貌 : { "高挑，黑发及肩，琥珀色眼睛，左眼角有泪痣" }'))
  assert.ok(out.includes('↔ 能力 : { "剑术" + "医术" + "占卜" }'), out)
  assert.ok(out.trimEnd().endsWith(']'))
  const quoted = buildQuickDescription('B', { speech: '自称"本小姐"' }, 'wpp')
  assert.ok(quoted.includes('↔ 说话方式 : { "自称\'本小姐\'" }'), quoted)
})

test('wpp：未填栏目也是骨架一行，占位可读', () => {
  const out = buildQuickDescription('B', {}, 'wpp')
  for (const f of QUICK_FIELDS) {
    assert.ok(out.includes(`↔ ${f.label} : { （待补：${f.label}） }`), `缺占位行: ${f.label}`)
  }
})

test('xml：<栏目>…</栏目> 标签分段，值内特殊字符被转义', () => {
  const out = buildQuickDescription('沈青梧', full, 'xml')
  assert.ok(out.startsWith('<沈青梧>\n<名字>沈青梧</名字>\n'), out.slice(0, 40))
  assert.ok(out.includes('<外貌>高挑，黑发及肩，琥珀色眼睛，左眼角有泪痣</外貌>'))
  assert.ok(out.includes('<背景>出身将门，家道中落后隐姓埋名行医</背景>'))
  assert.ok(out.trimEnd().endsWith('</沈青梧>'))
  const esc = buildQuickDescription('C', { appearance: '身高<170 & 爱笑 >3 处疤痕' }, 'xml')
  assert.ok(esc.includes('<外貌>身高&lt;170 &amp; 爱笑 &gt;3 处疤痕</外貌>'), esc)
})

test('xml：名字含空格等非法标签字符时退回 <character> 包裹', () => {
  const out = buildQuickDescription('Iron & Frost', { personality: '冷静' }, 'xml')
  assert.ok(out.startsWith('<character>\n<名字>Iron &amp; Frost</名字>\n'), out.slice(0, 60))
  assert.ok(out.trimEnd().endsWith('</character>'))
})

test('全空 values：四种写法都仍含名字与全部占位（骨架不为空）', () => {
  for (const format of FORMATS) {
    const out = buildQuickDescription('沈青梧', {}, format)
    assert.ok(out.includes('沈青梧'), `${format} 丢了名字`)
    for (const f of QUICK_FIELDS) {
      assert.ok(out.includes(f.label), `${format} 缺栏目 ${f.label}`)
      assert.ok(out.includes('（待补'), `${format} 缺占位`)
    }
    assert.ok(out.length > 40, `${format} 骨架过短`)
  }
})

test('空名字 / 非字符串 values：回退 {{char}} 宏且不抛', () => {
  for (const format of FORMATS) {
    const out = buildQuickDescription('   ', { appearance: 'x' }, format)
    assert.ok(out.includes('{{char}}'), `${format} 未回退宏`)
  }
  assert.ok(buildQuickDescription('A', undefined, 'plain').includes('（待补：外貌）'))
  assert.ok(buildQuickDescription(undefined, null, 'yaml').includes('name: '))
})

test('未知 format 按纯文本回退', () => {
  const out = buildQuickDescription('A', { appearance: '高挑' }, 'json')
  assert.equal(out, buildQuickDescription('A', { appearance: '高挑' }, 'plain'))
  assert.ok(out.startsWith('A，外貌：高挑'))
})

test('输出裁剪到 TAVERN_LIMITS.FIELD（四种写法都裁）', () => {
  const huge = Object.fromEntries(FIELD_KEYS.map((k) => [k, '设'.repeat(5000)]))
  for (const format of FORMATS) {
    const out = buildQuickDescription('沈青梧', huge, format)
    assert.ok(out.length <= TAVERN_LIMITS.FIELD, `${format} 超出上限 ${out.length}`)
    assert.equal(out.length, TAVERN_LIMITS.FIELD, `${format} 应裁到上限`)
  }
  const normal = buildQuickDescription('沈青梧', full, 'yaml')
  assert.ok(normal.length < 1000, '正常长度不该被裁')
})

// ---------- mergeIntoDescription ----------

test('mergeIntoDescription：已有描述为空时直接用生成结果', () => {
  const gen = buildQuickDescription('A', { appearance: '高挑' }, 'yaml')
  assert.equal(mergeIntoDescription('', gen), gen.trim())
  assert.equal(mergeIntoDescription('   \n\n  ', gen), gen.trim())
  assert.equal(mergeIntoDescription(undefined, gen), gen.trim())
})

test('mergeIntoDescription：已有描述非空时追加空行分隔的新段落，原文不覆盖', () => {
  const existing = '她住在山脚的医馆。\n养了一只黑猫。'
  const merged = mergeIntoDescription(existing, '生成的骨架')
  assert.equal(merged, `${existing}\n\n生成的骨架`)
  assert.ok(merged.startsWith(existing), '原文必须原样保留')
  assert.ok(merged.includes('\n\n生成'), '应以空行分隔')
  const trimmed = mergeIntoDescription('原文\n\n\n', '新段落\n\n')
  assert.equal(trimmed, '原文\n\n新段落')
})

test('mergeIntoDescription：生成结果为空白时保持原文；结果仍受 FIELD 上限', () => {
  assert.equal(mergeIntoDescription('原文', '   \n '), '原文')
  assert.equal(mergeIntoDescription('原文', ''), '原文')
  const big = mergeIntoDescription('字'.repeat(TAVERN_LIMITS.FIELD - 4), '尾巴内容很多')
  assert.equal(big.length, TAVERN_LIMITS.FIELD)
})

// ---------- quickFieldSummary ----------

test('quickFieldSummary：已填栏目中文名逗号连接，空白值不算已填', () => {
  assert.equal(
    quickFieldSummary({ appearance: '高挑', personality: '   ', abilities: '剑术' }),
    '外貌，能力'
  )
  assert.equal(quickFieldSummary(full), QUICK_FIELDS.map((f) => f.label).join('，'))
  assert.equal(quickFieldSummary({}), '')
  assert.equal(quickFieldSummary(undefined), '')
  assert.equal(quickFieldSummary({ no_such_field: 'x' }), '')
})

// ---------- 归一化辅助 ----------

test('normalizeNameStyle / normalizeQuickField / quickFieldLabel 挡住脏值', () => {
  assert.equal(normalizeNameStyle('classic'), 'classic')
  assert.equal(normalizeNameStyle('ancient'), undefined, '源库旧 id 不该直接放过')
  assert.equal(normalizeNameStyle(''), undefined)
  assert.equal(normalizeQuickField('routine'), 'routine')
  assert.equal(normalizeQuickField('likes'), undefined)
  assert.equal(quickFieldLabel('speech'), '说话方式')
})
