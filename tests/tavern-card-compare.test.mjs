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

const { compareCards, compareBooks, describeField, restoreField, isRestorable, formatChangeList } =
  await import('../src/services/tavern/cardCompare.ts')

// ---------- 夹具（字段形状对齐 src/services/tavern/types.ts 的 TavernCard / LoreBook）----------

const baseCard = (over = {}) => ({
  id: 'card-1',
  spec: 'v3',
  name: 'Aria',
  description: '银发法师',
  personality: '冷静克制',
  scenario: '雨夜的酒馆',
  firstMes: '{{char}} 推门进来',
  alternateGreetings: ['你好呀', '再见'],
  mesExample: '<example>你好</example>',
  systemPrompt: '',
  creatorNotes: 'by me',
  tags: ['fantasy', 'mage'],
  avatar: '',
  bookId: 'book-1',
  createdAt: 1,
  updatedAt: 2,
  ...over,
})

const entry = (over = {}) => ({
  id: 'e1',
  keys: ['aria'],
  secondaryKeys: [],
  comment: '主角',
  content: 'Aria 是法师',
  constant: false,
  selective: false,
  caseSensitive: false,
  wholeWord: true,
  useRegex: false,
  order: 10,
  depth: 0,
  position: 'defs',
  enabled: true,
  ...over,
})

const baseBook = (over = {}) => ({
  id: 'book-1',
  name: 'Aria 世界书',
  entries: [entry()],
  recursive: false,
  scanDepth: 2,
  budgetTokens: 1000,
  ...over,
})

const byPath = (changes, path) => changes.filter((c) => c.path === path)

// ---------- compareCards ----------

test('compareCards：完全相同返回空列表', () => {
  assert.deepEqual(compareCards(baseCard(), baseCard()), [])
  assert.deepEqual(compareCards(baseCard({ greetingIndex: 1 }), baseCard({ greetingIndex: 1 })), [])
})

test('compareCards：单字段改动只出一处，带中文标签与分组', () => {
  const changes = compareCards(baseCard(), baseCard({ name: '艾瑞亚' }))
  assert.equal(changes.length, 1)
  const c = changes[0]
  assert.equal(c.kind, 'changed')
  assert.equal(c.path, 'name')
  assert.equal(c.label, '角色名')
  assert.equal(c.group, '角色字段')
  assert.equal(c.before, 'Aria')
  assert.equal(c.after, '艾瑞亚')
})

test('compareCards：多字段改动逐字段列出', () => {
  const changes = compareCards(
    baseCard(),
    baseCard({ description: '黑发剑士', personality: '暴躁', systemPrompt: '你是 Aria' })
  )
  assert.equal(changes.length, 3)
  assert.deepEqual(
    changes.map((c) => c.path),
    ['description', 'personality', 'systemPrompt']
  )
  assert.deepEqual(
    changes.map((c) => c.group),
    ['角色字段', '角色字段', '角色字段']
  )
  assert.equal(byPath(changes, 'systemPrompt')[0].after, '你是 Aria')
})

test('compareCards：tags 整体算一处，预览用、连接', () => {
  const changes = compareCards(baseCard(), baseCard({ tags: ['fantasy', 'dark'] }))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].path, 'tags')
  assert.equal(changes[0].kind, 'changed')
  assert.equal(changes[0].label, '标签')
  assert.equal(changes[0].before, 'fantasy、mage')
  assert.equal(changes[0].after, 'fantasy、dark')
})

test('compareCards：avatar 变化归角色字段', () => {
  const changes = compareCards(baseCard(), baseCard({ avatar: 'data:image/png;base64,AAA' }))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].path, 'avatar')
  assert.equal(changes[0].label, '头像')
  assert.equal(changes[0].group, '角色字段')
  assert.equal(changes[0].after, 'data:image/png;base64,AAA')
})

test('compareCards：firstMes 归开场白分组', () => {
  const changes = compareCards(baseCard(), baseCard({ firstMes: '雨停了。' }))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].path, 'firstMes')
  assert.equal(changes[0].group, '开场白')
  assert.equal(changes[0].label, '主开场白')
})

test('compareCards：greetingIndex 字段不存在时记新增 / 删除，两边都有记修改', () => {
  const added = compareCards(baseCard(), baseCard({ greetingIndex: 2 }))
  assert.equal(added.length, 1)
  assert.equal(added[0].kind, 'added')
  assert.equal(added[0].path, 'greetingIndex')
  assert.equal(added[0].after, '2')
  assert.equal(added[0].before, undefined)
  assert.equal(added[0].group, '开场白')

  const removed = compareCards(baseCard({ greetingIndex: 1 }), baseCard())
  assert.equal(removed.length, 1)
  assert.equal(removed[0].kind, 'removed')
  assert.equal(removed[0].before, '1')
  assert.equal(removed[0].after, undefined)

  const changed = compareCards(baseCard({ greetingIndex: 0 }), baseCard({ greetingIndex: 3 }))
  assert.equal(changed.length, 1)
  assert.equal(changed[0].kind, 'changed')
  assert.equal(changed[0].before, '0')
  assert.equal(changed[0].after, '3')
})

test('compareCards：开场白纯重排只出一处 reordered 且不可还原', () => {
  const a = baseCard({ alternateGreetings: ['一', '二', '三'] })
  const b = baseCard({ alternateGreetings: ['三', '一', '二'] })
  const changes = compareCards(a, b)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'reordered')
  assert.equal(changes[0].path, 'alternateGreetings')
  assert.equal(changes[0].label, '备选开场白')
  assert.equal(changes[0].group, '开场白')
  assert.equal(changes[0].before, '一 ┃ 二 ┃ 三')
  assert.equal(changes[0].after, '三 ┃ 一 ┃ 二')
  assert.equal(isRestorable(changes[0]), false)
})

test('compareCards：开场白新增 / 删除逐条列出并带序号', () => {
  const added = compareCards(
    baseCard({ alternateGreetings: ['一', '二'] }),
    baseCard({ alternateGreetings: ['一', '二', '三'] })
  )
  assert.equal(added.length, 1)
  assert.equal(added[0].kind, 'added')
  assert.equal(added[0].path, 'alternateGreetings[2]')
  assert.equal(added[0].label, '备选开场白 3')
  assert.equal(added[0].after, '三')
  assert.equal(isRestorable(added[0]), false)

  const removed = compareCards(
    baseCard({ alternateGreetings: ['一', '二', '三'] }),
    baseCard({ alternateGreetings: ['一'] })
  )
  assert.equal(removed.length, 2)
  assert.deepEqual(
    removed.map((c) => [c.kind, c.path]),
    [
      ['removed', 'alternateGreetings[1]'],
      ['removed', 'alternateGreetings[2]'],
    ]
  )
})

test('compareCards：开场白内容变化按下标逐条记 changed', () => {
  const changes = compareCards(
    baseCard({ alternateGreetings: ['甲', '乙'] }),
    baseCard({ alternateGreetings: ['乙', '丙'] })
  )
  assert.deepEqual(
    changes.map((c) => [c.kind, c.path, c.before, c.after]),
    [
      ['changed', 'alternateGreetings[0]', '甲', '乙'],
      ['changed', 'alternateGreetings[1]', '乙', '丙'],
    ]
  )
})

test('compareCards：before/after 截断到 120 字符预览，完整值不返回', () => {
  const long = '雪'.repeat(300)
  const changes = compareCards(baseCard({ description: long }), baseCard({ description: '短' }))
  assert.equal(changes.length, 1)
  const c = changes[0]
  assert.equal(c.before.length, 121)
  assert.equal(c.before.endsWith('…'), true)
  assert.equal(c.before.startsWith('雪'.repeat(120)), true)
  assert.equal(c.after, '短')

  const exactly = 'x'.repeat(120)
  const keep = compareCards(baseCard({ description: 'init' }), baseCard({ description: exactly }))
  assert.equal(keep[0].after, exactly)
  assert.equal(keep[0].after.endsWith('…'), false)
})

// ---------- compareBooks ----------

test('compareBooks：条目多字段改动合并成一条，label 列出子字段', () => {
  const a = baseBook({ entries: [entry({ keys: ['aria'], content: '旧内容', comment: '主角' })] })
  const b = baseBook({
    entries: [entry({ keys: ['aria', '法师'], content: '新内容', comment: '主角' })],
  })
  const changes = compareBooks(a, b)
  assert.equal(changes.length, 1)
  const c = changes[0]
  assert.equal(c.kind, 'changed')
  assert.equal(c.group, '世界书')
  assert.equal(c.label, '世界书 · 主角 · 关键词、内容')
  assert.equal(c.path, 'book.entries[e1]')
  assert.equal(c.before, '关键词：aria；内容：旧内容')
  assert.equal(c.after, '关键词：aria、法师；内容：新内容')
})

test('compareBooks：条目按 id 对齐，增删各自成一条并带摘要', () => {
  const a = baseBook({ entries: [entry({ id: 'e1' }), entry({ id: 'e2', comment: '地点' })] })
  const b = baseBook({
    entries: [entry({ id: 'e1' }), entry({ id: 'e3', comment: '道具', content: '一把伞' })],
  })
  const changes = compareBooks(a, b)
  assert.equal(changes.length, 2)
  const removed = changes.find((c) => c.kind === 'removed')
  const added = changes.find((c) => c.kind === 'added')
  assert.equal(removed.path, 'book.entries[e2]')
  assert.equal(removed.label, '世界书 · 地点')
  assert.match(removed.before, /^备注名：地点；关键词：aria；内容：/)
  assert.equal(added.path, 'book.entries[e3]')
  assert.equal(added.label, '世界书 · 道具')
  assert.equal(added.after, '备注名：道具；关键词：aria；内容：一把伞')
  assert.equal(isRestorable(removed), false)
  assert.equal(isRestorable(added), false)
})

test('compareBooks：id 重复时退化为按下标配对', () => {
  const a = baseBook({
    entries: [entry({ id: 'dup', comment: '甲' }), entry({ id: 'dup', comment: '乙' })],
  })
  const b = baseBook({
    entries: [entry({ id: 'dup', comment: '甲' }), entry({ id: 'dup', comment: '丙' })],
  })
  const changes = compareBooks(a, b)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'changed')
  assert.equal(changes[0].label, '世界书 · 丙 · 备注名')
  assert.equal(changes[0].before, '乙')
  assert.equal(changes[0].after, '丙')
})

test('compareBooks：任一侧无书记整本新增 / 删除，两侧都无返回空', () => {
  assert.deepEqual(compareBooks(null, undefined), [])
  assert.deepEqual(compareBooks(undefined, undefined), [])
  assert.deepEqual(compareBooks(baseBook(), baseBook()), [])

  const added = compareBooks(
    null,
    baseBook({ name: '雨夜设定', entries: [entry(), entry({ id: 'e2' })] })
  )
  assert.equal(added.length, 1)
  assert.equal(added[0].kind, 'added')
  assert.equal(added[0].path, 'book')
  assert.equal(added[0].label, '世界书 · 雨夜设定')
  assert.equal(added[0].after, '整本新增（2 条）')

  const removed = compareBooks(baseBook({ name: '' }), null)
  assert.equal(removed.length, 1)
  assert.equal(removed[0].kind, 'removed')
  assert.equal(removed[0].label, '世界书 · 未命名世界书')
  assert.equal(removed[0].before, '整本删除（1 条）')
})

test('compareBooks：书级设置变化用专用标签，不与角色名混淆', () => {
  const changes = compareBooks(
    baseBook({ name: 'A', scanDepth: 2, budgetTokens: 1000, recursive: false }),
    baseBook({ name: 'B', scanDepth: 5, budgetTokens: 2048, recursive: true })
  )
  assert.deepEqual(
    changes.map((c) => [c.path, c.label, c.before, c.after]),
    [
      ['book.name', '世界书设置 · 世界书名称', 'A', 'B'],
      ['book.scanDepth', '世界书设置 · 扫描深度', '2', '5'],
      ['book.budgetTokens', '世界书设置 · 注入预算', '1000', '2048'],
      ['book.recursive', '世界书设置 · 递归激活', 'false', 'true'],
    ]
  )
  assert.equal(
    changes.every((c) => c.group === '世界书'),
    true
  )
})

test('compareBooks：条目名回退顺序 备注名 → 关键词 → 序号', () => {
  const a = baseBook({ entries: [entry({ id: 'e9', comment: '', keys: [] })] })
  const b = baseBook({ entries: [entry({ id: 'e9', comment: '', keys: [], content: '改了' })] })
  const changes = compareBooks(a, b)
  assert.equal(changes[0].label, '世界书 · 条目 1 · 内容')

  const a2 = baseBook({ entries: [entry({ id: 'e9', comment: '', keys: ['伞'] })] })
  const b2 = baseBook({
    entries: [entry({ id: 'e9', comment: '', keys: ['伞'], content: '改了' })],
  })
  assert.equal(compareBooks(a2, b2)[0].label, '世界书 · 伞 · 内容')
})

// ---------- describeField ----------

test('describeField：已知键全覆盖（卡字段 + 条目子字段 + 元数据）', () => {
  const expected = [
    ['name', '角色名', '角色字段'],
    ['description', '角色描述', '角色字段'],
    ['personality', '性格', '角色字段'],
    ['scenario', '场景', '角色字段'],
    ['mesExample', '示例对话', '角色字段'],
    ['systemPrompt', '系统提示词', '角色字段'],
    ['creatorNotes', '创作者备注', '角色字段'],
    ['tags', '标签', '角色字段'],
    ['avatar', '头像', '角色字段'],
    ['firstMes', '主开场白', '开场白'],
    ['alternateGreetings', '备选开场白', '开场白'],
    ['greetingIndex', '开场白索引', '开场白'],
    ['keys', '关键词', '世界书'],
    ['secondaryKeys', '次要关键词', '世界书'],
    ['comment', '备注名', '世界书'],
    ['content', '内容', '世界书'],
    ['constant', '常驻注入', '世界书'],
    ['selective', '次要关键词生效', '世界书'],
    ['caseSensitive', '区分大小写', '世界书'],
    ['wholeWord', '整词匹配', '世界书'],
    ['useRegex', '关键词按正则', '世界书'],
    ['order', '注入顺序', '世界书'],
    ['depth', '注入深度', '世界书'],
    ['position', '注入位置', '世界书'],
    ['enabled', '启用', '世界书'],
    ['probability', '触发概率', '世界书'],
    ['group', '包含组', '世界书'],
    ['groupWeight', '组权重', '世界书'],
    ['sticky', '黏性轮数', '世界书'],
    ['cooldown', '冷却轮数', '世界书'],
    ['delay', '延迟轮数', '世界书'],
    ['scanDepth', '扫描深度', '世界书'],
    ['budgetTokens', '注入预算', '世界书'],
    ['recursive', '递归激活', '世界书'],
    ['id', '卡片 ID', '其他'],
    ['spec', '卡规范来源', '其他'],
    ['bookId', '绑定世界书', '其他'],
    ['createdAt', '创建时间', '其他'],
    ['updatedAt', '更新时间', '其他'],
  ]
  for (const [key, label, group] of expected) {
    assert.deepEqual(describeField(key), { label, group }, `key=${key}`)
  }
})

test('describeField：未知键回退原名 + 其他分组', () => {
  assert.deepEqual(describeField('mysteryField'), { label: 'mysteryField', group: '其他' })
  assert.deepEqual(describeField(''), { label: '', group: '其他' })
})

// ---------- restoreField / isRestorable ----------

test('restoreField：还原卡内字段，返回新对象且不改入参', () => {
  const snapshot = baseCard()
  const current = baseCard({ name: '艾瑞亚', description: '改了', systemPrompt: 'x' })
  const before = structuredClone(current)

  const one = restoreField(current, 'name', snapshot)
  assert.notEqual(one, current)
  assert.equal(one.name, 'Aria')
  assert.equal(one.description, '改了')
  assert.deepEqual(current, before)

  // 逐字段还原可叠加
  const two = restoreField(one, 'description', snapshot)
  assert.equal(two.description, '银发法师')
  assert.equal(two.name, 'Aria')
})

test('restoreField：tags / greetingIndex / 备选开场白条目按路径还原', () => {
  const snapshot = baseCard({
    tags: ['a', 'b'],
    greetingIndex: 1,
    alternateGreetings: ['一', '二'],
  })

  const tags = restoreField(baseCard({ tags: ['c'] }), 'tags', snapshot)
  assert.deepEqual(tags.tags, ['a', 'b'])

  const index = restoreField(baseCard({ greetingIndex: 4 }), 'greetingIndex', snapshot)
  assert.equal(index.greetingIndex, 1)

  const greeting = restoreField(
    baseCard({ alternateGreetings: ['九', '二'] }),
    'alternateGreetings[0]',
    snapshot
  )
  assert.deepEqual(greeting.alternateGreetings, ['一', '二'])
})

test('restoreField：不可还原的路径原样返回同一个引用', () => {
  const snapshot = baseCard()
  const current = baseCard({ name: '艾瑞亚', alternateGreetings: ['一', '二', '三'] })

  assert.equal(restoreField(current, 'book.entries[e1]', snapshot), current)
  assert.equal(restoreField(current, 'book', snapshot), current)
  assert.equal(restoreField(current, 'alternateGreetings', snapshot), current)
  assert.equal(restoreField(current, 'alternateGreetings[9]', snapshot), current)
  assert.equal(restoreField(current, 'unknownPath', snapshot), current)
  assert.equal(restoreField(current, 'id', snapshot), current)

  // 值本来就相同：无需产生新对象
  assert.equal(restoreField(current, 'name', { ...snapshot, name: '艾瑞亚' }), current)
})

test('isRestorable：只有两边都有的 changed 卡字段可单独还原', () => {
  assert.equal(
    isRestorable({ path: 'name', label: '角色名', group: '角色字段', kind: 'changed' }),
    true
  )
  assert.equal(
    isRestorable({ path: 'tags', label: '标签', group: '角色字段', kind: 'changed' }),
    true
  )
  assert.equal(
    isRestorable({
      path: 'alternateGreetings[0]',
      label: '备选开场白 1',
      group: '开场白',
      kind: 'changed',
    }),
    true
  )
  assert.equal(
    isRestorable({ path: 'name', label: '角色名', group: '角色字段', kind: 'added' }),
    false
  )
  assert.equal(
    isRestorable({ path: 'name', label: '角色名', group: '角色字段', kind: 'removed' }),
    false
  )
  assert.equal(
    isRestorable({
      path: 'alternateGreetings',
      label: '备选开场白',
      group: '开场白',
      kind: 'reordered',
    }),
    false
  )
  assert.equal(
    isRestorable({
      path: 'book.entries[e1]',
      label: '世界书 · 主角',
      group: '世界书',
      kind: 'changed',
    }),
    false
  )
})

// ---------- formatChangeList ----------

test('formatChangeList：空列表返回无差异', () => {
  assert.equal(formatChangeList([]), '无差异')
})

test('formatChangeList：按固定分组顺序分节并给出总数', () => {
  const cardChanges = compareCards(
    baseCard({ alternateGreetings: ['一', '二'] }),
    baseCard({
      name: '艾瑞亚',
      tags: ['fantasy'],
      firstMes: '雨停了',
      alternateGreetings: ['二', '一'],
    })
  )
  const bookChanges = compareBooks(baseBook(), baseBook({ entries: [entry({ content: '新' })] }))
  const text = formatChangeList([...cardChanges, ...bookChanges])
  const lines = text.split('\n')

  assert.equal(lines[0], '共 5 处改动')
  assert.equal(lines.indexOf('【角色字段】') < lines.indexOf('【开场白】'), true)
  assert.equal(lines.indexOf('【开场白】') < lines.indexOf('【世界书】'), true)
  assert.equal(text.includes('【其他】'), false)
  assert.match(text, /- 修改 · 角色名：「Aria」 → 「艾瑞亚」/)
  assert.match(text, /- 修改 · 标签：「fantasy、mage」 → 「fantasy」/)
  assert.match(text, /- 修改 · 主开场白：「\{\{char\}\} 推门进来」 → 「雨停了」/)
  assert.match(text, /- 顺序调整 · 备选开场白/)
  assert.match(text, /- 修改 · 世界书 · 主角 · 内容/)
})

test('formatChangeList：新增/删除只渲染单侧，换行压平，空值显示（空）', () => {
  const added = formatChangeList(
    compareCards(
      baseCard({ alternateGreetings: ['一'] }),
      baseCard({ alternateGreetings: ['一', '二'] })
    )
  )
  assert.match(added, /- 新增 · 备选开场白 2：「二」/)

  const removed = formatChangeList(compareCards(baseCard(), { ...baseCard(), personality: '' }))
  assert.match(removed, /- 修改 · 性格：「冷静克制」 → （空）/)

  const flat = formatChangeList(
    compareCards(baseCard(), baseCard({ description: '第一行\n第二行' }))
  )
  assert.match(flat, /- 修改 · 角色描述：「银发法师」 → 「第一行 第二行」/)
  // 标题 + 空行 + 分组 + 一条改动：预览里的换行不能额外撑出行
  assert.equal(flat.split('\n').length, 4)
})

test('compareCards：改动的 path 唯一且可作 UI key', () => {
  const changes = compareCards(
    baseCard({ alternateGreetings: ['一', '二'] }),
    baseCard({ name: 'x', description: 'y', tags: ['z'], alternateGreetings: ['二'] })
  )
  const paths = changes.map((c) => c.path)
  assert.equal(new Set(paths).size, paths.length)
  assert.equal(
    changes.every((c) => typeof c.label === 'string' && c.label !== ''),
    true
  )
})
