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
  normalizePricingRule,
  normalizePricingRules,
  pricingRuleMatches,
  findPricingRule,
  bindPricingRules,
  activePricingRules,
} = await import('../src/services/chat/customPricing.ts')
const {
  checkDepth,
  clampRounds,
  formatDirectoryRow,
  roundtableOpening,
  roundtableRelay,
  bindSubsessionApi,
  subsessionApi,
} = await import('../src/services/chat/subsession.ts')
const { roleBindingActive } = await import('../src/services/chat/personaGroup.ts')

// ---------- 自定义计费 ----------

test('pricingRule 归一化：坏输入丢弃、单位钳制、上限 40 条', () => {
  assert.equal(normalizePricingRule(null, 'a'), null)
  assert.equal(normalizePricingRule({ pattern: '  ' }, 'a'), null)
  const rule = normalizePricingRule(
    { pattern: ' gpt-4o ', cacheMiss: -5, cacheHit: 'x', output: 1e9, peak: 999, enabled: false },
    'r1'
  )
  assert.equal(rule.pattern, 'gpt-4o')
  assert.equal(rule.cacheMiss, 0)
  assert.equal(rule.cacheHit, 0)
  assert.equal(rule.output, 100000)
  assert.equal(rule.peak, 10)
  assert.equal(rule.enabled, false)
  const many = normalizePricingRules(Array.from({ length: 60 }, (_, i) => ({ pattern: `m${i}` })))
  assert.equal(many.length, 40)
})

test('pricingRuleMatches：子串大小写不敏感，^ 走正则，坏正则回退子串', () => {
  const rule = (pattern) => normalizePricingRule({ pattern }, 'x')
  assert.equal(pricingRuleMatches(rule('gpt'), 'GPT-4o'), true)
  assert.equal(pricingRuleMatches(rule('^gpt-4o'), 'gpt-4o-mini'), true)
  assert.equal(pricingRuleMatches(rule('^gpt-4o'), 'claude-gpt-4o'), false)
  assert.equal(pricingRuleMatches(rule('^[a-z('), '^[a-z('), true)
  assert.equal(pricingRuleMatches(rule('^[a-z('), 'other'), false)
})

test('findPricingRule 只取启用规则且第一条命中优先', () => {
  const rules = normalizePricingRules([
    { pattern: 'claude', cacheMiss: 8, enabled: false },
    { pattern: 'claude-3', cacheMiss: 5 },
    { pattern: 'gpt', cacheMiss: 2 },
  ])
  assert.equal(findPricingRule(rules, 'claude-3-5-sonnet').cacheMiss, 5)
  assert.equal(findPricingRule(rules, 'claude-opus-4'), undefined)
  assert.equal(findPricingRule(rules, 'gpt-4o').cacheMiss, 2)
  assert.equal(findPricingRule(rules, 'deepseek-chat'), undefined)
})

test('bindPricingRules 默认空、绑定后读取生效', () => {
  assert.deepEqual(activePricingRules(), [])
  const rules = normalizePricingRules([{ pattern: 'kimi', cacheMiss: 7, cacheHit: 1, output: 20 }])
  bindPricingRules(() => rules)
  assert.equal(activePricingRules().length, 1)
  assert.equal(findPricingRule(activePricingRules(), 'kimi-k2').cacheMiss, 7)
  bindPricingRules(() => [])
  assert.deepEqual(activePricingRules(), [])
})

// ---------- 子会话 / 圆桌 ----------

test('checkDepth：默认上限夹取与拒绝文案', () => {
  assert.deepEqual(checkDepth(0, 2), { ok: true, nextDepth: 1 })
  assert.deepEqual(checkDepth(1, 2), { ok: true, nextDepth: 2 })
  const denied = checkDepth(2, 2)
  assert.equal(denied.ok, false)
  assert.match(denied.reason, /最大递归深度/)
  assert.deepEqual(checkDepth(0, 999).nextDepth, 1)
  assert.equal(checkDepth(1, 1).ok, false)
})

test('clampRounds：夹到 1..上限', () => {
  assert.equal(clampRounds(5, 10), 5)
  assert.equal(clampRounds(99, 10), 10)
  assert.equal(clampRounds(0, 10), 1)
  assert.equal(clampRounds(10, 0), 1)
})

test('圆桌文案：开场带话题与角色、接力带最近发言', () => {
  const opening = roundtableOpening('要不要下雨', ['阿莉雅', '鲍里斯'])
  assert.match(opening, /要不要下雨/)
  assert.match(opening, /阿莉雅、鲍里斯/)
  const relay = roundtableRelay([{ speaker: '鲍里斯', text: '像弹簧。' }])
  assert.match(relay, /【鲍里斯】像弹簧。/)
  assert.match(relay, /轮到你了/)
  assert.equal(roundtableRelay([]), '（继续。）')
})

test('formatDirectoryRow：标题、条数、角色、子会话标记与 id', () => {
  const row = formatDirectoryRow(
    {
      id: 'abc',
      title: '圆桌：天气',
      updatedAt: new Date(2026, 11, 6).getTime(),
      messageCount: 4,
      roleIds: ['aria', 'boris'],
      pinned: false,
      archived: true,
      spawnedBy: 'root',
      spawnDepth: 2,
    },
    0,
    (ids) => ids.join('+')
  )
  assert.match(row, /^1\. 圆桌：天气 ｜ 4 条 ｜ 2026-12-06/)
  assert.match(row, /角色：aria\+boris/)
  assert.match(row, /已归档/)
  assert.match(row, /子会话·深度2/)
  assert.match(row, /id=abc/)
})

test('subsession API 绑定与解绑', () => {
  assert.equal(subsessionApi(), null)
  const stub = {
    create: () => 'x',
    runTurn: async () => 'ok',
    abort: () => {},
    brief: () => null,
    directory: () => [],
    read: async () => [],
    depthOf: () => 0,
    roleNames: () => [],
  }
  bindSubsessionApi(stub)
  assert.equal(subsessionApi(), stub)
  bindSubsessionApi(null)
  assert.equal(subsessionApi(), null)
})

// ---------- 角色绑定 ----------

test('roleBindingActive：空恒真；提供商 / 协议 / 模型子串匹配', () => {
  const official = { provider: 'deepseek' }
  const anthropic = { provider: 'other', protocol: 'anthropic', model: 'claude-3-5' }
  const openai = { provider: 'other', protocol: 'chat-completions', model: 'gpt-4o' }
  assert.equal(roleBindingActive(undefined, official), true)
  assert.equal(roleBindingActive('', openai), true)
  assert.equal(roleBindingActive(undefined), true)
  assert.equal(roleBindingActive('deepseek', official), true)
  assert.equal(roleBindingActive('deepseek', openai), false)
  assert.equal(roleBindingActive('other', openai), true)
  assert.equal(roleBindingActive('other:anthropic', anthropic), true)
  assert.equal(roleBindingActive('other:anthropic', openai), false)
  assert.equal(roleBindingActive('model:gpt', openai), true)
  assert.equal(roleBindingActive('model:GPT-4', openai), true)
  assert.equal(roleBindingActive('model:claude', openai), false)
  assert.equal(roleBindingActive('unknown-mode', official), true)
})
