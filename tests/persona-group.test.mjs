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

const { dedupeRoleIds, groupSystemPrompt, personaCountdown, personaReinject, resolveRoleGroup, wrapPersonaReminder } =
  await import('../src/services/chat/personaGroup.ts')
const { BASIC_ROLE_ID, basicRole, roleSystemPrompt, useRoles } = await import(
  '../src/services/companion.ts'
)

const mk = (id, name, prompt = `${name} 的人设：温柔、克制。`) => ({
  id,
  name,
  gender: '',
  prompt,
  avatar: '',
  auto: false,
})

const seed = (roles) => {
  useRoles.setState({ roles: [{ ...basicRole }, ...roles] })
}

test('dedupeRoleIds 去重保序并剔除空值', () => {
  assert.deepEqual(dedupeRoleIds(['a', 'b', 'a', undefined, '', 'c']), ['a', 'b', 'c'])
  assert.deepEqual(dedupeRoleIds([]), [])
})

test('resolveRoleGroup：roleIds 优先，退化为旧 roleId / 全局默认', () => {
  seed([mk('aria', 'Aria'), mk('boris', 'Boris')])
  assert.deepEqual(resolveRoleGroup({ roleId: 'aria' }, 'deepseek'), ['aria'])
  assert.deepEqual(resolveRoleGroup({ roleIds: ['aria', 'boris'], roleId: 'aria' }, 'deepseek'), [
    'aria',
    'boris',
  ])
  assert.deepEqual(resolveRoleGroup(undefined, 'aria'), ['aria'])
  assert.deepEqual(resolveRoleGroup({}, BASIC_ROLE_ID), [BASIC_ROLE_ID])
})

test('resolveRoleGroup：静音只影响生效组、多人组跳过默认角色', () => {
  seed([mk('aria', 'Aria'), mk('boris', 'Boris')])
  const group = { roleIds: ['aria', 'boris', BASIC_ROLE_ID], mutedRoleIds: ['boris'] }
  assert.deepEqual(resolveRoleGroup(group, BASIC_ROLE_ID), ['aria'])
  assert.deepEqual(resolveRoleGroup({ roleIds: ['aria', 'boris'], mutedRoleIds: ['aria'] }, BASIC_ROLE_ID), [
    'boris',
  ])
  // 全部静音时退化为空组（system 里不再有人设片段）
  assert.deepEqual(resolveRoleGroup({ roleIds: ['aria'], mutedRoleIds: ['aria'] }, BASIC_ROLE_ID), [])
})

test('groupSystemPrompt：单人与既有 roleSystemPrompt 逐字节一致', () => {
  seed([mk('aria', 'Aria')])
  const aria = useRoles.getState().roles[1]
  assert.equal(groupSystemPrompt(['aria'], ''), roleSystemPrompt(aria, ''))
  assert.equal(groupSystemPrompt([], ''), '')
  assert.equal(groupSystemPrompt([BASIC_ROLE_ID], ''), '')
})

test('groupSystemPrompt：多人带群聊头、每位角色独立成块且保留全文', () => {
  const long = 'x'.repeat(2900)
  seed([
    { ...mk('aria', 'Aria'), prompt: long },
    mk('boris', 'Boris', 'Boris 喜欢机械与咖啡。'),
  ])
  const text = groupSystemPrompt(['aria', 'boris'], '')
  assert.match(text, /多角色群聊/)
  assert.match(text, /【角色：Aria】/)
  assert.match(text, /【角色：Boris】/)
  // 每张卡片保留完整人设（不被压缩或截短）
  assert.ok(text.includes(long))
  assert.ok(text.indexOf(long) < text.indexOf('Boris 喜欢机械与咖啡'))
  // 单人退化路径没有群聊头
  assert.ok(!groupSystemPrompt(['aria'], '').includes('多角色群聊'))
})

test('wrapPersonaReminder 有清晰的深度 0 标记', () => {
  const note = wrapPersonaReminder('人设文本')
  assert.match(note, /^\[人格提醒\]/)
  assert.ok(note.endsWith('人设文本'))
})

test('personaReinject：默认关闭保持现状；第 N/2N… 轮命中；首轮不注入', () => {
  for (let turn = 1; turn <= 15; turn++) {
    assert.deepEqual(personaReinject(turn, 0, 0, false), { inject: false, base: 0 }, `turn ${turn}`)
  }
  const hits = []
  let base = 0
  for (let turn = 1; turn <= 45; turn++) {
    const step = personaReinject(turn, base, 15, false)
    if (step.inject) {
      hits.push(turn)
      base = step.base
    }
  }
  assert.deepEqual(hits, [15, 30, 45])
  // 手动触发永远注入并重置节拍
  assert.deepEqual(personaReinject(7, 0, 15, true), { inject: true, base: 7 })
  assert.equal(personaReinject(8, 7, 15, false).inject, false)
  assert.equal(personaReinject(22, 7, 15, false).inject, true)
})

test('personaCountdown：显示距离下一次自动注入的轮数', () => {
  assert.equal(personaCountdown(1, 0, 0), 0)
  assert.equal(personaCountdown(1, 0, 15), 14)
  assert.equal(personaCountdown(15, 0, 15), 15)
  assert.equal(personaCountdown(16, 15, 15), 14)
  assert.equal(personaCountdown(4, 0, 4), 4)
})
