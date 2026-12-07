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

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  configurable: true,
})

const { personaFromRoleInput, useTavern } = await import('../src/services/tavern/tavernStore.ts')
const {
  bindRolePersona,
  isRolePersonaId,
  planTavernTurn,
  resolvePersona,
  resolvePersonaRef,
  rolePersonaId,
  rolePersonaText,
} = await import('../src/services/chat/tavernTurn.ts')

const card = {
  id: 'card-r',
  spec: 'v2',
  name: '白露',
  description: '伞匠',
  personality: '寡言',
  scenario: '旧城',
  firstMes: '雨停了。',
  alternateGreetings: [],
  mesExample: '',
  systemPrompt: '用户：{{user}}｜人设：{{persona}}',
  creatorNotes: '',
  tags: [],
  avatar: '',
  createdAt: 1,
  updatedAt: 1,
}

const roleList = [
  { id: 'r1', name: '林澈', gender: '男', prompt: '二十七岁建筑师，克制，念旧。', avatar: '' },
  { id: 'r2', name: '空壳', gender: '', prompt: '   ', avatar: '' },
]
// provider 按角色 id 查表（对齐 companion.ts 的 getRole 语义）
const roles = Object.fromEntries(roleList.map((role) => [role.id, role]))

const reset = (bind = true) => {
  storage.clear()
  useTavern.setState({ cards: [], books: [], presets: [], personas: [], persona: '', userName: '' })
  bindRolePersona(bind ? (id) => roles[id] ?? null : null)
}

test('rolePersonaId / isRolePersonaId：命名空间判定', () => {
  assert.equal(rolePersonaId('r1'), 'role:r1')
  assert.equal(isRolePersonaId('role:r1'), true)
  assert.equal(isRolePersonaId('ps-1'), false)
  assert.equal(isRolePersonaId(undefined), false)
  assert.equal(isRolePersonaId(''), false)
})

test('resolvePersona：personaId=role:<id> 返回带 {{user}} 前缀的角色 prompt', () => {
  reset()
  const r = resolvePersonaRef({ cardId: 'card-r', personaId: 'role:r1' })
  assert.equal(r.roleName, '林澈')
  assert.ok(r.text.startsWith('{{user}} 的人设：'), r.text)
  assert.ok(r.text.includes('二十七岁建筑师'))
  assert.equal(rolePersonaText('role:r1'), r.text)
})

test('planTavernTurn：设置角色当人设时角色名回落为 {{user}} 称呼', () => {
  reset()
  useTavern.getState().upsertCard(card)
  const plan = planTavernTurn({ cardId: 'card-r', personaId: 'role:r1' }, 'q', [], '兜底名')
  assert.ok(plan)
  assert.ok(plan.system.includes('用户：林澈'), plan.system)
  assert.ok(plan.system.includes('二十七岁建筑师'))
  assert.ok(!plan.system.includes('{{user}}'))
  assert.ok(!plan.system.includes('{{persona}}'))
})

test('planTavernTurn：会话内显式 userName 优先于角色名', () => {
  reset()
  useTavern.getState().upsertCard(card)
  const plan = planTavernTurn(
    { cardId: 'card-r', personaId: 'role:r1', userName: '沈砚' },
    'q',
    [],
    '我'
  )
  assert.ok(plan && plan.system.includes('用户：沈砚'))
})

test('回落不炸：角色不存在 / prompt 为空 / 未绑定 provider → 全局 persona', () => {
  reset()
  useTavern.getState().setPersona('全局剑士')
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'role:ghost' }), '全局剑士')
  assert.equal(resolvePersonaRef({ cardId: 'card-r', personaId: 'role:ghost' }).roleName, '')
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'role:r2' }), '全局剑士')
  assert.equal(rolePersonaText('role:r2'), null)
  reset(false)
  useTavern.getState().setPersona('全局剑士')
  useTavern.getState().upsertCard(card)
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'role:r1' }), '全局剑士')
  const plan = planTavernTurn({ cardId: 'card-r', personaId: 'role:r1' }, 'q', [], '我')
  assert.ok(plan, '未绑定 companion 时整轮组装仍要成功')
  assert.ok(plan.system.includes('用户：我'))
  assert.ok(plan.system.includes('全局剑士'))
})

test('优先级：会话就地 persona > 设置角色 > 酒馆人设库 > 全局', () => {
  reset()
  useTavern.getState().setPersona('全局')
  useTavern
    .getState()
    .upsertPersona({ id: 'ps1', name: '酒馆人设', description: '酒馆剑士', avatar: '' })
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'ps1' }), '酒馆剑士')
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'role:r1', persona: '就地' }), '就地')
  // 未绑定 provider（角色库不可用）时，同 id 的酒馆人设快照仍可命中
  reset(false)
  useTavern.getState().setPersona('全局')
  useTavern.getState().upsertPersona({
    id: 'role:r1',
    name: '同名快照',
    description: '快照文本',
    avatar: '',
  })
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'role:r1' }), '快照文本')
  assert.equal(resolvePersona({ cardId: 'card-r', personaId: 'role:gone' }), '全局')
})

test('personaFromRoleInput：导入生成 name=角色名、description=prompt', () => {
  const p = personaFromRoleInput(roles.r1)
  assert.ok(p)
  assert.equal(p.name, '林澈')
  assert.equal(p.description, '性别：男\n二十七岁建筑师，克制，念旧。')
  assert.equal(p.id, 'rp:r1')
})

test('personaFromRoleInput：无 prompt / 无名字 / 非对象返回 null', () => {
  assert.equal(personaFromRoleInput(roles.r2), null)
  assert.equal(personaFromRoleInput({ name: '', prompt: 'x' }), null)
  assert.equal(personaFromRoleInput(null), null)
  assert.equal(personaFromRoleInput('str'), null)
})

test('importRolePersona：落库可查、重复导入覆盖同一条', () => {
  reset(false)
  assert.ok(useTavern.getState().importRolePersona(roles.r1))
  assert.equal(useTavern.getState().personas.length, 1)
  const again = useTavern.getState().importRolePersona({ ...roles.r1, prompt: '改过的 prompt' })
  assert.equal(useTavern.getState().personas.length, 1, '同角色再导入不堆重复')
  assert.equal(again?.description, '性别：男\n改过的 prompt')
  assert.equal(useTavern.getState().getPersona('rp:r1')?.name, '林澈')
  assert.equal(useTavern.getState().importRolePersona(roles.r2), null)
})

test('bindRolePersona(null) 之后仍可安全调用（测试隔离不残留）', () => {
  reset(false)
  assert.equal(rolePersonaText('role:r1'), null)
  reset(true)
  assert.ok(rolePersonaText('role:r1')?.includes('林澈') === false, '前缀行是宏字面量，不含角色名')
  assert.ok(rolePersonaText('role:r1')?.includes('{{user}} 的人设：'))
})
